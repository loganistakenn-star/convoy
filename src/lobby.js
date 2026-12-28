// Who is in the lobby and what they are driving. The host's copy is the real one.
const fs = require('fs');
const http = require('http');
const { EventEmitter } = require('events');
const { MOVE_SIZE } = require('./link');
const { Chase, clean } = require('./chase');

const num = (v, lim = 1e6) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < lim;
const pose = p => Array.isArray(p) && p.length === 9 && p.every(v => num(v, 1e5));

// Which car numbers a player may use: their own cars, 4 trailers, themselves on foot, and traffic for the host.
const SOCIAL = ['mark', 'ask', 'answer', 'ride'];
const PACK = 17; // how many cars' movement fits in one internet packet
const EXTRA = 20, WALK = 60, TRAFFIC = 100;
const slotOk = (s, maxCars, traffic) => Number.isInteger(s) && s >= 0 && (s < maxCars || (s >= EXTRA && s < EXTRA + 4) || s === WALK || (s >= TRAFFIC && s < TRAFFIC + traffic));
const small = (o, test) => { const e = Object.entries(o && typeof o === 'object' && !Array.isArray(o) ? o : {}); return e.length <= 200 && e.every(([k, v]) => k.length < 100 && test(v)) ? Object.fromEntries(e) : null; };
const ENV = ['time', 'windSpeed', 'cloudCover', 'fogDensity', 'fogAtmosphereHeight', 'numOfDrops', 'gravity', 'temperatureC', 'rain', 'live', 'grey', 'mist', 'wet', 'flood'];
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
  // Things players do together: mark a place, ask each other something, sit in a friend's car.
  const spot = p => Array.isArray(p) && p.length === 3 && p.every(v => num(v, 1e5)), who = n => Number.isInteger(n) && n >= 0 && n < 256;
  if (m.t === 'mark') return m.pos === undefined ? { t: 'mark' } : spot(m.pos) ? { t: 'mark', pos: m.pos } : null;
  if (m.t === 'ask') {
    if (m.what === 'swap') return who(m.to) ? { t: 'ask', what: 'swap', to: m.to } : null;
    if (m.what === 'here') return pose(m.pose) ? { t: 'ask', what: 'here', pose: m.pose } : null;
    if (m.what === 'replay') return num(m.ago, 120) && m.ago >= 0 && who(m.of) && slotOk(m.slot, maxCars, traffic) ? { t: 'ask', what: 'replay', ago: m.ago, of: m.of, slot: m.slot } : null;
    return null;
  }
  if (m.t === 'answer') return ['swap', 'here', 'replay'].includes(m.what) && who(m.to) ? { t: 'answer', what: m.what, to: m.to, yes: m.yes === true } : null;
  if (m.t === 'ride') {
    if (m.pid2 === undefined) return { t: 'ride' };
    return who(m.pid2) && slotOk(m.slot2, maxCars, traffic) && (m.seat === undefined || /^\w{1,12}$/.test(m.seat)) ? { t: 'ride', pid2: m.pid2, slot2: m.slot2, seat: m.seat } : null;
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
    c.pos = [f(16), f(20), f(24)];
    return c;
  }
  apply(pid, m) {
    if (m.t === 'env') { if (pid !== 0) return false; this.env = m.env; return true; }
    const k = pid + ':' + m.slot, c = this.cars.get(k);
    if (m.t === 'car') this.cars.set(k, { pid, slot: m.slot, spec: m.spec, b: new Set(), l: new Map(), parts: null, hitch: null, pos: m.spec.pose.slice(0, 3) });
    else if (!c) return false;
    else if (m.t === 'gone') this.cars.delete(k);
    else if (m.t === 'reset') { c.b.clear(); c.l.clear(); c.spec.pose = m.pose; }
    else if (m.t === 'parts') { c.parts ??= { d: {}, h: {} }; Object.assign(c.parts.d, m.d); Object.assign(c.parts.h, m.h); }
    else if (m.t === 'couple') c.hitch = m.on ? m : null;
    else if (m.t === 'paint') c.spec.config.paints = m.paints;
    else if (m.t === 'damage') { for (const v of m.b) c.b.add(v); for (let i = 0; i + 1 < m.l.length; i += 2) c.l.set(m.l[i], m.l[i + 1]); }
    return true;
  }
  // Two players trade cars. Nothing is made or removed: each car only gets the other owner.
  // given: the car this player gave away, which their own list does not have.
  swap(a, b, me, given) {
    const ka = a.join(':'), kb = b.join(':'), ca = this.cars.get(ka) || (a[0] === me ? given : null), cb = this.cars.get(kb) || (b[0] === me ? given : null);
    this.cars.delete(ka); this.cars.delete(kb);
    const put = (c, [pid, slot]) => { if (c && pid !== me) this.cars.set(pid + ':' + slot, { ...c, pid, slot, hitch: null }); };
    put(ca, b); put(cb, a);
  }
  static pack(c) { return { spec: c.spec, b: [...c.b], l: [...c.l].flat(), parts: c.parts }; }
  static unpack(o) {
    const c = check({ t: 'car', slot: 0, spec: o?.spec }, 1), d = check({ t: 'damage', slot: 0, b: o?.b, l: o?.l }, 1), p = o?.parts && check({ t: 'parts', slot: 0, ...o.parts }, 1);
    if (!c || !d) return null;
    const l = new Map(); for (let i = 0; i + 1 < d.l.length; i += 2) l.set(d.l[i], d.l[i + 1]);
    return { spec: c.spec, b: new Set(d.b), l, parts: p ? { d: p.d, h: p.h } : null, hitch: null, pos: c.spec.pose.slice(0, 3) };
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
  constructor({ link, name, settings, chase }) {
    super();
    Object.assign(this, { link, settings });
    this.chase = new Chase(this, chase);
    this.world = new World();
    this.gen = 1;
    this.players = new Map([[0, { pid: 0, name, peer: null, ready: false }]]);
    this.offMsg = m => this._mine(m);
    this.offUp = () => this._startGame();
    this.offDown = () => { this.players.get(0).ready = false; this._clearCars(0); this.chase.away(0); this.emit('change'); };
    link.on('msg', this.offMsg); link.on('up', this.offUp); link.on('down', this.offDown);
    link.onMove = b => { b[1] = 0; const c = this.world.moved(0, b); if (c) { this.chase.moved(0, b); this._spread(b, c, null); } };
    this.noAsk = askGame(this, () => this.started && !this.players.get(0).ready, () => this.gen, link.every);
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
      this.chase.moved(p.pid, b);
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
  // Someone who watches a friend gets that friend's surroundings as if they were there.
  _spread(buf, car, except) {
    if (!this.host) return;
    const now = performance.now(), n = this.world.cars.size;
    const near = Math.max(16, n * 2); // ms between updates of a close car: 60 a second up to 8 cars
    for (const p of this.host.peers.values()) {
      if (p === except || p.pid === undefined) continue;
      const me = this.players.get(p.pid);
      if (!me) continue;
      const far = c => c && c.pos ? Math.hypot(c.pos[0] - car.pos[0], c.pos[1] - car.pos[1]) : Infinity;
      const mine = this._carOf(me), eye = me.watch != null && this.players.get(me.watch);
      let d = mine ? far(mine) : 0;
      if (eye) d = Math.min(d, far(this._carOf(eye)));
      const every = Math.max(p.relay ? 33 : 0, d < 150 ? near : d < 400 ? near * 3 : d < 700 ? near * 8 : 1000);
      const k = car.pid + ':' + car.slot, sent = (p.sent ??= new Map());
      if (now - (sent.get(k) || 0) < every - 6) continue;
      sent.set(k, now);
      let box = this.outbox.get(p);
      if (!box) this.outbox.set(p, box = []);
      box.push(Buffer.from(buf));
      if (n <= 4 || box.length === PACK) this._flush(p);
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
      this.chase.added(pid);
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
      p.ready = m.t === 'ready'; p.w = Number(m.w) || 0; p.ride = null;
      if (!p.ready) { this._clearCars(p.pid); this.chase.away(p.pid); }
      return this.emit('change');
    }
    if (m.t === 'chase') return this.chase.heard(p.pid, m);
    if (m.t === 'side') return this.chase.side(p.pid, m.side);
    if (m.t === 'watch') { p.watch = Number.isInteger(m.pid) && m.pid !== p.pid && this.players.has(m.pid) ? m.pid : null; return; }
    const c = check(m, this.settings.maxCars, p.pid === 0 ? this.settings.traffic || 0 : 0);
    if (!c) return;
    if (c.t === 'chat') {
      const now = Date.now();
      p.said = (p.said || []).filter(t => now - t < 8000);
      if (p.said.length >= 5) return;
      p.said.push(now);
      return this._all({ t: 'chat', pid: p.pid, text: c.text });
    }
    if (SOCIAL.includes(c.t)) return this._social(p, c);
    if ((Number(m.w) || 0) !== (p.w || 0)) return; // sent just before a swap, about the car they no longer have
    if (c.t === 'drive') { p.drive = c.slot; return this._all({ t: 'drive', pid: p.pid, slot: c.slot }, p.pid); }
    if (c.t === 'hit') {
      const to = this.players.get(c.pid2);
      if (!to || to === p || !this.world.cars.has(p.pid + ':' + c.slot)) return;
      const out = { t: 'hit', slot: c.slot2, pid: p.pid, by: c.slot, dv: c.dv };
      return to.peer ? this.host.send(to.peer, out) : this.link.send(out);
    }
    if (!this.world.apply(p.pid, c)) return;
    this._all({ ...c, pid: p.pid }, p.pid);
    if (c.t === 'car' || c.t === 'gone') this.emit('change');
  }
  _to(p, m) { p.peer ? this.host.send(p.peer, m) : this.link.send(m); }
  _social(p, c) {
    if (this.chase.refuses(p, c)) return;
    if (c.t === 'mark') { for (const q of this.players.values()) if (q !== p && !this.chase.hides(p.pid, q.pid)) this._to(q, { ...c, pid: p.pid }); return; }
    if (c.t === 'ride') { p.ride = c.pid2 !== undefined && c.pid2 !== p.pid && this.players.has(c.pid2) ? c : null; return this._all({ ...(p.ride || { t: 'ride' }), pid: p.pid }, p.pid); }
    if (c.t === 'answer') {
      const q = this.players.get(c.to);
      if (!q || q === p) return;
      if (c.what === 'swap') {
        if (q.ask?.to !== p.pid || Date.now() - q.ask.at > 45000) return;
        q.ask = null;
        if (c.yes && !this._swap(q, p)) return;
      }
      return this._to(q, { t: 'answer', what: c.what, yes: c.yes, pid: p.pid });
    }
    const now = Date.now();
    p.did = (p.did || []).filter(t => now - t < 10000);
    if (p.did.length >= 6) return;
    p.did.push(now);
    if (c.what === 'swap') {
      const q = this.players.get(c.to);
      if (!q || q === p) return;
      p.ask = { to: q.pid, at: now };
      return this._to(q, { t: 'ask', what: 'swap', pid: p.pid });
    }
    this._all({ ...c, pid: p.pid }, p.pid);
  }
  _swap(a, b) {
    const ca = this._carOf(a), cb = this._carOf(b);
    if (!ca || !cb) return false;
    const m = { t: 'swap', a: [a.pid, ca.slot], b: [b.pid, cb.slot], w: this.swaps = (this.swaps || 0) + 1 };
    a.w = b.w = m.w; a.drive = ca.slot; b.drive = cb.slot; a.ride = b.ride = null;
    this.world.swap(m.a, m.b);
    for (const p of this.players.values()) this._to(p, p === a ? { ...m, car: World.pack(ca) } : p === b ? { ...m, car: World.pack(cb) } : m);
    return true;
  }
  chat(text) { this._act(this.players.get(0), { t: 'chat', text }); }
  _clearCars(pid) {
    for (const c of [...this.world.cars.values()]) if (c.pid === pid) { this.world.apply(pid, { t: 'gone', slot: c.slot }); this._all({ t: 'gone', pid, slot: c.slot }, pid); }
  }
  _left(pid) {
    const p = this.players.get(pid);
    if (!p) return;
    this.players.delete(pid);
    this.world.remove(pid);
    for (const q of this.players.values()) { if (q.watch === pid) q.watch = null; if (q.ride?.pid2 === pid) q.ride = null; }
    this._names();
    this.chase.left(pid);
    this._all({ t: 'left', pid });
    this._all({ t: 'say', text: `${p.name} left` });
    this.emit('change');
  }

  _session() { const s = this.settings; return { t: 'session', gen: this.gen, map: s.map, maxCars: s.maxCars, traffic: s.traffic || 0, info: this.info() }; }
  _welcome(p) {
    this.host.send(p.peer, { ...this._session(), pid: p.pid });
    for (const m of this.world.replay(p.pid)) this.host.send(p.peer, m);
    for (const q of this.players.values()) if (q !== p && q.drive !== undefined) this.host.send(p.peer, { t: 'drive', pid: q.pid, slot: q.drive });
    for (const q of this.players.values()) if (q !== p && q.ride) this.host.send(p.peer, { ...q.ride, pid: q.pid });
    this.host.send(p.peer, this.chase.state(true));
  }
  _startGame() {
    this.started = true;
    this.players.get(0).ready = false;
    this._clearCars(0);
    this.link.send({ ...this._session(), info: undefined, pid: 0, udp: this.link.udpPort, mods: this.settings.mods.map(m => m.id) });
    this._names();
    for (const m of this.world.replay(0)) this.link.send(m);
    for (const p of this.players.values()) if (p.pid && p.drive !== undefined) this.link.send({ t: 'drive', pid: p.pid, slot: p.drive });
    for (const p of this.players.values()) if (p.pid && p.ride) this.link.send({ ...p.ride, pid: p.pid });
    this.link.send(this.chase.state(true));
  }
  start() { if (this.link.up) this._startGame(); }

  // Everyone moves to the new map by themselves.
  change(settings) {
    this.settings = settings;
    this.chase.reset();
    this.gen++;
    this.world = new World();
    for (const p of this.players.values()) { p.ready = false; p.w = 0; p.ride = p.ask = null; if (p.peer) this._welcome(p); }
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
    this.chase.reset();
    clearInterval(this.lagTimer);
    clearInterval(this.farTimer);
    clearTimeout(this.flushTimer);
    this.link.off('msg', this.offMsg); this.link.off('up', this.offUp); this.link.off('down', this.offDown); this.noAsk();
    this.link.onMove = null;
    this.link.send({ t: 'finish' });
    if (this.files) { this.files.close(); this.files.closeAllConnections(); }
    this.removeAllListeners();
  }
}

// While the game has not said that it is on the map, ask it now and then. If it lost track of the lobby it says so and is told
// again. Without this, one lost message would leave everyone waiting forever.
const askGame = (lobby, waiting, gen, every = 5000) => {
  const timer = setInterval(() => { if (lobby.link.up && waiting()) lobby.link.send({ t: 'there', gen: gen() }); }, every);
  timer.unref?.();
  const lost = m => { if (m.t === 'lost' && waiting() && m.g === gen()) lobby._startGame(); };
  lobby.link.on('msg', lost);
  return () => { clearInterval(timer); lobby.link.off('msg', lost); };
};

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
      if (!b.length || b.length % MOVE_SIZE || b.length > MOVE_SIZE * PACK) return;
      for (let i = 0; i < b.length; i += MOVE_SIZE) { const one = b.subarray(i, i + MOVE_SIZE); if (one[0] === 1) link.move(one); }
    };
    let last = new Map();
    link.onMove = b => {
      if (guest.relay) { const now = performance.now(); if (now - (last.get(b[2]) || 0) < 28) return; last.set(b[2], now); } // the backup route gets half as many updates
      guest.move(b);
    };
    this.offMsg = m => {
      if (!this.session || m.g !== this.session.gen || m.t === 'lost') return;
      if (m.t === 'ready' || m.t === 'away') { this.ready = m.t === 'ready'; this.emit('change'); }
      if (m.t === 'nomap') this.emit('nomap');
      guest.say(m);
    };
    this.offUp = () => this._startGame();
    this.offDown = () => { this.ready = false; if (this.session) guest.say({ t: 'away', g: this.session.gen }); this.emit('change'); };
    link.on('msg', this.offMsg); link.on('up', this.offUp); link.on('down', this.offDown);
    this.noAsk = askGame(this, () => this.modIds && this.session && !this.ready, () => this.session.gen, link.every);
    guest.say({ t: 'join', name });
  }
  _fromHost(m) {
    if (m.t === 'session') {
      this.session = m; this.world = new World(); this.ready = false; this.modIds = null; this.chase = null; this.driving = new Map(); this.rides = new Map();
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
    } else if (m.t === 'left') { this.world.remove(m.pid); this.rides.delete(m.pid); }
    else if (m.t === 'swap') {
      const ok = x => Array.isArray(x) && x.length === 2 && Number.isInteger(x[0]) && slotOk(x[1], this.session.maxCars, 0), me = this.session.pid;
      if (!ok(m.a) || !ok(m.b) || m.a[0] === m.b[0] || !Number.isInteger(m.w)) return;
      const mine = m.a[0] === me || m.b[0] === me, given = mine ? World.unpack(m.car) : null;
      if (mine && !given) return;
      this.world.swap(m.a, m.b, me, given);
      for (const [pid, slot] of [m.a, m.b]) if (pid !== me) this.driving.set(pid, slot);
      this.rides.delete(m.a[0]); this.rides.delete(m.b[0]);
      m = { t: 'swap', a: m.a, b: m.b, w: m.w, car: given ? World.pack(given) : undefined };
    } else if (SOCIAL.includes(m.t)) {
      const c = check(m.t === 'ask' && m.what === 'swap' || m.t === 'answer' ? { ...m, to: 0 } : m, this.session.maxCars, 0);
      if (!c || !Number.isInteger(m.pid)) return;
      m = { ...c, pid: m.pid };
      if (m.t === 'ride') m.pid2 === undefined ? this.rides.delete(m.pid) : this.rides.set(m.pid, m);
    }
    else if (['chase', 'blips', 'arrest'].includes(m.t)) { if (!(m = clean(m))) return; if (m.t === 'chase') { this.chase = m; this.emit('change'); } }
    else if (m.t === 'drive') { if (!Number.isInteger(m.pid) || !Number.isInteger(m.slot)) return; (this.driving ??= new Map()).set(m.pid, m.slot); }
    else if (m.t === 'lag') { if (!num(m.ms, 5000)) return; }
    else if (m.t === 'say') m = { t: 'say', text: say(m.text, 200) };
    else if (m.t === 'chat') { const c = check(m, 1); if (!c) return; m = { ...c, pid: Number(m.pid) }; }
    else if (m.t === 'hit') { if (!Array.isArray(m.dv) || m.dv.length !== 3 || !m.dv.every(v => num(v, 60))) return; }
    else if (m.t === 'far') { const at = m.at && typeof m.at === 'object' ? m.at : {}; for (const k in at) if (k.startsWith(this.session.pid + ':') || !Array.isArray(at[k]) || at[k].length !== 3 || !at[k].every(v => num(v))) delete at[k]; m = { t: 'far', at }; }
    else return;
    if (m.t === 'chat' || m.t === 'say') this.emit('said', { name: m.t === 'chat' ? this.names.find(p => p.pid === m.pid)?.name || 'Friend' : '', pid: m.pid, text: m.text });
    if (this.modIds) this.link.send(m);
  }
  chat(text) { if (this.session) this.guest.say({ t: 'chat', text, g: this.session.gen }); }
  side(side) { if (this.session) this.guest.say({ t: 'side', side, g: this.session.gen }); }
  begin(modIds) { this.modIds = modIds; if (this.link.up) this._startGame(); }
  _startGame() {
    if (!this.modIds || !this.session) return;
    const s = this.session;
    this.ready = false;
    this.link.send({ t: 'session', gen: s.gen, pid: s.pid, map: s.map, maxCars: s.maxCars, traffic: 0, udp: this.link.udpPort, mods: this.modIds });
    this.link.send({ t: 'names', list: this.names });
    for (const m of this.world.replay(s.pid)) this.link.send(m);
    for (const [pid, slot] of this.driving || []) this.link.send({ t: 'drive', pid, slot });
    for (const r of this.rides?.values() || []) this.link.send(r);
    if (this.chase) this.link.send(this.chase);
  }
  close() {
    this.link.off('msg', this.offMsg); this.link.off('up', this.offUp); this.link.off('down', this.offDown); this.noAsk();
    this.link.onMove = null;
    this.link.send({ t: 'finish' });
    this.removeAllListeners();
  }
}
module.exports = { HostLobby, GuestLobby, World, check };
