// Dents, ramming a friend's parked car, and changing the map mid-game.
require('./robot')(async ({ rl, wait, report, h, freeze, seen }) => {
  const spawned = await rl({ cmd: 'spawn_player', model: 'etk800', pos: [40, 0, 1], dir: [0, 1] }); console.log('new car', JSON.stringify(spawned).slice(0, 200));
  await wait(9000);
  let me = await rl({ cmd: 'player_state' }); const id = me.id;
  const vs = await rl({ cmd: 'vehicles' }); console.log('cars:', vs.vehicles?.map(v => v.model + (v.player ? '*' : '')).join(', '));
  const drive = async (s, t, b, sec, p = 0) => { for (let i = 0; i < sec * 5; i++) { await rl({ cmd: 'control', controls: { [id]: [s, t, b, p] } }); await wait(190); } };
  await report('fresh');
  me = await rl({ cmd: 'player_state' }); const p = me.state.pos;
  await rl({ cmd: 'control', controls: {}, teleports: [{ id, pos: [p[0], p[1], p[2] + 12], dir: [0.3, 1], raw: true }] });
  await wait(9000); await report('dropped 12 m');
  // Ram: park the friend 7 m to the side of here, go back, aim at it.
  await rl({ cmd: 'control', controls: {}, teleports: [{ id, pos: [0, 60, p[2] + .3], dir: [0, 1], raw: true }] }); await wait(4000);
  freeze(true); await wait(500);
  await rl({ cmd: 'control', controls: {}, teleports: [{ id, pos: [7, 0, p[2] + .3], dir: [0, 1], raw: true }] }); await wait(2500); await report('before the ram');
  await drive(0, 1, 0, 7); await report('rammed parked friend');
  const all = (await rl({ cmd: 'vehicles' })).vehicles.map(v => ({ me: v.player, pos: v.pos.map(x => +x.toFixed(1)), dmg: Math.round(v.damage), up: +v.up[2].toFixed(2) })); console.log(JSON.stringify(all));
  await wait(3000); await report('settled'); freeze(false);
  await h.call('set', { map: '/levels/gridmap_v2/info.json' }); const t = Date.now(); await h.call('changeMap'); await wait(1500); await h.until('S.play.ready', 120000);
  console.log('new map after', Math.round((Date.now() - t) / 1000), 's'); await wait(12000);
  console.log('cars:', (await rl({ cmd: 'vehicles' })).vehicles?.map(v => v.model + (v.player ? '*' : '')).join(', ')); await report('on the new map');
  await h.shot(require('path').join(process.argv[2], 'host-live.png'));
});
