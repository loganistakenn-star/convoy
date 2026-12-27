// The Convoy window. The same files also run inside BeamNG as its Convoy screen.
const game = parent !== window && parent.convoyBridge || null;   // set when shown inside the game
const app = game || window.convoy;
let S = null;
const ui = { page: 'home', code: '', line: '', dialog: null, inside: false };
const $ = q => document.querySelector(q);
const COLORS = ['#f7c843', '#5ab4ff', '#ff7d6b', '#69d58c', '#c79bff', '#ff9f45', '#55d6d0', '#ff8fc7']; // the same ones the name tags use

// ---------- building and updating
// Text is always set as text, never as HTML, because names and messages come from other players.
function el(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), n = document.createElement(name || 'div');
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null) continue;
    if (k === 'style') Object.assign(n.style, v); else if (k === 'vars') for (const x in v) n.style.setProperty(x, v[x]); else if (k in n) n[k] = v; else n.setAttribute(k, v);
  }
  n.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false && k !== ''));
  return n;
}
// Changes only what is different, so focus, scrolling and half-typed text stay as they are.
const HANDLERS = ['onclick', 'oninput', 'onchange', 'onkeydown', 'onsubmit'];
function morph(a, b) {
  if (a.nodeType === 3) { if (a.data !== b.data) a.data = b.data; return; }
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name) && name !== 'open') a.removeAttribute(name);
  for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  for (const h of HANDLERS) if (a[h] !== b[h]) a[h] = b[h];
  if (a.disabled !== b.disabled) a.disabled = b.disabled;
  if (a.tagName === 'INPUT') { if (a.type === 'checkbox') a.checked = b.checked; else if (a.value !== b.value && document.activeElement !== a) a.value = b.value; }
  fill(a, [...b.childNodes]);
}
const same = (a, b) => a.nodeType === b.nodeType && a.tagName === b.tagName && (a.dataset?.key === b.dataset?.key) && a.type === b.type;
function fill(box, kids) {
  let at = box.firstChild;
  for (const k of kids) {
    if (at && !same(at, k) && k.dataset?.key) { // an entry that moved
      const old = [...box.children].find(c => c.dataset.key === k.dataset.key && same(c, k));
      if (old) { box.insertBefore(old, at); at = old; }
    }
    if (at && same(at, k)) { morph(at, k); at = at.nextSibling; } else box.insertBefore(k, at);
  }
  while (at) { const next = at.nextSibling; at.remove(); at = next; }
}
const put = (box, ...kids) => fill(box, kids.flat(Infinity).filter(k => k || k === 0).map(k => k instanceof Node ? k : document.createTextNode(k)));

// Pictures come from this PC. The game cannot open the app's folder, so it has its own copies.
function pic(m, big) {
  let f = m && (big ? m.image : m.thumb || m.image);
  if (!f) return {};
  if (game) f = '../maps/' + (big ? m.thumb || '' : m.thumb || '').replace(/^.*[\\/]/, '').replace('-small', big ? '' : '-small');
  else f = 'file:///' + f.replace(/\\/g, '/');
  return { backgroundImage: `url("${encodeURI(f).replace(/["()#?]/g, c => '%' + c.charCodeAt(0).toString(16))}")` };
}
const size = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1e6)) + ' MB';
const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const mapAt = p => S.maps.find(m => m.path.toLowerCase() === String(p).toLowerCase());
const mapNamed = t => S.maps.find(m => m.title === t);
const face = (name, n = 0) => el('span.face', { vars: { '--c': COLORS[n % 8] }, 'aria-hidden': 'true' }, (name || '?').trim()[0]?.toUpperCase() || '?');
const paint = t => [...t].reduce((a, c) => a + c.charCodeAt(0), 0);
const btn = (t, onclick, cls = '', props = {}) => el('button' + (cls && '.' + cls.replace(/ /g, '.')), { type: 'button', onclick, ...props }, t);

