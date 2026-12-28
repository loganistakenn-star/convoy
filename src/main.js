const { app, BrowserWindow, ipcMain, clipboard, dialog, powerSaveBlocker, Menu, Tray, nativeImage, screen } = require('electron');
const fs = require('fs');
const os = require('os');
const dgram = require('dgram');
const path = require('path');
const crypto = require('crypto');

if (process.env.CONVOY_PROFILE) app.setPath('userData', process.env.CONVOY_PROFILE); // used by tests
const NO_GAME = !!process.env.CONVOY_NO_GAME;                                         // used by tests
const GAME_PORT = Number(process.env.CONVOY_PORT) || 25377;                            // used by tests
if (!app.requestSingleInstanceLock()) { app.quit(); return; }

const codes = require('./code');
const game = require('./game');
const { Host, Guest } = require('./tunnel');
const { Link } = require('./link');
const { HostLobby, GuestLobby } = require('./lobby');
const chase = require('./chase');
const { Finder } = require('./find');
const { check } = require('./check');
const updates = require('./update');
const log = require('./log');

const SITE = 'https://loganistakenn-star.github.io/convoy/'; // turns an invite link into a click
const { openPort } = require('./upnp');

const DATA = app.getPath('userData');
const GAME_FILES = path.join(__dirname, '..', 'game').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- saved settings
const prefsFile = path.join(DATA, 'convoy.json');
const prefs = {
  playerName: '', lobbyName: 'My lobby', map: '/levels/west_coast_usa/info.json', maxPlayers: 6, maxCars: 2, traffic: 0, public: false,
  mods: [], code: codes.generate(), recents: [], router: true, keepMods: true, background: false, tellMe: true,
  chase: { ...chase.DEFAULTS }, tags: { on: true, size: 1, far: 400, style: 2 }, look: { text: 1, calm: false, contrast: false }, size: null, token: crypto.randomBytes(16).toString('hex'),
};
try { Object.assign(prefs, JSON.parse(fs.readFileSync(prefsFile, 'utf8'))); } catch {}
const save = () => {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(prefsFile + '.tmp', JSON.stringify(prefs, null, 2));
  fs.renameSync(prefsFile + '.tmp', prefsFile);
};

// ---------- what the window shows
let win, library = { maps: [], mods: [] }, loaded = false;
let hosting = null;  // { phase, error, online, ... }
let joining = null;  // { phase, code, info, ping, error, progress }
const play = { running: false, note: '', launched: 0, was: false, want: false };
const link = new Link(prefs.token);
const finder = new Finder();
let health = null, checking = false;
const updater = updates(() => push());
let pushTimer;
let gameLooking = false, gameSaw = '';   // whether the Convoy screen is open inside the game
const push = () => { pushTimer ??= setTimeout(() => {
  pushTimer = null;
  const v = view(), text = JSON.stringify(v);
  if (win && !win.isDestroyed() && win.isVisible() && text !== push.saw) { push.saw = text; win.webContents.send('state', v); }
  if (!link.up) gameSaw = '';
  else if (gameLooking) { if (text !== gameSaw) { gameSaw = text; link.show('state', v); } }
  else greet();
}, 80); };
// What the Online tile on the game's main menu shows.
let greeted = '';
function greet() {
  const open = prefs.recents.filter(r => finder.friends.get(r.code)).length, d = { friends: open, lobbies: finder.lobbies.size, inside: !!(hosting || joining), tags: prefs.tags };
  if (JSON.stringify(d) !== greeted) { greeted = JSON.stringify(d); link.show('hello', d); link.send({ t: 'prefs', tags: prefs.tags }); }
}
// A friend opened a lobby while you are driving on your own: the game shows it, with a button to join.
const told = new Set();
function tellFriends() {
  for (const code of told) if (!finder.friends.has(code)) told.delete(code);
  if (!prefs.tellMe || !link.up || hosting || joining) return;
  for (const r of prefs.recents) {
    const f = finder.friends.get(r.code);
    if (!f || told.has(r.code)) continue;
    told.add(r.code);
    if (f.max && f.players >= f.max) continue;
    link.send({ t: 'invite', code: r.code, name: f.by || text(r.name, 40), map: f.map, players: f.players, max: f.max });
  }
}
const said = [];                          // the lobby's chat, newest last
const hear = m => { said.push({ n: (said.at(-1)?.n || 0) + 1, name: m.name || '', pid: m.pid ?? null, text: m.text }); if (said.length > 120) said.shift(); push(); };

