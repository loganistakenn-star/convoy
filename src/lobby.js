// Who is in the lobby and what they are driving. The host's copy is the real one.
const fs = require('fs');
const http = require('http');
const { EventEmitter } = require('events');
const { MOVE_SIZE } = require('./link');
const { Modes, LIST } = require('./modes');

const num = (v, lim = 1e6) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < lim;
const pose = p => Array.isArray(p) && p.length === 9 && p.every(v => num(v, 1e5));

// Which car numbers a player may use: their own cars, 4 trailers, themselves on foot, and traffic for the host.
const EXTRA = 20, WALK = 60, TRAFFIC = 100;
const slotOk = (s, maxCars, traffic) => Number.isInteger(s) && s >= 0 && (s < maxCars || (s >= EXTRA && s < EXTRA + 4) || s === WALK || (s >= TRAFFIC && s < TRAFFIC + traffic));
const small = (o, test) => { const e = Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}); return e.length <= 200 && e.every(([k, v]) => k.length < 100 && test(v)) ? Object.fromEntries(e) : null; };
const ENV = ['time', 'windSpeed', 'cloudCover', 'fogDensity', 'fogAtmosphereHeight', 'numOfDrops', 'gravity', 'temperatureC'];
const say = (t, n) => String(t ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, n);

// Checks a message that came from another player. Returns a clean copy, or null.
function check(m, maxCars, traffic = 0) {
  if (!m) return null;
  if (m.t === 'chat') { const text = say(m.text, 200); return text ? { t: 'chat', text } : null; }
  if (m.t === 'env') {
    const env = { play: m.env?.play === true };
    for (const k of ENV) if (num(m.env?.[k])) env[k] = m.env[k];
    return { t: 'env', env };
  }
  if (!slotOk(m.slot, maxCars, traffic)) return null;
  const o = { t: m.t, slot: m.slot };
  if (m.t === 'gone' || m.t === 'drive') return o;
  if (m.t === 'parts') { const d = small(m.d, v => typeof v === 'string' && /^\w{1,30}$/.test(v)), h = small(m.h, v => num(v, 1e4)); return d && h ? { ...o, d, h } : null; }
  if (m.t === 'couple') {
    if (m.on !== true) return { ...o, on: false };
    return Number.isInteger(m.pid2) && Number.isInteger(m.slot2) && /^[\w .-]{0,60}$/.test(m.tag) ? { ...o, on: true, pid2: m.pid2, slot2: m.slot2, tag: m.tag } : null;
  }
  if (m.t === 'hit') return Array.isArray(m.dv) && m.dv.length === 3 && m.dv.every(v => num(v, 60)) && Number.isInteger(m.pid2) && Number.isInteger(m.slot2) ? { ...o, pid2: m.pid2, slot2: m.slot2, dv: m.dv } : null;
  if (m.t === 'reset') return pose(m.pose) ? { ...o, pose: m.pose } : null;
  if (m.t === 'paint') return Array.isArray(m.paints) && JSON.stringify(m.paints).length < 5000 ? { ...o, paints: m.paints } : null;
  if (m.t === 'damage') {
    // An empty list arrives from the game as {}.
    const b = Array.isArray(m.b) ? m.b : [], l = Array.isArray(m.l) ? m.l : [];
    if (b.length > 60000 || l.length > 120000 || !b.every(v => Number.isInteger(v)) || !l.every(v => num(v))) return null;
    return { ...o, b, l };
  }
  if (m.t === 'car') {
    const s = m.spec;
    if (!s || typeof s.model !== 'string' || !/^[\w.-]{1,80}$/.test(s.model) || !pose(s.pose) || typeof s.config !== 'object') return null;
    if (JSON.stringify(s).length > 400000) return null;
    return { ...o, spec: { model: s.model, pose: s.pose, plate: String(s.plate ?? '').slice(0, 20), config: s.config } };
  }
  return null;
}