function toast(t) { const b = $('#toast'); b.textContent = t; b.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => b.classList.remove('on'), 3500); }
async function call(name, arg) {
  const r = await app.call(name, arg);
  if (r.error) { toast(r.error); throw new Error(r.error); }
  return r.value;
}
const act = (name, arg) => () => call(name, arg).catch(() => {});
const set = p => call('set', p).catch(() => {});
function go(page) { ui.page = page; render(); const p = $('#page'); p.scrollTop = 0; p.classList.remove('enter'); void p.offsetWidth; p.classList.add('enter'); }

// ---------- dialogs
function ask(make, wide) { ui.dialog = make; const d = $('#dlg'); d.className = wide ? 'wide' : ''; put(d, make()); if (!d.open) d.showModal(); d.scrollTop = 0; d.querySelector('input[type=text]:not([data-quiet]),button.main,.map[aria-pressed=true]')?.focus(); }
function shut() { ui.dialog = null; $('#dlg').close(); }
function withName(next) { // asks for a name the first time, then carries on
  if (S.prefs.playerName) return next();
  const done = async e => { e.preventDefault(); const v = $('#newName').value.trim(); if (!v) return $('#newName').focus(); await call('set', { playerName: v }); shut(); next(); };
  ask(() => [el('h2', {}, 'What should friends call you?'), el('p.dim', {}, 'This name is shown above your car.'),
    el('form.form', { onsubmit: done }, el('input', { type: 'text', id: 'newName', maxLength: 24, placeholder: 'Your name', 'aria-label': 'Your name' }),
      el('div.end', {}, btn('Cancel', shut), el('button.main', { type: 'submit' }, 'Continue')))]);
}
const join = code => withName(() => { ui.code = ''; call('join', code).catch(() => {}); go('lobby'); });
const open = () => withName(() => { call('openLobby').catch(() => {}); go('lobby'); });
function leave() {
  const host = !!S.hosting, others = host ? S.hosting.players.length - 1 : 0;
  if (!others) { call(host ? 'closeLobby' : 'leave').catch(() => {}); return go('home'); }
  ask(() => [el('h2', {}, 'Close the lobby?'), el('p.dim', {}, `${many(others, 'friend')} will be disconnected.`),
    el('div.end', {}, btn('Keep it open', shut), btn('Close lobby', () => { shut(); call('closeLobby').catch(() => {}); go('home'); }, 'main'))]);
}
function pickMap() {
  const pick = async m => { shut(); if (m.path === S.prefs.map) return; await call('set', { map: m.path }); if (S.hosting) call('changeMap').catch(() => {}); };
  ask(() => [el('h2', {}, 'Pick a map'), S.hosting && el('p.dim', {}, 'Everyone in the lobby moves to it by themselves.'),
    el('div.maps', {}, S.maps.map(m => mapCard(m, m.path === S.prefs.map, () => pick(m).catch(() => {})))), el('div.end', {}, btn('Cancel', shut))], true);
}
function lobbyOptions() {
  ask(() => {
    const p = S.prefs, need = mapAt(p.map)?.mod, on = new Set(p.mods), mods = S.mods.filter(m => m.kind !== 'Other');
    return [el('h2', {}, 'Lobby options'), el('div', {},
      line('Name', '', el('input', { type: 'text', id: 'lobbyName', 'data-quiet': '', maxLength: 40, value: p.lobbyName, 'aria-label': 'Lobby name', style: { width: '15rem' }, onchange: e => set({ lobbyName: e.target.value }) })),
      step('Players', 'maxPlayers', 2, 32), step('Cars each', 'maxCars', 1, 5),
      line('Traffic', 'Needs a faster PC', choose('Traffic', [[0, 'Off'], [3, '3'], [5, '5'], [8, '8'], [12, '12']], p.traffic, v => set({ traffic: v }))),
      line('Public', 'Strangers can find it and connect to your PC', flip(p.public, v => set({ public: v }), 'Public lobby'))),
      mods.length > 0 && el('details', {}, el('summary', {}, 'Mods to offer friends'), el('p.dim', {}, 'Friends choose whether to install these when they join.'),
        mods.map(m => line(m.name, `${m.kind}, ${size(m.size)}${m.file === need ? ', needed for this map' : ''}`, flip(on.has(m.file) || m.file === need, v => { v ? on.add(m.file) : on.delete(m.file); set({ mods: [...on] }); }, `Offer ${m.name}`, m.file === need)))),
      el('div.end', {}, btn('Done', shut, 'main'))];
  });
}
const newCode = () => ask(() => [el('h2', {}, 'Get a new code?'), el('p.dim', {}, 'Your old code and invite links stop working, and friends need the new one.'), el('div.end', {}, btn('Cancel', shut), btn('Get a new code', () => { shut(); act('newCode')(); }, 'main'))]);

