// The direct connection between two PCs.
//   "ctl"  lobby messages: cars appearing, damage, pings. Always arrive, in order.
//   "udp"  car movement. Never resent, because an old position is worthless.
//   "tcp"  mod downloads, one channel each, from the host's small file server.
const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const ndc = require('node-datachannel');
const { Signal } = require('./signal');
const { derive } = require('./code');
const { RelayHost, dial } = require('./relay');
const log = require('./log');

const STUN = ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'];
const CHUNK = 8 * 1024;
const HIGH = 128 * 1024, LOW = 32 * 1024;    // slow a download down past this much queued data
const UDP_BACKLOG = 96 * 1024;               // drop stale movement data instead of building lag
const MAX_STREAMS = 16;
const VERSION = 3;

try { ndc.setSctpSettings({ sendBufferSize: 4 << 20, recvBufferSize: 4 << 20 }); } catch {}

const parse = s => { try { return JSON.parse(s); } catch { return null; } };

// Resolves with the finished description once this PC knows its own addresses.
function describe(pc, ms = 4000) {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(t);
      const d = pc.localDescription();
      d ? resolve({ type: d.type, sdp: d.sdp }) : reject(new Error('no description'));
    };
    const t = setTimeout(finish, ms);
    pc.onGatheringStateChange(s => { if (s === 'complete') finish(); });
  });
}

// The ping travels with the movement data, so a mod download cannot make it look slow.
// Returns the round trip in ms for an answer, -1 for a question, null for anything else.
function ask(dc) { const b = Buffer.alloc(9); b[0] = 3; b.writeDoubleLE(performance.now(), 1); try { if (dc && dc.isOpen()) dc.sendMessageBinary(b); } catch {} }
function answer(dc, b) {
  if (b.length !== 9 || (b[0] !== 3 && b[0] !== 4)) return null;
  if (b[0] === 4) return Math.max(0, Math.min(9999, Math.round(performance.now() - b.readDoubleLE(1)))) || 0;
  b[0] = 4;
  try { dc.sendMessageBinary(b); } catch {}
  return -1;
}

// Short dropouts often heal by themselves, so give one a few seconds before giving up.
function settle(owner, state, gone) {
  clearTimeout(owner.grace);
  if (state === 'failed' || state === 'closed') gone();
  else if (state === 'disconnected') owner.grace = setTimeout(gone, 8000);
}

// Keeps downloads from filling up the internet connection, which would make every car lag.
// Downloads speed up while the ping is calm, slow down when it climbs, and pause when it is bad.
class Pace {
  constructor() { this.rate = 150e3; this.top = Infinity; this.next = 0; this.held = 0; }
  // How long to wait before the next piece may leave.
  wait() { return this.held ? 50 : this.next - performance.now(); }
  spend(n) { this.next = Math.max(this.next, performance.now() - 20) + n / this.rate * 1000; }
  // Called five times a second with how many ms the ping is above its best.
  tune(over) {
    if (this.held && (over < 50 || ++this.held > 25)) this.held = 0;
    if (this.held) return;
    if (over > 120) { this.top = this.rate * 0.7; this.rate = Math.max(40e3, this.rate * 0.5); this.held = 1; }
    else if (over > 35) { this.top = this.rate; this.rate = Math.max(40e3, this.rate * 0.8); }
    else this.rate = Math.min(60e6, this.rate * (this.rate < this.top * 0.8 ? 1.1 : 1.015));
  }
}

// Joins a TCP socket and a data channel together.
function pipeTcp(sock, dc, paces = []) {
  sock.setNoDelay(true);
  let closed = false, timer = null, queued = 0;
  const queue = [];
  const end = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    sock.destroy();
    try { dc.close(); } catch {}
  };
  const pump = () => {
    if (closed || timer) return;
    try {
      if (!dc.isOpen()) return;
      while (queue.length) {
        if (dc.bufferedAmount() > HIGH) return; // carries on when the channel has drained
        const ms = Math.max(0, ...paces.map(p => p.wait()));
        if (ms > 1) { timer = setTimeout(() => { timer = null; pump(); }, ms); return; }
        const b = queue.shift();
        queued -= b.length;
        dc.sendMessageBinary(b);
        for (const p of paces) p.spend(b.length);
        if (queued < LOW) sock.resume();
      }
    } catch { end(); }
  };
  dc.setBufferedAmountLowThreshold(LOW);
  dc.onBufferedAmountLow(pump);
  dc.onMessage(m => { if (!closed) sock.write(Buffer.from(m)); });
  dc.onClosed(end);
  dc.onError(end);
  dc.onOpen(pump);
  sock.on('data', d => {
    for (let i = 0; i < d.length; i += CHUNK) queue.push(Buffer.from(d.subarray(i, i + CHUNK)));
    queued += d.length;
    if (queued > HIGH) sock.pause();
    pump();
  });
  sock.on('error', end);
  // Let the last bytes leave before closing the channel.
  sock.on('close', () => {
    const wait = (n = 0) => {
      let left = 0;
      try { left = dc.isOpen() ? queued + dc.bufferedAmount() : 0; } catch {}
      left && !closed && n < 600 ? setTimeout(wait, 50, n + 1) : setTimeout(end, 50);
    };
    wait();
  });
  return end;
}

