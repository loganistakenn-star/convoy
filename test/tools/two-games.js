// Two real games on one PC, each with its own Convoy: the closest thing to two players.
const { spawn, execFileSync } = require('child_process'), path = require('path'), fs = require('fs');
const cdp = require('./cdp'), out = path.resolve(process.argv[2]), root = path.join(__dirname, '../..'), wait = ms => new Promise(r => setTimeout(r, ms));
const REAL = process.env.LOCALAPPDATA, rlMod = path.join(REAL, 'BeamNG/BeamNG.drive/current/mods/unpacked/rl_bridge');
const { locate, installMod } = require('../../src/game');
const rl = port => async m => { try { return await (await fetch(`http://127.0.0.1:${port}/rl`, { method: 'POST', body: JSON.stringify(m), signal: AbortSignal.timeout(4000) })).json(); } catch (e) { return { err: e.message }; } };
// Added to the test copy only: runs commands, and times every frame and every piece of Convoy's own work.
const GE_TAP = `
function handle.test(m) local f, e = load(m.code) if f then f() else log("E", "convoytest", e) end end
local frames, busy, hp, inner = {}, {}, (HighPerfTimer or hptimer)(), M.onUpdate
function M.onUpdate(dt, ...) hp:stopAndReset() inner(dt, ...) frames[#frames + 1] = (dt or 0) * 1000 busy[#busy + 1] = hp:stop() if #frames > 20000 then frames, busy = {}, {} end end
function handle.perf(m) M.onReport(0, jsonEncode({ perf = m.name, frames = frames, busy = busy, cars = perfCars or {} })) frames, busy, perfCars = {}, {}, {} end
function M.onPerf(vid, json) perfCars = perfCars or {} perfCars[tostring(vid)] = jsonDecode(json) end
return M
`, CAR_TAP = `
-- Where this car was at every frame, on the clock both games share.
local trace, clockOf, inner = {}, require("socket").gettime, M.updateGFX
function M.updateGFX(dt) inner(dt) local p = obj:getPosition() trace[#trace + 1] = { math.floor((clockOf() % 100000) * 1e4) / 1e4, math.floor(p.x * 1e3) / 1e3, math.floor(p.y * 1e3) / 1e3, math.floor(p.z * 1e3) / 1e3 } if #trace > 4000 then trace = {} end end
function M.trace() obj:queueGameEngineLua(string.format("convoy.onReport(%d, %q)", obj:getId(), jsonEncode({ trace = trace, mode = mode, slot = slot }))) trace = {} end
local perf, hp = {}, (HighPerfTimer or hptimer)()
for _, n in ipairs({ "updateGFX", "damage", "scanPart" }) do local f = M[n] if f then perf[n] = { n = 0, sum = 0, max = 0 }
  M[n] = function(...) hp:stopAndReset() f(...) local t, p = hp:stop(), perf[n] p.n, p.sum, p.max = p.n + 1, p.sum + t, math.max(p.max, t) end end end
function M.tune(c) POS_PULL, ROT_PULL, VEL_BLEND, ROT_BLEND, FREE, EASE, MAX_ACC = c[1], c[2], c[3], c[4], c[5], c[6], c[7] end
function M.perf() perf.mode = mode obj:queueGameEngineLua(string.format("convoy.onPerf(%d, %q)", obj:getId(), jsonEncode(perf))) for _, p in pairs(perf) do if type(p) == "table" then p.n, p.sum, p.max = 0, 0, 0 end end end
return M
`;
// The person may be busy on this PC: every test window stays behind theirs and runs at low priority.
const behind = pids => spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'behind.ps1'), '-List', pids.join(' '), '-Seconds', '3600'], { stdio: 'ignore', windowsHide: true });
module.exports = async plan => {
  fs.mkdirSync(out, { recursive: true });
  const taps = [path.join(out, 'a.jsonl'), path.join(out, 'b.jsonl')];
  const install = locate().install, extra = process.env.FORCE_RELAY ? { CONVOY_FORCE_RELAY: '1' } : {};
  const testMod = path.join(out, 'mod'), tail = (f, t) => { const p = path.join(testMod, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/return M\s*$/, t)); };
  fs.rmSync(testMod, { recursive: true, force: true }); fs.cpSync(process.env.MOD || path.join(root, 'game/mod'), testMod, { recursive: true });
  tail('lua/ge/extensions/convoy.lua', GE_TAP); tail('lua/vehicle/extensions/convoyCar.lua', CAR_TAP);
  const start = (port, env) => { const p = spawn(require('electron'), ['-r', path.join(__dirname, 'lag.js'), root, `--remote-debugging-port=${port}`], { env: { ...process.env, ...env } }); p.stderr.on('data', d => /Error/i.test(d) && !/DevTools|gpu|cache/i.test(d) && console.log(String(d).slice(0, 300))); return p; };
  // Neither game is the player's own: each has its own folder, ports and settings.
  const ports = [25389, 25390];
  const apps = [0, 1].map(i => start(9414 + i, { CONVOY_PROFILE: path.join(out, 'p' + (i + 1)), CONVOY_TAP: taps[i], CONVOY_NO_GAME: '1', CONVOY_PORT: String(ports[i]), ...(i ? extra : {}) }));
  behind(apps.map(p => p.pid));
  const A = await cdp(9414), B = await cdp(9415); await A.until('S && S.loaded'); await B.until('S && S.loaded');
  const games = [0, 1].map(i => {
    const local = path.join(out, 'pc' + (i + 1)), user = path.join(local, 'BeamNG', 'BeamNG.drive'), now = path.join(user, 'current');
    fs.mkdirSync(path.join(now, 'mods/unpacked'), { recursive: true }); fs.mkdirSync(path.join(now, 'settings'), { recursive: true });
    if (!fs.existsSync(path.join(now, 'settings/settings.json'))) fs.writeFileSync(path.join(now, 'settings/settings.json'), JSON.stringify({ vsync: false, GraphicDisplayModes: 'Window', GraphicDisplayResolutions: '1280 720', GraphicOverallQuality: 'Low', onlineFeatures: 'disable', telemetry: 'disable' }));
    process.env.LOCALAPPDATA = local; delete require.cache[require.resolve('../../src/game')];
    require('../../src/game').installMod(testMod, JSON.parse(fs.readFileSync(path.join(out, `p${i + 1}/convoy.json`))).token, ports[i], false);
    process.env.LOCALAPPDATA = REAL;
    const to = path.join(now, 'mods/unpacked/rl_bridge'); fs.cpSync(rlMod, to, { recursive: true });
    for (const f of fs.readdirSync(to, { recursive: true })) if (/\.lua$/.test(f)) { const p = path.join(to, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/25300/g, String(25301 + i))); }
    const g = spawn(path.join(install, 'Bin64/BeamNG.drive.x64.exe'), ['-userpath', user], { cwd: install, stdio: 'ignore' }); g.user = user; return g;
  });
  // The map pictures, which the app only shares with the player's own game.
  setTimeout(() => games.forEach((g, i) => { const from = path.join(out, `p${i + 1}/maps`), to = path.join(g.user, 'current/mods/unpacked/convoy/ui/convoy/maps'); fs.mkdirSync(to, { recursive: true }); for (const f of fs.readdirSync(from)) if (/-small/.test(f)) { fs.copyFileSync(path.join(from, f), path.join(to, f)); fs.copyFileSync(path.join(from, f), path.join(to, f.replace('-small', ''))); } }), 6000);
  behind(games.map(g => g.pid));
  fs.writeFileSync(path.join(out, 'pid'), games.map(g => g.pid).join(' ')); console.log('games', games.map(g => g.pid).join(' '));
  const stop = () => { games.forEach(g => g.kill()); apps.forEach(p => p.kill()); };
  if (process.env.MENU) { await A.call('set', { playerName: 'Host', router: false }); await B.call('set', { playerName: 'Sam' }); await A.until('S.play.up', 200000); await B.until('S.play.up', 200000); console.log('both at the main menu'); }
  else {
  await A.call('set', { map: process.env.MAP || '/levels/smallgrid/info.json', playerName: 'Host', lobbyName: 'Two games', router: false }); await B.call('set', { playerName: 'Sam' });
  await A.call('openLobby'); await A.until('S.play.ready', 240000); console.log('host is in');
  let t = Date.now(); await B.call('join', await A.js('S.prefs.code')); await B.until(`S.joining.phase==='joined'`, 90000); console.log('friend connected after', Date.now() - t, 'ms', await B.js('S.joining.relay ? "through the backup route" : "directly"'));
  t = Date.now(); await B.until('S.play.ready', 180000); console.log('friend is in after', Math.round((Date.now() - t) / 1000), 's');
  }
  // How smooth the last stretch was, in both games.
  const perf = async name => {
    for (const [X, tap, who] of [[A, taps[0], 'host '], [B, taps[1], 'friend']]) {
      await X.call('testLua', `for _, n in ipairs(scenetree.findClassObjects("BeamNGVehicle") or {}) do local v = scenetree.findObject(n) if v then v:queueLuaCommand("if convoyCar and convoyCar.perf then convoyCar.perf() end") end end`);
      await wait(500); await X.call('testPerf', name); await wait(700);
      const r = fs.readFileSync(tap, 'utf8').trim().split('\n').map(l => JSON.parse(l).data).filter(d => d && d.perf === name).at(-1); if (!r) { console.log(name, who, 'no answer'); continue; }
      const f = [...r.frames].sort((x, y) => x - y), q = p => f[Math.min(f.length - 1, Math.floor(f.length * p))] || 0, sum = f.reduce((x, y) => x + y, 0), b = r.busy;
      console.log(name.padEnd(12), who, `${(1000 * f.length / sum).toFixed(0)} fps, half ${q(.5).toFixed(1)} ms, 99% ${q(.99).toFixed(1)}, worst ${f.slice(-4).reverse().map(x => x.toFixed(0)).join('/')} | convoy ${(b.reduce((x, y) => x + y, 0) / b.length).toFixed(2)} avg ${Math.max(...b).toFixed(1)} worst | ` +
        Object.values(r.cars).filter(c => c.mode).map(c => c.mode + ' ' + Object.entries(c).filter(([, v]) => v.n).map(([k, v]) => `${k} ${(v.sum / v.n).toFixed(3)}/${v.max.toFixed(1)}`).join(' ')).join('; '));
    }
  };
  // How far the friend's copy is from the real car at the same moment, which is what a player sees.
  const every = code => `for _, n in ipairs(scenetree.findClassObjects("BeamNGVehicle") or {}) do local v = scenetree.findObject(n) if v then v:queueLuaCommand("if convoyCar and convoyCar.trace then ${code} end") end end`;
  const fresh = async () => { for (const X of [A, B]) await X.call('testLua', every('convoyCar.trace()')); await wait(900); };
  const truth = async what => {
    const from = taps.map(f => fs.statSync(f).size); await fresh();
    const [a, b] = taps.map((f, i) => fs.readFileSync(f).subarray(from[i]).toString().trim().split('\n').map(l => JSON.parse(l).data).filter(d => d && d.trace && d.trace.length > 20));
    const line = (own, copy, who) => { if (!own || !copy) return console.log(what, who, 'missing');
      const d = [], fps = copy.trace.length / (copy.trace.at(-1)[0] - copy.trace[0][0]); let k = 0;
      for (const [t, ...p] of copy.trace) { while (k < own.trace.length - 1 && own.trace[k + 1][0] < t) k++; const x = own.trace[k], y = own.trace[k + 1]; if (!y || x[0] > t) continue; const f = (t - x[0]) / (y[0] - x[0]); d.push(Math.hypot(...p.map((v, i) => v - x[i + 1] - (y[i + 1] - x[i + 1]) * f)) * 100); }
      d.sort((x, y) => x - y); console.log(what.padEnd(16), who, `off by ${(d.reduce((x, y) => x + y, 0) / d.length).toFixed(0)} cm avg, 95% ${d[Math.floor(d.length * .95)]?.toFixed(0)}, worst ${d.at(-1)?.toFixed(0)}, ${fps.toFixed(0)} fps`); };
    // Each player's car that moved the most, and the other game's copy of that same car.
    const far = t => Math.max(...[1, 2].map(i => { const v = t.map(x => x[i]); return Math.max(...v) - Math.min(...v); }));
    const pair = (mine, theirs, who) => { const own = mine.filter(d => d.mode === 'mine').sort((x, y) => far(y.trace) - far(x.trace))[0]; line(own, theirs.find(d => d.mode === 'theirs' && d.slot === own?.slot), who); };
    pair(a, b, 'host  '); pair(b, a, 'friend');
  };
  const report = async what => {
    const read = f => { const s = fs.readFileSync(f, 'utf8').trim().split('\n').slice(-40).map(x => JSON.parse(x)).filter(r => r.data?.shape); const last = {}; for (const r of s) last[r.vid] = r; return Object.values(last); };
    await A.call('testReport'); await link2(); await wait(800); const a = read(taps[0]), b = read(taps[1]);
    const d = (own, copy, n) => { if (!own || !copy) return console.log(what, n, 'missing'); const m = new Map(own.data.shape), s = copy.data.shape.map(([c, v]) => Math.abs(v - m.get(c))).filter(x => x < 3000);
      console.log(what.padEnd(18), n, `copy off ${(copy.data.err * 100).toFixed(1)} cm avg ${(copy.data.max * 100).toFixed(0)} worst, shape ${(s.reduce((x, y) => x + y, 0) / s.length / 10).toFixed(1)} cm, speed ${(own.data.speed * 3.6).toFixed(0)}/${(copy.data.speed * 3.6).toFixed(0)}, broken ${own.data.broken}/${copy.data.broken}, damage ${Math.round(own.data.damage)}/${Math.round(copy.data.damage)}, jumps ${copy.data.jumps}, ${copy.data.fps.toFixed(0)} fps`); };
    d(a.filter(r => r.own).at(-1), b.filter(r => !r.own).at(-1), 'host '); d(b.filter(r => r.own).at(-1), a.filter(r => !r.own).at(-1), 'friend');
  };
  const link2 = () => B.call('testReport');
  try { const said = f => fs.readFileSync(f, 'utf8').split('\n').filter(l => /convoytest|\|E\|.*convoy/.test(l)).map(l => l.slice(0, 300)); await plan({ A, B, out, logA: () => said(path.join(games[0].user, 'current/beamng.log')), logB: () => said(path.join(games[1].user, 'current/beamng.log')), a: rl(25301), b: rl(25302), report, perf, truth, fresh, wait }); } catch (e) { console.log('FAILED', e.stack); }
  if (process.env.KEEP) return process.exit();
  await B.call('leave'); await A.call('closeLobby'); stop(); setTimeout(() => process.exit(), 800);
};
if (require.main === module) module.exports(async ({ a, b, report, perf, wait }) => {
  await wait(8000); const st = async r => (await r({ cmd: 'player_state' })), ia = await st(a), ib = await st(b); console.log('a', JSON.stringify(ia).slice(0, 200)); console.log('b', JSON.stringify(ib).slice(0, 200));
  await a({ cmd: 'spawn_player', model: 'etk800', pos: [60, 0, 1], dir: [0, 1] }); await b({ cmd: 'spawn_player', model: 'pickup', pos: [60, 60, 1], dir: [0, 1] }); await wait(9000);
  for (const r of [a, b]) for (const v of (await r({ cmd: 'vehicles' })).vehicles) console.log(r === a ? 'game 1' : 'game 2', v.model, v.player ? '(driving)' : '', v.pos.map(x => x.toFixed(1)).join(' '));
  let A = (await st(a)).id, B = (await st(b)).id;
  const at = async () => { const [x, y] = await Promise.all([a({ cmd: 'vehicles' }), b({ cmd: 'vehicles' })]); return [x, y].map(g => g.vehicles.filter(v => v.pos[0] > 20).map(v => `${v.model} y=${v.pos[1].toFixed(1)} v=${v.vel[1].toFixed(1)}`).join('  ')).join('   ||   '); };
  await report('parked'); await perf('parked'); await wait(6000); await perf('idle');
  const go = async (ca, cb, s, show) => { for (let i = 0; i < s * 5; i++) { await Promise.all([ca && a({ cmd: 'control', controls: { [A]: ca } }), cb && b({ cmd: 'control', controls: { [B]: cb } })]); await wait(180); if (show && i % 2 === 0) console.log('   ', await at()); } };
  await go([0, 1, 0, 0], [0, 0, 0, 0], 8, !!process.env.SHOW); await perf('rear-end'); await report('rear-ended'); await go([0, 0, 1, 1], [0, 0, 0, 1], 4); await a({ cmd: 'spawn_player', model: 'etk800', pos: [90, 0, 1], dir: [0, 1] }); await b({ cmd: 'spawn_player', model: 'etk800', pos: [90, 150, 1], dir: [0, -1] }); await wait(6000); await perf('spawning'); A = (await st(a)).id; B = (await st(b)).id; await go([0, 1, 0, 0], [0, 1, 0, 0], 8, !!process.env.SHOW); await perf('head-on'); await report('head-on'); await go([0, 0, 0, 1], [0, 0, 0, 1], 5); await report('settled'); console.log('   ', await at());
});