// The cars everyone is driving, so late joiners see them, damage included.
class World {
  constructor() { this.cars = new Map(); this.env = null; }
  // Notes where a car is, from its movement data.
  moved(pid, b) {
    const c = this.cars.get(pid + ':' + b[2]);
    if (!c) return null;
    const f = o => { const v = b.readFloatLE(o); return Number.isFinite(v) ? v : 0; };
    c.pos = [f(16), f(20), f(24)]; c.vel = [f(52), f(56), f(60)];
    return c;
  }
  apply(pid, m) {
    if (m.t === 'env') { if (pid !== 0) return false; this.env = m.env; return true; }
    const k = pid + ':' + m.slot, c = this.cars.get(k);
    if (m.t === 'car') this.cars.set(k, { pid, slot: m.slot, spec: m.spec, b: new Set(), l: new Map(), parts: null, hitch: null, pos: m.spec.pose.slice(0, 3), vel: [0, 0, 0] });
    else if (!c) return false;
    else if (m.t === 'gone') this.cars.delete(k);
    else if (m.t === 'reset') { c.b.clear(); c.l.clear(); c.spec.pose = m.pose; }
    else if (m.t === 'parts') { c.parts ??= { d: {}, h: {} }; Object.assign(c.parts.d, m.d); Object.assign(c.parts.h, m.h); }
    else if (m.t === 'couple') c.hitch = m.on ? m : null;
    else if (m.t === 'paint') c.spec.config.paints = m.paints;
    else if (m.t === 'damage') { for (const v of m.b) c.b.add(v); for (let i = 0; i + 1 < m.l.length; i += 2) c.l.set(m.l[i], m.l[i + 1]); }
    return true;
  }
  remove(pid) { for (const [k, c] of this.cars) if (c.pid === pid) this.cars.delete(k); }
  // Everything needed to rebuild the lobby, as messages.
  replay(except) {
    const out = this.env ? [{ t: 'env', env: this.env }] : [], late = [];
    for (const c of this.cars.values()) {
      if (c.pid === except) continue;
      out.push({ t: 'car', pid: c.pid, slot: c.slot, spec: c.spec });
      if (c.b.size || c.l.size) out.push({ t: 'damage', pid: c.pid, slot: c.slot, b: [...c.b], l: [...c.l].flat() });
      if (c.parts) out.push({ t: 'parts', pid: c.pid, slot: c.slot, ...c.parts });
      if (c.hitch) late.push({ ...c.hitch, pid: c.pid });
    }
    return [...out, ...late];
  }
  count(pid) { let n = 0; for (const c of this.cars.values()) if (c.pid === pid && c.slot < EXTRA) n++; return n; }
  places(except) { const at = {}; for (const [k, c] of this.cars) if (c.pid !== except && c.pos) at[k] = c.pos.map(v => Math.round(v * 10) / 10); return at; }
}

class HostLobby extends EventEmitter {
  constructor({ link, name, settings }) {
    super();
    Object.assign(this, { link, settings });
    this.world = new World();
    this.gen = 1;
    this.players = new Map([[0, { pid: 0, name, peer: null, ready: false }]]);
    this.offMsg = m => this._mine(m);
    this.offUp = () => this._startGame();
    this.offDown = () => { this.players.get(0).ready = false; this._clearCars(0); this.emit('change'); };
    link.on('msg', this.offMsg); link.on('up', this.offUp); link.on('down', this.offDown);
    link.onMove = b => { b[1] = 0; const c = this.world.moved(0, b); if (c) this._spread(b, c, null); };
    this.modes = new Modes({
      cars: () => [...this.players.values()].filter(p => p.ready).map(p => { const c = this._carOf(p); return c && { pid: p.pid, name: p.name, pos: c.pos, vel: c.vel }; }).filter(Boolean),
      tell: (pid, m) => { const p = this.players.get(pid); if (p) p.peer ? this.host.send(p.peer, m) : this.link.send(m); },
      all: m => this._all(m), say: text => this._all({ t: 'say', text }),
    });
    this.outbox = new Map(); // movement waiting to leave, per friend
  }

