// The backup route, used only when two networks refuse to connect directly.
// The host opens a free Cloudflare quick tunnel to a small local server, and the friend connects to it.
// Both sides only dial out, so strict networks allow it. Everything is encrypted with the lobby's
// key first, so the tunnel cannot read it. It offers the same channels as the direct connection.
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { WebSocket, WebSocketServer } = require('ws');

const OPEN = 1, DATA = 2, TEXT = 3, CLOSE = 4;
const HOSTNAME = /^[a-z0-9-]+\.trycloudflare\.com$/;

function seal(key, buf) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
function open(key, buf) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

// One channel. Same methods as a WebRTC data channel, as far as tunnel.js uses them.
class Channel {
  constructor(wire, id, label) { Object.assign(this, { wire, id, label, on: {}, state: 'new', low: 0, early: [] }); }
  get ws() { return this.label === 'udp' ? this.wire.fast : this.wire.slow; }
  getLabel() { return this.label; }
  isOpen() { return this.state === 'open'; }
  bufferedAmount() { return this.ws ? this.ws.bufferedAmount : 0; }
  setBufferedAmountLowThreshold(n) { this.low = n; }
  onBufferedAmountLow(f) { this.on.low = f; }
  onOpen(f) { this.on.open = f; if (this.isOpen()) setImmediate(f); }
  onMessage(f) { this.on.message = f; for (const m of this.early.splice(0)) f(m); }
  onClosed(f) { this.on.closed = f; }
  onError() {}
  sendMessage(s) { this._send(TEXT, Buffer.from(s)); }
  sendMessageBinary(b) { this._send(DATA, b); }
  _send(type, b) {
    if (!this.isOpen()) throw new Error('closed');
    this.wire.frame(this.ws, type, this.id, b, () => { if (this.on.low && this.isOpen() && this.bufferedAmount() <= this.low) this.on.low(); });
  }
  _get(m) { this.on.message ? this.on.message(m) : this.early.push(m); }
  _end() { if (this.state === 'closed') return; this.state = 'closed'; this.wire.channels.delete(this.id); this.on.closed && this.on.closed(); }
  close() { if (this.state !== 'closed') { this.wire.frame(this.ws, CLOSE, this.id, Buffer.alloc(0)); this._end(); } }
}

// Stands in for a PeerConnection. Movement gets its own socket so a mod download cannot hold it up.
class Wire {
  constructor(key, odd) {
    this.key = key; this.channels = new Map(); this.next = odd ? 1 : 2; this.on = {}; this.relay = true;
  }
  attach(kind, ws) {
    this[kind] = ws;
    ws.binaryType = 'nodebuffer';
    ws.on('message', b => this._frame(b));
    ws.on('close', () => this._down());
    ws.on('error', () => this._down());
    this.beat ??= setInterval(() => { for (const w of [this.fast, this.slow]) if (w && w.readyState === 1) w.ping(); }, 20000);
    if (this.fast && this.slow) this._state('connected');
  }
  _state(s) { if (this.state !== s) { this.state = s; this.on.state && this.on.state(s); } }
  _down() {
    if (this.state === 'closed') return;
    clearInterval(this.beat);
    this._state('closed');
    for (const c of [...this.channels.values()]) c._end();
    for (const w of [this.fast, this.slow]) try { w && w.terminate(); } catch {}
  }
  onStateChange(f) { this.on.state = f; }
  onDataChannel(f) { this.on.channel = f; }
  createDataChannel(label) {
    const c = new Channel(this, this.next, label);
    this.next += 2;
    this.channels.set(c.id, c);
    c.state = 'open';
    this.frame(c.ws, OPEN, c.id, Buffer.from(label));
    setImmediate(() => c.on.open && c.isOpen() && c.on.open());
    return c;
  }
  frame(ws, type, id, body, done) {
    if (!ws || ws.readyState !== 1) return;
    const h = Buffer.alloc(5);
    h[0] = type; h.writeUInt32LE(id, 1);
    ws.send(seal(this.key, Buffer.concat([h, body])), done && (() => done()));
  }
  _frame(raw) {
    let b;
    try { b = open(this.key, raw); } catch { return this._down(); }
    const id = b.readUInt32LE(1), body = b.subarray(5);
    if (b[0] === OPEN) {
      if (this.channels.has(id) || this.channels.size > 64) return;
      const c = new Channel(this, id, body.toString());
      c.state = 'open';
      this.channels.set(id, c);
      return this.on.channel && this.on.channel(c);
    }
    const c = this.channels.get(id);
    if (!c) return;
    if (b[0] === DATA) c._get(Buffer.from(body));
    else if (b[0] === TEXT) c._get(body.toString());
    else if (b[0] === CLOSE) c._end();
  }
  close() { this._down(); }
}

