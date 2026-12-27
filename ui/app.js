// The Convoy window. The same files also run inside BeamNG as its Convoy screen.
const game = parent !== window && parent.convoyBridge || null;   // set when shown inside the game
const app = game || window.convoy;
let S = null;
const ui = { page: 'home', code: '', find: '', maps: '', line: '', friend: '', dialog: null, inside: false };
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
  if (a.tagName === 'SELECT' && document.activeElement !== a) a.value = b.value;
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

const PATHS = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10v10h13V10M10 20v-5.5h4V20', host: 'M12 3v18M3 12h18M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', find: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.5 15.5 21 21',
  friends: 'M9 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14.500c2.200.8 3.500 2.900 3.500 5.500', mods: 'M12 3 20 7.500v9L12 21l-8-4.500v-9ZM4 7.500l8 4.500 8-4.500M12 12v9',
  set: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5', lobby: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 9.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5ZM3.500 10.500 9.600 11M14.400 11l6.100-.5M12 14.500V21',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ic'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', PATHS[name]); s.append(p);
  return s;
}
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
function ask(make, wide) { ui.dialog = make; const d = $('#dlg'); d.className = wide ? 'wide' : ''; put(d, make()); if (!d.open) d.showModal(); d.querySelector('input[type=text],button.main')?.focus(); }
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
  ask(() => [el('h2', {}, 'Change map'), el('p.dim', {}, 'Everyone moves to the new map by themselves.'),
    el('div.maps', {}, S.maps.map(m => mapCard(m, m.path === S.prefs.map, async () => { shut(); if (m.path === S.prefs.map) return; await call('set', { map: m.path }); call('changeMap').catch(() => {}); }))),
    el('div.end', {}, btn('Cancel', shut))], true);
}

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
    el('button.main', { type: 'submit', disabled: !full() }, 'Join lobby'));
}
function friendRow(r) {
  const o = r.open;
  return el('div', { className: 'item' + (o ? ' on' : ''), 'data-key': r.code }, face(r.name, paint(r.code)),
    el('div.grow', {}, el('b.cut', {}, r.name), el('small', {}, o ? `Playing now on ${o.map}, ${o.players} of ${o.max} players` : `Not hosting, code ${r.code}`)),
    btn('Forget', act('forget', r.code), 'ghost', { 'aria-label': `Forget ${r.name}` }), btn('Join', () => join(r.code), o ? 'main' : '', { 'aria-label': `Join ${r.name}` }));
}
const lobbyRow = l => el('div.item', { 'data-key': l.code }, el('div.pic', { style: pic(mapNamed(l.map)) }),
  el('div.grow', {}, el('b.cut', {}, l.name), el('small', {}, `${l.map}${l.mods ? `, ${many(l.mods, 'mod')}` : ''}`)), el('span.num', {}, `${l.players} of ${l.max}`),
  btn(l.players >= l.max ? 'Full' : 'Join', () => join(l.code), '', { disabled: l.players >= l.max, 'aria-label': `Join ${l.name}` }));
const friends = () => [...S.recents].sort((a, b) => !!b.open - !!a.open);
function updateNote() { return S.update && el('div.note', { style: { marginBottom: '1rem' } }, el('b', {}, `Convoy ${S.update} is ready.`), S.hosting || S.joining ? 'It installs when you close Convoy.' : btn('Restart and update', act('update'), 'main')); }