// ---------- shared pieces
const title = (t, ...right) => el('div.row.title', {}, el('h1.grow', {}, t), right);
const mapCard = (m, on, onclick) => el('button.map', { type: 'button', 'aria-pressed': String(!!on), onclick, 'data-key': m.path }, el('div.pic', { style: pic(m) }), el('span', {}, el('b.cut', {}, m.title), m.mod && el('small', {}, 'Mod')));
const flip = (checked, onchange, name, disabled) => el('input.sw', { type: 'checkbox', role: 'switch', checked, disabled: !!disabled, 'aria-label': name, onchange: e => onchange(e.target.checked) });
const line = (name, note, control) => el('div.set', {}, el('div', {}, el('b', {}, name), note && el('small', {}, note)), control);
const choose = (name, list, now, pick) => el('div.pick', { role: 'group', 'aria-label': name }, list.map(([v, t]) => btn(t, () => pick(v), '', { 'aria-pressed': String(v === now) })));
function step(name, key, min, max) {
  const v = S.prefs[key], b = (d, t, off, label) => btn(t, () => set({ [key]: v + d }), '', { disabled: off, 'aria-label': label });
  return el('div.set', {}, el('b', {}, name), el('div.step', {}, b(-1, '−', v <= min, `Fewer: ${name}`), el('b.num', { 'aria-live': 'polite' }, String(v)), b(1, '+', v >= max, `More: ${name}`)));
}
const ping = p => p === null || p === undefined ? null : el('span', { className: 'ping num' + (p > 150 ? ' slow' : p > 80 ? ' mid' : ''), title: 'Delay between you and the host' }, `${p} ms`);
function codeBox() {
  const full = () => ui.code.length === 9;
  return el('form.form', { onsubmit: e => { e.preventDefault(); if (full()) join(ui.code); } },
    el('input.plate', { type: 'text', id: 'code', placeholder: 'ABCD-EFGH', maxLength: 60, value: ui.code, spellcheck: false, autocomplete: 'off', 'aria-label': 'Lobby code',
      oninput: e => {
        let v = e.target.value.toUpperCase();
        const hit = v.match(/[A-Z2-9]{4}-[A-Z2-9]{4}(?![A-Z0-9])/);
        v = (hit && v.length > 9 ? hit[0] : v).replace(/[^A-Z0-9]/g, '').slice(0, 8);
        ui.code = e.target.value = v.length > 4 ? v.slice(0, 4) + '-' + v.slice(4) : v;
        render();
      } }),
    full() && el('button.main', { type: 'submit' }, 'Join lobby'));
}
function friendRow(r) {
  const o = r.open;
  return el('div', { className: 'item' + (o ? ' on' : ''), 'data-key': r.code }, face(r.name, paint(r.code)),
    el('div.grow', {}, el('b.cut', {}, r.name), el('small.cut', {}, o ? `${o.map}, ${o.players} of ${o.max}` : 'Not hosting')),
    o ? btn('Join', () => join(r.code), 'main', { 'aria-label': `Join ${r.name}` }) : btn('Forget', act('forget', r.code), 'ghost', { 'aria-label': `Forget ${r.name}` }));
}
const lobbyRow = l => el('div.item', { 'data-key': l.code }, el('div.pic', { style: pic(mapNamed(l.map)) }),
  el('div.grow', {}, el('b.cut', {}, l.name), el('small.cut', {}, `${l.map}, ${l.players} of ${l.max}`)),
  btn(l.players >= l.max ? 'Full' : 'Join', () => join(l.code), '', { disabled: l.players >= l.max, 'aria-label': `Join ${l.name}` }));