function view() {
  const { token, recents, size, ...p } = prefs;
  return {
    prefs: p, loaded, version: app.getVersion(), update: updater.ready, health, checking,
    recents: recents.map(r => ({ ...r, open: finder.friends.get(r.code) || null })),
    lobbies: [...finder.lobbies.values()].filter(l => l.code !== prefs.code).sort((a, b) => b.players - a.players).slice(0, 40).map(({ at, ...l }) => l), ...library, found: !!game.locate().install,
    hosting: hosting && { ...hosting, players: lobby ? lobby.list() : [] },
    joining: joining && { ...joining, players: party ? party.names : [], me: party?.session?.pid },
    chase: lobby ? lobby.chase.view() : party?.chase ? (({ t, left, poses, ...c }) => c)(party.chase) : null,
    said: hosting || joining ? said : [],
    play: { running: play.running, up: link.up, note: play.note, error: play.error, ready: lobby ? lobby.players.get(0).ready : !!party?.ready },
  };
}

// ---------- the game: start it when it is needed. Convoy's in-game mod connects back by itself.
let wantMods = [];
function enterGame(mods) {
  wantMods = mods;
  play.want = true;
  play.was = link.up;
  play.launched = 0;
  play.error = '';
  tick();
}
const installMod = running => game.installMod(process.env.CONVOY_TAP && process.env.CONVOY_MOD || path.join(GAME_FILES, 'mod'), prefs.token, GAME_PORT, running, wantMods);
let ticking = false;
async function tick() {
  if (ticking || NO_GAME || !play.want) return;
  ticking = true;
  try {
    play.running = await game.running();
    let note = '';
    if (link.up) { play.was = true; play.seen = 0; }
    else if (play.running) {
      play.seen ||= Date.now();
      if (Date.now() - Math.max(play.seen, play.launched) > 75000) note = 'restart'; // it was open before Convoy
    } else {
      play.seen = 0;
      if (play.was) note = 'closed';
      else if (!play.launched) {
        installMod(false);
        game.launch();
        play.launched = Date.now();
      } else if (Date.now() - play.launched > 40000) note = 'closed';
    }
    play.note = note;
  } catch (e) { play.note = 'error'; play.error = e.message; play.want = false; }
  ticking = false;
  push();
}
setInterval(tick, 2500);
link.on('up', () => log('game connected'));
link.on('down', () => log('game disconnected'));
if (process.env.CONVOY_TAP) link.on('msg', m => { if (m.t === 'report') fs.appendFileSync(process.env.CONVOY_TAP, JSON.stringify(m) + '\n'); }); // used by tests
link.on('up', () => { greeted = gameSaw = ''; gameLooking = false; tick(); push(); });
link.on('down', () => { tick(); push(); });
async function leaveGame() {
  play.want = false; play.note = '';
  if (!NO_GAME && !prefs.keepMods && !(await game.running())) game.clearBorrowed();
}

