// The Convoy window. The same files also run inside BeamNG as its Convoy screen.
const game = parent !== window && parent.convoyBridge || null;   // set when shown inside the game
const app = game || window.convoy;
const full = !!game?.full?.();                                      // the game's main menu gives it the whole screen, a map only the side
const place = !game ? '' : full ? 'game full' : 'game side';
if (game) document.documentElement.className = place;
let S = null;
const ui = { page: 'home', code: '', line: '', dialog: null, inside: false, tab: 'General' };
const $ = q => document.querySelector(q);
const COLORS = ['#ff6600', '#5ab4ff', '#ff7d6b', '#69d58c', '#c79bff', '#f7c843', '#55d6d0', '#ff8fc7']; // the same ones the name tags use

// ---------- building and updating
// Text is always set as text, never as HTML, because names and messages come from other players.
function el(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), n = document.createElement(name || 'div');
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null) continue;
    if (k === 'style') Object.assign(n.style, v); else if (k === 'vars') for (const x in v) n.style.setProperty(x, v[x]); else if (k in n && k !== 'form') n[k] = v; else n.setAttribute(k, v);
  }
  n.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false && k !== ''));
  return n;
}
// Changes only what is different, so focus, scrolling and half-typed text stay as they are.
const HANDLERS = ['onclick', 'oninput', 'onchange', 'onkeydown', 'onsubmit'];
function morph(a, b) {
  if (a.nodeType === 3) { if (a.data !== b.data) a.data = b.data; return; }
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name) && name !== 'open' && name !== 'data-at') a.removeAttribute(name);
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

function toast(t) { const b = $('#toast'); b.textContent = t; b.classList.remove('on'); void b.offsetWidth; b.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => b.classList.remove('on'), 3500); }
async function call(name, arg) {
  const r = await app.call(name, arg);
  if (r.error) { toast(r.error); throw new Error(r.error); }
  return r.value;
}
const act = (name, arg) => () => call(name, arg).catch(() => {});
const set = p => call('set', p).catch(() => {});
function go(page) { ui.page = page; render(); const p = $('#page'); p.scrollTop = 0; p.classList.remove('enter'); void p.offsetWidth; p.classList.add('enter'); }

