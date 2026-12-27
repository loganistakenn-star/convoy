// Many friends at once in the real game: frame rate, following and the sleep of faraway cars.
require('./robot')(async ({ rl, wait, report, h, more }) => {
  const id = (await rl({ cmd: 'player_state' })).id;
  const drive = async (s, t, b, sec) => { for (let i = 0; i < sec * 5; i++) { await rl({ cmd: 'control', controls: { [id]: [s, t, b, 0] } }); await wait(190); } };
  await report('1 friend');
  const N = Number(process.env.FRIENDS || 11); for (let i = 0; i < N; i++) await more((i % 4) * 8 - 12, 14 + Math.floor(i / 4) * 12);
  await wait(15000); console.log('cars in game', (await rl({ cmd: 'vehicles' })).vehicles?.length); await report('parked crowd'); await drive(0, 0.7, 0, 6); await report('driving crowd');
  await drive(0, 0, 1, 3); await more(1500, 0); await wait(9000); await report('one far away');
  const far = (await rl({ cmd: 'vehicles' })).vehicles?.length; console.log('cars in game', far); console.log(await h.js('S.hosting.players.length'), 'in the lobby');
});