class Host extends EventEmitter {
  constructor({ filePort, udpPort, getInfo, maxPeers = 40 }) {
    super();
    Object.assign(this, { filePort, udpPort, getInfo, maxPeers });
    this.peers = new Map();
    this.pace = new Pace(); // all downloads together; each friend also has one of their own
    this.mapping = null; // filled in when the router opened a port
  }

  async start(code) {
    const keys = await derive(code);
    this.relay = new RelayHost(keys.key, (id, wire) => this._relayed(id, wire));
    this.signal = new Signal(keys, 'h');
    this.signal.on('message', m => this._message(m).catch(() => {}));
    this.signal.on('ready', n => this.emit('online', n > 0));
    this.pinger = setInterval(() => {
      for (const p of this.peers.values()) ask(p.udp);
    }, 2000);
  }

  _ctl(p, msg) { try { if (p.ctl && p.ctl.isOpen()) p.ctl.sendMessage(JSON.stringify(msg)); } catch {} }

  async _message(m) {
    if (!m || !/^[a-f0-9]{24}$/.test(m.from)) return;
    const to = 'g/' + m.from;
    if (m.t === 'info') return this.signal.send(to, { t: 'info', v: VERSION, info: this.getInfo() });
    if (m.t === 'relay') return this._offerRelay(m, to);
    if (m.t !== 'offer' || typeof m.sdp !== 'string') return;
    log('a friend is connecting');
    if (m.v !== VERSION) return this.signal.send(to, { t: 'no', why: 'version' });
    if (this.peers.has(m.from)) return;
    if (this.peers.size >= this.maxPeers) return this.signal.send(to, { t: 'no', why: 'full' });

    const pc = new ndc.PeerConnection('host', {
      iceServers: STUN, enableIceUdpMux: true, portRangeBegin: this.udpPort, portRangeEnd: this.udpPort,
    });
    const p = { id: m.from, pc, name: '', ping: null, streams: 0, ends: new Set(), udp: null, pace: new Pace() };
    this.peers.set(p.id, p);
    p.timeout = setTimeout(() => { if (!p.ctl) this._drop(p); }, 30000);
    pc.onStateChange(s => settle(p, s, () => this._drop(p)));
    pc.onDataChannel(dc => this._channel(p, dc));
    const described = describe(pc);
    pc.setRemoteDescription(m.sdp, 'offer');
    const d = await described;
    const extra = this.mapping &&
      `candidate:77 1 UDP 1677729000 ${this.mapping.ip} ${this.mapping.port} typ srflx raddr 0.0.0.0 rport 0`;
    this.signal.send(to, { t: 'answer', sdp: d.sdp, extra });
  }

  // Direct did not work for this friend: give them the backup route.
  async _offerRelay(m, to) {
    if (m.v !== VERSION) return this.signal.send(to, { t: 'no', why: 'version' });
    if (this.relayBusy?.has(m.from)) return;
    (this.relayBusy ??= new Set()).add(m.from);
    log('direct connection failed, opening the backup route');
    try {
      const old = this.peers.get(m.from);
      if (old) this._drop(old);
      if (this.peers.size >= this.maxPeers) return this.signal.send(to, { t: 'no', why: 'full' });
      this.signal.send(to, { t: 'relay', host: await this.relay.invite(m.from) });
    } catch (e) { log('backup route failed: ' + e.message); this.signal.send(to, { t: 'no', why: 'blocked' }); }
    setTimeout(() => this.relayBusy.delete(m.from), 5000);
  }
  _relayed(id, wire) {
    log('a friend is on the backup route');
    const p = { id, pc: wire, name: '', ping: null, streams: 0, ends: new Set(), udp: null, pace: new Pace(), relay: true };
    this.peers.set(id, p);
    p.timeout = setTimeout(() => { if (!p.ctl) this._drop(p); }, 30000);
    wire.onDataChannel(dc => this._channel(p, dc));
    wire.onStateChange(s => settle(p, s, () => this._drop(p)));
  }