  // A tiny file server for the lobby's mods, reachable only through the tunnel.
  async serveFiles() {
    this.files = http.createServer((q, r) => {
      const m = this.settings.mods[Number(q.url.slice(1))];
      if (q.method !== 'GET' || !/^\/\d{1,3}$/.test(q.url) || !m) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Length': m.size, 'Content-Type': 'application/zip' });
      fs.createReadStream(m.file).on('error', () => r.destroy()).pipe(r);
    });
    await new Promise(r => this.files.listen(0, '127.0.0.1', r));
    return this.files.address().port;
  }

  attach(host) {
    this.host = host;
    host.on('msg', (p, m) => this._from(p, m));
    host.on('gone', p => { if (p.pid !== undefined) this._left(p.pid); });
    host.on('peers', () => this.emit('change'));
    host.onMove = (p, b) => {
      if (p.pid === undefined || b.length !== MOVE_SIZE || b[0] !== 1) return;
      b[1] = p.pid; // nobody can move someone else's car
      const c = this.world.moved(p.pid, b);
      if (!c) return;
      this._spread(b, c, p);
      this.link.move(b);
    };
    this.farTimer = setInterval(() => this._all({ t: 'far', at: this.world.places() }), 1000);
    this.lagTimer = setInterval(() => this._lag(), 3000);
  }

  // The car a player is driving right now.
  _carOf(p) {
    const c = this.world.cars.get(p.pid + ':' + p.drive);
    if (c && c.slot < EXTRA) return c;
    return [...this.world.cars.values()].filter(c => c.pid === p.pid && c.slot < EXTRA).sort((a, b) => a.slot - b.slot)[0];
  }
  // Nearby cars are sent often and faraway ones rarely, so big lobbies do not fill the host's upload.
  _spread(buf, car, except) {
    if (!this.host) return;
    const now = performance.now(), n = this.world.cars.size;
    const near = Math.max(16, n * 2); // ms between updates of a close car: 60 a second up to 8 cars
    for (const p of this.host.peers.values()) {
      if (p === except || p.pid === undefined) continue;
      const me = this.players.get(p.pid), mine = me && this._carOf(me);
      const d = mine && mine.pos ? Math.hypot(mine.pos[0] - car.pos[0], mine.pos[1] - car.pos[1]) : 0;
      const every = Math.max(p.relay ? 33 : 0, d < 150 ? near : d < 400 ? near * 3 : d < 700 ? near * 8 : 1000);
      const k = car.pid + ':' + car.slot, sent = (p.sent ??= new Map());
      if (now - (sent.get(k) || 0) < every - 6) continue;
      sent.set(k, now);
      let box = this.outbox.get(p);
      if (!box) this.outbox.set(p, box = []);
      box.push(Buffer.from(buf));
      if (n <= 4 || box.length === 12) this._flush(p); // 12 fit in one internet packet
      else this.flushTimer ??= setTimeout(() => { this.flushTimer = null; for (const q of [...this.outbox.keys()]) this._flush(q); }, 4);
    }
  }
  _flush(p) { const box = this.outbox.get(p); this.outbox.delete(p); if (box) this.host.move(p, box.length > 1 ? Buffer.concat(box) : box[0]); }
  _all(m, except) {
    if (m.t === 'chat' || m.t === 'say') this.emit('said', { name: m.t === 'chat' ? this.players.get(m.pid)?.name : '', pid: m.pid, text: m.text });
    for (const p of this.players.values()) if (p.pid !== except) p.peer ? this.host.send(p.peer, m) : this.link.send(m);
  }
  _names() {
    const list = [...this.players.values()].map(p => ({ pid: p.pid, name: p.name }));
    this._all({ t: 'names', list });
  }

  _from(peer, m) {
    if (m.t === 'join' && peer.pid === undefined) {
      if (this.players.size >= this.settings.maxPlayers) { this.host.send(peer, { t: 'full' }); return setTimeout(() => this.host._drop(peer), 300); }
      let pid = 1;
      while (this.players.has(pid)) pid++;
      peer.pid = pid;
      let name = String(m.name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 24) || 'Friend';
      const taken = new Set([...this.players.values()].map(p => p.name));
      for (let n = 2, base = name; taken.has(name); n++) name = `${base} ${n}`;
      this.players.set(pid, { pid, name, peer, ready: false });
      this._welcome(this.players.get(pid));
      this._names();
      this._all({ t: 'say', text: `${name} is joining` }, pid);
      return this.emit('change');
    }
    const p = this.players.get(peer.pid);
    if (p && m.g === this.gen) this._act(p, m);
  }
  _mine(m) { if (m.g === this.gen) this._act(this.players.get(0), m); }

