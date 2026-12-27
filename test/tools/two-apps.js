// node test/tools/two-apps.js <out dir> [exe] : a host window and a friend window, end to end, without the game.
// The friend gets an empty pretend BeamNG folder, so the lobby's mods really are downloaded.
const { spawn } = require('child_process'); const path = require('path'), fs = require('fs'), net = require('net');
const cdp = require('./cdp'); const out = path.resolve(process.argv[2]); const root = path.join(__dirname, '../..'); const exe = process.argv[3];
const kids = [], wait = ms => new Promise(r => setTimeout(r, ms));
const start = (name, port, extra = {}) => { const env = { ...process.env, CONVOY_PROFILE: path.join(out, name), CONVOY_NO_GAME: '1', CONVOY_PORT: String(port + 100), ...extra }; const a = [`--remote-debugging-port=${port}`, '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'];
  const p = exe ? spawn(exe, a, { env }) : spawn(require('electron'), [root, ...a], { env }); p.stderr.on('data', d => /Error/.test(d) && !/DevTools|gpu/i.test(d) && console.log(name, String(d).slice(0, 500))); p.on('exit', (c, s) => console.log(name, 'exited', c === null ? s : '0x' + (c >>> 0).toString(16))); kids.push(p); kids.push(spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'behind.ps1'), '-List', String(p.pid), '-Seconds', '400'], { stdio: 'ignore', windowsHide: true })); return cdp(port); };
// Stands in for the game: says hello, then reports the map as loaded.
const game = (dir, port) => { const g = { got: [] }; const token = JSON.parse(fs.readFileSync(path.join(out, dir, 'convoy.json'))).token;
  const s = net.connect(port, '127.0.0.1', () => s.write(JSON.stringify({ t: 'hello', token }) + '\n')); s.setEncoding('utf8'); s.on('error', () => {}); let b = '';
  s.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); g.got.push(m); if (m.t === 'session') { g.map = m.map; g.mods = m.mods; g.gen = m.gen; setTimeout(() => g.say({ t: 'ready' }), 300); } } });
  g.say = m => s.write(JSON.stringify({ ...m, g: g.gen }) + '\n'); return g; };
