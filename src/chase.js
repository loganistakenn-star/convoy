// Cops and runners. The host's app is the referee: it knows where every car is, so it keeps the clock, sends the
// radar its pings and decides arrests. Every game only shows what it is told, and is told everything again every
// two seconds, so nobody can end up in a different round than the others.
const SIDES = ['cop', 'run', 'out'];
const OPTIONS = { minutes: [3, 5, 8, 12], sweep: [3, 5, 10, 15], head: [5, 10, 15, 20] }, SWITCHES = ['police', 'join', 'turns', 'random'];
const DEFAULTS = { minutes: 5, sweep: 5, head: 10, police: true, join: true, turns: true, random: true };
const NEAR = 14, SLOW = 3, HOLD = 3; // metres, metres per second, seconds: this close to a runner this slow, for this long, is an arrest
const LIVE = ['prep', 'count', 'head', 'go'];

const options = (p, old = DEFAULTS) => {
  const o = { ...DEFAULTS, ...old };
  for (const k in OPTIONS) if (OPTIONS[k].includes(Number(p?.[k]))) o[k] = Number(p[k]);
  for (const k of SWITCHES) if (typeof p?.[k] === 'boolean') o[k] = p[k];
  return o;
};

class Chase {
  constructor(lobby, opts, now = () => performance.now()) {
    Object.assign(this, { lobby, now, opts: options(opts), sides: new Map([[0, 'run']]), n: 0, score: new Map() });
    this._clear();
  }
  _clear() { clearInterval(this.timer); this.timer = null; Object.assign(this, { phase: 'idle', roles: new Map(), busted: new Map(), arrest: new Map(), win: null, poses: null, until: 0, cars: new Map() }); }
  get live() { return LIVE.includes(this.phase); }

  // ---------- who is on which side
  added(pid) { this.sides.set(pid, [...this.sides.values()].includes('run') ? 'cop' : 'run'); this._tell(); }
  left(pid) {
    this.sides.delete(pid); this.score.delete(pid);
    if (![...this.sides.values()].includes('run')) { const next = [...this.sides].find(([, s]) => s === 'cop'); if (next && this.sides.size > 1) this.sides.set(next[0], 'run'); }
    this.away(pid); this._tell();
  }
  // Their game closed or they are on another map.
  away(pid) { if (this.live && this.roles.delete(pid)) { this.arrest.delete(pid); this._check(); this._tell(); } }
  side(pid, side) { if (!this.sides.has(pid) || !SIDES.includes(side) || this.sides.get(pid) === side) return; this.sides.set(pid, side); this._tell(); }
  shuffle() {
    const on = [...this.sides].filter(([, s]) => s !== 'out').map(([p]) => p), runs = Math.max(1, [...this.sides.values()].filter(s => s === 'run').length);
    for (let i = on.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [on[i], on[j]] = [on[j], on[i]]; }
    on.forEach((p, i) => this.sides.set(p, i < runs ? 'run' : 'cop')); this._tell();
  }
  // The next players in line run in the next round.
  _turns(ran) {
    const on = [...this.sides].filter(([, s]) => s !== 'out').map(([p]) => p).sort((a, b) => a - b);
    if (on.length < 2 || !ran.length) return;
    const n = Math.min(ran.length, on.length - 1), from = on.findIndex(p => p > ran.at(-1)), next = new Set();
    for (let i = 0; next.size < n; i++) next.add(on[((from < 0 ? 0 : from) + i) % on.length]);
    for (const p of on) this.sides.set(p, next.has(p) ? 'run' : 'cop');
  }
  set(p) { this.opts = options(p, this.opts); this._tell(); }