const program = () => {
  const inApp = process.resourcesPath && path.join(process.resourcesPath, 'cloudflared.exe');
  if (inApp && require('fs').existsSync(inApp)) return inApp;
  return path.join(__dirname, '..', 'node_modules', 'cloudflared', 'bin', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
};

// The host's end. Started the first time a friend needs it.
class RelayHost {
  constructor(key, onWire) { this.key = key; this.onWire = onWire; this.waiting = new Map(); }
  // Lets one friend in, and returns the address to use.
  async invite(id) {
    this.url ??= this._start().catch(e => { this.url = null; this.stop(); throw e; });
    const url = await this.url;
    this.waiting.set(id, { wire: new Wire(this.key, false), at: Date.now() });
    return url;
  }
  async _start() {
    this.http = http.createServer((_q, r) => { r.writeHead(404); r.end(); });
    this.wss = new WebSocketServer({ server: this.http, maxPayload: 1 << 20, perMessageDeflate: false });
    this.wss.on('connection', (ws, q) => {
      ws.on('error', () => {});
      const m = /^\/([a-f0-9]{24})\/(fast|slow)$/.exec(q.url), w = m && this.waiting.get(m[1]);
      if (!w || w.wire[m[2]]) return ws.close();
      ws._socket && ws._socket.setNoDelay(true);
      w.wire.attach(m[2], ws);
      if (w.wire.fast && w.wire.slow) { this.waiting.delete(m[1]); this.onWire(m[1], w.wire); }
    });
    await new Promise((r, j) => { this.http.once('error', j); this.http.listen(0, '127.0.0.1', r); });
    const port = this.http.address().port;
    // The empty config keeps any Cloudflare setup already on this PC out of it.
    const p = this.proc = spawn(program(), ['tunnel', '--no-autoupdate', '--config', process.platform === 'win32' ? 'NUL' : '/dev/null', '--url', `http://127.0.0.1:${port}`], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    return new Promise((res, rej) => {
      let text = '', url;
      const t = setTimeout(() => rej(new Error('relay')), 30000);
      p.on('error', () => { clearTimeout(t); rej(new Error('relay')); });
      p.on('exit', () => { clearTimeout(t); rej(new Error('relay')); this.url = null; });
      p.stderr.on('data', d => {
        if (this.done) return;
        text += d;
        url ??= /https:\/\/([a-z0-9-]+\.trycloudflare\.com)/.exec(text.replace(/api\.trycloudflare\.com/g, ''))?.[1];
        if (url && /Registered tunnel connection/.test(text)) { this.done = true; clearTimeout(t); res(url); }
      });
    });
  }
  stop() {
    this.done = false;
    try { this.proc && this.proc.kill(); } catch {}
    try { this.wss && this.wss.clients.forEach(c => c.terminate()); this.http && this.http.close(); } catch {}
    this.proc = this.http = this.wss = null; this.url = null;
  }
}

// A brand-new address can take a moment to exist, and asking the normal way too early makes
// Windows remember "no such address". So ask Cloudflare's own name service directly.
async function resolve(host) {
  for (let i = 0; i < 20; i++) {
    try {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${host}&type=A`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(4000) });
      const a = (await r.json()).Answer?.find(x => x.type === 1)?.data;
      if (a) return a;
    } catch {}
    await new Promise(r => setTimeout(r, 1000));
  }
  return null;
}
async function dial(host, id, key) {
  if (!HOSTNAME.test(host)) throw new Error('blocked');
  const ip = await resolve(host);
  const lookup = ip && ((_h, o, cb) => (o.all ? cb(null, [{ address: ip, family: 4 }]) : cb(null, ip, 4)));
  const wire = new Wire(key, true);
  const one = kind => new Promise((res, rej) => {
    const ws = new WebSocket(`wss://${host}/${id}/${kind}`, { lookup: lookup || undefined, perMessageDeflate: false, handshakeTimeout: 8000, maxPayload: 1 << 20 });
    ws.once('open', () => { ws._socket.setNoDelay(true); res(ws); });
    ws.once('error', rej);
  });
  for (let i = 0; ; i++) {
    try {
      const got = [await one('slow'), await one('fast')];
      wire.attach('slow', got[0]); wire.attach('fast', got[1]);
      return wire;
    } catch (e) { if (i > 4) throw new Error('blocked'); await new Promise(r => setTimeout(r, 1500)); }
  }
}
module.exports = { RelayHost, Wire, dial };