  _act(p, m) {
    if (m.t === 'ready' || m.t === 'away') {
      p.ready = m.t === 'ready';
      if (!p.ready) this._clearCars(p.pid);
      return this.emit('change');
    }
    if (p.pid === 0 && m.t === 'route') return this._route(m);
    if (p.pid === 0 && m.t === 'do') return this._do(m);
    const c = check(m, this.settings.maxCars, p.pid === 0 ? this.settings.traffic || 0 : 0);
    if (!c) return;
    if (c.t === 'chat') {
      const now = Date.now();
      p.said = (p.said || []).filter(t => now - t < 8000);
      if (p.said.length >= 5) return;
      p.said.push(now);
      return this._all({ t: 'chat', pid: p.pid, text: c.text });
    }
    if (c.t === 'drive') { p.drive = c.slot; return this._all({ t: 'drive', pid: p.pid, slot: c.slot }, p.pid); }
    if (c.t === 'hit') {
      const to = this.players.get(c.pid2);
      if (!to || to === p || !this.world.cars.has(p.pid + ':' + c.slot)) return;
      const out = { t: 'hit', slot: c.slot2, pid: p.pid, by: c.slot, dv: c.dv };
      return to.peer ? this.host.send(to.peer, out) : this.link.send(out);
    }
    if (!this.world.apply(p.pid, c)) return;
    if (c.t === 'reset') this.modes.reset(p.pid);
    this._all({ ...c, pid: p.pid }, p.pid);
    if (c.t === 'car' || c.t === 'gone') this.emit('change');
  }
  chat(text) { this._act(this.players.get(0), { t: 'chat', text }); }
  // Things the host picks in the in-game menu.
  _do(m) {
    const fail = e => { this.link.send({ t: 'say', text: e.message }); this.emit('said', { name: '', text: e.message }); };
    try {
      if (m.what === 'stop') this.modes.stop();
      else if (m.what === 'kick') this.kick(Number(m.pid));
      else if (m.what === 'map') this.emit('wantMap', String(m.map));
      else if (m.what === 'race') { this.wantRace = true; this.link.send({ t: 'route', km: Math.min(12, Math.max(1, Number(m.km) || 3)) }); }
      else if (m.what === 'game') this.modes.start(String(m.id));
    } catch (e) { fail(e); }
  }
  _route(m) {
    if (!this.wantRace) return;
    this.wantRace = false;
    const ok = a => Array.isArray(a) && a.every(p => Array.isArray(p) && p.every(v => num(v, 1e5)));
    try { this.modes.start('race', { points: ok(m.points) ? m.points : [], grid: ok(m.grid) ? m.grid : [] }); } catch (e) { this.link.send({ t: 'say', text: e.message }); }
  }
  _clearCars(pid) {
    for (const c of [...this.world.cars.values()]) if (c.pid === pid) { this.world.apply(pid, { t: 'gone', slot: c.slot }); this._all({ t: 'gone', pid, slot: c.slot }, pid); }
  }
  _left(pid) {
    const p = this.players.get(pid);
    if (!p) return;
    this.players.delete(pid);
    this.world.remove(pid);
    this.modes.left(pid);
    this._names();
    this._all({ t: 'left', pid });
    this._all({ t: 'say', text: `${p.name} left` });
    this.emit('change');
  }

