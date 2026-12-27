// What players may send each other, who gets which car's movement, and a check of the in-game scripts.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
test.after(() => setTimeout(() => process.exit(), 200).unref());
const { World, check, HostLobby } = require('../src/lobby'), { MOVE_SIZE } = require('../src/link');

test('new messages are checked', () => {
  assert.equal(check({ t: 'chat', text: ' hi\u0000\u202e there ' }, 2).text, 'hi   there');
  assert.equal(check({ t: 'env', env: { gravity: 'os.exit()', time: 0.5 } }, 2).env.gravity, undefined);
  assert.equal(check({ t: 'parts', slot: 0, d: { a: 'x") os.exit(' } }, 2), null);
  assert.equal(check({ t: 'gone', slot: 100 }, 2, 0), null, 'only the host has traffic'); assert.ok(check({ t: 'gone', slot: 101 }, 2, 5)); assert.ok(check({ t: 'gone', slot: 21 }, 2));
  const w = new World(); assert.equal(w.apply(1, { t: 'env', env: {} }), false, 'only the host sets the weather');
});
test('a watched friend is sent as often as a car next to you', () => {
  const link = Object.assign(new (require('events'))(), { send() {}, move() {} }), l = new HostLobby({ link, name: 'Host', settings: { maxCars: 2, mods: [] } }), sent = [];
  const pose = x => [x, 0, 0, 0, 1, 0, 0, 0, 1], peer = {}; l.host = { peers: new Map([[1, peer]]), move: (p, b) => sent.push(b), send() {} };
  peer.pid = 1; l.players.set(1, { pid: 1, name: 'A', peer, ready: true });
  l.world.apply(0, { t: 'car', slot: 0, spec: { pose: pose(5000), config: {} } }); l.world.apply(1, { t: 'car', slot: 0, spec: { pose: pose(0), config: {} } });
  const b = Buffer.alloc(MOVE_SIZE); b[0] = 1; b.writeFloatLE(5000, 16); const car = l.world.moved(0, b), real = performance.now; let now = 1e6; performance.now = () => now;
  const second = () => { sent.length = 0; for (let i = 0; i < 60; i++) { now += 1000 / 60; l._spread(b, car, null); } return sent.length; };
  try { assert.ok(second() <= 2, 'far away: once a second'); l._from(peer, { t: 'watch', pid: 0, g: 1 }); assert.ok(second() >= 55, 'watched: every update'); l._from(peer, { t: 'watch', g: 1 }); assert.ok(second() <= 2); l._from(peer, { t: 'watch', pid: 99, g: 1 }); assert.equal(l.players.get(1).watch, null); } finally { performance.now = real; }
});
test('in-game scripts are valid and use no unknown names', () => {
  const lp = require('luaparse'), G = path.join(__dirname, '../game/mod/lua');
  const known = new Set('M core_input_bindings core_input_actions require tonumber tostring type pairs ipairs pcall string table math os bit next vec3 quat quatFromDir jsonEncode jsonDecode obj v electrics input controller beamstate hydros mapmgr ai extensions tableSize tableSizeC log be core_vehicles core_vehicle_manager core_modmanager core_environment core_camera freeroam_freeroam gameplay_traffic getObjectByID getPlayerVehicle getMissionFilename worldReadyState ui_message FS scenetree shallowcopy castRayStatic commands core_input_actionFilter setCameraPosRotFovNearClipC spawn setExtensionUnloadMode beamng_versionb WorldBillboardRenderer photoModeOpen thrusters setCEFTyping'.split(' '));
  for (const f of ['ge/extensions/convoy.lua', 'vehicle/extensions/convoyCar.lua']) {
    const ast = lp.parse(fs.readFileSync(path.join(G, f), 'utf8'), { luaVersion: 'LuaJIT', scope: true });
    assert.deepEqual(ast.globals.map(g => g.name).filter(n => !known.has(n)), [], f);
  }
});