// ---------- dialogs
// The buttons at the end sit in their own strip, which stays in view while the rest scrolls.
function popup(kids) { const list = kids.flat(Infinity).filter(Boolean), end = list.filter(k => k.className === 'end'); return [el('div.inside', {}, list.filter(k => k.className !== 'end')), end]; }
function ask(make, wide) { ui.dialog = make; const d = $('#dlg'); d.className = wide ? 'wide' : ''; put(d, popup(make())); if (!d.open) d.showModal(); d.firstChild.scrollTop = 0; const now = d.querySelector('.map[aria-pressed=true]'); (now || d.querySelector('input[type=text]:not([data-quiet]),button:not(.alt)'))?.focus(); now?.scrollIntoView({ block: 'center' }); }
function shut() { ui.dialog = null; $('#dlg').close(); }
function withName(next) { // asks for a name the first time, then carries on
  if (S.prefs.playerName) return next();
  const done = async e => { e.preventDefault(); const v = $('#newName').value.trim(); if (!v) return $('#newName').focus(); await call('set', { playerName: v }); shut(); next(); };
  ask(() => [el('h2', {}, 'What should friends call you?'), el('p.dim', {}, 'This name is shown above your car.'),
    el('form', { id: 'nameForm', onsubmit: done }, el('input', { type: 'text', id: 'newName', maxLength: 24, placeholder: 'Your name', 'aria-label': 'Your name' })),
    el('div.end', {}, btn('Cancel', shut, 'alt'), el('button.main', { type: 'submit', form: 'nameForm' }, 'Continue'))]);
}
const join = code => withName(() => { ui.code = ''; call('join', code).catch(() => {}); go('lobby'); });
const open = () => withName(() => { call('openLobby').catch(() => {}); go('lobby'); });
function leave() {
  const host = !!S.hosting, others = host ? S.hosting.players.length - 1 : 0;
  if (!others) { call(host ? 'closeLobby' : 'leave').catch(() => {}); return go('home'); }
  ask(() => [el('h2', {}, 'Close the lobby?'), el('p.dim', {}, `${many(others, 'friend')} will be disconnected.`),
    el('div.end', {}, btn('Keep it open', shut, 'alt'), btn('Close lobby', () => { shut(); call('closeLobby').catch(() => {}); go('home'); }, 'risk'))]);
}
function pickMap() {
  const pick = async m => { shut(); if (m.path === S.prefs.map) return; await call('set', { map: m.path }); if (S.hosting) call('changeMap').catch(() => {}); };
  ask(() => [el('h2', {}, 'Pick a map'), S.hosting && el('p.dim', {}, 'Everyone in the lobby moves to it by themselves.'),
    el('div.maps', {}, S.maps.map(m => mapCard(m, m.path === S.prefs.map, () => pick(m).catch(() => {})))), el('div.end', {}, btn('Cancel', shut, 'alt'))], true);
}
function lobbyOptions() {
  ask(() => {
    const p = S.prefs, need = mapAt(p.map)?.mod, on = new Set(p.mods), mods = S.mods.filter(m => m.kind !== 'Other');
    return [el('h2', {}, 'Lobby options'), el('div', {},
      line('Name', '', el('input', { type: 'text', id: 'lobbyName', 'data-quiet': '', maxLength: 40, value: p.lobbyName, 'aria-label': 'Lobby name', onchange: e => set({ lobbyName: e.target.value }) })),
      step('Players', 'maxPlayers', 2, 32), step('Cars each', 'maxCars', 1, 5),
      line('Traffic', 'Needs a faster PC', choose('Traffic', [[0, 'Off'], [3, '3'], [5, '5'], [8, '8'], [12, '12']], p.traffic, v => set({ traffic: v }))),
      line('Public', 'Strangers can find it and connect to your PC', flip(p.public, v => set({ public: v }), 'Public lobby'))),
      mods.length > 0 && [el('h2', {}, 'Mods to offer friends'), el('p.dim', {}, 'Friends choose whether to install these when they join.'), el('div', {}, mods.map(m => line(m.name, `${m.kind}, ${size(m.size)}${m.file === need ? ', needed for this map' : ''}`, flip(on.has(m.file) || m.file === need, v => { v ? on.add(m.file) : on.delete(m.file); set({ mods: [...on] }); }, `Offer ${m.name}`, m.file === need))))],
      el('div.end', {}, btn('Done', shut, 'main'))];
  });
}
const newCode = () => ask(() => [el('h2', {}, 'Get a new code?'), el('p.dim', {}, 'Your old code and invite links stop working, and friends need the new one.'), el('div.end', {}, btn('Cancel', shut, 'alt'), btn('Get a new code', () => { shut(); act('newCode')(); }, 'main'))]);