// ---------- pages
const PAGES = {
  home() {
    const m = mapAt(S.prefs.map), inside = S.hosting || S.joining;
    const near = friends().slice(0, 5), rest = S.maps.filter(x => x !== m).slice(0, 10);
    return [updateNote(),
      el('div.hero.pic', { style: pic(m, true) },
        el('div.grow', {}, el('h1', {}, !S.loaded ? 'Loading your maps' : m ? m.title : 'BeamNG.drive was not found'),
          el('p', {}, !S.loaded ? 'The first time takes a few seconds.' : m ? `Up to ${S.prefs.maxPlayers} players, ${many(S.prefs.maxCars, 'car')} each` : 'You can host and join once the game is installed.'),
          m && el('div.row', {}, inside ? btn('Go to your lobby', () => go('lobby'), 'main big') : btn('Open lobby', open, 'main big'), !inside && btn('Change setup', () => go('host'), 'big'))),
        !inside && el('div.box', {}, el('h2', {}, 'Join a friend'), codeBox())),
      el('section', {}, el('div.head', {}, el('h2.grow', {}, 'Friends'), near.length > 0 && btn('See all', () => go('friends'), 'ghost')),
        near.length ? el('div.list', {}, near.map(friendRow)) : el('div.empty', {}, 'Friends show up here after you play together once. You can also add someone with their code.', btn('Add a friend', () => go('friends')))),
      S.lobbies.length > 0 && el('section', {}, el('div.head', {}, el('h2.grow', {}, 'Public lobbies'), btn('See all', () => go('find'), 'ghost')), el('div.list', {}, S.lobbies.slice(0, 4).map(lobbyRow))),
      !inside && rest.length > 0 && el('section', {}, el('div.head', {}, el('h2.grow', {}, 'Host another map'), btn('See all', () => go('host'), 'ghost')), el('div.maps', {}, rest.map(x => mapCard(x, false, () => { set({ map: x.path }); go('host'); }))))];
  },
  host() {
    const m = mapAt(S.prefs.map), q = ui.maps.trim().toLowerCase(), list = S.maps.filter(x => x.title.toLowerCase().includes(q)), inside = S.hosting || S.joining;
    const n = S.mods.filter(x => S.prefs.mods.includes(x.file) || m && x.file === m.mod).length;
    return [title('Host a lobby', el('input', { type: 'search', id: 'mapFind', placeholder: 'Search maps', 'aria-label': 'Search maps', value: ui.maps, style: { width: '16rem' }, oninput: e => { ui.maps = e.target.value; render(); } })),
      el('div.two', {},
        list.length ? el('div.maps', {}, list.map(x => mapCard(x, x === m, () => set({ map: x.path })))) : el('div.empty', {}, S.loaded ? 'No map with that name.' : 'Loading your maps.'),
        el('div.panel.stay', {}, el('div.pic', { style: pic(m) }), el('h2', {}, m ? m.title : 'Pick a map'),
          el('div.form', { style: { marginTop: '.75rem' } }, el('label.up', {}, 'Lobby name', el('input', { type: 'text', id: 'lobbyName', maxLength: 40, value: S.prefs.lobbyName, onchange: e => set({ lobbyName: e.target.value }) }))),
          step('Players', 'maxPlayers', 2, 32), step('Cars each', 'maxCars', 1, 5),
          line('Traffic', '', el('select', { id: 'traffic', 'aria-label': 'Traffic', onchange: e => set({ traffic: Number(e.target.value) }) }, [0, 3, 5, 8, 12].map(v => el('option', { value: String(v), selected: v === S.prefs.traffic }, v ? many(v, 'car') : 'Off')))),
          line('Public', 'Strangers can find it and connect to your PC', flip(S.prefs.public, v => set({ public: v }), 'Public lobby')),
          line('Mods', n ? `${many(n, 'mod')} offered to friends` : 'None offered', btn('Choose', () => go('mods'))),
          btn(inside ? 'You are in a lobby' : 'Open lobby', open, 'main big', { disabled: !m || !!inside, style: { width: '100%', marginTop: '.75rem' } })))];
  },
  find() {
    const q = ui.find.trim().toLowerCase(), list = S.lobbies.filter(l => (l.name + ' ' + l.map).toLowerCase().includes(q));
    return [title('Public lobbies', el('input', { type: 'search', id: 'find', placeholder: 'Search by name or map', 'aria-label': 'Search lobbies', value: ui.find, style: { width: '18rem' }, oninput: e => { ui.find = e.target.value; render(); } })),
      el('p.dim', { style: { marginBottom: '1rem' } }, 'These are open to everyone. The people in them are strangers, and joining connects your PC to theirs.'),
      list.length ? el('div.list', {}, list.map(lobbyRow)) : el('div.empty', {}, q ? 'No lobby matches that.' : 'Nobody has a public lobby open right now. Open your own and others can find it here.', !q && btn('Host a lobby', () => go('host')))];
  },
  friends() {
    const add = e => { e.preventDefault(); const v = ui.friend; call('addFriend', v).then(() => { ui.friend = ''; $('#friend').value = ''; render(); toast('Friend added'); }).catch(() => {}); };
    return [title('Friends'), el('div.two', {},
      el('div', {}, S.recents.length ? el('div.list', {}, friends().map(friendRow)) : el('div.empty', {}, 'Nobody here yet. Add a friend with their code, or join their lobby once.')),
      el('div.list', { style: { gap: '1rem' } },
        el('div.panel.form', {}, el('h2', {}, 'Your code'), el('div.plate', {}, S.prefs.code), el('p.dim', {}, 'It stays the same, so friends only need it once.'), btn('Copy invite link', copy, 'main'),
          btn('Get a new code', () => ask(() => [el('h2', {}, 'Get a new code?'), el('p.dim', {}, 'Your old code and invite links stop working, and friends need the new one.'), el('div.end', {}, btn('Cancel', shut), btn('Get a new code', () => { shut(); act('newCode')(); }, 'main'))]), 'ghost', { disabled: !!S.hosting })),
        el('form.panel.form', { onsubmit: add }, el('h2', {}, 'Add a friend'), el('input', { type: 'text', id: 'friend', placeholder: 'Their code', 'aria-label': "Friend's code", value: ui.friend, maxLength: 80, oninput: e => { ui.friend = e.target.value; } }), el('button', { type: 'submit' }, 'Add'))))];
  },
  mods() {
    const need = mapAt(S.prefs.map)?.mod, on = new Set(S.prefs.mods), list = S.mods.filter(m => m.kind !== 'Other');
    return [title('Mods'), el('p.dim', { style: { marginBottom: '1rem', maxWidth: '46rem' } }, 'Friends can install the mods you switch on when they join, straight from your PC. They can also skip them, but then they do not see cars from those mods.'),
      list.length ? el('div.panel', {}, list.map(m => line(m.name, `${m.kind}, ${size(m.size)}${m.file === need ? ', needed for the map you picked' : ''}`,
        flip(on.has(m.file) || m.file === need, v => { v ? on.add(m.file) : on.delete(m.file); set({ mods: [...on] }); }, `Offer ${m.name}`, m.file === need)))) : el('div.empty', {}, 'You have no map or vehicle mods installed.')];
  },
  settings() {
    const p = S.prefs, tags = v => set({ tags: { ...p.tags, ...v } }), look = v => set({ look: { ...p.look, ...v } }), h = S.health;
    return [title('Settings'),
      el('section.panel', {}, el('h2', {}, 'You'),
        line('Your name', 'Shown above your car', el('input', { type: 'text', id: 'me', maxLength: 24, value: p.playerName, 'aria-label': 'Your name', style: { width: '16rem' }, onchange: e => set({ playerName: e.target.value }) })),
        line('Always ready', 'Starts Convoy quietly with Windows and keeps it by the clock, so BeamNG always has it', flip(p.background, v => set({ background: v }), 'Always ready')),
        line('Convoy screen when BeamNG starts', 'You can also open it any time with F9', flip(p.gameScreen, v => set({ gameScreen: v }), 'Convoy screen when BeamNG starts'))),
      el('section.panel', {}, el('h2', {}, 'Name tags'),
        el('div.tagbox', {}, el('span.tag', { style: { fontSize: `${1.25 * p.tags.size}rem`, opacity: p.tags.on ? '1' : '.15' } }, 'Sam')),
        line('Show name tags', '', flip(p.tags.on, v => tags({ on: v }), 'Show name tags')),
        line('Size', '', choose('Name tag size', [[.75, 'Small'], [1, 'Normal'], [1.35, 'Large'], [1.7, 'Huge']], p.tags.size, v => tags({ size: v }))),
        line('Visible from', '', choose('Name tag distance', [[100, '100 m'], [400, '400 m'], [1500, '1.5 km']], p.tags.far, v => tags({ far: v })))),
      el('section.panel', {}, el('h2', {}, 'Easier to use'),
        line('Text size', 'Makes everything in Convoy bigger or smaller', choose('Text size', [[.9, '90%'], [1, '100%'], [1.15, '115%'], [1.3, '130%'], [1.5, '150%']], p.look.text, v => look({ text: v }))),
        line('High contrast', 'Black background, brighter text and lines', flip(p.look.contrast, v => look({ contrast: v }), 'High contrast')),
        line('Less motion', 'Turns off movement on the screen', flip(p.look.calm, v => look({ calm: v }), 'Less motion')),
        line('Without a mouse', 'Arrow keys or a controller move around, Enter or A picks, and Escape or B goes back')),
      el('section.panel', {}, el('h2', {}, 'Connection'),
        line(S.checking ? 'Checking your connection' : h ? h.title : 'Not checked yet', h && !S.checking ? h.text : '', btn('Check again', act('checkConnection'), '', { disabled: S.checking })),
        line('Help strict networks connect', 'Asks your router to open one port while your lobby is open', flip(p.router, v => set({ router: v }), 'Help strict networks connect')),
        line('Keep mods from lobbies', 'Off removes them after you leave', flip(p.keepMods, v => set({ keepMods: v }), 'Keep mods from lobbies'))),
      el('section.panel', {}, el('h2', {}, 'About'),
        line(`Convoy ${S.version}`, S.update ? `Version ${S.update} is ready to install` : 'Updates arrive by themselves', S.update && btn('Restart and update', act('update'), 'main', { disabled: !!(S.hosting || S.joining) })),
        line('Something not working?', 'Copies a report without names, codes or addresses, so you can send it to someone', btn('Copy problem report', () => call('copyReport').then(() => toast('Report copied')).catch(() => {}))))];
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
  return el('div.panel.chat', { 'data-key': 'chat' }, el('h3', {}, 'Chat'),
    el('ol', { id: 'lines', 'aria-live': 'polite' }, S.said.map(m => el('li', { className: m.name ? '' : 'sys', 'data-key': 'm' + m.n }, m.name && el('b', { style: { color: COLORS[(m.pid || 0) % 8] } }, m.name + '  '), m.text))),
    el('form', { onsubmit: say }, el('input', { type: 'text', id: 'line', maxLength: 200, value: ui.line, placeholder: 'Message everyone', 'aria-label': 'Message everyone', autocomplete: 'off', oninput: e => { ui.line = e.target.value; } }), el('button', { type: 'submit' }, 'Send')));
}
const banner = (m, h, p, ...right) => el('div.hero.pic', { style: { ...pic(m, true), minHeight: '14rem' } }, el('div.grow', {}, el('h1', {}, h), el('p', { style: { marginBottom: 0 } }, p)), right);
const person = (p, me, ...more) => el('div.item', { 'data-key': 'p' + p.pid }, face(p.name, p.pid), el('div.grow', {}, el('b.cut', {}, p.name), more[0]), more.slice(1),
  game && p.pid !== me && S.play.ready && btn('Go to', () => game.goTo(p.pid), '', { 'aria-label': `Go to ${p.name}` }));

function hostView(h) {
  const m = mapAt(S.prefs.map), ready = h.phase === 'open';
  if (h.phase === 'failed') return [title('The lobby did not open'), el('div.panel.form', {}, el('p.err', {}, h.error), el('div.row', {}, btn('Try again', act('openLobby'), 'main'), btn('Back', () => { act('dismiss')(); go('home'); })))];
  const players = h.players, full = players.length;
  return [
    banner(m, S.prefs.lobbyName, `${m ? m.title : ''}, ${full} of ${S.prefs.maxPlayers} players`, el('div.row', {}, ready && btn('Change map', pickMap), btn(ready ? 'Close lobby' : 'Cancel', leave, 'risk', { disabled: h.phase === 'closing' }))),
    el('div.two', { style: { marginTop: '1.5rem' } },
      el('div', {}, gameNote(),
        !S.play.ready && !S.play.note && el('div.panel', { style: { marginBottom: '1.5rem' } }, steps([['Opening the lobby', ready], ['Starting BeamNG', S.play.up], ['Loading the map', false]])),
        el('div.head', {}, el('h2', {}, 'Players')),
        el('div.list', {}, players.map(p => person(p, 0, el('small', {}, p.pid === 0 ? 'You, the host' : (p.ready ? many(p.cars, 'car') : 'Loading in') + (p.relay ? ', through the backup route' : '')), ping(p.ping), p.pid !== 0 && btn('Remove', act('kick', p.pid), 'ghost', { 'aria-label': `Remove ${p.name}` })))),
        full === 1 && el('p.dim', { style: { marginTop: '.75rem' } }, 'Send your invite link and friends drop in by themselves.'),
        el('section', {}, el('div.head', {}, el('h2', {}, 'Games')),
          h.playing ? el('div.row', {}, el('p.grow', {}, `${h.playing} is running.`), btn(`Stop ${h.playing.toLowerCase()}`, act('play', { what: 'stop' }), 'main'))
          : el('div.row.wrap', {}, h.games.map(g => g.id === 'race' ? [2, 5, 10].map(km => btn(`Race, ${km} km`, act('play', { what: 'race', km }), '', { disabled: !S.play.ready })) : btn(g.title, act('play', { what: 'game', id: g.id }), '', { disabled: !S.play.ready || full < g.min, title: full < g.min ? `Needs ${g.min} players` : '' }))))),
      el('div.list', { style: { gap: '1rem' } }, el('div.panel.form', {}, el('h2', {}, 'Invite friends'), el('div.plate', {}, h.code), btn('Copy invite link', copy, 'main', { disabled: !ready }),
        ready && !h.online && el('div.note', {}, 'Friends cannot find the lobby yet. Convoy keeps trying to get online.')), chat()))];
}

// Which of the lobby's mods to install before joining. Only a map this PC does not have is needed.
const noThanks = new Set();
function modChoice(extra, map) {
  const must = m => m.map && !map, id = m => m.file + m.size, wants = m => must(m) || !noThanks.has(id(m));
  const get = extra.filter(wants), rest = extra.filter(m => !must(m)), send = skip => act('confirmJoin', skip.map(m => m.n));
  return el('div.panel', {}, el('h2', {}, 'Install mods first?'),
    el('p.dim', { style: { margin: '.375rem 0 .75rem' } }, extra.some(must) ? 'You need the map to join. The other mods are optional, but you will not see cars from mods you skip.' : 'Mods are optional, but you will not see cars from mods you skip.'),
    extra.map(m => el('label.set', {}, el('div', {}, el('b', {}, m.name), el('small', {}, size(m.size) + (must(m) ? ', the map of this lobby' : ''))),
      el('input.sw', { id: 'mod' + m.n, type: 'checkbox', role: 'switch', checked: wants(m), disabled: must(m), onchange: e => { e.target.checked ? noThanks.delete(id(m)) : noThanks.add(id(m)); render(); } }))),
    get.length > 0 && line('Keep these mods after I leave', '', flip(S.prefs.keepMods, v => set({ keepMods: v }), 'Keep these mods after I leave')),
    el('p.dim', { style: { margin: '.75rem 0 1rem' } }, "They come from the host's PC and can run code in your game, so only install mods from people you know."),
    el('div.row.wrap', {}, get.length > 0 && btn(`Install ${many(get.length, 'mod')} and join, ${size(get.reduce((a, m) => a + m.size, 0))}`, send(extra.filter(m => !wants(m))), 'main'),
      rest.length > 0 && !extra.some(must) && btn('Join without mods', send(rest), get.length ? '' : 'main')));
}
function guestView(j) {
  const i = j.info, map = i && mapAt(i.map), up = j.phase === 'joined', extra = i ? i.mods.filter(m => !m.have) : [], mods = j.phase === 'mods', done = Math.floor((j.progress || 0) * 100);
  const head = banner(map, i ? i.name : 'Looking for the lobby', i ? `${i.mapTitle}, up to ${i.max} players` : j.code, ['failed', 'ended'].includes(j.phase) ? null : el('div.row', {}, up && ping(j.ping), btn(up ? 'Leave lobby' : 'Cancel', leave, 'risk')));
  const back = () => { act('dismiss')(); go('home'); };
  if (j.phase === 'failed') return [title('Could not join'), el('div.panel.form', {}, el('p.err', {}, j.error), el('div.row', {}, btn('Try again', act('join', j.code), 'main'), btn('Back', back)))];
  if (j.phase === 'ended') return [title('The host closed the lobby'), btn('Back', back, 'main')];
  const under = { style: { marginTop: '1.5rem' } };
  if (j.phase === 'confirm') return [head, el('div', under, modChoice(extra, map))];
  return [head, el('div.two', under,
    el('div', {}, gameNote(),
      !(up && S.play.ready) && el('div.panel.form', { style: { marginBottom: '1.5rem' } }, el('h2', {}, j.phase === 'reconnecting' ? 'Reconnecting' : 'Joining'),
        steps([['Finding the lobby', !!i], [j.relay ? 'Connecting through the backup route' : 'Connecting straight to the host', up || mods],
          i && i.mods.length > 0 && [mods ? `Downloading mods, ${done}%` : 'Getting the mods', up], ['Starting BeamNG', up && S.play.up], ['Loading the map', false]].filter(Boolean)), mods && el('div.meter', {}, el('i', { style: { width: done + '%' } }))),
      up && [el('div.head', {}, el('h2', {}, 'Players')), el('div.list', {}, j.players.map(p => person(p, j.me, el('small', {}, p.pid === j.me ? 'You' : p.pid === 0 ? 'Host' : ''))))],
      up && el('p.dim', { style: { marginTop: '1rem' } }, j.playing ? `${j.playing} is running.` : 'The host picks the games and the map.')),
    up ? chat() : el('div'))];
}

// ---------- the frame
const NAV = [['home', 'Home', 'home'], ['host', 'Host a lobby', 'host'], ['find', 'Public lobbies', 'find'], ['friends', 'Friends', 'friends'], ['mods', 'Mods', 'mods'], ['settings', 'Settings', 'set']];
function nav() {
  const inside = S.hosting || S.joining, on = S.recents.filter(r => r.open).length, counts = { friends: on, find: S.lobbies.length };
  const b = ([id, t, ic], n) => el('button', { type: 'button', 'data-key': id, 'aria-current': ui.page === id ? 'page' : null, onclick: () => go(id), title: `Ctrl+${n}` }, icon(ic), t, counts[id] > 0 && el('span.count.num', { 'aria-label': `${counts[id]} open now` }, String(counts[id])));
  return [el('div.brand', {}, 'Convoy'), inside && el('button.live', { type: 'button', 'data-key': 'lobby', 'aria-current': ui.page === 'lobby' ? 'page' : null, onclick: () => go('lobby') }, icon('lobby'), 'Your lobby'), NAV.map((x, i) => b(x, i + 1)),
    el('button.me', { type: 'button', 'data-key': 'me', onclick: () => go('settings'), 'aria-label': 'Your settings' }, face(S.prefs.playerName, 0), el('span.cut', {}, S.prefs.playerName || 'Pick a name'))];
}
function bar() {
  const h = S.hosting, j = S.joining, n = h ? h.players.length : j.players.length;
  return [el('div.grow', {}, el('b', {}, h ? S.prefs.lobbyName : j.info?.name || 'Joining'), '  ', el('span.dim', {}, S.play.ready ? `${many(n, 'player')} in the lobby` : j && j.phase !== 'joined' ? 'Joining' : 'Getting the game ready')), j && ping(j.ping), h && btn('Copy invite link', copy), btn('Go to your lobby', () => go('lobby'), 'main')];
}
function render() {
  if (!S) return;
  const inside = !!(S.hosting || S.joining);
  if (inside && !ui.inside) ui.page = 'lobby';
  if (!inside && ui.page === 'lobby') ui.page = 'home';
  ui.inside = inside;
  const root = document.documentElement, L = S.prefs.look;
  root.style.fontSize = 16 * L.text * (game ? Math.max(.85, innerHeight / 960) : 1) + 'px';
  root.className = [L.contrast && 'contrast', L.calm && 'calm', game && 'game'].filter(Boolean).join(' ');
  put($('#top'), el('span.grow'), game ? btn('Back to the game', () => game.close(), 'main') : !inside && S.loaded && S.maps.length > 0 && !S.play.up && btn('Open BeamNG', () => call('startGame').then(() => toast('Starting BeamNG')).catch(() => {}), 'ghost'));
  put($('#nav'), nav());
  const lines = $('#lines'), low = !lines || lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40;
  put($('#page'), PAGES[ui.page]());
  if (low && $('#lines')) $('#lines').scrollTop = 1e6;
  const showBar = inside && ui.page !== 'lobby';
  $('#bar').hidden = !showBar;
  put($('#bar'), showBar ? bar() : []);
  if (ui.dialog && $('#dlg').open && !$('#dlg input[type=text]')) put($('#dlg'), ui.dialog());
}
$('#dlg').addEventListener('close', () => { ui.dialog = null; });
addEventListener('resize', () => game && render());

// ---------- keyboard and controller: the nearest thing in that direction gets the focus
function move(x, y) {
  const box = $('#dlg').open ? $('#dlg') : document, now = document.activeElement, all = [...box.querySelectorAll('button:not(:disabled),input:not(:disabled),select')].filter(n => n.offsetParent);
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
  const typing = /^(text|search)$/.test(e.target.type) || e.target.tagName === 'SELECT', dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
  if (game && e.key === 'F9') { e.preventDefault(); return game.close(); }
  if (e.ctrlKey && e.key >= '1' && e.key <= String(NAV.length)) { e.preventDefault(); return go(NAV[e.key - 1][0]); }
  if (dir && !(typing && (dir[0] || e.target.tagName === 'SELECT'))) { e.preventDefault(); return move(...dir); }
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
  // In the game, get out of the way once you are on the map or a game starts.
  const now = s.hosting || s.joining, was = S && (S.hosting || S.joining), begun = now?.playing && was && !was.playing;
  if (game && S && now && s.play.ready && (!S.play.ready || begun)) return game.close();
  S = s; render();
});
call('state').then(s => { S = s; render(); sniff(); }).catch(() => {});
