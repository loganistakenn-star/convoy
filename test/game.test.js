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
test('friends can swap cars, and only when asked', () => {
  const got = [[], []], link = Object.assign(new (require('events'))(), { send: m => got[0].push(m), move() {} }), l = new HostLobby({ link, name: 'Host', settings: { maxCars: 2, mods: [] } }), peer = { pid: 1 };
  l.host = { peers: new Map([[1, peer]]), move() {}, send: (_, m) => got[1].push(m) }; l.players.set(1, { pid: 1, name: 'A', peer, ready: true });
  const pose = [0, 0, 0, 0, 1, 0, 0, 0, 1], say = (pid, m) => pid ? l._from(peer, { ...m, g: 1 }) : link.emit('msg', { ...m, g: 1 });
  say(0, { t: 'car', slot: 0, spec: { model: 'mine', pose, config: {} } }); say(1, { t: 'car', slot: 1, spec: { model: 'yours', pose, config: {} } }); say(1, { t: 'damage', slot: 1, b: [3], l: [] });
  say(1, { t: 'answer', what: 'swap', to: 0, yes: true }); assert.equal(l.world.cars.get('0:0').spec.model, 'mine', 'nobody asked');
  say(0, { t: 'ask', what: 'swap', to: 1 }); assert.deepEqual(got[1].at(-1), { t: 'ask', what: 'swap', pid: 0 });
  say(1, { t: 'answer', what: 'swap', to: 0, yes: true });
  assert.equal(l.world.cars.get('0:0').spec.model, 'yours'); assert.ok(l.world.cars.get('0:0').b.has(3), 'dents stay with the car'); assert.equal(l.world.cars.get('1:1').spec.model, 'mine');
  const s = got[1].find(m => m.t === 'swap'); assert.equal(s.car.spec.model, 'yours', 'the giver learns what the other now drives');
  say(1, { t: 'gone', slot: 1 }); assert.ok(l.world.cars.has('1:1'), 'late news about the old car is ignored'); say(1, { t: 'gone', slot: 1, w: s.w }); assert.ok(!l.world.cars.has('1:1'));
  assert.equal(check({ t: 'mark', pos: [1, 'x', 2] }, 2), null); assert.equal(check({ t: 'ask', what: 'here', pose: [1] }, 2), null); assert.equal(check({ t: 'ride', pid2: 1, slot2: 0, seat: 'a") b' }, 2), null);
  clearInterval(l.farTimer);
});
test('a chase runs from start to finish and survives whatever players do', () => {
  const real = performance.now; let now = 1e6; performance.now = () => now;
  const got = [[], [], []], link = Object.assign(new (require('events'))(), { send: m => got[0].push(m), move() {} }), l = new HostLobby({ link, name: 'Host', settings: { maxCars: 2, mods: [] } }), c = l.chase, peers = [null, { pid: 1 }, { pid: 2 }];
  l.host = { peers: new Map([[1, peers[1]], [2, peers[2]]]), move() {}, send: (p, m) => got[p.pid].push(m) };
  const pose = x => [x, 0, 0, 0, 1, 0, 0, 0, 1], last = (i, t) => got[i].filter(m => m.t === t).at(-1);
  const add = pid => { if (pid) l.players.set(pid, { pid, name: 'P' + pid, peer: peers[pid], ready: true }); l.players.get(pid).ready = true; l.world.apply(pid, { t: 'car', slot: 0, spec: { pose: pose(pid * 1000), config: {} } }); if (pid) c.added(pid); };
  const move = (pid, x, v) => { const b = Buffer.alloc(MOVE_SIZE); b[0] = 1; b[1] = pid; b.writeFloatLE(x, 16); b.writeInt16LE(v * 64, 40); l.world.moved(pid, b); c.moved(pid, b); };
  const run = s => { for (let i = 0; i < s * 10; i++) { now += 100; c._tick(); } };
  const begin = () => { c.start(); clearInterval(c.timer); c.heard(0, { do: 'spot', n: c.n, poses: [pose(0), pose(1), pose(2)] }); for (const p of [0, 1, 2]) c.heard(p, { do: 'set', n: c.n }); run(4.3); };
  try {
    add(0); assert.throws(() => c.start(), /cop/); add(1); add(2); assert.deepEqual([...c.sides.values()], ['run', 'cop', 'cop']);
    c.set({ join: true, turns: true, minutes: 3, sweep: 5, head: 5 }); begin(); assert.equal(c.phase, 'head');
    move(0, 0, 30); move(1, 500, 30); move(2, 900, 30); run(5.2); assert.equal(c.phase, 'go');
    run(5); assert.equal(last(1, 'blips').who, 'run', 'cops hear about runners only'); assert.equal(last(0, 'blips').who, 'cop'); assert.ok(!got[1].some(m => m.t === 'blips' && m.who === 'cop'));
    move(1, 5, 0); move(0, 0, 20); run(1); assert.ok(!c.busted.size, 'a moving runner is not arrested'); move(0, 0, 0); run(2); assert.ok(!c.busted.size); run(1.3);
    assert.equal(c.busted.get(0).by, 1); assert.equal(c.phase, 'over'); assert.equal(c.win, 'cop'); assert.deepEqual([...c.sides.values()], ['cop', 'run', 'cop'], 'the next player runs'); assert.equal(c.score.get(1).busts, 1);
    // nobody is caught
    move(0, 0, 0); move(1, 5000, 0); move(2, 900, 0); begin(); run(5.2 + 181); assert.equal(c.win, 'run'); assert.equal(c.score.get(1).escapes, 1);
    run(46); assert.equal(c.phase, 'idle', 'the round clears itself');
    // games that never answer do not hold it up
    c.start(); clearInterval(c.timer); run(5.2); assert.ok(c.poses); run(21); assert.equal(c.phase, 'count'); run(10); assert.equal(c.phase, 'go');
    // the only runner leaves
    const r = [...c.roles].find(([, x]) => x === 'run')[0]; assert.equal(r, 2); l.players.delete(2); c.left(2); assert.equal(c.phase, 'idle'); assert.equal(last(1, 'chase').gone, true); assert.ok([...c.sides.values()].includes('run'), 'someone else runs next');
    // what a friend's app lets through
    const ok = require('../src/chase').clean; assert.equal(ok({ t: 'chase', n: 1, phase: 'boom', left: 1 }), null); assert.deepEqual(ok({ t: 'blips', who: 'run', every: 5000, list: [[1, 0, 0, 0, 0, 1, 'x'], [1, 0, 0, 0, 0, 1, 2]] }).list.length, 1);
    const s = last(1, 'chase'); assert.equal(ok(s).n, s.n); assert.equal(ok({ ...s, poses: { 1: [1, 2] } }).poses[1], undefined);
  } finally { performance.now = real; c.reset(); clearInterval(l.farTimer); }
});
test('in-game scripts are valid and use no unknown names', () => {
  const lp = require('luaparse'), G = path.join(__dirname, '../game/mod/lua');
  const known = new Set('M map unpack ui_apps_minimap_minimap ColorF core_quickAccess simTimeAuthority guihooks core_input_bindings core_input_actions require tonumber tostring type pairs ipairs pcall string table math os bit next vec3 quat quatFromDir jsonEncode jsonDecode obj v electrics input controller beamstate hydros mapmgr ai extensions tableSize tableSizeC log be core_vehicles core_vehicle_manager core_modmanager core_environment core_camera freeroam_freeroam gameplay_traffic getObjectByID getPlayerVehicle getMissionFilename worldReadyState ui_message FS scenetree shallowcopy castRayStatic commands core_input_actionFilter setCameraPosRotFovNearClipC spawn setExtensionUnloadMode beamng_versionb WorldBillboardRenderer photoModeOpen thrusters setCEFTyping gameplay_seatOccupants core_replay ui_missionInfo ui_router gameplay_rawPois gameplay_walk core_groundMarkers freeroam_bigMapMode ui_apps_minimap_utils translateDistance fillActionLabels Engine debugDrawer color deepcopy settings dumps'.split(' '));
  for (const f of ['ge/extensions/convoy.lua', 'ge/extensions/convoyParts/together.lua', 'ge/extensions/convoyParts/chase.lua', 'vehicle/extensions/convoyCar.lua']) {
    const ast = lp.parse(fs.readFileSync(path.join(G, f), 'utf8'), { luaVersion: 'LuaJIT', scope: true });
    assert.deepEqual(ast.globals.map(g => g.name).filter(n => !known.has(n)), [], f);
  }
});

test('a game that lost track of the lobby is told again', async () => {
  const got = [], link = Object.assign(new (require('events'))(), { up: true, every: 20, send: m => got.push(m), move() {} }), l = new HostLobby({ link, name: 'Host', settings: { maxCars: 2, mods: [] } });
  const count = t => got.filter(m => m.t === t).length, wait = ms => new Promise(r => setTimeout(r, ms));
  await wait(70); assert.equal(count('there'), 0);                       // nothing to ask before the lobby is open
  l.start(); await wait(70); assert.ok(count('there') > 0); assert.equal(count('session'), 1);
  link.emit('msg', { t: 'lost', g: 9 }); assert.equal(count('session'), 1); // about an older map
  link.emit('msg', { t: 'lost', g: 1 }); assert.equal(count('session'), 2);
  link.emit('msg', { t: 'ready', g: 1 }); assert.ok(l.players.get(0).ready);
  const n = count('there'); await wait(70); assert.equal(count('there'), n);
  l.close(); link.emit('msg', { t: 'lost', g: 1 }); assert.equal(count('session'), 2);
});