// ---------- shared pieces
const title = t => el('h1', {}, t);
const art = (m, big) => el('span.art.pic', { style: pic(m, big), 'aria-hidden': 'true' });
const tile = (name, note, m, onclick, cls = '', tag) => el('button.tile.rise' + cls, { type: 'button', onclick, 'aria-label': name, 'data-key': name }, art(m, true), tag && el('span.tag', {}, tag), el('b', {}, name), note && el('small.cut', {}, note));
// Every map in one row under the big picture. The last button shows them all at once.
const strip = now => el('div.strip', { 'data-key': 'strip', role: 'group', 'aria-label': 'Map' }, S.maps.map(m => el('button.thumb', { type: 'button', title: m.title, 'aria-pressed': String(m === now), 'data-key': m.path, onclick: () => m !== now && set({ map: m.path }) }, el('span.pic', { style: pic(m), 'aria-hidden': 'true' }), el('span.cut', {}, m.title))), btn('All maps', pickMap, 'quiet all'));
const mapCard = (m, on, onclick) => el('button.tile.map', { type: 'button', 'aria-pressed': String(!!on), onclick, 'data-key': m.path }, art(m), (on || m.mod) && el('span.tag', {}, on ? 'Current map' : 'Mod'), el('b.cut', {}, m.title));
const flip = (checked, onchange, name, disabled) => el('input.sw', { type: 'checkbox', role: 'switch', checked, disabled: !!disabled, 'aria-label': name, onchange: e => onchange(e.target.checked) });
const line = (name, note, control) => el('div.set', {}, el('div', {}, el('b', {}, name), note && el('small', {}, note)), control);
const ICONS = { left: 'M15 4l-8 8 8 8', right: 'M9 4l8 8-8 8' };
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg', v = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  v.setAttribute('viewBox', '0 0 24 24'); v.setAttribute('class', 'ico'); v.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[name]); v.append(p);
  return v;
}
// The game's own way to choose: arrows on both sides and a line that shows where you are in the list.
function choose(name, list, now, pick) {
  const at = Math.max(0, list.findIndex(([v]) => v === now));
  const arrow = (way, to) => el('button', { type: 'button', 'aria-label': `${name}: ${way === 'left' ? 'previous' : 'next'}`, 'aria-disabled': String(!list[to]), onclick: () => list[to] && pick(list[to][0]) }, icon(way));
  return el('div.pick', { role: 'group', 'aria-label': name }, arrow('left', at - 1), el('b.num', { 'aria-live': 'polite' }, list[at][1]), arrow('right', at + 1),
    el('i', { 'aria-hidden': 'true' }, list.map((x, i) => el('span' + (i === at ? '.on' : ''), {}))));
}
const step = (name, key, min, max) => line(name, '', choose(name, Array.from({ length: max - min + 1 }, (x, i) => [min + i, String(min + i)]), S.prefs[key], v => set({ [key]: v })));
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
    o ? btn('Join', () => join(r.code), 'main', { 'aria-label': `Join ${r.name}` }) : btn('Forget', act('forget', r.code), 'quiet', { 'aria-label': `Forget ${r.name}` }));
}
const lobbyRow = l => el('div.item', { 'data-key': l.code }, el('div.pic', { style: pic(mapNamed(l.map)) }),
  el('div.grow', {}, el('b.cut', {}, l.name), el('small.cut', {}, `${l.map}, ${l.players} of ${l.max}`)),
  btn(l.players >= l.max ? 'Full' : 'Join', () => join(l.code), 'main', { disabled: l.players >= l.max, 'aria-label': `Join ${l.name}` }));
const friends = () => [...S.recents].sort((a, b) => !!b.open - !!a.open);


