// Real meeting point, real direct connections, and pretend games on both sides.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), dgram = require('dgram'), crypto = require('crypto');
const C = require('../src/code');
const { Host, Guest } = require('../src/tunnel');
const { Link, MOVE_SIZE } = require('../src/link');
const { HostLobby, GuestLobby, check } = require('../src/lobby');
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await wait(50); } throw new Error('timed out: ' + what); };

// Behaves like the in-game mod.
class FakeGame {
  constructor(port, token) {
    this.got = []; this.moves = []; this.token = token;
    this.s = net.connect(port, '127.0.0.1', () => this.raw({ t: 'hello', token }));
    let b = ''; this.s.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); this.got.push(m); if (m.t === 'session') { this.session = m; } } });
    this.u = dgram.createSocket('udp4'); this.u.on('message', m => this.moves.push({ m, at: performance.now() }));
  }
  raw(m) { this.s.write(JSON.stringify(m) + '\n'); }
  say(m) { this.raw({ ...m, g: this.session.gen }); }
  listen(pid, slot) { this.u.send(Buffer.from([2, pid, slot]), this.session.udp, '127.0.0.1'); }
  move(slot) { const b = Buffer.alloc(MOVE_SIZE); b[0] = 1; b[1] = 99; b[2] = slot; b.writeDoubleLE(performance.now(), 8); this.u.send(b, this.session.udp, '127.0.0.1'); }
  find(t) { return this.got.filter(m => m.t === t); }
}
const car = (slot = 0, model = 'etk800') => ({ t: 'car', slot, spec: { model, pose: [1, 2, 3, 0, 1, 0, 0, 0, 1], config: { parts: {} } } });

test('codes', async () => {
  const c = C.generate();
  assert.equal(C.normalize(c.toLowerCase().replace('-', ' ')), c);
  assert.equal(C.find(`Join my lobby: ${c} now`), c);
  assert.equal(C.normalize('hello'), null);
  const { key } = await C.derive(c);
  assert.deepEqual(C.open(key, C.seal(key, { a: 1 })), { a: 1 });
  assert.equal(C.open(crypto.randomBytes(32), C.seal(key, { a: 1 })), null);
});

test('messages from other players are checked', () => {
  assert.ok(check(car(), 2));
  assert.equal(check(car(2), 2), null, 'too many cars');
  assert.equal(check(car(0, '../../x"); os.exit()'), 2), null, 'bad model name');
  assert.equal(check({ t: 'damage', slot: 0, b: ['x'], l: [] }, 2), null);
  assert.equal(check({ t: 'session', slot: 0 }, 2), null);
});

test('a lobby with two friends', { timeout: 90000 }, async () => {
  const file = path.join(os.tmpdir(), 'convoy-test.zip'); fs.writeFileSync(file, crypto.randomBytes(30 << 20));
  const link = new Link('tok'); await link.start(26001);
  const settings = { name: 'Test', map: '/levels/x/info.json', mapTitle: 'X', maxPlayers: 3, maxCars: 2, mods: [{ file, fileName: 'a.zip', name: 'A', size: 30 << 20, id: 'a' }] };
  const lobby = new HostLobby({ link, name: 'Host', settings });
  const code = C.generate();
  const host = new Host({ filePort: await lobby.serveFiles(), udpPort: 31991, getInfo: () => lobby.info() });
  lobby.attach(host); await host.start(code); lobby.start();
  const hg = new FakeGame(26001, 'tok'); await until(() => hg.session, 'host game session');
  hg.say({ t: 'ready' }); hg.say(car()); hg.say({ t: 'damage', slot: 0, b: [5], l: [7, 0.5] });

  const bad = new FakeGame(26001, 'wrong'); await wait(200); assert.equal(bad.got.length, 0, 'wrong token gets nothing');

  const friends = [];
  for (let i = 0; i < 2; i++) {
    const t0 = performance.now();
    const l = new Link('t' + i); await l.start(26010 + i);
    const g = new Guest(); await g.open(code); assert.equal((await g.lookup()).name, 'Test'); await g.connect();
    const p = new GuestLobby({ link: l, guest: g, name: 'Friend' });
    await new Promise(r => p.once('session', r));
    console.log('friend', i, 'in after', Math.round(performance.now() - t0), 'ms');
    const t1 = performance.now();
    const body = Buffer.from(await (await fetch(`http://127.0.0.1:${g.port}/0`)).arrayBuffer());
    assert.ok(body.equals(fs.readFileSync(file))); console.log('30 MB mod in', Math.round(performance.now() - t1), 'ms');
    p.begin(['a']);
    const game = new FakeGame(26010 + i, 't' + i); await until(() => game.session, 'friend game session');
    friends.push({ l, g, p, game });
  }
  const [a, b] = friends;
  await until(() => a.game.find('damage').length, 'late joiner sees damage');
  assert.deepEqual(a.game.find('damage')[0].b, [5]); assert.equal(a.game.find('car')[0].pid, 0);
  a.game.say(car()); await until(() => b.game.find('car').some(m => m.pid === 1) && hg.find('car').some(m => m.pid === 1), 'friend car reaches everyone');
  assert.deepEqual(lobby.list().map(p => p.name), ['Host', 'Friend', 'Friend 2']);

  // Movement: friend A drives, the host and friend B both watch.
  hg.listen(1, 0); b.game.listen(1, 0); await wait(100);
  for (let k = 0; k < 300; k++) { a.game.move(0); await wait(5); }
  await wait(200);
  for (const [who, g] of [['host', hg], ['friend', b.game]]) {
    const lat = g.moves.map(x => x.at - x.m.readDoubleLE(8)).sort((x, y) => x - y);
    console.log(who, 'got', lat.length, 'of 300, added delay median', lat[lat.length >> 1].toFixed(2), 'ms, worst', lat.at(-1).toFixed(2));
    assert.ok(lat.length > 290); assert.equal(g.moves[0].m[1], 1, 'the host stamps the real driver');
  }

  lobby.change({ ...settings, map: '/levels/y/info.json' });
  await until(() => a.p.session.map.includes('/y/'), 'friends told about the new map');
  a.p.begin([]); await until(() => a.game.session.map.includes('/y/'), 'friend game moves on');
  a.game.raw({ ...car(), g: 1 }); await wait(300); assert.equal(lobby.world.cars.size, 0, 'cars from the old map are ignored');

  const kicked = new Promise(r => b.g.once('kicked', r)); lobby.kick(2); await kicked;
  await until(() => lobby.players.size === 2, 'kicked player gone');
  const ended = new Promise(r => a.g.once('ended', r)); lobby.close(); await host.close(); await ended;
  friends.forEach(f => f.g.close()); fs.rmSync(file);
});

test('a code nobody is hosting', { timeout: 40000 }, async () => {
  const g = new Guest(); await g.open(C.generate());
  await assert.rejects(g.lookup(), /closed/); g.close();
});
test.after(() => setTimeout(() => process.exit(), 300).unref());