const friends = () => [...S.recents].sort((a, b) => !!b.open - !!a.open);

// ---------- pages
const PAGES = {
  home() {
    const m = mapAt(S.prefs.map), p = S.prefs;
    return [S.update && el('div.note.row', {}, el('b.grow', {}, `Convoy ${S.update} is ready`), btn('Restart and update', act('update'), 'main')),
      el('div.home', {},
        el('div.hero.pic', { style: pic(m, true) },
          el('div.grow', {}, el('h1', {}, !S.loaded ? 'Loading your maps' : m ? m.title : 'BeamNG.drive was not found'),
            el('p', {}, !S.loaded ? 'The first time takes a few seconds.' : m ? `Up to ${many(p.maxPlayers, 'player')}${p.public ? ', open to everyone' : ', invite only'}` : 'You can host and join once the game is installed.'),
            m && el('div.row.wrap', {}, btn('Open lobby', open, 'main big'), btn('Change map', pickMap, 'big'), btn('Options', lobbyOptions, 'big')))),
        el('div.side', {},
          el('section', {}, el('h2', {}, 'Join with a code'), codeBox()),
          S.recents.length > 0 && el('section', {}, el('h2', {}, 'Friends'), el('div.list', {}, friends().map(friendRow))),
          S.lobbies.length > 0 && el('section', {}, el('h2', {}, 'Public lobbies'), el('div.list', {}, S.lobbies.map(lobbyRow)))))];
  },
  settings() {
    const p = S.prefs, tags = v => set({ tags: { ...p.tags, ...v } }), look = v => set({ look: { ...p.look, ...v } }), h = S.health;
    return el('div.narrow', {}, title('Settings', btn('Done', back)),
      line('Your name', 'Shown above your car', el('input', { type: 'text', id: 'me', maxLength: 24, value: p.playerName, 'aria-label': 'Your name', style: { width: '15rem' }, onchange: e => set({ playerName: e.target.value }) })),
      line('Name tags', '', choose('Name tags', [[0, 'Off'], [.75, 'Small'], [1, 'Normal'], [1.35, 'Large'], [1.7, 'Huge']], p.tags.on ? p.tags.size : 0, v => tags(v ? { on: true, size: v } : { on: false }))),
      line('Text size', '', choose('Text size', [[.9, '90%'], [1, '100%'], [1.15, '115%'], [1.3, '130%'], [1.5, '150%']], p.look.text, v => look({ text: v }))),
      line('Always ready', 'Starts quietly with Windows, so BeamNG always has Convoy', flip(p.background, v => set({ background: v }), 'Always ready')),
      line('Open in BeamNG at the start', 'F9 opens it any time', flip(p.gameScreen, v => set({ gameScreen: v }), 'Open in BeamNG at the start')),
      el('details', {}, el('summary', {}, 'More'),
        line('High contrast', '', flip(p.look.contrast, v => look({ contrast: v }), 'High contrast')),
        line('Less motion', '', flip(p.look.calm, v => look({ calm: v }), 'Less motion')),
        line('Help strict networks connect', 'Asks your router to open one port while your lobby is open', flip(p.router, v => set({ router: v }), 'Help strict networks connect')),
        line('Keep mods from lobbies', 'Off removes them after you leave', flip(p.keepMods, v => set({ keepMods: v }), 'Keep mods from lobbies')),
        line('Your code', p.code, btn('Get a new one', newCode, '', { disabled: !!S.hosting }))),
      line(S.checking ? 'Checking your connection' : h ? h.title : 'Connection', h && !S.checking ? h.text : '', btn('Check again', act('checkConnection'), '', { disabled: S.checking })),
      line(`Convoy ${S.version}`, S.update ? `Version ${S.update} is ready` : 'Updates by itself', btn('Copy problem report', () => call('copyReport').then(() => toast('Report copied')).catch(() => {}))));
  },
  lobby() { return S.hosting ? hostView(S.hosting) : S.joining ? guestView(S.joining) : PAGES.home(); },
};
const copy = () => call('copyInvite').then(() => toast('Invite link copied. Paste it to your friends.')).catch(() => {});