  _channel(p, dc) {
    const label = dc.getLabel();
    if (label === 'ctl' && !p.ctl) {
      p.ctl = dc;
      const hello = () => this.emit('peers');
      dc.isOpen() ? hello() : dc.onOpen(hello);
      dc.onMessage(raw => {
        const m = parse(raw);
        if (!m) return;
        this.emit('msg', p, m);
      });
    } else if (label === 'udp' && !p.udp) {
      p.udp = dc;
      dc.onMessage(b => {
        if (typeof b === 'string') return;
        b = Buffer.from(b);
        const ms = answer(dc, b);
        if (ms === null) this.onMove && this.onMove(p, b);
        else if (ms >= 0) { p.ping = ms; p.heard = performance.now(); p.best = Math.min(p.best ?? ms, ms); this.emit('peers'); }
      });
    } else if (label === 'tcp' && p.streams < MAX_STREAMS) {
      p.streams++;
      const sock = net.connect(this.filePort, '127.0.0.1');
      const end = pipeTcp(sock, dc, [this.pace, p.pace]);
      p.ends.add(end);
      this._watch();
      sock.once('close', () => { p.streams--; p.ends.delete(end); });
    } else dc.close();
  }

  // While files flow, the ping of everyone in the lobby decides how fast they may go.
  _watch() {
    if (this.watcher) return;
    for (const p of this.peers.values()) p.heard = null;
    this.watcher = setInterval(() => {
      const all = [...this.peers.values()].filter(p => p.udp), overs = [];
      if (!all.some(p => p.streams)) { clearInterval(this.watcher); this.watcher = null; return; }
      const now = performance.now();
      for (const p of all) {
        ask(p.udp);
        p.heard ??= now;
        if (p.ping === null) continue;
        p.best += 0.5; // a route can really become longer
        const over = Math.max(p.ping - p.best, now - p.heard - 300 - p.best);
        p.pace.tune(over);
        overs.push(over);
      }
      // A full connection slows everyone, so one friend with bad internet does not count.
      if (overs.length) this.pace.tune(overs.sort((a, b) => a - b)[overs.length - 1 >> 1]);
    }, 200);
  }

  _drop(p) {
    if (!this.peers.delete(p.id)) return;
    clearTimeout(p.timeout);
    clearTimeout(p.grace);
    for (const end of p.ends) end();
    this.emit('gone', p);
    setImmediate(() => { try { p.pc.close(); } catch {} });
    this.emit('peers');
  }

  send(p, msg) { this._ctl(p, msg); }
  move(p, buf) { try { if (p.udp && p.udp.isOpen() && p.udp.bufferedAmount() < UDP_BACKLOG) p.udp.sendMessageBinary(buf); } catch {} }
  kick(p) { this._ctl(p, { t: 'kicked' }); setTimeout(() => this._drop(p), 300); }
  broadcast(msg) { for (const p of this.peers.values()) this._ctl(p, msg); }

  close() {
    clearInterval(this.pinger);
    clearInterval(this.watcher);
    this.broadcast({ t: 'bye' });
    this.signal && this.signal.close();
    this.relay && this.relay.stop();
    this.removeAllListeners();
    const peers = [...this.peers.values()];
    return new Promise(r => setTimeout(() => { peers.forEach(p => this._drop(p)); r(); }, 200));
  }
}

class Guest extends EventEmitter {
  constructor() {
    super();
    this.closed = false;
    this.ping = null;
    this.ends = new Set();
  }

  async open(code) {
    this.keys = await derive(code);
    this.id = crypto.randomBytes(12).toString('hex');
    this.signal = new Signal(this.keys, 'g/' + this.id);
    await this.signal.whenReady();
  }