  _session() { const s = this.settings; return { t: 'session', gen: this.gen, map: s.map, maxCars: s.maxCars, traffic: s.traffic || 0, info: this.info() }; }
  _welcome(p) {
    this.host.send(p.peer, { ...this._session(), pid: p.pid });
    for (const m of this.world.replay(p.pid)) this.host.send(p.peer, m);
    for (const q of this.players.values()) if (q !== p && q.drive !== undefined) this.host.send(p.peer, { t: 'drive', pid: q.pid, slot: q.drive });
  }
  _startGame() {
    this.players.get(0).ready = false;
    this._clearCars(0);
    this.link.send({ ...this._session(), info: undefined, pid: 0, udp: this.link.udpPort, mods: this.settings.mods.map(m => m.id) });
    this.link.send({ t: 'menu', host: true, games: LIST, maps: (this.settings.maps || []).map(m => ({ map: m.path, title: m.title })), map: this.settings.map });
    this._names();
    for (const m of this.world.replay(0)) this.link.send(m);
    for (const p of this.players.values()) if (p.pid && p.drive !== undefined) this.link.send({ t: 'drive', pid: p.pid, slot: p.drive });
  }
  start() { if (this.link.up) this._startGame(); }

  // Everyone moves to the new map by themselves.
  change(settings) {
    this.modes.stop();
    this.settings = settings;
    this.gen++;
    this.world = new World();
    for (const p of this.players.values()) { p.ready = false; if (p.peer) this._welcome(p); }
    this.start();
    this._names();
    this.emit('change');
  }

  _lag() {
    const half = p => p.peer ? (p.peer.ping || 0) / 2 : 0;
    for (const to of this.players.values()) for (const from of this.players.values()) if (to !== from) {
      const m = { t: 'lag', pid: from.pid, ms: half(to) + half(from) };
      to.peer ? this.host.send(to.peer, m) : this.link.send(m);
    }
  }
  kick(pid) { const p = this.players.get(pid); if (p && p.peer) this.host.kick(p.peer); }
  info() {
    const s = this.settings;
    return { name: s.name, by: this.players.get(0).name, map: s.map, mapTitle: s.mapTitle, max: s.maxPlayers, players: this.players.size,
      mods: s.mods.map((m, n) => ({ n, name: m.name, file: m.fileName, size: m.size, map: !!s.mapMod && m.file === s.mapMod })) };
  }
  list() { return [...this.players.values()].map(p => ({ pid: p.pid, name: p.name, ready: p.ready, cars: this.world.count(p.pid), ping: p.peer ? p.peer.ping : null, relay: !!p.peer?.relay })); }

  close() {
    clearInterval(this.lagTimer);
    clearInterval(this.farTimer);
    clearTimeout(this.flushTimer);
    this.modes.stop();
    this.link.off('msg', this.offMsg); this.link.off('up', this.offUp); this.link.off('down', this.offDown);
    this.link.onMove = null;
    this.link.send({ t: 'finish' });
    if (this.files) { this.files.close(); this.files.closeAllConnections(); }
    this.removeAllListeners();
  }
}