// ---------- hosting
let host = null, lobby = null, blocker = null;
const mapOf = p => library.maps.find(m => m.path === p) || library.maps[0];
function settings() {
  const map = mapOf(prefs.map);
  if (!map) throw new Error('No maps were found. Is BeamNG.drive installed on this PC?');
  const files = new Set(prefs.mods);
  if (map.mod) files.add(map.mod);
  return {
    name: prefs.lobbyName, map: map.path, mapTitle: map.title, maxPlayers: prefs.maxPlayers, maxCars: prefs.maxCars, traffic: prefs.traffic, mapMod: map.mod,
    mods: library.mods.filter(m => files.has(m.file)).map(m => ({ ...m, fileName: path.basename(m.file) })),
  };
}
async function freeUdp(from) {
  for (let p = from; p < from + 40; p++) {
    const ok = await new Promise(r => { const s = dgram.createSocket('udp4'); s.once('error', () => r(false)); s.bind({ port: p, exclusive: true }, () => s.close(() => r(true))); });
    if (ok) return p;
  }
  throw new Error('No free network port was found.');
}
let hostRun = 0;
async function openLobby() {
  if (hosting && hosting.phase !== 'failed') return;
  if (joining) await leave();
  const me = ++hostRun;
  const gone = () => me !== hostRun;
  hosting = { phase: 'starting', code: prefs.code, error: '', online: false, router: null };
  push();
  try {
    lobby = new HostLobby({ link, name: prefs.playerName, settings: settings(), chase: prefs.chase });
    said.length = 0;
    lobby.on('change', () => { push(); announce(); });
    lobby.on('said', hear);
    const filePort = await lobby.serveFiles();
    const udpPort = await freeUdp(31814);
    if (gone()) return;
    const h = host = new Host({ filePort, udpPort, getInfo: () => lobby.info(), maxPeers: prefs.maxPlayers + 4 });
    lobby.attach(h);
    h.on('online', v => { if (hosting) { hosting.online = v; push(); } });
    await h.start(prefs.code);
    if (prefs.router) openPort(udpPort).then(m => {
      if (gone() || host !== h) return m && m.close();
      h.mapping = m; hosting.router = !!m; push();
    });
    lobby.start();
    enterGame(lobby.settings.mods.map(m => m.id));
    await h.signal.whenReady().catch(() => {}); // the lobby still opens; the window shows it is offline
    if (gone()) return;
    hosting.phase = 'open';
    log('lobby open');
    announce();
    blocker ??= powerSaveBlocker.start('prevent-app-suspension');
  } catch (e) {
    if (gone()) return;
    await stopHost();
    hosting = { phase: 'failed', error: e.message, code: prefs.code };
  }
  push();
}
async function stopHost() {
  const h = host, l = lobby;
  host = lobby = null;
  if (l) l.close();
  if (h) { if (h.mapping) h.mapping.close(); await h.close(); }
  if (blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
}
// Public lobbies tell the list they exist every 15 seconds.
let announced = 0;
function announce(gone) {
  if (gone) return finder.announce({ code: prefs.code, gone: true });
  if (!prefs.public || !lobby || hosting?.phase !== 'open' || Date.now() - announced < 3000) return;
  announced = Date.now();
  const i = lobby.info();
  finder.announce({ code: prefs.code, name: i.name, map: i.mapTitle, players: i.players, max: i.max, mods: i.mods.length });
}
setInterval(announce, 15000, false);
async function closeLobby() {
  hostRun++;
  if (prefs.public) announce(true);
  if (hosting) { hosting.phase = 'closing'; push(); }
  await stopHost();
  await leaveGame();
  hosting = null;
  push();
}
function changeMap() {
  if (!lobby) return;
  lobby.change(settings());
  wantMods = lobby.settings.mods.map(m => m.id);
  push();
}

// ---------- joining
let guest = null, party = null, joinRun = 0;
let asked = new Set(), skipped = new Set(); // mods this player has answered about, and the ones they do not want
const WHY = {
  offline: 'No internet connection, or your network blocks the meeting point.',
  closed: 'Nobody has that lobby open right now. Check the code, or ask your friend to open it.',
  blocked: 'Neither the direct connection nor the backup route worked. Try having the other person host, or try a different network.',
  relay: 'The backup route could not be opened. Try again in a minute.',
  full: 'That lobby is full.',
  kicked: 'The host removed you from the lobby.',
  version: 'You and the host have different versions of Convoy. Close and reopen Convoy so it can update.',
  port: 'No free network port was found on this PC.',
};
const text = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, n);
const cleanInfo = i => ({
  name: text(i?.name, 60) || 'Lobby', by: text(i?.by, 24).trim(), map: text(i?.map, 120), mapTitle: text(i?.mapTitle, 60),
  max: Number(i?.max) || 0, players: Number(i?.players) || 0,
  mods: (Array.isArray(i?.mods) ? i.mods : []).slice(0, 100).map((m, n) => ({ n, name: text(m?.name, 80), file: text(m?.file, 120), size: Math.max(0, Number(m?.size) || 0), map: m?.map === true })).map(m => ({ ...m, have: have(m) })),
});
const own = m => library.mods.some(x => path.basename(x.file).toLowerCase() === m.file.toLowerCase() && x.size === m.size);
const have = m => own(m) || game.kept(m);
const needed = info => info.mods.filter(m => !m.have && !asked.has(m.file + m.size));

