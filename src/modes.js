// Game modes. They run in the host's app, which knows where every car is, so the game only
// has to show the result. Nobody else can change scores.
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const speed = v => Math.hypot(v[0], v[1], v[2]);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const clockText = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const TOUCH = 5.5; // metres between two car centres that counts as a touch

const MODES = {
  race: {
    title: 'Race', min: 1, seconds: 1800,
    start(g) { for (const p of g.players) p.next = 0; },
    tick(g, now) {
      const last = g.points.length;
      for (const p of g.players) {
        if (p.done || !p.pos) continue;
        if (dist(p.pos, g.points[p.next]) < 13 && ++p.next === last) {
          p.done = now;
          g.say(`${p.name} finished in ${clockText((now - g.t0) / 1000)}`);
          g.end = Math.min(g.end, now + 60e3); // the rest get one more minute
        }
      }
      if (g.players.every(p => p.done)) g.finish('Race finished');
    },
    rows: (g, now) => [...g.players].sort((a, b) => (a.done || Infinity) - (b.done || Infinity) || b.next - a.next || dist(a.pos || [0, 0, 0], g.points[a.next] || [0, 0, 0]) - dist(b.pos || [0, 0, 0], g.points[b.next] || [0, 0, 0]))
      .map(p => [p, p.done ? clockText((p.done - g.t0) / 1000) : `${p.next}/${g.points.length}`]),
    winner: g => { const p = g.players.filter(p => p.done).sort((a, b) => a.done - b.done)[0]; return p ? `${p.name} wins the race` : 'Nobody finished'; },
    task: () => 'Drive through the yellow lights',
  },
  tag: {
    title: 'Tag', min: 2, seconds: 300,
    start(g) { for (const p of g.players) p.score = 0; g.players[Math.floor(Math.random() * g.players.length)].role = 'it'; g.safe = 0; },
    tick(g, now, dt) {
      let it = g.players.find(p => p.role === 'it');
      if (!it) { it = g.players[0]; it.role = 'it'; }
      for (const p of g.players) if (p !== it) p.score += dt;
      if (now < g.safe || !it.pos) return;
      const hit = g.players.find(p => p !== it && p.pos && dist(p.pos, it.pos) < TOUCH);
      if (hit) { it.role = ''; hit.role = 'it'; g.safe = now + 4000; g.say(`${hit.name} is it`); }
    },
    rows: g => [...g.players].sort((a, b) => b.score - a.score).map(p => [p, clockText(p.score)]),
    winner: g => `${[...g.players].sort((a, b) => b.score - a.score)[0].name} wins`,
    task: (g, p) => p.role === 'it' ? 'You are it. Touch another car' : 'Stay away from the red name',
  },
  cops: {
    title: 'Cops and robbers', min: 2, seconds: 420,
    start(g) { const n = Math.max(1, Math.round(g.players.length / 3)); shuffle([...g.players]).forEach((p, i) => { p.role = i < n ? 'cop' : 'robber'; p.held = 0; }); },
    tick(g, now, dt) {
      const cops = g.players.filter(p => p.role === 'cop' && p.pos);
      for (const r of g.players) {
        if (r.role !== 'robber' || !r.pos) continue;
        const near = cops.some(c => dist(c.pos, r.pos) < 9) && speed(r.vel) < 2;
        r.held = near ? r.held + dt : 0;
        if (r.held > 3) { r.role = 'cop'; r.caught = true; g.say(`${r.name} was arrested and joins the police`); }
      }
      if (!g.players.some(p => p.role === 'robber')) g.finish('The police win');
    },
    rows: g => g.players.map(p => [p, p.role === 'cop' ? 'Police' : 'Robber']),
    winner: g => g.players.some(p => p.role === 'robber') ? 'The robbers got away' : 'The police win',
    task: (g, p) => p.role === 'cop' ? 'Stop a robber and stay close for 3 seconds' : p.held > 0 ? 'Drive! You are being arrested' : 'Do not let the police stop you',
  },
  derby: {
    title: 'Demolition derby', min: 2, seconds: 600,
    start(g) { for (const p of g.players) p.still = 0; },
    tick(g, now, dt) {
      const alive = g.players.filter(p => !p.out);
      for (const p of alive) {
        p.still = p.pos && speed(p.vel) > 0.8 ? 0 : p.still + dt;
        if (p.still > 10) g.knock(p, `${p.name} is out`);
      }
      if (g.players.filter(p => !p.out).length <= 1) g.finish('Last one moving wins');
    },
    reset(g, p) { if (!p.out) g.knock(p, `${p.name} reset their car and is out`); },
    rows: g => [...g.players].sort((a, b) => (a.out || Infinity) < (b.out || Infinity) ? 1 : -1).map(p => [p, p.out ? 'Out' : p.still > 3 ? `Move! ${Math.ceil(10 - p.still)}` : 'Driving']),
    winner: g => { const a = g.players.filter(p => !p.out); return a.length === 1 ? `${a[0].name} wins the derby` : 'The derby is a draw'; },
    task: (g, p) => p.out ? 'You are out' : p.still > 3 ? `Keep moving! ${Math.ceil(10 - p.still)}` : 'Wreck the others. Stop for 10 seconds or reset, and you are out',
  },
  hide: {
    title: 'Hide and seek', min: 2, seconds: 540, hideNames: true, hideTime: 45,
    start(g, now) { g.players[Math.floor(Math.random() * g.players.length)].role = 'it'; g.open = now + 45e3; },
    tick(g, now) {
      if (now < g.open) return;
      const seekers = g.players.filter(p => p.role === 'it' && p.pos);
      for (const p of g.players) if (p.role !== 'it' && p.pos && seekers.some(s => dist(s.pos, p.pos) < 8)) { p.role = 'it'; g.say(`${p.name} was found and is now seeking`); }
      if (g.players.every(p => p.role === 'it')) g.finish('Everyone was found');
    },
    hold: (g, p, now) => now < g.open && p.role === 'it',
    rows: g => g.players.map(p => [p, p.role === 'it' ? 'Seeking' : 'Hiding']),
    winner: g => { const h = g.players.filter(p => p.role !== 'it'); return h.length ? `${h.map(p => p.name).join(', ')} stayed hidden` : 'Everyone was found'; },
    task: (g, p, now) => p.role === 'it' ? now < g.open ? `Wait ${Math.ceil((g.open - now) / 1000)} seconds` : 'Find the hidden cars' : now < g.open ? `Hide! ${Math.ceil((g.open - now) / 1000)} seconds left` : 'Stay hidden',
  },
};
const LIST = Object.entries(MODES).map(([id, m]) => ({ id, title: m.title, min: m.min }));