// A friend's side: passes messages between their game and the host, and remembers the lobby
// so the game can be started, closed or restarted at any time.
class GuestLobby extends EventEmitter {
  constructor({ link, guest, name }) {
    super();
    Object.assign(this, { link, guest });
    this.session = null;
    this.names = [];
    this.world = new World();
    this.ready = false;
    this.modIds = null; // set once the lobby's mods are in place
    guest.on('msg', m => this._fromHost(m));
    guest.onMove = b => {
      if (!b.length || b.length % MOVE_SIZE || b.length > MOVE_SIZE * 12) return;
      for (let i = 0; i < b.length; i += MOVE_SIZE) { const one = b.subarray(i, i + MOVE_SIZE); if (one[0] === 1) link.move(one); }
    };
    let last = new Map();
    link.onMove = b => {
      if (guest.relay) { const now = performance.now(); if (now - (last.get(b[2]) || 0) < 28) return; last.set(b[2], now); } // the backup route gets half as many updates
      guest.move(b);
    };
    this.offMsg = m => {
      if (!this.session || m.g !== this.session.gen) return;
      if (m.t === 'ready' || m.t === 'away') { this.ready = m.t === 'ready'; this.emit('change'); }
      if (m.t === 'nomap') this.emit('nomap');
      guest.say(m);
    };
    this.offUp = () => this._startGame();
    this.offDown = () => { this.ready = false; if (this.session) guest.say({ t: 'away', g: this.session.gen }); this.emit('change'); };
    link.on('msg', this.offMsg); link.on('up', this.offUp); link.on('down', this.offDown);
    guest.say({ t: 'join', name });
  }
  _fromHost(m) {
    if (m.t === 'session') {
      this.session = m; this.world = new World(); this.ready = false; this.modIds = null; this.driving = new Map(); this.playing = '';
      return this.emit('session', m); // the app fetches mods, then calls begin()
    }
    if (m.t === 'full') return this.emit('full');
    if (!this.session) return;
    if (m.t === 'names') { this.names = Array.isArray(m.list) ? m.list.slice(0, 64) : []; this.emit('change'); }
    else if (['car', 'gone', 'reset', 'damage', 'paint', 'parts', 'couple', 'env'].includes(m.t)) {
      const c = check(m, this.session.maxCars, m.pid === 0 ? Math.min(20, Number(this.session.traffic) || 0) : 0);
      if (m.t === 'env') m.pid = 0;
      if (!c || !Number.isInteger(m.pid) || m.pid === this.session.pid || !this.world.apply(m.pid, c)) return;
      m = { ...c, pid: m.pid };
    } else if (m.t === 'left') this.world.remove(m.pid);
    else if (m.t === 'drive') { if (!Number.isInteger(m.pid) || !Number.isInteger(m.slot)) return; (this.driving ??= new Map()).set(m.pid, m.slot); }
    else if (m.t === 'lag') { if (!num(m.ms, 5000)) return; }
    else if (m.t === 'say') m = { t: 'say', text: say(m.text, 200) };
    else if (m.t === 'chat') { const c = check(m, 1); if (!c) return; m = { ...c, pid: Number(m.pid) }; }
    else if (m.t === 'hit') { if (!Array.isArray(m.dv) || m.dv.length !== 3 || !m.dv.every(v => num(v, 60))) return; }
    else if (m.t === 'far') { const at = m.at && typeof m.at === 'object' ? m.at : {}; for (const k in at) if (k.startsWith(this.session.pid + ':') || !Array.isArray(at[k]) || at[k].length !== 3 || !at[k].every(v => num(v))) delete at[k]; m = { t: 'far', at }; }
    else if (m.t === 'grid') { if (!Array.isArray(m.pose) || m.pose.length !== 5 || !m.pose.every(v => num(v, 1e5))) return; }
    else if (m.t === 'mode') { if (JSON.stringify(m).length > 60000) return; }
    else return;
    if (m.t === 'chat' || m.t === 'say') this.emit('said', { name: m.t === 'chat' ? this.names.find(p => p.pid === m.pid)?.name || 'Friend' : '', pid: m.pid, text: m.text });
    if (m.t === 'mode') { const on = m.phase ? String(m.title || '').slice(0, 40) : ''; if (on !== this.playing) { this.playing = on; this.emit('change'); } }
    if (this.modIds) this.link.send(m);
  }
  chat(text) { if (this.session) this.guest.say({ t: 'chat', text, g: this.session.gen }); }
  begin(modIds) { this.modIds = modIds; if (this.link.up) this._startGame(); }
  _startGame() {
    if (!this.modIds || !this.session) return;
    const s = this.session;
    this.ready = false;
    this.link.send({ t: 'session', gen: s.gen, pid: s.pid, map: s.map, maxCars: s.maxCars, traffic: 0, udp: this.link.udpPort, mods: this.modIds });
    this.link.send({ t: 'menu', host: false });
    this.link.send({ t: 'names', list: this.names });
    for (const m of this.world.replay(s.pid)) this.link.send(m);
    for (const [pid, slot] of this.driving || []) this.link.send({ t: 'drive', pid, slot });
  }
  close() {
    this.link.off('msg', this.offMsg); this.link.off('up', this.offUp); this.link.off('down', this.offDown);
    this.link.onMove = null;
    this.link.send({ t: 'finish' });
    this.removeAllListeners();
  }
}
module.exports = { HostLobby, GuestLobby, World, check };