async function join(raw) {
  const code = codes.normalize(raw);
  if (!code) throw new Error('That is not a lobby code. It looks like ABCD-EFGH.');
  if (hosting) await closeLobby();
  if (joining) await leave();
  const me = ++joinRun;
  asked = new Set(); skipped = new Set();
  joining = { phase: 'looking', code, info: null, ping: null, error: '' };
  push();
  await connect(me, 1);
}
function failJoin(me, e) {
  if (me !== joinRun) return;
  log('could not join: ' + e.message);
  dropGuest();
  leaveGame();
  joining.phase = 'failed';
  joining.error = WHY[e.message] || e.message;
  push();
}
function dropGuest() {
  if (party) party.close();
  if (guest) guest.close();
  party = guest = null;
}
async function connect(me, tries) {
  for (let n = 1; ; n++) {
    dropGuest();
    const g = guest = new Guest();
    try {
      await g.open(joining.code);
      const info = cleanInfo(await g.lookup());
      if (me !== joinRun) return g.close();
      joining.info = info;
      if (joining.phase === 'looking') joining.phase = 'connecting';
      push();
      g.on('relay', () => { if (me === joinRun) { joining.relay = true; push(); } });
      g.on('ping', p => { if (me === joinRun) { joining.ping = p; push(); } });
      g.on('ended', () => { if (me === joinRun) { dropGuest(); leaveGame(); joining.phase = 'ended'; push(); } });
      g.on('kicked', () => failJoin(me, new Error('kicked')));
      g.on('lost', () => { if (me === joinRun) { joining.phase = 'reconnecting'; joining.ping = null; push(); connect(me, 6); } });
      await g.connect();
      if (me !== joinRun) return g.close();
      const p = party = new GuestLobby({ link, guest: g, name: prefs.playerName });
      if (tries === 1) said.length = 0;
      p.on('change', push);
      p.on('said', hear);
      p.on('full', () => failJoin(me, new Error('full')));
      p.on('nomap', () => failJoin(me, new Error('Your game does not have this map, and the host did not share it.')));
      p.on('session', s => {
        joining.info = cleanInfo(s.info);
        // Mods are optional: the friend picks which ones to install, if any.
        if (needed(joining.info).length) { joining.phase = 'confirm'; push(); } else settle(me);
      });
      prefs.recents = [{ code: joining.code, name: info.by || info.name }, ...prefs.recents.filter(r => r.code !== joining.code)].slice(0, 20);
      finder.watch(prefs.recents.map(r => r.code));
      save();
      return;
    } catch (e) {
      if (me !== joinRun) return;
      if (n >= tries) return failJoin(me, tries > 1 ? new Error('The connection to the host was lost.') : e);
      await sleep(3000);
      if (me !== joinRun) return;
    }
  }
}
// The lobby's mods, then the game.
async function settle(me = joinRun, skip) {
  const p = party, round = p?.session;
  if (!p) return;
  const stale = () => me !== joinRun || party !== p || p.session !== round;
  for (const m of joining.info.mods) {
    const id = m.file + m.size;
    if (skip && !m.have) skip.includes(m.n) ? skipped.add(id) : skipped.delete(id);
    asked.add(id);
  }
  const list = joining.info.mods.filter(m => m.have || !skipped.has(m.file + m.size));
  try {
    joining.phase = list.some(m => !m.have) ? 'mods' : 'joined';
    joining.progress = 0; push();
    const ids = NO_GAME && !process.env.CONVOY_FETCH ? [] : await game.fetchMods(list, guest.port, library.mods, v => { joining.progress = v; push(); }, stale);
    if (stale()) return;
    joining.phase = 'joined';
    p.begin(ids);
    if (link.up) { wantMods = ids; play.want = true; } else enterGame(ids);
  } catch (e) { if (!stale()) failJoin(me, e); }
  push();
}
async function leave() {
  joinRun++;
  dropGuest();
  joining = null;
  await leaveGame();
  push();
}