const car = { t: 'car', slot: 0, spec: { model: 'etk800', pose: [1, 2, 3, 0, 1, 0, 0, 0, 1], config: { parts: {} } } };
(async () => {
  fs.rmSync(out, { recursive: true, force: true });
  const local = path.join(out, 'pretend'), fmods = path.join(local, 'BeamNG/BeamNG.drive/current/mods'); fs.mkdirSync(fmods, { recursive: true });
  const h = await start('host', 9411); const g = await start('friend', 9412, { LOCALAPPDATA: local, CONVOY_FETCH: '1' });
  await h.until('S && S.loaded'); await g.until('S && S.loaded'); await h.shot(out + '/1-home.png');
  await h.js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Open lobby').click()`); await h.until(`document.querySelector('#dlg').open`); await h.shot(out + '/2-name.png');
  await h.js(`shut()`); await h.js(`go('settings')`); await wait(400); await h.shot(out + '/3-settings.png'); await h.js(`go('home')`);
  await h.call('set', { playerName: 'Host', lobbyName: 'Friday night cruise', map: '/levels/west_coast_usa/info.json', router: false }); await g.call('set', { playerName: 'Sam' });
  let t = Date.now(); await h.call('openLobby'); await h.until(`S.hosting && S.hosting.phase!=='starting'`, 60000);
  console.log('host:', await h.js('S.hosting.phase+" "+S.hosting.error+" online:"+S.hosting.online'), Date.now() - t, 'ms');
  const hg = game('host', 9511), code = await h.js('S.prefs.code');
  t = Date.now(); await g.call('join', code.toLowerCase()); await g.until(`['joined','failed','confirm'].includes(S.joining.phase)`); console.log('friend:', await g.js('S.joining.phase+" "+S.joining.error'), Date.now() - t, 'ms');
  const fg = game('friend', 9512); await h.until('S.play.ready'); await g.until('S.play.ready');
  hg.say(car); fg.say(car); await wait(3500);
  await h.call('say', 'Hello from the app'); await g.call('say', 'Hi back'); await wait(600); console.log('chat:', await h.js('S.said.map(m=>m.name+": "+m.text).join(" | ")'), '||', await g.js('S.said.map(m=>m.name+": "+m.text).join(" | ")')); console.log('cars crossed over:', fg.got.some(m => m.t === 'car' && m.pid === 0), hg.got.some(m => m.t === 'car' && m.pid === 1));
  await g.shot(out + '/4-friend.png'); await h.shot(out + '/5-host.png'); console.log('ping', await g.js('S.joining.ping'));
  await h.call('set', { map: '/levels/italy/info.json' }); await h.call('changeMap'); await g.until(`S.joining.info.mapTitle==='Italy'`); await wait(1200); console.log('map change reached both games:', hg.map, fg.map);
  const mod = JSON.parse(await h.js(`JSON.stringify(S.mods.filter(m=>m.size<400e6).sort((a,b)=>a.size-b.size)[0]||null)`));
  if (mod) { await h.call('set', { mods: [mod.file] }); await h.call('changeMap'); await g.until(`S.joining.phase==='confirm'`); await g.shot(out + '/6-mods.png');
    console.log('choices:', await g.js(`[...document.querySelectorAll('#page button')].map(b=>b.textContent).join(' | ')`));
    await g.call('confirmJoin', [0]); await g.until(`S.joining.phase==='joined'`, 20000); await wait(800); console.log('skipped the mod and joined, files here:', fs.readdirSync(fmods).filter(f => /zip/.test(f)).length, 'game told:', JSON.stringify(fg.mods));
    await h.call('changeMap'); await wait(2500); console.log('host changes the map, asked again:', await g.js(`S.joining.phase==='confirm'`));
    await g.call('leave'); await g.call('join', code); await g.until(`S.joining.phase==='confirm'`); await g.js(`document.querySelector('#mod0').click()`); await wait(200); console.log('unticked:', await g.js(`[...document.querySelectorAll('#page button')].map(b=>b.textContent).join(' | ')`)); await g.js(`document.querySelector('#mod0').click()`); await wait(200);
    await g.js(`document.querySelector('#page .panel button.main').click()`); await g.until(`S.joining.phase==='joined'`, 60000); await wait(500); const f = fs.readdirSync(fmods);
    console.log('mod downloaded:', f.join(), 'identical:', fs.readFileSync(path.join(fmods, f[0])).equals(fs.readFileSync(mod.file)), 'game told:', JSON.stringify(fg.mods)); }
  const pid = await g.js('S.joining.me'); await h.call('kick', pid); await g.until(`S.joining.phase==='failed'`); console.log('removed friend sees:', await g.js('S.joining.error'));
  await g.call('join', code); await g.until(`['joined','confirm'].includes(S.joining.phase)`); await h.call('closeLobby'); await g.until(`S.joining.phase==='ended'`); console.log('friend told lobby closed'); await g.call('dismiss');
  await h.call('set', { public: true }); await h.call('openLobby'); await h.until(`S.hosting.phase==='open'`); await g.until('S.lobbies.length>0 && S.recents.some(r=>r.open)', 40000); console.log('public list and friend status:', await g.js('JSON.stringify([S.lobbies,S.recents])')); await g.js(`go('find')`); await wait(400); await g.shot(out + '/8-public.png'); await g.js(`go('home')`); await wait(400); await g.shot(out + '/9-home-friend.png'); await h.call('closeLobby'); await g.until('S.lobbies.length===0'); console.log('gone from the list after closing');
  await g.call('checkConnection'); await g.until('S.health'); console.log(await g.js('S.health.title')); await g.shot(out + '/10-check.png');
  await g.call('join', 'ABCD-EFGH'); await g.until(`S.joining.phase==='failed'`); await g.shot(out + '/7-fail.png'); console.log('wrong code:', await g.js('S.joining.error'));
})().catch(e => console.log('FAILED', e.message)).finally(() => { kids.forEach(k => k.kill()); setTimeout(() => process.exit(), 1500); });
