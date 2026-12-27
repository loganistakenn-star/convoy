// The driving part of the robot test.
require('./robot')(async ({ rl, wait, report, h }) => {
  const vs = await rl({ cmd: 'vehicles' }); console.log('cars in game:', JSON.stringify(vs).slice(0, 600));
  const me = (await rl({ cmd: 'player_state' })); console.log('player', JSON.stringify(me).slice(0, 300));
  const id = me.id ?? me.player?.id ?? vs.vehicles?.[0]?.id;
  const drive = async (s, t, b, sec, p = 0) => { for (let i = 0; i < sec * 5; i++) { await rl({ cmd: 'control', controls: { [id]: [s, t, b, p] } }); await wait(190); } };
  await report('settling'); await wait(3000); await report('parked');
  await drive(0, 1, 0, 5); await report('full throttle');
  await drive(0.25, 0.6, 0, 5); await report('turning');
  await drive(-0.6, 0.8, 0, 5); await report('hard turn');
  await drive(0, 0, 1, 3); await report('braking');
  await drive(0, 0, 1, 4); await report('reversing');
  await drive(0, 0, 0, 2, 1); await report('stopped');
  const s = (await rl({ cmd: 'control', controls: {} })); const pos = s.player?.pos || [0, 0, 1];
  await rl({ cmd: 'control', controls: {}, teleports: [{ id, pos: [pos[0], pos[1], pos[2] + 14], dir: [0.3, 1], raw: true }] });
  await wait(2500); await report('dropped 14 m'); await wait(5000); await report('after the crash');
  await drive(0.2, 1, 0, 4); await report('driving it damaged');
});