// ---------- calls from the window
const clamp = (v, a, b) => Math.min(b, Math.max(a, Math.round(Number(v)) || a));
const calls = {
  state: () => view(),
  set(p) {
    if ('playerName' in p) prefs.playerName = text(p.playerName, 24).trim();
    if ('lobbyName' in p) prefs.lobbyName = text(p.lobbyName, 40).trim() || 'My lobby';
    if ('map' in p && library.maps.some(m => m.path === p.map)) prefs.map = p.map;
    if ('maxPlayers' in p) prefs.maxPlayers = clamp(p.maxPlayers, 2, 32);
    if ('maxCars' in p) prefs.maxCars = clamp(p.maxCars, 1, 5);
    if ('traffic' in p) prefs.traffic = clamp(p.traffic, 0, 12);
    if ('public' in p) prefs.public = !!p.public;
    if ('router' in p) prefs.router = !!p.router;
    if ('keepMods' in p) prefs.keepMods = !!p.keepMods;
    if ('tellMe' in p) prefs.tellMe = !!p.tellMe;
    if ('background' in p) { prefs.background = !!p.background; background(); }
    const near = (v, list, d) => list.includes(Number(v)) ? Number(v) : d;
    if (p.tags) prefs.tags = { on: p.tags.on !== false, size: near(p.tags.size, [.75, 1, 1.35, 1.7], 1), far: near(p.tags.far, [100, 400, 1500], 400), style: near(p.tags.style, [1, 2, 3], 2) };
    if (p.look) prefs.look = { text: near(p.look.text, [.9, 1, 1.15, 1.3, 1.5], 1), calm: !!p.look.calm, contrast: !!p.look.contrast };
    if (Array.isArray(p.mods)) prefs.mods = p.mods.filter(f => library.mods.some(m => m.file === f));
    save(); push();
  },
  newCode() { if (!hosting) { prefs.code = codes.generate(); save(); push(); } },
  openLobby, closeLobby, changeMap, leave, join,
  // skip: numbers of the mods this player does not want
  confirmJoin(skip) { if (joining && joining.phase === 'confirm') return settle(joinRun, Array.isArray(skip) ? skip.map(Number) : []); },
  dismiss() { if (hosting?.phase === 'failed') hosting = null; if (['failed', 'ended'].includes(joining?.phase)) { joinRun++; joining = null; } push(); },
  say(t) { t = text(t, 200).trim(); if (t) (lobby || party)?.chat(t); },
  // Cops and runners. Friends only pick their own side; the rest is up to the host.
  chase(a) {
    if (!lobby) { if (a?.do === 'side') party?.side(a.side); return; }
    const c = lobby.chase;
    if (a?.do === 'side') c.side(a.pid === undefined ? 0 : Number(a.pid), a.side);
    else if (a?.do === 'start') c.start();
    else if (a?.do === 'stop') c.stop();
    else if (a?.do === 'shuffle') c.shuffle();
    else if (a?.do === 'set') { c.set(a.to); prefs.chase = c.opts; save(); }
  },
  startGame() { if (!hosting && !joining && !link.up) { return game.running().then(r => { if (r) throw new Error('BeamNG is already open.'); installMod(false); game.launch(); }); } },
  enterAgain() { if (lobby || party) enterGame(wantMods); },
  kick(pid) { if (lobby) lobby.kick(Number(pid)); },
  testLua(code) { if (process.env.CONVOY_TAP) link.send({ t: 'test', code }); }, // only the test copy of the game mod listens to this
  testPerf(name) { if (process.env.CONVOY_TAP) link.send({ t: 'perf', name }); },
  testReport() { if (process.env.CONVOY_TAP) link.send({ t: 'report' }); },
  copyInvite() { clipboard.writeText(`Join my BeamNG lobby: ${SITE}#${prefs.code}`); },
  copyCode() { clipboard.writeText(prefs.code); },
  async checkConnection() {
    if (checking) return;
    checking = true; push();
    try { health = await check(prefs.router); log('check: ' + JSON.stringify(health.facts)); } finally { checking = false; push(); }
  },
  // Everything useful for finding a problem, and nothing that identifies anyone.
  copyReport() {
    clipboard.writeText([`Convoy ${app.getVersion()}, Windows ${os.release()}`, health ? `Connection: ${health.title} ${JSON.stringify(health.facts)}` : 'Connection: not checked',
      hosting ? `Hosting: ${hosting.phase}, ${lobby ? lobby.players.size : 0} players` : joining ? `Joining: ${joining.phase} ${joining.error || ''}` : 'Not in a lobby', `Game: running ${play.running}, linked ${link.up} ${play.note}`, '', ...log.lines.slice(-120)].join('\n'));
  },
  addFriend(raw) {
    const code = codes.normalize(raw); if (!code) throw new Error('That is not a lobby code. It looks like ABCD-EFGH.');
    if (code !== prefs.code && !prefs.recents.some(r => r.code === code)) { prefs.recents = [{ code, name: code }, ...prefs.recents].slice(0, 20); save(); finder.watch(prefs.recents.map(r => r.code)); push(); }
  },
  update() { if (!hosting && !joining) { leaving = true; updater.install(); } },
  clipboardCode() { const c = codes.find(clipboard.readText()); return c === prefs.code ? null : c; },
  forget(code) { prefs.recents = prefs.recents.filter(r => r.code !== code); save(); finder.watch(prefs.recents.map(r => r.code)); push(); },
};
// The same calls, from the Convoy screen inside the game. The game proved who it is with this PC's token.
link.on('screen', async m => {
  if (m.t === 'screen') { gameLooking = m.open === true; gameSaw = greeted = ''; return push(); }
  const { id, name, arg } = m, out = { id };
  try { if (!Object.hasOwn(calls, name) || /^test/.test(name)) throw new Error('Not allowed'); out.value = await calls[name](arg) ?? null; } catch (e) { out.error = e.message; }
  link.show('answer', out);
});
ipcMain.handle('call', async (e, name, arg) => {
  if (e.senderFrame !== win.webContents.mainFrame || !Object.hasOwn(calls, name)) return { error: 'Not allowed' };
  try { return { value: await calls[name](arg) }; } catch (err) { return { error: err.message }; }
});