  // ---------- a round
  start() {
    if (this.live) return;
    const roles = new Map(); for (const [pid, s] of this.sides) if (s !== 'out' && this.lobby.players.get(pid)?.ready) roles.set(pid, s);
    const count = s => [...roles.values()].filter(x => x === s).length;
    if (!count('run')) throw new Error('A chase needs at least one runner who is on the map.');
    if (!count('cop')) throw new Error('A chase needs at least one cop who is on the map.');
    this._clear();
    Object.assign(this, { phase: 'prep', n: this.n + 1, roles, set_: new Set(), asked: this.now() });
    this.ran = [...roles].filter(([, r]) => r === 'run').map(([p]) => p).sort((a, b) => a - b);
    this.order = [...this.ran, ...[...roles.keys()].filter(p => !this.ran.includes(p))];
    // The host's game knows the roads, so it picks the place.
    this.lobby._to(this.lobby.players.get(0), { t: 'chase', do: 'spot', n: this.n, runs: this.ran.length, cops: roles.size - this.ran.length, random: this.opts.random, by: this.ran[0] });
    this.timer = setInterval(() => this._tick(), 100);
    this.lobby.emit('change');
  }
  stop() { if (this.phase === 'idle') return; this._clear(); this._tell(); }
  reset() { this._clear(); }
  _place(poses) {
    this.poses = {}; this.order.forEach((pid, i) => { if (poses?.[i]) this.poses[pid] = poses[i]; });
    this.until = this.now() + 20000; this._tell();
  }
  // What a player's game says about the round.
  heard(pid, m) {
    if (m.n !== this.n || this.phase !== 'prep') return;
    if (m.do === 'spot' && pid === 0 && !this.poses) this._place(Array.isArray(m.poses) ? m.poses.slice(0, this.order.length).map(p => Array.isArray(p) && p.length === 9 && p.every(v => Number.isFinite(v) && Math.abs(v) < 1e5) ? p : null) : null);
    if (m.do === 'set' && this.roles.has(pid) && this.poses) this.set_.add(pid);
  }
  _next(phase, ms) { this.phase = phase; this.until = this.now() + ms; this._tell(); }
  moved(pid, b) {
    if (!this.live || !this.roles.has(pid)) return;
    this.cars.set(pid + ':' + b[2], { at: this.now(), d: [b.readInt16LE(28) / 32000, b.readInt16LE(30) / 32000], v: Math.hypot(b.readInt16LE(40), b.readInt16LE(42), b.readInt16LE(44)) / 64 });
  }
  _where(pid) {
    const p = this.lobby.players.get(pid), c = p && this.lobby._carOf(p); if (!c?.pos) return null;
    const m = this.cars.get(pid + ':' + c.slot);
    return { p: c.pos, d: m?.d || [0, 1], v: m && this.now() - m.at < 1500 ? m.v : 0 }; // a game that hangs does not make a car uncatchable
  }
  _tick() {
    const now = this.now(), dt = Math.min(.5, (now - (this.last ?? now)) / 1000); this.last = now;
    if (now - (this.told || 0) > 2000) this._tell(true);
    if (this.phase === 'prep') {
      if (!this.poses) { if (now - this.asked > 5000) this._place(null); return; }
      if ([...this.roles.keys()].every(p => this.set_.has(p)) || now > this.until) this._next('count', 4000);
    } else if (this.phase === 'count') { if (now > this.until) { this.sweepAt = now + 600; this.backAt = this.sweepAt + this.opts.sweep * 500; this._next('head', this.opts.head * 1000); } }
    else if (this.phase === 'over') { if (now > this.until) this.stop(); }
    if (this.phase === 'head' || this.phase === 'go') {
      this._radar(now);
      if (this.phase === 'go') this._arrests(dt);
    }
    if (this.phase === 'head' && now > this.until) { this.began = now; this._next('go', this.opts.minutes * 60000); }
    else if (this.phase === 'go' && now > this.until) this._over('run');
  }
  // The cops' sweep finds the runners; half a sweep later the runners' scanner hears the cops.
  _radar(now) {
    const every = this.opts.sweep * 1000;
    if (now >= this.sweepAt) { this.sweepAt = Math.max(this.sweepAt + every, now); this._ping('run', 'cop', every); }
    if (now >= this.backAt) { this.backAt = Math.max(this.backAt + every, now); this._ping('cop', 'run', every); }
  }
  _ping(who, to, every) {
    const r1 = v => Math.round(v * 10) / 10, list = [];
    for (const [pid, r] of this.roles) { const w = r === who && this._where(pid); if (w) list.push([pid, ...w.p.map(r1), Math.round(w.d[0] * 100) / 100, Math.round(w.d[1] * 100) / 100, r1(w.v)]); }
    for (const p of this.lobby.players.values()) { const mine = this.roles.get(p.pid); if (p.ready && (mine === to || !mine)) this.lobby._to(p, { t: 'blips', who, every, list }); }
  }
  _arrests(dt) {
    const cops = [...this.roles].filter(([, r]) => r === 'cop').map(([pid]) => [pid, this._where(pid)]).filter(([, w]) => w);
    for (const [pid, r] of [...this.roles]) {
      if (r !== 'run') continue;
      const w = this._where(pid); if (!w) continue;
      let by = null, best = NEAR;
      for (const [cop, c] of cops) { const d = Math.hypot(...c.p.map((v, i) => v - w.p[i])); if (d < best) { best = d; by = cop; } }
      const a = this.arrest.get(pid) || { v: 0, told: 0, by: null }, on = by !== null && w.v < SLOW;
      a.v = Math.max(0, Math.min(1, a.v + (on ? dt / HOLD : -dt / 2))); if (on) a.by = by;
      this.arrest.set(pid, a);
      if (a.v >= 1) { this._bust(pid, a.by); if (this.phase !== 'go') return; continue; }
      if (a.v !== a.told && (this.now() - (a.at || 0) > 180 || a.v === 0)) { a.told = a.v; a.at = this.now(); this._all({ t: 'arrest', pid, by: a.by, v: Math.round(a.v * 100) / 100 }); }
    }
  }
  _bust(pid, by) {
    this.busted.set(pid, { by, ms: Math.round(this.now() - this.began) }); this.arrest.delete(pid);
    this._add(by, 'busts');
    const more = [...this.roles].some(([p, r]) => r === 'run' && p !== pid);
    if (more && this.opts.join) this.roles.set(pid, 'cop'); else if (more) this.roles.delete(pid);
    if (!more) return this._over('cop');
    this._tell();
  }
  _add(pid, what) { const s = this.score.get(pid) || { busts: 0, escapes: 0 }; s[what]++; this.score.set(pid, s); }
  // Someone left in the middle of it.
  _check() {
    const has = s => [...this.roles.values()].includes(s);
    if (has('run') && has('cop')) return;
    if (this.phase === 'go' && !has('run') && this.busted.size) return this._over('cop');
    this._clear(); this.gone = this.n;
  }
  _over(win) {
    this.win = win;
    if (win === 'run') for (const [pid, r] of this.roles) if (r === 'run') this._add(pid, 'escapes');
    if (this.opts.turns) this._turns(this.ran);
    this._next('over', 45000);
  }

