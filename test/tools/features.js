// Traffic, weather, chat, doors, a race and a crowd of friends' cars, in the real game.
const { execFileSync } = require('child_process'), path = require('path');
const grab = n => { try { console.log(n, execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(process.env.TEMP, 'shot.ps1'), path.join(process.argv[2], n)]).toString().trim()); } catch (e) { console.log('no picture', e.message.slice(0, 200)); } };
require('./robot')(async ({ rl, wait, report, h, g, gen, say, seen }) => {
  await wait(8000); console.log('messages so far', JSON.stringify(seen)); console.log('weather', JSON.stringify(say.find(m => m.t === 'env')));
  const cars = async () => (await rl({ cmd: 'vehicles' })).vehicles?.map(v => v.model + (v.player ? '*' : '')).join(', '); console.log('cars', await cars());
  const G = { g: gen() }; g.say({ ...G, t: 'chat', text: 'hello "there" \\ <b>x</b> %41 \' ]]' }); g.say({ ...G, t: 'chat', text: 'nice car' }); await wait(1500);
  await report('before race'); await h.call('testDo', { what: 'race', km: 2 }); await wait(4000); grab('g1-countdown.png'); await wait(7000); grab('g2-race.png');
  const md = say.filter(m => m.t === 'mode').at(-1); console.log('mode', md && JSON.stringify({ ...md, points: md.points?.length, rows: md.rows }).slice(0, 500), 'grid', JSON.stringify(say.find(m => m.t === 'grid')));
  console.log('said:', say.filter(m => m.t === 'say').map(m => m.text).join(' | ')); await report('in race'); await h.call('testDo', { what: 'stop' }); await wait(800);
  console.log('stopped:', JSON.stringify(say.filter(m => m.t === 'mode').at(-1)));
  console.log('friend sees host', await h.js('JSON.stringify(S.hosting.players)'));
});
