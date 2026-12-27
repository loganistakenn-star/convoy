// Game modes, played with pretend cars, and a check of the in-game scripts.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
test.after(() => setTimeout(() => process.exit(), 200).unref());
const { Modes, LIST } = require('../src/modes');
const { World, check } = require('../src/lobby');

function table(n) {
  const cars = Array.from({ length: n }, (_, i) => ({ pid: i, name: 'P' + i, pos: [i * 100, 0, 0], vel: [9, 0, 0] })), said = [], sent = [];
  let now = 1000;
  const m = new Modes({ cars: () => cars, tell: (pid, x) => sent.push([pid, x]), all: x => sent.push(['all', x]), say: t => said.push(t), clock: () => now });
  const run = (s, each) => { for (let i = 0; i < s * 10; i++) { now += 100; each && each(); m.tick(); } };
  return { cars, said, sent, m, run, last: pid => sent.filter(x => x[0] === pid).at(-1)[1] };
}
test('race', () => {
  const t = table(2); t.m.start('race', { points: [[0, 500, 0], [0, 900, 0]], grid: [[1, 1, 1, 0, 1], [2, 2, 2, 0, 1]] });
  assert.equal(t.sent.filter(x => x[1].t === 'grid').length, 2); t.run(5); assert.equal(t.last(0).hold[0], true, 'held at the start');
  t.run(4); assert.equal(t.last(0).hold[0], false); t.cars[1].pos = [0, 900, 0]; t.run(1); assert.equal(t.last(1).next[1], 0, 'no skipping ahead');
  t.cars[1].pos = [0, 500, 0]; t.run(1); t.cars[1].pos = [0, 900, 0]; t.run(1); assert.match(t.said.at(-1), /P1 finished/);
  t.run(61); assert.equal(t.last(0).phase, 'over'); assert.match(t.said.at(-1), /P1 wins/); t.run(16); assert.equal(t.m.game, null); assert.equal(t.sent.at(-1)[1].phase, undefined);
});
test('tag passes on a touch, once', () => {
  const t = table(3); t.m.start('tag'); t.run(9); const it = t.m.game.players.find(p => p.role === 'it').pid, other = (it + 1) % 3;
  t.cars[it].pos = [...t.cars[other].pos]; t.run(1); assert.equal(t.m.game.players.find(p => p.role === 'it').pid, other); t.run(2); assert.equal(t.m.game.players.find(p => p.role === 'it').pid, other);
});
test('cops arrest a stopped robber', () => {
  const t = table(3); t.m.start('cops'); t.run(9); const cop = t.m.game.players.find(p => p.role === 'cop').pid;
  for (const c of t.cars) if (c.pid !== cop) { c.pos = [...t.cars[cop].pos]; } t.run(4); assert.equal(t.m.game.phase, 'play', 'moving robbers are safe');
  for (const c of t.cars) c.vel = [0, 0, 0]; t.run(4); assert.match(t.said.at(-1), /police win/i);
});
test('derby', () => {
  const t = table(3); t.m.start('derby'); t.run(9); t.cars[0].vel = [0, 0, 0]; t.run(11); assert.ok(t.said.includes('P0 is out')); t.m.reset(1); t.run(1); assert.match(t.said.at(-1), /P2 wins/);
});
test('hide and seek', () => {
  const t = table(2); t.m.start('hide'); t.run(20); const it = t.m.game.players.find(p => p.role === 'it').pid; assert.equal(t.last(it).hold[it], true); assert.equal(t.last(it).hideNames, true);
  t.cars[1 - it].pos = [...t.cars[it].pos]; t.run(10); assert.equal(t.m.game.phase, 'play', 'not found while hiding'); t.run(30); assert.match(t.said.at(-1), /found/);
});
test('too few players, and someone leaving', () => { const t = table(1); assert.throws(() => t.m.start('tag'), /at least 2/); const u = table(2); u.m.start('tag'); u.m.left(1); assert.equal(u.m.game, null); assert.equal(LIST.length, 5); });
test('new messages are checked', () => {
  assert.equal(check({ t: 'chat', text: ' hi\u0000\u202e there ' }, 2).text, 'hi   there');
  assert.equal(check({ t: 'env', env: { gravity: 'os.exit()', time: 0.5 } }, 2).env.gravity, undefined);
  assert.equal(check({ t: 'parts', slot: 0, d: { a: 'x") os.exit(' } }, 2), null);
  assert.equal(check({ t: 'gone', slot: 100 }, 2, 0), null, 'only the host has traffic'); assert.ok(check({ t: 'gone', slot: 101 }, 2, 5)); assert.ok(check({ t: 'gone', slot: 21 }, 2));
  const w = new World(); assert.equal(w.apply(1, { t: 'env', env: {} }), false, 'only the host sets the weather');
});
test('in-game scripts are valid and use no unknown names', () => {
  const lp = require('luaparse'), G = path.join(__dirname, '../game/mod/lua');
  const known = new Set('M core_input_bindings core_input_actions require tonumber tostring type pairs ipairs pcall string table math os bit next vec3 quat quatFromDir jsonEncode jsonDecode obj v electrics input controller beamstate hydros mapmgr ai extensions tableSize tableSizeC log be core_vehicles core_vehicle_manager core_modmanager core_environment core_camera freeroam_freeroam gameplay_traffic getObjectByID getPlayerVehicle getMissionFilename worldReadyState ui_message FS scenetree shallowcopy debugDrawer String ColorF ColorI map spawn setExtensionUnloadMode beamng_versionb WorldBillboardRenderer photoModeOpen thrusters setCEFTyping'.split(' '));
  for (const f of ['ge/extensions/convoy.lua', 'vehicle/extensions/convoyCar.lua']) {
    const ast = lp.parse(fs.readFileSync(path.join(G, f), 'utf8'), { luaVersion: 'LuaJIT', scope: true });
    assert.deepEqual(ast.globals.map(g => g.name).filter(n => !known.has(n)), [], f);
  }
});
