// Two real games on one PC, each with its own Convoy: the closest thing to two players.
const { spawn, execFileSync } = require('child_process'), path = require('path'), fs = require('fs');
const cdp = require('./cdp'), out = path.resolve(process.argv[2]), root = path.join(__dirname, '../..'), wait = ms => new Promise(r => setTimeout(r, ms));
const REAL = process.env.LOCALAPPDATA, rlMod = path.join(REAL, 'BeamNG/BeamNG.drive/current/mods/unpacked/rl_bridge');
const { locate, installMod } = require('../../src/game');
const rl = port => async m => { try { return await (await fetch(`http://127.0.0.1:${port}/rl`, { method: 'POST', body: JSON.stringify(m), signal: AbortSignal.timeout(4000) })).json(); } catch (e) { return { err: e.message }; } };
module.exports = async plan => {
  fs.mkdirSync(out, { recursive: true });
  const local = path.join(out, 'pc2'), user = path.join(local, 'BeamNG', 'BeamNG.drive'), taps = [path.join(out, 'a.jsonl'), path.join(out, 'b.jsonl')];
  fs.mkdirSync(path.join(user, 'current/mods/unpacked'), { recursive: true });
  const install = locate().install, extra = process.env.FORCE_RELAY ? { CONVOY_FORCE_RELAY: '1' } : {};
  // A test copy of the mod that can also run commands, to press the keys a player would press.
  const testMod = path.join(out, 'mod'); fs.cpSync(path.join(root, 'game/mod'), testMod, { recursive: true });
  const main = path.join(testMod, 'lua/ge/extensions/convoy.lua'); fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace(/return M\s*$/, 'function handle.test(m) local f, e = load(m.code) if f then f() else log("E", "convoytest", e) end end\nreturn M\n'));
  process.env.CONVOY_MOD = testMod;
  const start = (port, env) => { const p = spawn(require('electron'), [root, `--remote-debugging-port=${port}`], { env: { ...process.env, ...env } }); p.stderr.on('data', d => /Error/i.test(d) && !/DevTools|gpu|cache/i.test(d) && console.log(String(d).slice(0, 300))); return p; };
  const apps = [start(9414, { CONVOY_PROFILE: path.join(out, 'p1'), CONVOY_TAP: taps[0] }), start(9415, { CONVOY_PROFILE: path.join(out, 'p2'), CONVOY_TAP: taps[1], CONVOY_NO_GAME: '1', CONVOY_PORT: '25390', ...extra })];
  const A = await cdp(9414), B = await cdp(9415); await A.until('S && S.loaded'); await B.until('S && S.loaded');
  await A.call('set', { map: process.env.MAP || '/levels/smallgrid/info.json', playerName: 'Host', lobbyName: 'Two games', router: false }); await B.call('set', { playerName: 'Sam' });
  await A.call('openLobby'); await A.until('S.play.ready', 150000); console.log('host is in');
  let t = Date.now(); await B.call('join', await A.js('S.prefs.code')); await B.until(`S.joining.phase==='joined'`, 90000); console.log('friend connected after', Date.now() - t, 'ms', await B.js('S.joining.relay ? "through the backup route" : "directly"'));
  // The second game: its own folder, the same mod, and the test driver on another port.
  process.env.LOCALAPPDATA = local; delete require.cache[require.resolve('../../src/game')];
  require('../../src/game').installMod(testMod, JSON.parse(fs.readFileSync(path.join(out, 'p2/convoy.json'))).token, 25390, false);
  process.env.LOCALAPPDATA = REAL;
  const to = path.join(user, 'current/mods/unpacked/rl_bridge'); fs.cpSync(rlMod, to, { recursive: true });
  for (const f of fs.readdirSync(to, { recursive: true })) if (/\.lua$/.test(f)) { const p = path.join(to, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/25300/g, '25301')); }
  const game = spawn(path.join(install, 'Bin64/BeamNG.drive.x64.exe'), ['-userpath', user], { cwd: install, stdio: 'ignore' });
  console.log('second game pid', game.pid); fs.writeFileSync(path.join(out, 'pid'), String(game.pid));
  t = Date.now(); await B.until('S.play.ready', 180000); console.log('friend is in after', Math.round((Date.now() - t) / 1000), 's');
  const report = async what => {
    const read = f => { const s = fs.readFileSync(f, 'utf8').trim().split('\n').slice(-12).map(x => JSON.parse(x)); const last = {}; for (const r of s) last[r.vid] = r; return Object.values(last); };
    await A.call('testReport'); await link2(); await wait(800); const a = read(taps[0]), b = read(taps[1]);
    const d = (own, copy, n) => { if (!own || !copy) return console.log(what, n, 'missing'); const m = new Map(own.data.shape), s = copy.data.shape.map(([c, v]) => Math.abs(v - m.get(c))).filter(x => x < 3000);
      console.log(what.padEnd(18), n, `copy off ${(copy.data.err * 100).toFixed(1)} cm avg ${(copy.data.max * 100).toFixed(0)} worst, shape ${(s.reduce((x, y) => x + y, 0) / s.length / 10).toFixed(1)} cm, speed ${(own.data.speed * 3.6).toFixed(0)}/${(copy.data.speed * 3.6).toFixed(0)}, broken ${own.data.broken}/${copy.data.broken}, damage ${Math.round(own.data.damage)}/${Math.round(copy.data.damage)}, jumps ${copy.data.jumps}, ${copy.data.fps.toFixed(0)} fps`); };
    d(a.filter(r => r.own).at(-1), b.filter(r => !r.own).at(-1), 'host '); d(b.filter(r => r.own).at(-1), a.filter(r => !r.own).at(-1), 'friend');
  };
  const link2 = () => B.call('testReport');
  try { const said = f => fs.readFileSync(f, 'utf8').split('\n').filter(l => /convoytest|\|E\|.*convoy/.test(l)).map(l => l.slice(0, 300)); await plan({ A, B, out, logA: () => said(path.join(REAL, 'BeamNG/BeamNG.drive/current/beamng.log')), logB: () => said(path.join(user, 'current/beamng.log')), a: rl(25300), b: rl(25301), report, wait }); } catch (e) { console.log('FAILED', e.stack); }
  if (process.env.KEEP) return process.exit();
  await B.call('leave'); await A.call('closeLobby'); game.kill(); apps.forEach(p => p.kill()); setTimeout(() => process.exit(), 800);
};
if (require.main === module) module.exports(async ({ a, b, report, wait }) => {
  await wait(8000); const st = async r => (await r({ cmd: 'player_state' })), ia = await st(a), ib = await st(b); console.log('a', JSON.stringify(ia).slice(0, 200)); console.log('b', JSON.stringify(ib).slice(0, 200));
  await a({ cmd: 'spawn_player', model: 'etk800', pos: [60, 0, 1], dir: [0, 1] }); await b({ cmd: 'spawn_player', model: 'pickup', pos: [60, 60, 1], dir: [0, 1] }); await wait(9000);
  for (const r of [a, b]) for (const v of (await r({ cmd: 'vehicles' })).vehicles) console.log(r === a ? 'game 1' : 'game 2', v.model, v.player ? '(driving)' : '', v.pos.map(x => x.toFixed(1)).join(' '));
  let A = (await st(a)).id, B = (await st(b)).id;
  const at = async () => { const [x, y] = await Promise.all([a({ cmd: 'vehicles' }), b({ cmd: 'vehicles' })]); return [x, y].map(g => g.vehicles.filter(v => v.pos[0] > 20).map(v => `${v.model} y=${v.pos[1].toFixed(1)} v=${v.vel[1].toFixed(1)}`).join('  ')).join('   ||   '); };
  await report('parked');
  const go = async (ca, cb, s, show) => { for (let i = 0; i < s * 5; i++) { await Promise.all([ca && a({ cmd: 'control', controls: { [A]: ca } }), cb && b({ cmd: 'control', controls: { [B]: cb } })]); await wait(180); if (show && i % 2 === 0) console.log('   ', await at()); } };
  await go([0, 1, 0, 0], [0, 0, 0, 0], 8, true); await report('rear-ended'); await go([0, 0, 1, 1], [0, 0, 0, 1], 4); await a({ cmd: 'spawn_player', model: 'etk800', pos: [90, 0, 1], dir: [0, 1] }); await b({ cmd: 'spawn_player', model: 'etk800', pos: [90, 150, 1], dir: [0, -1] }); await wait(6000); A = (await st(a)).id; B = (await st(b)).id; await go([0, 1, 0, 0], [0, 1, 0, 0], 8, true); await report('head-on'); await go([0, 0, 0, 1], [0, 0, 0, 1], 5); await report('settled'); console.log('   ', await at());
});