// ---------- pages
const PAGES = {
  home() {
    const m = mapAt(S.prefs.map), p = S.prefs, traffic = p.traffic ? `, traffic ${p.traffic}` : '';
    return [S.update && el('div.note.row.rise', {}, el('b.grow', {}, `Convoy ${S.update} is ready`), btn('Restart and update', act('update'), 'main')),
      el('div.home', {},
        m ? el('section.hero.rise', { 'data-key': 'hero' }, game && art(m, true),
          el('h1.name', {}, m.title), el('p', {}, `Up to ${many(p.maxPlayers, 'player')}, ${p.public ? 'open to everyone' : 'invite only'}${traffic}`),
          el('div.row.wrap', {}, btn('Open lobby', open, 'main go'), !game && !S.play.up && btn('Drive alone', () => call('startGame').then(() => toast('Starting BeamNG')).catch(() => {}), 'alt big'), btn('Lobby options', lobbyOptions, 'alt big')),
          strip(m))
          : el('div.card.rise.wait', {}, el('h2', {}, !S.loaded ? 'Loading your maps' : 'BeamNG.drive was not found'), el('p', {}, !S.loaded ? 'The first time takes a few seconds.' : 'You can host and join once the game is installed.'), !S.loaded && el('div.meter.busy', {}, el('i'))),
        el('div.join.stack.rise', {},
          el('section.card', {}, el('h2', {}, 'Join with a code'), codeBox()),
          el('section.card', {}, el('h2', {}, 'Friends'), S.recents.length ? el('div.list', {}, friends().map(friendRow)) : el('p.dim', {}, 'People you drive with show up here, with a Join button whenever they have a lobby open.')),
          S.lobbies.length > 0 && el('section.card', {}, el('h2', {}, 'Public lobbies'), el('div.list', {}, S.lobbies.map(lobbyRow)))))];
  },
  settings() {
    const p = S.prefs, tags = v => set({ tags: { ...p.tags, ...v } }), look = v => set({ look: { ...p.look, ...v } }), h = S.health;
    const pages = {
      General: () => [line('Your name', 'Shown above your car', el('input', { type: 'text', id: 'me', maxLength: 24, value: p.playerName, 'aria-label': 'Your name', onchange: e => set({ playerName: e.target.value }) })),
        line('Always ready', 'Starts quietly with Windows, so Online in BeamNG just works', flip(p.background, v => set({ background: v }), 'Always ready')),
        line('Keep mods from lobbies', 'Off removes them after you leave', flip(p.keepMods, v => set({ keepMods: v }), 'Keep mods from lobbies'))],
      Look: () => [line('Name tags', '', choose('Name tags', [[0, 'Off'], [.75, 'Small'], [1, 'Normal'], [1.35, 'Large'], [1.7, 'Huge']], p.tags.on ? p.tags.size : 0, v => tags(v ? { on: true, size: v } : { on: false }))),
        p.tags.on && line('Name tag style', '', choose('Name tag style', [[1, 'Name only'], [2, 'Menu style'], [3, 'Pin']], p.tags.style || 2, v => tags({ style: v }))),
        line('Text size', '', choose('Text size', [[.9, '90%'], [1, '100%'], [1.15, '115%'], [1.3, '130%'], [1.5, '150%']], p.look.text, v => look({ text: v }))),
        line('High contrast', '', flip(p.look.contrast, v => look({ contrast: v }), 'High contrast')),
        line('Less motion', '', flip(p.look.calm, v => look({ calm: v }), 'Less motion'))],
      Connection: () => [line(S.checking ? 'Checking your connection' : h ? h.title : 'Connection', h && !S.checking ? h.text : '', btn('Check again', act('checkConnection'), 'alt', { disabled: S.checking })),
        line('Help strict networks connect', 'Asks your router to open one port while your lobby is open', flip(p.router, v => set({ router: v }), 'Help strict networks connect')),
        line('Your code', p.code, btn('Get a new one', newCode, 'alt', { disabled: !!S.hosting })),
        line(`Convoy ${S.version}`, S.update ? `Version ${S.update} is ready` : 'Updates by itself', btn('Copy problem report', () => call('copyReport').then(() => toast('Report copied')).catch(() => {}), 'alt'))],
    };
    return el('div.narrow.settings', {}, title('Settings'), el('div.card', {},
      el('div.tabs', { role: 'tablist' }, Object.keys(pages).map(t => el('button', { type: 'button', role: 'tab', 'aria-selected': String(ui.tab === t), onclick: () => { ui.tab = t; render(); } }, t))),
      el('div', { 'data-key': ui.tab, role: 'tabpanel' }, pages[ui.tab]())));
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
  return el('section.card.chat', { 'data-key': 'chat' }, el('h2', {}, 'Chat'),
    el('ol', { id: 'lines', 'aria-live': 'polite' }, S.said.map(m => el('li', { className: m.name ? '' : 'sys', 'data-key': 'm' + m.n }, m.name && el('b', { style: { color: COLORS[(m.pid || 0) % 8] } }, m.name + '  '), m.text))),
    el('form', { onsubmit: say }, el('input', { type: 'text', id: 'line', maxLength: 200, value: ui.line, placeholder: 'Message everyone', 'aria-label': 'Message everyone', autocomplete: 'off', oninput: e => { ui.line = e.target.value; } })));
}
const banner = (m, h, p, ...right) => el('div.banner', {}, game && art(m, true), el('div.grow', {}, el('h1.name', {}, h), el('p', {}, p)), right);
const person = (p, me, note, ...more) => el('div.item', { 'data-key': 'p' + p.pid }, face(p.name, p.pid), el('div.grow', {}, el('b.cut', {}, p.name), note && el('small', {}, note)), more,
  game && p.pid !== me && S.play.ready && [btn('Go to', () => game.goTo(p.pid), 'alt', { 'aria-label': `Go to ${p.name}` }), btn('Watch', () => game.watch(p.pid), 'main', { 'aria-label': `Watch ${p.name}` })]);
// Things to do while driving. They only exist inside the game.
function quick(host) {
  if (!game || !S.play.ready) return null;
  const b = (t, what, v) => btn(t, () => game.quick(what, v), 'alt', { 'data-key': what + (v ?? '') });
  return [el('section.card', {}, el('h2', {}, 'Your car'), el('div.tiles.pair', {}, b('Repair', 'repair'), b('Flip upright', 'flip'), b('Back to the road', 'road'), b('Change car', 'cars'))),
    host && el('section.card', {}, el('h2', {}, 'Sky for everyone'), el('div.tiles', {}, b('Morning', 'time', 'morning'), b('Noon', 'time', 'noon'), b('Sunset', 'time', 'sunset'), b('Night', 'time', 'night'), ...['Clear', 'Misty', 'Drizzle', 'Rain', 'Thunderstorm'].map((t, i) => b(t, 'weather', i))))];
}

// Cops and runners: who is on which side, and the rules of the host.
const LIVE = ['prep', 'count', 'head', 'go'];
function chaseCard(players, me) {
  const c = S.chase; if (!c) return null;
  // Sides are picked where the driving happens: in the game, on its Online page.
  if (!game) return players.length > 1 && S.play.ready ? el('p.dim.tip', { 'data-key': 'chase' }, LIVE.includes(c.phase) ? 'A chase is on.' : 'For cops and runners, open Online in the game.') : null;
  const host = me === 0, live = LIVE.includes(c.phase), of = p => (live ? c.roles[p.pid] : c.sides[p.pid]) || 'out', on = s => players.filter(p => of(p) === s), set = to => act('chase', { do: 'set', to })();
  const move = (p, side) => act('chase', { do: 'side', pid: p.pid, side }), there = p => !host || p.ready;
  const why = !S.play.ready ? 'You need to be on the map first.' : players.length < 2 ? 'You need at least one friend in the lobby.' : !on('run').some(there) ? 'Someone has to run.' : !on('cop').some(there) ? 'Someone has to chase.' : '';
  const team = (s, name, other, to, join, empty) => el('div.team.' + s, {}, el('h3', {}, name, el('span', {}, String(on(s).length))),
    on(s).map(p => { const r = c.score[p.pid]; return el('div.item', { 'data-key': 'c' + p.pid }, face(p.name, p.pid), el('div.grow', {}, el('b.cut', {}, p.name), el('small', {}, r ? `${many(r.busts, 'arrest')}, ${many(r.escapes, 'escape')}` : p.pid === me ? 'You' : '')),
      (host || p.pid === me) && !live && [btn(to, move(p, other), 'alt', { 'aria-label': `${to}: ${p.name}` }), btn('Sit out', move(p, 'out'), 'quiet', { 'aria-label': `${p.name} sits out` })]); }),
    !on(s).length && el('p.dim', {}, empty), !live && c.sides[me] !== s && btn(join, move({ pid: me }, s), 'alt'));
  return el('section.card', { 'data-key': 'chase' }, el('div.row', {}, el('div.grow', {}, el('h2', {}, live ? 'The chase is on' : 'Cops and runners'), el('p.dim', {}, live ? `${many(on('run').length, 'runner')} still free` : host && why || 'Cops hold a runner for three seconds to arrest them. Runners stay free until time runs out.')),
      host && (live ? btn('End the chase', act('chase', { do: 'stop' }), 'risk') : btn(c.phase === 'over' ? 'Next round' : 'Start the chase', act('chase', { do: 'start' }), 'main', { disabled: !!why }))),
    el('div.teams', {}, team('cop', 'Cops', 'run', 'Make runner', 'Join the cops', 'Nobody is chasing yet.'), team('run', 'Runners', 'cop', 'Make cop', 'Join the runners', 'Nobody is running yet.')),
    on('out').length > 0 && (host && !live ? el('div.team.out', {}, el('h3', {}, 'Sitting out', el('span', {}, String(on('out').length))), on('out').map(p => el('div.item', { 'data-key': 'o' + p.pid }, face(p.name, p.pid), el('div.grow', {}, el('b.cut', {}, p.name)),
      btn('Make cop', move(p, 'cop'), 'alt', { 'aria-label': `Make cop: ${p.name}` }), btn('Make runner', move(p, 'run'), 'alt', { 'aria-label': `Make runner: ${p.name}` }))))
      : el('p.dim', {}, 'Sitting out: ' + on('out').map(p => p.name).join(', '))),
    host && !live && el('div.row.wrap', {}, btn('Rules', () => chaseRules(), 'alt'), players.length > 2 && btn('Shuffle sides', act('chase', { do: 'shuffle' }), 'alt')));
}
function chaseRules() {
  ask(() => {
    const o = S.chase?.opts; if (!o) return [el('h2', {}, 'Chase rules'), el('div.end', {}, btn('Done', shut, 'main'))];
    const rule = k => v => call('chase', { do: 'set', to: { [k]: v } }).catch(() => {}), secs = (...l) => l.map(v => [v, v + ' s']);
    return [el('h2', {}, 'Chase rules'), el('div', {},
      line('Radar sweep', 'How often the cops see the runners', choose('Radar sweep', secs(3, 5, 10, 15), o.sweep, rule('sweep'))),
      line('Round', 'Runners who are still free when it ends win', choose('Round', [3, 5, 8, 12].map(v => [v, v + ' min']), o.minutes, rule('minutes'))),
      line('Head start', '', choose('Head start', secs(5, 10, 15, 20), o.head, rule('head'))),
      line('Start on a random road', 'Otherwise where the runner is', flip(o.random, rule('random'), 'Start on a random road')),
      line('Police cars for the cops', 'Everyone gets their own car back afterwards', flip(o.police, rule('police'), 'Police cars for the cops')),
      line('Caught runners join the cops', '', flip(o.join, rule('join'), 'Caught runners join the cops')),
      line('Take turns running', 'The next player runs in the next round', flip(o.turns, rule('turns'), 'Take turns running'))),
      el('div.end', {}, btn('Done', shut, 'main'))];
  });
}

function hostView(h) {
  const m = mapAt(S.prefs.map), ready = h.phase === 'open', players = h.players;
  if (h.phase === 'failed') return el('div.narrow', {}, title('The lobby did not open'), el('div.card', {}, el('p.err', {}, h.error), el('div.row', {}, btn('Try again', act('openLobby'), 'main'), btn('Back', () => { act('dismiss')(); go('home'); }, 'alt'))));
  return [banner(m, m ? m.title : S.prefs.lobbyName, `${players.length} of ${S.prefs.maxPlayers} players`, el('div.row', {}, ready && btn('Change map', pickMap, 'alt'), btn(ready ? 'Close lobby' : 'Cancel', leave, 'risk', { disabled: h.phase === 'closing' }))),
    el('div.two', {},
      el('div.stack', {}, gameNote(), !S.play.ready && !S.play.note && el('section.card', { 'data-key': 'steps' }, el('h2', {}, 'Getting ready'), steps([['Opening the lobby', ready], ['Starting BeamNG', S.play.up], ['Loading the map', false]]), el('div.meter.busy', {}, el('i'))),
        el('section.card', {}, el('h2', {}, 'Players'), el('div.list.people', {}, players.map(p => person(p, 0, p.pid === 0 ? 'You' : !p.ready ? 'Loading in' : p.relay ? 'Backup route' : '', ping(p.ping), p.pid !== 0 && btn('Remove', act('kick', p.pid), 'quiet', { 'aria-label': `Remove ${p.name}` }))), ready && players.length < S.prefs.maxPlayers && el('button.item.seat', { type: 'button', onclick: copy, 'data-key': 'seat' }, players.length === 1 ? 'Copy an invite for your friends' : 'Invite someone else'))),
        chaseCard(players, 0), quick(true)),
      el('div.stack', {}, el('section.card', {}, el('h2', {}, 'Invite friends'), el('div.form', {}, el('div.plate', {}, h.code), btn('Copy invite link', copy, 'main', { disabled: !ready }),
        ready && !h.online && el('div.note', {}, 'Friends cannot find the lobby yet. Convoy keeps trying to get online.'))), chat()))];
}

// Which of the lobby's mods to install before joining. Only a map this PC does not have is needed.
const noThanks = new Set();
function modChoice(extra, map) {
  const must = m => m.map && !map, id = m => m.file + m.size, wants = m => must(m) || !noThanks.has(id(m));
  const get = extra.filter(wants), rest = extra.filter(m => !must(m)), send = skip => act('confirmJoin', skip.map(m => m.n));
  return el('div.narrow', {}, el('div.card', {}, el('h2', {}, 'Install mods first?'),
    el('p.dim', {}, extra.some(must) ? 'You need the map to join. The other mods are optional, but you will not see cars from mods you skip.' : 'Mods are optional, but you will not see cars from mods you skip.'),
    extra.map(m => el('label.set', {}, el('div', {}, el('b', {}, m.name), el('small', {}, size(m.size) + (must(m) ? ', the map of this lobby' : ''))),
      el('input.sw', { id: 'mod' + m.n, type: 'checkbox', role: 'switch', checked: wants(m), disabled: must(m), onchange: e => { e.target.checked ? noThanks.delete(id(m)) : noThanks.add(id(m)); render(); } }))),
    el('p.dim', { style: { margin: '.75rem 0 1rem' } }, "They come from the host's PC and can run code in your game, so only install mods from people you know."),
    el('div.row.wrap', {}, get.length > 0 && btn(`Install ${many(get.length, 'mod')} and join, ${size(get.reduce((a, m) => a + m.size, 0))}`, send(extra.filter(m => !wants(m))), 'main'),
      rest.length > 0 && !extra.some(must) && btn('Join without mods', send(rest), get.length ? 'alt' : 'main'))));
}
function guestView(j) {
  const i = j.info, map = i && mapAt(i.map), up = j.phase === 'joined', extra = i ? i.mods.filter(m => !m.have) : [], mods = j.phase === 'mods', done = Math.floor((j.progress || 0) * 100);
  const back = () => { act('dismiss')(); go('home'); };
  if (j.phase === 'failed') return el('div.narrow', {}, title('Could not join'), el('div.card', {}, el('p.err', {}, j.error), el('div.row', {}, btn('Try again', act('join', j.code), 'main'), btn('Back', back, 'alt'))));
  if (j.phase === 'ended') return el('div.narrow', {}, title('The host closed the lobby'), btn('Back', back, 'main'));
  const head = banner(map, i ? i.mapTitle : 'Looking for the lobby', i ? i.name : j.code, el('div.row', {}, up && ping(j.ping), btn(up ? 'Leave lobby' : 'Cancel', leave, 'risk')));
  if (j.phase === 'confirm') return [head, modChoice(extra, map)];
  return [head, el('div.two', {},
    el('div.stack', {}, gameNote(),
      !(up && S.play.ready) && el('section.card', { 'data-key': 'steps' }, el('h2', {}, j.phase === 'reconnecting' ? 'Reconnecting' : 'Joining'),
        steps([['Finding the lobby', !!i], [j.relay ? 'Connecting through the backup route' : 'Connecting to the host', up || mods],
          i && i.mods.length > 0 && [mods ? `Downloading mods, ${done}%` : 'Getting the mods', up], ['Starting BeamNG', up && S.play.up], ['Loading the map', false]].filter(Boolean)), el('div.meter' + (mods ? '' : '.busy'), {}, el('i', { style: { width: done + '%' } }))),
      up && el('section.card', {}, el('h2', {}, 'Players'), el('div.list.people', {}, j.players.map(p => person(p, j.me, p.pid === j.me ? 'You' : p.pid === 0 ? 'Host' : '')))),
      up && chaseCard(j.players, j.me), up && quick(false)),
    up ? el('div.stack', {}, chat()) : el('div'))];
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
  root.className = [L.contrast && 'contrast', L.calm && 'calm', place].filter(Boolean).join(' ');
  const at = inside && S.joining ? mapAt(S.joining.info?.map) : mapAt(S.prefs.map), shot = pic(at || mapAt(S.prefs.map)).backgroundImage || '';
  if (!game && $('#back').dataset.pic !== shot) { $('#back').dataset.pic = shot; $('#back').style.backgroundImage = shot; }
  const tab = (page, t) => el('button', { type: 'button', 'aria-current': ui.page === page ? 'page' : null, onclick: () => ui.page !== page && go(page), 'data-key': t }, t);
  root.dataset.page = ui.page;
  put($('#top'), el('div.brand', {}, full ? 'Online' : 'Convoy'), el('nav', {}, tab(inside ? 'lobby' : 'home', inside ? 'Lobby' : 'Play'), tab('settings', 'Settings')), el('div.grow'), game && !full && btn('Close', () => game.close(), 'alt', { title: 'F9' }));
  const online = S.recents.filter(r => r.open).length, hint = (key, t, fn) => el('button', { type: 'button', onclick: fn, tabIndex: -1, 'data-key': t }, el('kbd', {}, key), t);
  put($('#bar'), el('div.facts', {}, el('span.num', {}, `Convoy ${S.version}`), online > 0 && el('span', {}, `${many(online, 'friend')} hosting now`)), el('div.grow'),
    el('div.keys', {}, hint('Enter', 'Select', () => document.activeElement?.click()), (ui.page === 'settings' || game) && hint('Esc', 'Back', back)));
  const lines = $('#lines'), low = !lines || lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40;
  put($('#page'), PAGES[ui.page]());
  showMap();
  if (low && $('#lines')) $('#lines').scrollTop = 1e6;
  // Typing in a dialog is left alone; everything around it still updates.
  if (ui.dialog && $('#dlg').open && !$('#newName')) put($('#dlg'), popup(ui.dialog()));
}
$('#dlg').addEventListener('close', () => { ui.dialog = null; });
addEventListener('resize', () => game && render());
// The mouse wheel moves the row of maps sideways, and the chosen map is in view from the start.
addEventListener('wheel', e => { const s = e.target.closest?.('.strip'); if (s && !e.deltaX && !e.ctrlKey && s.scrollWidth > s.clientWidth) { s.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
function showMap() { const s = $('.strip'), t = s?.querySelector('[aria-pressed=true]'); if (t && s.dataset.at !== t.dataset.key) { s.scrollTo({ left: t.offsetLeft - (s.clientWidth - t.offsetWidth) / 2, behavior: s.dataset.at && !S.prefs.look.calm ? 'smooth' : 'auto' }); s.dataset.at = t.dataset.key; } }

// ---------- keyboard and controller: the nearest thing in that direction gets the focus
function move(x, y) {
  const box = $('#dlg').open ? $('#dlg') : document, now = document.activeElement, all = [...box.querySelectorAll('button:not(:disabled):not([tabindex="-1"]),input:not(:disabled)')].filter(n => n.offsetParent);
  if (!now || now === document.body || now.id === 'page' || !box.contains(now)) return (box.querySelector('#page button.main, #page .tile') || all[0])?.focus();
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

// The game's own menu sounds, when shown inside it.
if (game?.sound) {
  const what = e => e.target.closest?.('button:not(:disabled),input.sw'); let over = null;
  addEventListener('mouseover', e => { const b = what(e); if (b && b !== over) game.sound('hover'); over = b; });
  addEventListener('focusin', e => { if (what(e) && e.target.matches(':focus-visible')) game.sound('hover'); });
  addEventListener('click', e => { const b = what(e); if (b) game.sound(b.matches('.sw') ? 'switch' : b.closest('.pick') ? 'select' : 'click'); }, true);
}

// A code sitting on the clipboard fills itself in.
async function sniff() {
  if (!S || S.hosting || S.joining || ui.code) return;
  const c = await app.call('clipboardCode').then(r => r.value).catch(() => null);
  if (c && !ui.code) { ui.code = c; render(); }
}
addEventListener('focus', sniff);
app.onInvite(code => {
  if (S?.hosting || S?.joining) return toast('Leave this lobby first, then open the invite again.');
  ask(() => [el('h2', {}, 'Join this lobby?'), el('div.plate', {}, code), el('p.dim', {}, 'Only join people you know. The game starts by itself.'), el('div.end', {}, btn('Cancel', shut, 'alt'), btn('Join lobby', () => { shut(); join(code); }, 'main'))]);
});
app.onState(s => {
  // In the game, get out of the way once you are on the map.
  if (game && S && (s.hosting || s.joining) && s.play.ready && !S.play.ready) return game.close();
  S = s; render();
});
call('state').then(s => { S = s; render(); $('#page').classList.add('enter'); sniff(); }).catch(() => {});
