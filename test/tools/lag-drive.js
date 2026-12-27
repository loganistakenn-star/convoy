// CONVOY_FAKE_LAG=60,40,0.02 node test/tools/lag-drive.js <out dir> : driving and crashing over a slow, uneven connection.
require('./two-games')(async ({ a, b, truth, fresh, report, perf, wait }) => {
  await wait(6000);
  const id = async r => (await r({ cmd: 'player_state' })).id;
  const go = async (I, J, ca, cb, s) => { for (let i = 0; i < s * 6; i++) { const w = wait(165); await Promise.all([ca && a({ cmd: 'control', controls: { [I]: ca } }), cb && b({ cmd: 'control', controls: { [J]: cb } })]); await w; } };
  await a({ cmd: 'spawn_player', model: 'etk800', pos: [0, 0, 1], dir: [0, 1] }); await b({ cmd: 'spawn_player', model: 'etk800', pos: [120, 0, 1], dir: [0, 1] }); await wait(9000);
  let I = await id(a), J = await id(b); await fresh();
  for (const [name, c, s] of [['full throttle', [0, 1, 0, 0], 6], ['corner', [.12, .6, 0, 0], 5], ['slalom', null, 0], ['braking', [0, 0, 1, 0], 4]]) {
    if (c) await go(I, J, c, c, s); else for (const x of [-.2, .2, -.2, .2]) await go(I, J, [x, .5, 0, 0], [x, .5, 0, 0], 1.2);
    await truth(name);
  }
  await perf('driving');
  for (const lane of [300, 330, 360]) {
    await a({ cmd: 'spawn_player', model: 'etk800', pos: [lane, 0, 1], dir: [0, 1] }); await b({ cmd: 'spawn_player', model: 'etk800', pos: [lane + .5, 110, 1], dir: [0, -1] }); await wait(8000);
    I = await id(a); J = await id(b); await fresh(); await report('before');
    await go(I, J, [0, 1, 0, 0], [0, 1, 0, 0], 6); await truth('head-on'); await go(I, J, [0, 0, 0, 1], [0, 0, 0, 1], 4); await truth('after it'); await report('after it');
  }
});