// ---------- the lobby you are in
function gameNote() {
  const n = S.play.note, again = t => btn(t, act('enterAgain'), 'main');
  if (n === 'restart') return el('div.note', {}, 'BeamNG was already open before Convoy was set up. Close the game, then start it from here.', !S.play.running && again('Start the game'));
  if (n === 'closed') return el('div.note', {}, 'BeamNG is closed. You still have your place in the lobby.', again('Start the game'));
  if (n === 'error') return el('div.note', {}, S.play.error || 'The game could not be started.', again('Try again'));
  return null;
}
const steps = list => { const now = list.findIndex(x => !x[1]); return el('ul.steps', {}, list.map(([t, done], i) => el('li', { className: done ? 'done' : i === now ? 'now' : '' }, t))); };
function chat() {
  const say = e => { e.preventDefault(); const t = ui.line.trim(); if (!t) return; ui.line = ''; $('#line').value = ''; call('say', t).catch(() => {}); };
  return el('section.chat', { 'data-key': 'chat' }, el('h2', {}, 'Chat'),
    el('ol', { id: 'lines', 'aria-live': 'polite' }, S.said.map(m => el('li', { className: m.name ? '' : 'sys', 'data-key': 'm' + m.n }, m.name && el('b', { style: { color: COLORS[(m.pid || 0) % 8] } }, m.name + '  '), m.text))),
    el('form', { onsubmit: say }, el('input', { type: 'text', id: 'line', maxLength: 200, value: ui.line, placeholder: 'Message everyone', 'aria-label': 'Message everyone', autocomplete: 'off', oninput: e => { ui.line = e.target.value; } })));
}
const banner = (m, h, p, ...right) => el('div.hero.pic.low', { style: pic(m, true) }, el('div.grow', {}, el('h1', {}, h), el('p', {}, p)), right);
const person = (p, me, note, ...more) => el('div.item', { 'data-key': 'p' + p.pid }, face(p.name, p.pid), el('div.grow', {}, el('b.cut', {}, p.name), note && el('small', {}, note)), more,
  game && p.pid !== me && S.play.ready && [btn('Go to', () => game.goTo(p.pid), '', { 'aria-label': `Go to ${p.name}` }), btn('Watch', () => game.watch(p.pid), 'main', { 'aria-label': `Watch ${p.name}` })]);
// Things to do while driving. They only exist inside the game.
function quick(host) {
  if (!game || !S.play.ready) return null;
  const b = (t, what, v) => btn(t, () => game.quick(what, v), '', { 'data-key': what + (v ?? '') });
  return [el('section', {}, el('h2', {}, 'Your car'), el('div.tiles.pair', {}, b('Repair', 'repair'), b('Flip upright', 'flip'), b('Back to the road', 'road'), b('Change car', 'cars'))),
    host && el('section', {}, el('h2', {}, 'Sky for everyone'), el('div.tiles', {}, b('Morning', 'time', 'morning'), b('Noon', 'time', 'noon'), b('Sunset', 'time', 'sunset'), b('Night', 'time', 'night'), b('Foggy', 'fog', true), b('Clear air', 'fog', false)))];
}