  // ---------- telling everyone
  state(full) {
    const s = { t: 'chase', n: this.n, phase: this.phase, left: Math.max(0, Math.round(this.until - this.now())), opts: this.opts, sides: Object.fromEntries(this.sides), roles: Object.fromEntries(this.roles),
      busted: Object.fromEntries(this.busted), score: Object.fromEntries(this.score), win: this.win };
    if (full && this.phase === 'prep' && this.poses) s.poses = this.poses;
    if (this.gone === this.n && this.phase === 'idle') s.gone = true;
    return s;
  }
  view() { const { t, left, ...s } = this.state(); return s; }
  _all(m) { for (const p of this.lobby.players.values()) if (p.ready || m.t === 'chase') this.lobby._to(p, m); }
  _tell(quiet) { if (this.phase === 'prep' && !this.poses) return; this.told = this.now(); this._all(this.state(true)); if (!quiet) this.lobby.emit('change'); }

  // What does not fit in a fair chase: trading cars, being called over, riding with the other side.
  refuses(p, c) {
    if (!this.live || !this.roles.has(p.pid)) return false;
    return ['swap', 'here', 'replay'].includes(c.what) || c.t === 'ride' && c.pid2 !== undefined;
  }
  // A marked place is for your own side only.
  hides(from, to) { const a = this.roles.get(from), b = this.roles.get(to); return this.live && !!a && !!b && a !== b; }
}

// What a friend's app accepts from the host. Returns a clean copy, or null.
const id = v => Number.isInteger(v) && v >= 0 && v < 256, fin = (v, lim = 1e7) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < lim;
function clean(m) {
  const map = (o, f) => { const out = {}; for (const [k, v] of Object.entries(o && typeof o === 'object' ? o : {}).slice(0, 64)) if (id(Number(k))) { const x = f(v); if (x != null) out[k] = x; } return out; };
  if (m.t === 'arrest') return id(m.pid) && fin(m.v, 2) ? { t: 'arrest', pid: m.pid, by: id(m.by) ? m.by : null, v: m.v } : null;
  if (m.t === 'blips') {
    if (!['cop', 'run'].includes(m.who) || !fin(m.every, 1e5) || !Array.isArray(m.list)) return null;
    return { t: 'blips', who: m.who, every: m.every, list: m.list.slice(0, 64).filter(b => Array.isArray(b) && b.length === 7 && id(b[0]) && b.every(v => fin(v))) };
  }
  if (m.t !== 'chase' || !['idle', ...LIVE, 'over'].includes(m.phase) || !Number.isInteger(m.n) || !fin(m.left)) return null;
  const side = v => SIDES.includes(v) ? v : null, whole = v => Math.max(0, Math.round(Number(v)) || 0);
  const s = { t: 'chase', n: m.n, phase: m.phase, left: m.left, opts: options(m.opts), sides: map(m.sides, side), roles: map(m.roles, side), win: ['cop', 'run'].includes(m.win) ? m.win : null, gone: m.gone === true || undefined,
    busted: map(m.busted, v => ({ by: id(v?.by) ? v.by : null, ms: whole(v?.ms) })), score: map(m.score, v => ({ busts: whole(v?.busts), escapes: whole(v?.escapes) })) };
  if (m.poses) s.poses = map(m.poses, p => Array.isArray(p) && p.length === 9 && p.every(v => fin(v, 1e5)) ? p : null);
  return s;
}
module.exports = { Chase, clean, options, DEFAULTS };