class Modes {
  // cars() lists { pid, name, pos, vel }; tell(pid, message) and all(message) reach the games.
  constructor({ cars, tell, all, say, clock = () => performance.now() }) {
    Object.assign(this, { cars, tell, all, say, clock });
    this.game = null;
  }
  start(id, { points = [], grid = [] } = {}) {
    const m = Object.hasOwn(MODES, id) && MODES[id];
    if (!m) throw new Error('That game does not exist.');
    const cars = this.cars();
    if (cars.length < m.min) throw new Error(`${m.title} needs at least ${m.min} players with a car.`);
    if (id === 'race' && points.length < 2) throw new Error('No road long enough was found here. Move somewhere else and try again.');
    this.stop();
    const now = this.clock();
    this.game = {
      id, m, points, phase: 'countdown', t0: now + 8000, last: now, say: this.say,
      players: cars.map(c => ({ pid: c.pid, name: c.name, role: '', next: 0, vel: [0, 0, 0] })),
      finish: () => this._over(),
      knock: (p, t) => { p.out = this.clock(); this.say(t); },
    };
    this.game.end = this.game.t0 + m.seconds * 1000;
    if (grid.length) this.game.players.forEach((p, i) => grid[i] && this.tell(p.pid, { t: 'grid', pose: grid[i] }));
    this.say(`${m.title} is starting`);
    this.timer = setInterval(() => this.tick(), 100);
    this.timer.unref(); // never keeps the app open by itself
    this.show(true);
  }
  tick() {
    const g = this.game, now = this.clock();
    if (!g) return;
    const cars = new Map(this.cars().map(c => [c.pid, c]));
    for (const p of g.players) { const c = cars.get(p.pid); p.pos = c && c.pos; p.vel = (c && c.vel) || [0, 0, 0]; }
    if (g.phase === 'countdown' && now >= g.t0) { g.phase = 'play'; g.m.start(g, now); }
    else if (g.phase === 'play') {
      g.m.tick(g, now, Math.min(1, (now - g.last) / 1000));
      if (this.game === g && g.phase === 'play' && now > g.end) this._over();
    } else if (g.phase === 'over' && now > g.gone) return this.stop();
    g.last = now;
    this.show();
  }
  _over() {
    const g = this.game;
    if (!g || g.phase !== 'play') return;
    g.phase = 'over'; g.gone = this.clock() + 15e3; g.result = g.m.winner(g);
    this.say(g.result);
    this.show(true);
  }
  // Sends each player what to show, twice a second or when something important changed.
  show(force) {
    const g = this.game, now = this.clock();
    if (!g) return;
    if (!force && now - (g.shown || 0) < 480 && g.key === g.phase + g.players.map(p => p.role + p.next + !!p.out).join()) return;
    g.shown = now; g.key = g.phase + g.players.map(p => p.role + p.next + !!p.out).join();
    const wait = Math.ceil((g.t0 - now) / 1000), roles = {}, next = {}, hold = {};
    for (const p of g.players) {
      roles[p.pid] = p.role; next[p.pid] = p.next;
      hold[p.pid] = (g.phase === 'countdown' && wait <= 4) || (g.phase === 'play' && !!g.m.hold && g.m.hold(g, p, now));
    }
    const rows = g.phase === 'countdown' ? g.players.map(p => ({ pid: p.pid, name: p.name, value: '' })) : g.m.rows(g, now).map(([p, value]) => ({ pid: p.pid, name: p.name, value }));
    const base = {
      t: 'mode', id: g.id, title: g.m.title, phase: g.phase, rows, roles: g.id === 'hide' && g.phase !== 'over' ? {} : roles, next, hold, hideNames: !!g.m.hideNames && g.phase !== 'over',
      points: g.id === 'race' && g.phase !== 'over' ? g.points : undefined,
      clock: g.phase === 'play' ? clockText(Math.max(0, (g.end - now) / 1000)) : '',
    };
    for (const p of g.players) this.tell(p.pid, { ...base, big: g.phase === 'countdown' ? (wait > 3 ? 'Get ready' : String(Math.max(1, wait))) : g.phase === 'over' ? g.result : now - g.t0 < 1200 ? 'Go!' : '', task: g.phase === 'play' ? g.m.task(g, p, now) : '' });
  }
  reset(pid) { const g = this.game, p = g && g.phase === 'play' && g.players.find(p => p.pid === pid); if (p && g.m.reset) g.m.reset(g, p); }
  left(pid) { const g = this.game; if (!g) return; g.players = g.players.filter(p => p.pid !== pid); if (g.players.length < g.m.min) { this.say('Not enough players are left'); this.stop(); } }
  stop() {
    if (!this.game) return;
    clearInterval(this.timer);
    this.game = null;
    this.all({ t: 'mode' });
  }
}
module.exports = { Modes, MODES, LIST };
