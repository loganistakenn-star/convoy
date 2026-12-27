// node test/tools/robot.js <out dir> <map> : hosts with the real game while a robot friend mirrors your car.
// The robot adds fake internet lag, and the in-game copy reports how far it strays.
const { spawn } = require('child_process'); const path = require('path'), fs = require('fs'), dgram = require('dgram');
const cdp = require('./cdp'); const { Guest } = require('../../src/tunnel');
const out = process.argv[2], map = process.argv[3] || '/levels/smallgrid/info.json';
const LAG = Number(process.env.LAG ?? 40), JITTER = Number(process.env.JITTER ?? 15), LOSS = Number(process.env.LOSS ?? 0.02), SIDE = 7;
const wait = ms => new Promise(r => setTimeout(r, ms));
const rl = async m => { try { return await (await fetch('http://127.0.0.1:25300/rl', { method: 'POST', body: JSON.stringify(m), signal: AbortSignal.timeout(4000) })).json(); } catch (e) { return { err: e.message }; } };
module.exports = async plan => {
  fs.mkdirSync(out, { recursive: true });
  const app = spawn(process.env.EXE || require('electron'), [...(process.env.EXE ? [] : [path.join(__dirname, '../..')]), '--remote-debugging-port=9414'], { env: { ...process.env, CONVOY_PROFILE: path.join(out, 'robot'), CONVOY_TAP: path.join(out, 'reports.jsonl') } });
  app.stderr.on('data', d => /Error/i.test(d) && !/DevTools|gpu|cache/i.test(d) && console.log(String(d).slice(0, 400)));
  const h = await cdp(9414); await h.until('S && S.loaded');
  await h.call('set', { map, playerName: 'Host', lobbyName: 'Robot test', router: false, ...(process.env.SET ? JSON.parse(process.env.SET) : {}) }); await h.call('openLobby');
  const t0 = Date.now(); await h.until('S.play.ready', 150000); console.log('in the lobby after', Math.round((Date.now() - t0) / 1000), 's');
  const say = [];
  const g = new Guest(); await g.open(await h.js('S.prefs.code')); await g.lookup(); await g.connect();
  let gen, mine, slot = 0; const seen = {}; let seq = 0, n = 0;
  g.on('msg', m => {
    seen[m.t] = (seen[m.t] || 0) + 1;
    if (m.t === 'session') { gen = m.gen; mine = null; g.say({ t: 'ready', g: gen }); }
    if (['env', 'say', 'chat', 'parts', 'couple', 'hit', 'mode', 'grid'].includes(m.t)) say.push(m);
    if (m.pid !== 0) return;
    if (m.t === 'car') console.log('  shared car', m.slot, m.spec.model);
    if (m.slot >= 20) return;
    if (m.t === 'car') slot = m.slot; else if (m.slot !== slot) return;
    if (m.t === 'car') { const s = structuredClone(m.spec); s.pose[0] += SIDE; g.say({ t: 'car', g: gen, slot: 0, spec: s }); mine = true; }
    if (m.t === 'reset') { const p = [...m.pose]; p[0] += SIDE; g.say({ t: 'reset', g: gen, slot: 0, pose: p }); }
    if (m.t === 'damage') { console.log('  damage from your car:', (m.b.length || 0), 'broken,', (m.l.length || 0) / 2, 'bent'); g.say({ t: 'damage', g: gen, slot: 0, b: m.b, l: m.l }); }
  });
  let frozen = null; const freeze = on => { if (!on) { clearInterval(frozen); frozen = null; return; } let last = lastMove; let q = last.readUInt32LE(4); const t = last.readDoubleLE(8), at = performance.now(); frozen = setInterval(() => { const c = Buffer.from(last); c[2] = 0; c.writeUInt32LE(++q, 4); c.writeDoubleLE(t + (performance.now() - at) / 1000, 8); c.writeFloatLE(last.readFloatLE(16) + SIDE, 16); c.fill(0, 28, 92); c.writeFloatLE(1, 32); c.writeFloatLE(1, 48); c.writeFloatLE(1, 88); g.move(c); }, 16); }; let lastMove;
  g.onMove = all => { for (let i = 0; i < all.length; i += 96) one(all.subarray(i, i + 96)); };
  const one = b => { if (b[1] !== 0 || b[2] !== slot) return; n++; lastMove = b; if (frozen) return; if (Math.random() < LOSS) return; const c = Buffer.from(b); c[2] = 0; c.writeFloatLE(c.readFloatLE(16) + SIDE, 16); setTimeout(() => g.move(c), LAG + Math.random() * JITTER); };
  g.say({ t: 'join', name: 'Robot' });
  for (let i = 0; i < 100 && !mine; i++) await wait(300);
  if (!process.env.KEEP_CAR) { // the player's own default car can be anything, so use a normal one
    const old = (await rl({ cmd: 'vehicles' })).vehicles?.find(v => v.player), n = await rl({ cmd: 'spawn_player', model: 'etk800', pos: old.pos, dir: old.dir.slice(0, 2) });
    if (old && n.ok) await rl({ cmd: 'remove', ids: [old.id], id: old.id });
  }
  await wait(6000);
  const report = async what => { const f = path.join(out, 'reports.jsonl'); const before = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').length : 0; await h.call('testReport'); await wait(700);
    const l = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').slice(before).trim().split('\n').filter(Boolean).map(JSON.parse) : [];
    l.sort((a, b) => b.vid - a.vid); const own = l.find(r => r.own), copy = l.find(r => !r.own);
    if (own && copy) { const m = new Map(own.data.shape); const d = copy.data.shape.map(([c, v]) => Math.abs(v - m.get(c))).filter(x => x < 3000).sort((a, b) => a - b);
      console.log(what.padEnd(22), `shape differs by ${(d.reduce((a, b) => a + b, 0) / d.length / 10).toFixed(1)} cm avg, 95% within ${(d[Math.floor(d.length * .95)] / 10).toFixed(1)} cm`); }
    for (const r of l) { const d = r.data; console.log(what.padEnd(22), r.own ? 'yours' : 'copy ', r.own ? `speed ${(d.speed * 3.6).toFixed(0)} km/h, broken ${d.broken}, damage ${Math.round(d.damage)}` : `off by ${(d.err * 100).toFixed(1)} cm avg, ${(d.max * 100).toFixed(0)} cm worst, turn ${(d.rot * 57.3).toFixed(1)} deg, speed ${(d.speed * 3.6).toFixed(0)}, jumps ${d.jumps}, ${d.fps.toFixed(0)} fps, broken ${d.broken}, damage ${Math.round(d.damage)}, frames ${d.frames}`); } };
  try { // More friends, each mirroring your car at their own distance.
  const code = await h.js('S.prefs.code'), crowd = [];
  const more = async (dx, dy) => {
    const f = new Guest(); await f.open(code); await f.lookup(); await f.connect(); let fg; crowd.push(f);
    f.on('msg', m => { if (m.t === 'session') { fg = m.gen; f.say({ t: 'ready', g: fg }); } if (m.t === 'car' && m.pid === 0 && m.slot === slot) { const s = structuredClone(m.spec); s.pose[0] += dx; s.pose[1] += dy; f.say({ t: 'car', g: fg, slot: 0, spec: s }); } });
    f.onMove = all => { for (let i = 0; i < all.length; i += 96) { const b = all.subarray(i, i + 96); if (b[1] !== 0 || b[2] !== slot) continue; const c = Buffer.from(b); c[2] = 0; c.writeFloatLE(c.readFloatLE(16) + dx, 16); c.writeFloatLE(c.readFloatLE(20) + dy, 20); f.move(c); } };
    f.say({ t: 'join', name: 'Friend ' + crowd.length });
  };
  await plan({ more, say, gen: () => gen, freeze, last: () => lastMove, h, g, rl, wait, report, seen, count: () => n, shot: f => h.shot(path.join(out, f)) }); } catch (e) { console.log('FAILED', e.stack); }
  console.log('messages', JSON.stringify(seen), 'moves', n); g.close(); if (!process.env.KEEP) { await h.call('closeLobby'); app.kill(); process.exit(); }
};