function hostView(h) {
  const m = mapAt(S.prefs.map), ready = h.phase === 'open', players = h.players;
  if (h.phase === 'failed') return el('div.narrow', {}, title('The lobby did not open'), el('p.err', {}, h.error), el('div.row', {}, btn('Try again', act('openLobby'), 'main'), btn('Back', () => { act('dismiss')(); go('home'); })));
  return [banner(m, m ? m.title : S.prefs.lobbyName, `${players.length} of ${S.prefs.maxPlayers} players`, el('div.row', {}, ready && btn('Change map', pickMap), btn(ready ? 'Close lobby' : 'Cancel', leave, 'risk', { disabled: h.phase === 'closing' }))),
    el('div.two', {},
      el('div', {}, gameNote(), !S.play.ready && !S.play.note && steps([['Opening the lobby', ready], ['Starting BeamNG', S.play.up], ['Loading the map', false]]),
        el('section', {}, el('h2', {}, 'Players'), el('div.list', {}, players.map(p => person(p, 0, p.pid === 0 ? 'You' : !p.ready ? 'Loading in' : p.relay ? 'Backup route' : '', ping(p.ping), p.pid !== 0 && btn('Remove', act('kick', p.pid), 'ghost', { 'aria-label': `Remove ${p.name}` }))))),
        quick(true)),
      el('div.side', {}, el('section', {}, el('h2', {}, 'Invite friends'), el('div.form', {}, el('div.plate', {}, h.code), btn('Copy invite link', copy, 'main', { disabled: !ready }),
        ready && !h.online && el('div.note', {}, 'Friends cannot find the lobby yet. Convoy keeps trying to get online.'))), chat()))];
}

// Which of the lobby's mods to install before joining. Only a map this PC does not have is needed.
const noThanks = new Set();
function modChoice(extra, map) {
  const must = m => m.map && !map, id = m => m.file + m.size, wants = m => must(m) || !noThanks.has(id(m));
  const get = extra.filter(wants), rest = extra.filter(m => !must(m)), send = skip => act('confirmJoin', skip.map(m => m.n));
  return el('div.narrow', {}, el('h2', {}, 'Install mods first?'),
    el('p.dim', {}, extra.some(must) ? 'You need the map to join. The other mods are optional, but you will not see cars from mods you skip.' : 'Mods are optional, but you will not see cars from mods you skip.'),
    extra.map(m => el('label.set', {}, el('div', {}, el('b', {}, m.name), el('small', {}, size(m.size) + (must(m) ? ', the map of this lobby' : ''))),
      el('input.sw', { id: 'mod' + m.n, type: 'checkbox', role: 'switch', checked: wants(m), disabled: must(m), onchange: e => { e.target.checked ? noThanks.delete(id(m)) : noThanks.add(id(m)); render(); } }))),
    el('p.dim', { style: { margin: '.75rem 0 1rem' } }, "They come from the host's PC and can run code in your game, so only install mods from people you know."),
    el('div.row.wrap', {}, get.length > 0 && btn(`Install ${many(get.length, 'mod')} and join, ${size(get.reduce((a, m) => a + m.size, 0))}`, send(extra.filter(m => !wants(m))), 'main'),
      rest.length > 0 && !extra.some(must) && btn('Join without mods', send(rest), get.length ? '' : 'main')));
}
function guestView(j) {
  const i = j.info, map = i && mapAt(i.map), up = j.phase === 'joined', extra = i ? i.mods.filter(m => !m.have) : [], mods = j.phase === 'mods', done = Math.floor((j.progress || 0) * 100);
  const back = () => { act('dismiss')(); go('home'); };
  if (j.phase === 'failed') return el('div.narrow', {}, title('Could not join'), el('p.err', {}, j.error), el('div.row', {}, btn('Try again', act('join', j.code), 'main'), btn('Back', back)));
  if (j.phase === 'ended') return el('div.narrow', {}, title('The host closed the lobby'), btn('Back', back, 'main'));
  const head = banner(map, i ? i.mapTitle : 'Looking for the lobby', i ? i.name : j.code, el('div.row', {}, up && ping(j.ping), btn(up ? 'Leave lobby' : 'Cancel', leave, 'risk')));
  if (j.phase === 'confirm') return [head, modChoice(extra, map)];
  return [head, el('div.two', {},
    el('div', {}, gameNote(),
      !(up && S.play.ready) && [j.phase === 'reconnecting' && el('h2', {}, 'Reconnecting'),
        steps([['Finding the lobby', !!i], [j.relay ? 'Connecting through the backup route' : 'Connecting to the host', up || mods],
          i && i.mods.length > 0 && [mods ? `Downloading mods, ${done}%` : 'Getting the mods', up], ['Starting BeamNG', up && S.play.up], ['Loading the map', false]].filter(Boolean)), mods && el('div.meter', {}, el('i', { style: { width: done + '%' } }))],
      up && el('section', {}, el('h2', {}, 'Players'), el('div.list', {}, j.players.map(p => person(p, j.me, p.pid === j.me ? 'You' : p.pid === 0 ? 'Host' : '')))),
      up && quick(false)),
    up ? el('div.side', {}, chat()) : el('div'))];
}