// ---------- window
app.whenReady().then(async () => {
  try { os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch {}
  save();
  Menu.setApplicationMenu(null);
  try { await link.start(GAME_PORT); } catch {
    dialog.showErrorBox('Convoy', 'Another program is using the port Convoy needs to talk to the game. Close it and open Convoy again.');
    return app.exit(1);
  }
  if (!NO_GAME && !prefs.keepMods) game.running().then(r => { if (!r) game.clearBorrowed(); });
  const area = screen.getPrimaryDisplay().workAreaSize, z = prefs.size;
  win = new BrowserWindow({
    width: Math.min(z?.width || 1440, area.width), height: Math.min(z?.height || 900, area.height), minWidth: 960, minHeight: 620, show: false, backgroundColor: '#0f0f0f', title: 'Convoy',
    icon: ICON, titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#ebebeb', height: 44 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
  });
  if (z?.big && !process.argv.includes('--hidden')) win.maximize();
  const measure = () => { if (win.isDestroyed() || win.isMinimized() || !win.isVisible()) return; const n = win.getNormalBounds(); prefs.size = { width: n.width, height: n.height, big: win.isMaximized() }; save(); };
  let sizing; for (const e of ['resize', 'maximize', 'unmaximize']) win.on(e, () => { clearTimeout(sizing); sizing = setTimeout(measure, 600); });
  win.webContents.on('before-input-event', (e, k) => { if (k.type === 'keyDown' && k.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); } });
  win.on('show', () => { push.saw = ''; push(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.once('ready-to-show', () => NO_GAME ? win.showInactive() : process.argv.includes('--hidden') && prefs.background ? null : win.show());
  let sure = false;
  win.on('close', e => {
    if (prefs.background && !leaving && tray) { e.preventDefault(); return win.hide(); }
    if (sure || !(hosting || joining)) return;
    e.preventDefault();
    const n = lobby ? lobby.players.size - 1 : 0;
    const r = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: [hosting ? 'Close lobby' : 'Leave lobby', 'Keep it open'], defaultId: 1, cancelId: 1, title: 'Convoy',
      message: hosting ? 'Close the lobby?' : 'Leave the lobby?',
      detail: hosting ? (n ? `${n} friend${n > 1 ? 's' : ''} will be disconnected.` : 'The lobby runs from this window.') : 'Your connection to the host runs through this window.',
    });
    if (r !== 0) leaving = false;
    if (r === 0) { sure = true; (hosting ? closeLobby() : leave()).finally(() => win.close()); }
  });
  await win.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
  background();
  library = await game.library(path.join(DATA, 'maps')).catch(() => library);
  if (library.maps.length && !library.maps.some(m => m.path === prefs.map)) prefs.map = library.maps[0].path;
  loaded = true;
  push();
  // The mod goes in before the game is ever opened, so BeamNG has its Convoy screen from the start.
  (NO_GAME ? Promise.resolve() : game.running().then(r => { if (!r) installMod(false); }).catch(e => log('mod: ' + e.message)))
    .then(() => game.pictures(library.maps, path.join(DATA, 'maps'), (f, w) => { const i = nativeImage.createFromPath(f), s = i.getSize(); return (s.width > w ? i.resize({ width: w, quality: 'good' }) : i).toJPEG(84); }, !NO_GAME)).then(push);
  finder.on('change', () => { push(); tellFriends(); });
  finder.start();
  finder.watch(prefs.recents.map(r => r.code));
  if (!NO_GAME) calls.checkConnection().catch(() => {});
  invited(process.argv);
});

// ---------- staying ready in the corner of the taskbar, when the player wants that
const ICON = path.join(__dirname, '..', 'ui', 'icon.png');
let tray = null, leaving = false;
const reveal = () => { if (win) { win.isMinimized() && win.restore(); win.show(); win.focus(); } };
function background() {
  if (app.isPackaged && !NO_GAME) app.setLoginItemSettings({ openAtLogin: prefs.background, args: ['--hidden'] });
  if (prefs.background && !tray && app.isReady()) {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16 }));
    tray.setToolTip('Convoy');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Convoy', click: reveal }, { label: 'Quit', click: () => { leaving = true; win.close(); } }]));
    tray.on('click', reveal);
  } else if (!prefs.background && tray) { tray.destroy(); tray = null; }
}
// Out of sight and unused: the right moment for a waiting update.
setInterval(async () => { if (updater.ready && prefs.background && win && !win.isVisible() && !hosting && !joining && !(await game.running())) { leaving = true; updater.install(); } }, 600e3);

// ---------- links: convoy://join/ABCD-EFGH
if (app.isPackaged && !NO_GAME) app.setAsDefaultProtocolClient('convoy');
function invited(args) {
  const url = args.find(a => /^convoy:\/\//i.test(a));
  const code = url && codes.normalize(url.replace(/^convoy:\/\/(join\/)?/i, '').replace(/\/.*$/, ''));
  // The window asks first, so a web page cannot pull anyone into a lobby by itself.
  if (code && win) win.webContents.send('invite', code);
}
app.on('second-instance', (_e, args) => { invited(args); if (!args.includes('--hidden')) reveal(); });
app.on('window-all-closed', async () => { await stopHost(); app.exit(0); });