  // Sends a request until an answer arrives.
  _ask(msg, want, ms) {
    return new Promise((resolve, reject) => {
      const send = () => this.signal.send('h', { ...msg, from: this.id, v: VERSION });
      const done = (f, v) => { clearInterval(rep); clearTimeout(t); this.signal.off('message', on); f(v); };
      const on = m => {
        if (!m) return;
        if (m.t === want) done(resolve, m);
        else if (m.t === 'no') done(reject, new Error(m.why));
      };
      const rep = setInterval(send, 2500);
      const t = setTimeout(() => done(reject, new Error('closed')), ms);
      this.signal.on('message', on);
      send();
    });
  }

  async lookup() { return (await this._ask({ t: 'info' }, 'info', 10000)).info; }

  // Connects straight to the host. After this, this.port serves the host's mod files.
  async connect() {
    try {
      if (process.env.CONVOY_FORCE_RELAY) throw new Error('blocked'); // used by tests
      await this._direct();
      log('connected directly');
    } catch (e) {
      if (this.closed || !['blocked', 'closed'].includes(e.message)) throw e;
      log('direct connection failed, asking for the backup route');
      this.emit('relay');
      try { this.pc && this.pc.close(); } catch {}
      const { host } = await this._ask({ t: 'relay' }, 'relay', 45000);
      const pc = this.pc = await dial(String(host), this.id, this.keys.key);
      this.relay = true;
      this._channels(pc);
      pc.onStateChange(s => settle(this, s, () => this._lost()));
      log('connected through the backup route');
    }
    this.isUp = true;
    this.pinger = setInterval(() => ask(this.udp), 2000);
    this.port = await this._files(this.pc);
    this.signal.close();
    return this.port;
  }

  _channels(pc) {
    const ctl = this.ctl = pc.createDataChannel('ctl');
    const udp = this.udp = pc.createDataChannel('udp', { unordered: true, maxRetransmits: 0 });
    udp.onMessage(b => {
      if (typeof b === 'string') return;
      b = Buffer.from(b);
      const ms = answer(udp, b);
      if (ms === null) this.onMove && this.onMove(b);
      else if (ms >= 0) { this.ping = ms; this.emit('ping', ms); }
    });
    ctl.onMessage(raw => {
      const m = parse(raw);
      if (!m) return;
      if (m.t === 'bye') { this.ended = true; this.emit('ended'); }
      else if (m.t === 'kicked') { this.ended = true; this.emit('kicked'); }
      else this.emit('msg', m);
    });
    return new Promise(r => ctl.onOpen(r));
  }

  async _direct() {
    const pc = this.pc = new ndc.PeerConnection('guest', { iceServers: STUN });
    const up = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('blocked')), 8000);
      pc.onStateChange(s => {
        if (s === 'connected') { clearTimeout(t); resolve(); }
        if (s === 'failed' || s === 'closed') { clearTimeout(t); reject(new Error('blocked')); }
        settle(this, s, () => this._lost());
      });
    });
    up.catch(() => {});
    const described = describe(pc);
    const talking = this._channels(pc);
    const { sdp } = await described;
    const a = await this._ask({ t: 'offer', sdp }, 'answer', 15000);
    pc.setRemoteDescription(a.sdp, 'answer');
    if (a.extra) try { pc.addRemoteCandidate(a.extra, '0'); } catch {}
    await up;
    await talking;
  }

  say(m) { try { if (this.ctl.isOpen()) this.ctl.sendMessage(JSON.stringify(m)); } catch {} }

  move(buf) { try { if (this.udp.isOpen() && this.udp.bufferedAmount() < UDP_BACKLOG) this.udp.sendMessageBinary(buf); } catch {} }

  _files(pc) {
    return new Promise((resolve, reject) => {
      this.server = net.createServer(sock => {
        const end = pipeTcp(sock, pc.createDataChannel('tcp'));
        this.ends.add(end);
        sock.once('close', () => this.ends.delete(end));
      });
      this.server.on('error', () => reject(new Error('port')));
      this.server.listen(0, '127.0.0.1', () => resolve(this.server.address().port));
    });
  }

  _lost() {
    if (this.closed || !this.isUp) return;
    this.isUp = false;
    this.emit('lost');
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.pinger);
    clearTimeout(this.grace);
    for (const end of this.ends) end();
    try { this.server && this.server.close(); } catch {}
    try { this.signal && this.signal.close(); } catch {}
    const pc = this.pc;
    setImmediate(() => { try { pc && pc.close(); } catch {} });
    this.removeAllListeners();
  }
}
module.exports = { Host, Guest };