// ---------- the frame
function render() {
  if (!S) return;
  const inside = !!(S.hosting || S.joining);
  if (inside && !ui.inside) ui.page = 'lobby';
  if (!inside && ui.page === 'lobby') ui.page = 'home';
  if (inside && ui.page === 'home') ui.page = 'lobby';
  ui.inside = inside;
  const root = document.documentElement, L = S.prefs.look;
  root.style.fontSize = 16 * L.text * (game ? Math.max(.85, innerHeight / 1000) : 1) + 'px';
  root.className = [L.contrast && 'contrast', L.calm && 'calm', game && 'game'].filter(Boolean).join(' ');
  put($('#top'), el('div.brand.grow', {}, 'Convoy'),
    !game && !inside && S.loaded && S.maps.length > 0 && !S.play.up && btn('Open BeamNG', () => call('startGame').then(() => toast('Starting BeamNG')).catch(() => {}), 'ghost'),
    ui.page !== 'settings' && btn('Settings', () => go('settings'), 'ghost'), game && btn('Close', () => game.close(), '', { title: 'F9' }));
  const lines = $('#lines'), low = !lines || lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40;
  put($('#page'), PAGES[ui.page]());
  if (low && $('#lines')) $('#lines').scrollTop = 1e6;
  // Typing in a dialog is left alone; everything around it still updates.
  if (ui.dialog && $('#dlg').open && !$('#newName')) put($('#dlg'), ui.dialog());
}
$('#dlg').addEventListener('close', () => { ui.dialog = null; });
addEventListener('resize', () => game && render());

// ---------- keyboard and controller: the nearest thing in that direction gets the focus
function move(x, y) {
  const box = $('#dlg').open ? $('#dlg') : document, now = document.activeElement, all = [...box.querySelectorAll('button:not(:disabled),input:not(:disabled),summary')].filter(n => n.offsetParent);
  if (!now || now === document.body || now.id === 'page' || !box.contains(now)) return (box.querySelector('#page button.main') || all[0])?.focus();
  const a = now.getBoundingClientRect(), mid = r => [(r.left + r.right) / 2, (r.top + r.bottom) / 2], [ax, ay] = mid(a);
  let best, score = Infinity;
  for (const n of all) {
    if (n === now) continue;
    const r = n.getBoundingClientRect(), [bx, by] = mid(r);
    const ahead = x ? (x > 0 ? r.left - a.right : a.left - r.right) : (y > 0 ? r.top - a.bottom : a.top - r.bottom);
    if (ahead < -8 || (x ? (bx - ax) * x : (by - ay) * y) <= 0) continue;
    const aside = x ? Math.max(0, r.top - a.bottom, a.top - r.bottom) * 4 + Math.abs(by - ay) * .3 : Math.max(0, r.left - a.right, a.left - r.right) * 3 + Math.abs(bx - ax) * .15;
    if (Math.max(0, ahead) + aside < score) { score = Math.max(0, ahead) + aside; best = n; }
  }
  if (best) { best.focus(); best.scrollIntoView({ block: 'nearest' }); }
}
function back() { if ($('#dlg').open) return shut(); if (ui.page !== 'home' && ui.page !== 'lobby') return go(ui.inside ? 'lobby' : 'home'); if (game) game.close(); }
addEventListener('keydown', e => {
  const typing = /^(text|search)$/.test(e.target.type), dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
  if (game && e.key === 'F9') { e.preventDefault(); return game.close(); }
  if (dir && !(typing && dir[0])) { e.preventDefault(); return move(...dir); }
  if (e.key === 'Escape' && !$('#dlg').open) { e.preventDefault(); if (typing) return e.target.blur(); back(); }
});
// A held direction repeats, a held button does not.
const held = {};
function press(k, down) {
  if (!down) { clearTimeout(held[k]); delete held[k]; return; }
  if (held[k]) return;
  const go = wait => { k === 'a' ? document.activeElement?.click() : k === 'b' ? back() : move({ left: -1, right: 1 }[k] || 0, { up: -1, down: 1 }[k] || 0); held[k] = k === 'a' || k === 'b' ? 1 : setTimeout(go, wait, 110); };
  go(380);
}
// Inside the game its own menu buttons arrive here. The game ignores controllers while it is in the background; this page could not tell.
let typedAt = 0;
addEventListener('keydown', () => { typedAt = Date.now(); }, true);
window.convoyNav = (name, v) => {
  if (v > 0 && Date.now() - typedAt < 80) return; // a key that also counts as a menu button
  const k = { focus_u: 'up', focus_d: 'down', focus_l: 'left', focus_r: 'right', ok: 'a', back: 'b' }[name];
  if (k) press(k, v === 1);
  else if (name === 'focus_ud') { press('up', v > .6); press('down', v < -.6); }
  else if (name === 'focus_lr') { press('left', v < -.6); press('right', v > .6); }
};
let polling = false;
function pads() {
  const list = [...navigator.getGamepads()].filter(p => p && p.mapping === 'standard'); // steering wheels and pedals are not for menus
  if (!list.length) { polling = false; return; }
  setTimeout(pads, document.hasFocus() ? 33 : 500);
  const on = f => document.hasFocus() && list.some(f), b = n => p => p.buttons[n]?.pressed;
  press('up', on(p => b(12)(p) || p.axes[1] < -.6)); press('down', on(p => b(13)(p) || p.axes[1] > .6));
  press('left', on(p => b(14)(p) || p.axes[0] < -.6)); press('right', on(p => b(15)(p) || p.axes[0] > .6));
  press('a', on(b(0))); press('b', on(b(1)));
}
if (!game) addEventListener('gamepadconnected', () => { if (!polling) { polling = true; pads(); } });

// A code sitting on the clipboard fills itself in.
async function sniff() {
  if (!S || S.hosting || S.joining || ui.code) return;
  const c = await app.call('clipboardCode').then(r => r.value).catch(() => null);
  if (c && !ui.code) { ui.code = c; render(); }
}
addEventListener('focus', sniff);
app.onInvite(code => {
  if (S?.hosting || S?.joining) return toast('Leave this lobby first, then open the invite again.');
  ask(() => [el('h2', {}, 'Join this lobby?'), el('div.plate', {}, code), el('p.dim', {}, 'Only join people you know. The game starts by itself.'), el('div.end', {}, btn('Cancel', shut), btn('Join lobby', () => { shut(); join(code); }, 'main'))]);
});
app.onState(s => {
  // In the game, get out of the way once you are on the map.
  if (game && S && (s.hosting || s.joining) && s.play.ready && !S.play.ready) return game.close();
  S = s; render();
});
call('state').then(s => { S = s; render(); sniff(); }).catch(() => {});
