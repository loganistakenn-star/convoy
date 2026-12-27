let S = null, draft = '', lastKey = '';
const $ = q => document.querySelector(q);

// Small element builder. Text is always set as text, never as HTML.
function el(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const n = document.createElement(name || 'div');
  if (cls.length) n.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(n.style, v);
    else if (k in n) n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false && k !== ''));
  return n;
}
const img = f => f ? { backgroundImage: `url("file:///${encodeURI(f.replace(/\\/g, '/')).replace(/["()#?]/g, c => '%' + c.charCodeAt(0).toString(16))}")` } : {};
const mb = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1e6)) + ' MB';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function toast(t) { const b = $('#toast'); b.textContent = t; b.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => b.classList.remove('on'), 3200); }
async function call(name, arg) {
  const r = await window.convoy.call(name, arg);
  if (r.error) { toast(r.error); throw new Error(r.error); }
  return r.value;
}
const act = (name, arg) => () => call(name, arg).catch(() => {});
const mapBy = p => S.maps.find(m => m.path.toLowerCase() === String(p).toLowerCase());

// ---------- dialogs
function openDialog(...kids) { const d = $('#dlg'); d.replaceChildren(...kids); if (!d.open) d.showModal(); }
const closeDialog = () => $('#dlg').close();

// Asks for a name the first time, then carries on.
function withName(go) {
  if (S.prefs.playerName) return go();
  const input = el('input', { type: 'text', maxLength: 24, placeholder: 'Your name', 'aria-label': 'Your name' });
  const done = async () => { if (!input.value.trim()) return input.focus(); await call('set', { playerName: input.value }); closeDialog(); go(); };
  input.onkeydown = e => { if (e.key === 'Enter') done(); };
  openDialog(el('h2', {}, 'What should friends call you?'), el('p.dim', {}, 'This is shown above your car.'), input,
    el('div.end', {}, el('button', { onclick: closeDialog }, 'Cancel'), el('button.main', { onclick: done }, 'Continue')));
  input.focus();
}

function settingsDialog() {
  const mapMod = mapBy(S.prefs.map)?.mod;
  const on = new Set(S.prefs.mods);
  const shareable = S.mods.filter(m => m.kind !== 'Other');
  const check = (checked, title, note, fn, disabled) => el('label.check', {},
    el('input', { type: 'checkbox', checked, disabled: !!disabled, onchange: e => fn(e.target.checked) }),
    el('span.grow', {}, title, el('small', {}, note)));
  openDialog(
    el('h2', {}, 'Mods and options'),
    el('p.dim', {}, 'Friends can install the mods you tick when they join, straight from your PC. They can also skip them, but then they will not see cars from those mods.'),
    el('div.list', {},
      shareable.length ? shareable.map(m => check(on.has(m.file) || m.file === mapMod, m.name,
        `${m.kind}, ${mb(m.size)}${m.file === mapMod ? ', needed for the map you picked' : ''}`,
        v => { v ? on.add(m.file) : on.delete(m.file); call('set', { mods: [...on] }); }, m.file === mapMod))
        : el('p.dim', {}, 'You have no map or vehicle mods installed.')),
    el('h3', { style: { fontSize: '16px', marginTop: '18px' } }, 'Options'),
    el('div', {},
      check(S.prefs.public, 'Public lobby', 'Anyone using Convoy can see this lobby and join it. Strangers will be able to connect to your PC', v => call('set', { public: v })),
      el('label.check', {}, el('span.grow', {}, 'Traffic', el('small', {}, 'Cars that drive around by themselves, the same for everyone. They run on your PC')),
        el('select', { onchange: e => call('set', { traffic: Number(e.target.value) }) }, [0, 3, 5, 8, 12].map(n => el('option', { value: String(n), selected: n === S.prefs.traffic }, n ? plural(n, 'car') : 'Off')))),
      check(S.prefs.router, 'Help strict networks connect', 'Asks your router to open one port while the lobby is open', v => call('set', { router: v }))),
    el('div.end', {},
      el('button.main', { onclick: closeDialog }, 'Done')));
}

function mapDialog() {
  openDialog(
    el('h2', {}, 'Change map'),
    el('p.dim', {}, 'Everyone is taken to the new map automatically.'),
    el('div.mapgrid', { id: 'maps' }, S.maps.map(m => el('button', {
      'aria-pressed': String(m.path === S.prefs.map),
      onclick: async () => { closeDialog(); if (m.path === S.prefs.map) return; await call('set', { map: m.path }); act('changeMap')(); },
    }, el('i', { style: img(m.image) }), el('span', {}, m.title)))),
    el('div.end', {}, el('button', { onclick: closeDialog }, 'Cancel')));
}

function lobbiesDialog() {
  openDialog(el('h2', {}, 'Public lobbies'),
    el('p.dim', {}, 'These are open to everyone. The people in them are strangers, so be careful with lobbies that send mods.'),
    el('ul.list', {}, S.lobbies.length ? S.lobbies.map(l => el('li.row', {},
      el('button.pick', { onclick: () => { closeDialog(); withName(act('join', l.code)); } }, l.name, el('small', {}, `${l.map}${l.mods ? ', ' + plural(l.mods, 'mod') : ''}`)),
      el('span.num', {}, `${l.players}/${l.max}`))) : el('p.dim', {}, 'No public lobbies are open right now. To open one, tick Public lobby under Mods.')),
    el('div.end', {}, el('button', { onclick: lobbiesDialog }, 'Refresh'), el('button.main', { onclick: closeDialog }, 'Close')));
}
function healthTag() {
  const h = S.health;
  return el('div', { id: 'health', className: S.checking || !h ? '' : h.level },
    el('b', {}, S.checking ? 'Checking your connection' : h ? h.title : 'Connection not checked'),
    h && !S.checking && h.level !== 'good' && el('p.dim', {}, h.text),
    el('div', {}, el('button.text', { disabled: S.checking, onclick: act('checkConnection') }, 'Check again'),
      el('button.text', { onclick: () => { call('copyReport'); toast('Report copied. It has no names, codes or addresses in it.'); } }, 'Copy problem report')));
}

// ---------- left side
function stepper(label, key, min, max) {
  const v = S.prefs[key];
  const b = (d, t, off, name) => el('button', { disabled: off, 'aria-label': name, onclick: act('set', { [key]: v + d }) }, t);
  return el('div.field', {}, label, el('div.step', {}, b(-1, '−', v <= min, `Fewer: ${label}`), el('b.num', {}, String(v)), b(1, '+', v >= max, `More: ${label}`)));
}
function photo(map, title, sub) {
  return el('div', { id: 'photo', style: img(map && map.image) }, el('div', {}, el('h1', {}, title), sub && el('p', {}, sub)));
}
function hostStage() {
  const map = mapBy(S.prefs.map);
  if (!S.loaded) return el('section', { id: 'stage' }, photo(null, 'Loading your maps', 'The first time takes a few seconds'));
  if (!map) return el('section', { id: 'stage' }, photo(null, 'BeamNG.drive was not found', 'You can still join friends once the game is installed'));
  const n = S.mods.filter(m => S.prefs.mods.includes(m.file) || m.file === map.mod).length;
  return el('section', { id: 'stage' },
    photo(map, map.title, map.mod ? 'Map mod. Friends can install it from you when they join.' : ''),
    el('div', { id: 'maps' }, S.maps.map(m => el('button', { 'aria-pressed': String(m === map), title: m.title, onclick: act('set', { map: m.path }) },
      el('i', { style: img(m.image) }), el('span', {}, m.title)))),
    el('div', { id: 'opts' },
      el('label.grow', {}, 'Lobby name', el('input', { type: 'text', id: 'lobbyName', maxLength: 40, value: S.prefs.lobbyName, onchange: e => call('set', { lobbyName: e.target.value }) })),
      stepper('Players', 'maxPlayers', 2, 32), stepper('Cars each', 'maxCars', 1, 5),
      el('button', { onclick: settingsDialog }, n ? plural(n, 'mod') : 'Mods'),
      el('button.main.big', {
        onclick: async () => { const i = $('#lobbyName'); await call('set', { lobbyName: i.value }); withName(act('openLobby')); },
      }, 'Open lobby')));
}

// ---------- right side
function joinSide() {
  const input = el('input.plate', {
    type: 'text', id: 'code', placeholder: 'ABCD-EFGH', maxLength: 60, value: draft, spellcheck: false, autocomplete: 'off', 'aria-label': 'Lobby code',
    oninput: e => {
      let v = e.target.value.toUpperCase();
      const hit = v.match(/[A-Z2-9]{4}-[A-Z2-9]{4}(?![A-Z0-9])/);
      v = (hit && v.length > 9 ? hit[0] : v).replace(/[^A-Z0-9]/g, '').slice(0, 8);
      draft = e.target.value = v.length > 4 ? v.slice(0, 4) + '-' + v.slice(4) : v;
      $('#joinBtn').disabled = draft.length < 9;
    },
    onkeydown: e => { if (e.key === 'Enter' && draft.length === 9) withName(act('join', draft)); },
  });
  return el('aside', { id: 'side' },
    S.update && el('div.note', {}, `Convoy ${S.update} is ready.`, el('div', {}, el('button.main', { onclick: act('update') }, 'Restart and update'))),
    el('h2', {}, 'Join a friend'),
    input,
    el('button.main', { id: 'joinBtn', disabled: draft.length < 9, onclick: () => withName(act('join', draft)) }, 'Join lobby'),
    el('button', { onclick: lobbiesDialog }, S.lobbies.length ? `Public lobbies (${S.lobbies.length})` : 'Public lobbies'),
    S.recents.length > 0 && el('h3', { style: { marginTop: '14px', fontSize: '16px' } }, 'Friends'),
    el('ul', {}, [...S.recents].sort((a, b) => !!b.open - !!a.open).map(r => el('li.row', { className: r.open ? 'row open' : 'row' },
      el('button.pick', { onclick: () => withName(act('join', r.code)) }, r.open ? r.open.name : r.name,
        el('small', {}, r.open ? `Open now, ${r.open.map}, ${r.open.players}/${r.open.max}` : r.code)),
      el('button.text', { 'aria-label': `Forget ${r.name}`, onclick: act('forget', r.code) }, 'Forget')))),
    el('div.foot', {}, healthTag(), el('label.field', {}, 'Your name', el('input', { type: 'text', id: 'me', maxLength: 24, value: S.prefs.playerName, style: { marginTop: '4px' }, onchange: e => call('set', { playerName: e.target.value }) })),
      el('p.dim', {}, 'Your own code is ', el('b', {}, S.prefs.code), '. It stays the same every time.'),
      el('div', {}, el('button.text', { style: { paddingLeft: 0 }, onclick: act('newCode') }, 'Get a new code'))));
}

const pingTag = p => p === null || p === undefined ? null : el('span', { className: 'ping num' + (p > 150 ? ' slow' : p > 80 ? ' mid' : '') }, `${p} ms`);

function gameNote() {
  const n = S.play.note, go = t => el('div', {}, el('button.main', { onclick: act('enterAgain') }, t));
  if (n === 'restart') return el('div.note', {}, 'BeamNG was already open before Convoy. Close the game, then start it from here.', S.play.running ? null : go('Start the game'));
  if (n === 'closed') return el('div.note', {}, 'BeamNG is closed. You still have your place in the lobby.', go('Start the game'));
  if (n === 'error') return el('div.note', {}, S.play.error || 'The game could not be started.', go('Try again'));
  return null;
}
function steps(list) {
  const now = list.findIndex(x => !x[1]);
  return el('ul.steps', {}, list.map(([t, done], i) => el('li', { className: done ? 'done' : i === now ? 'now' : '' }, t)));
}
const inGame = () => S.play.ready;

function hostView() {
  const h = S.hosting, map = mapBy(S.prefs.map), open = h.phase === 'open';
  const starting = h.phase === 'starting', failed = h.phase === 'failed';
  const title = { starting: 'Opening your lobby', closing: 'Closing the lobby', failed: 'The lobby did not open' }[h.phase] || S.prefs.lobbyName;
  return [
    el('section', { id: 'stage' }, photo(map, title, map && `${map.title}, up to ${S.prefs.maxPlayers} players`),
      open && el('div', { id: 'opts', style: { paddingTop: '18px' } }, el('button', { onclick: mapDialog }, 'Change map'))),
    el('aside', { id: 'side' },
      failed ? [el('h2', {}, 'Something went wrong'), el('p.err', {}, h.error),
        el('button.main', { onclick: act('openLobby') }, 'Try again'),
        el('button', { onclick: act('dismiss') }, 'Back')]
      : [
        el('h2', {}, 'Your lobby code'),
        el('div.plate', {}, h.code),
        el('button.main', { disabled: !open, onclick: () => { call('copyInvite'); toast('Invite link copied. Paste it to your friends.'); } }, 'Copy invite'),
        open && !h.online && el('div.note', {}, 'Friends cannot find the lobby yet. Convoy keeps trying to get online.'),
        el('h3', { style: { marginTop: '10px', fontSize: '16px' } }, `In the lobby: ${h.players.length} of ${S.prefs.maxPlayers}`),
        el('ul', {}, h.players.map(p => el('li.row', {},
          el('span.grow', {}, p.name, el('span.dim', {}, `  ${p.ready ? plural(p.cars, 'car') : 'loading in'}${p.relay ? ', backup route' : ''}`)),
          pingTag(p.ping),
          p.pid !== 0 && el('button.text', { onclick: act('kick', p.pid) }, 'Remove')))),
        !inGame() && !S.play.note && el('p.dim', {}, S.play.up ? 'Loading the map.' : 'Starting your game.'),
        inGame() && el('p.dim', {}, 'In the game, press F9 for games and maps, and Y to chat.'),
        gameNote(),
        el('div.foot', {}, el('button', { disabled: h.phase === 'closing', onclick: act('closeLobby') }, starting ? 'Cancel' : 'Close lobby'))])];
}

// Which of the lobby's mods to install before joining. Only a map this PC does not have is needed.
const noThanks = new Set();
function modChoice(extra, map) {
  const must = m => m.map && !map, id = m => m.file + m.size, wants = m => must(m) || !noThanks.has(id(m));
  const get = extra.filter(wants), rest = extra.filter(m => !must(m));
  const go = skip => act('confirmJoin', skip.map(m => m.n));
  return [
    el('h2', {}, 'Install mods first?'),
    el('p.dim', {}, extra.some(must) ? 'You need the map to join. The other mods are optional, but you will not see cars from mods you skip.' : 'Mods are optional, but you will not see cars from mods you skip.'),
    el('div.list', {}, extra.map(m => el('label.check', {},
      el('input', { id: 'mod' + m.n, type: 'checkbox', checked: wants(m), disabled: must(m), onchange: e => { e.target.checked ? noThanks.delete(id(m)) : noThanks.add(id(m)); redraw(); } }),
      el('span.grow', {}, m.name, el('small', {}, mb(m.size) + (must(m) ? ', the map of this lobby' : '')))))),
    el('p.dim', {}, "They come from the host's PC and can run code in your game, so only install mods from people you know."),
    get.length > 0 && el('button.main', { onclick: go(extra.filter(m => !wants(m))) }, `Install ${plural(get.length, 'mod')} and join, ${mb(get.reduce((a, m) => a + m.size, 0))}`),
    rest.length > 0 && !extra.some(must) && el(get.length ? 'button' : 'button.main', { onclick: go(rest) }, 'Join without mods'),
    get.length > 0 && el('label.check', {}, el('input', { id: 'keepMods', type: 'checkbox', checked: S.prefs.keepMods, onchange: e => call('set', { keepMods: e.target.checked }) }), el('span.grow', {}, 'Keep these mods after I leave')),
    el('button.text', { onclick: act('leave') }, 'Back')];
}

function guestView() {
  const j = S.joining, i = j.info, map = i && mapBy(i.map);
  const up = j.phase === 'joined', extra = i ? i.mods.filter(m => !m.have) : [];
  let body;
  if (j.phase === 'failed') body = [el('h2', {}, 'Could not join'), el('p.err', {}, j.error), el('button.main', { onclick: act('join', j.code) }, 'Try again'), el('button', { onclick: act('dismiss') }, 'Back')];
  else if (j.phase === 'ended') body = [el('h2', {}, 'The host closed the lobby'), el('button.main', { onclick: act('dismiss') }, 'Back')];
  else if (j.phase === 'confirm') body = modChoice(extra, map);
  else body = [
    el('div.row', {}, el('h2.grow', {}, j.phase === 'reconnecting' ? 'Reconnecting' : inGame() ? 'You are in' : 'Joining'), up && pingTag(j.ping)),
    steps([['Finding the lobby', !!i], [j.relay ? 'Connecting through the backup route' : 'Connecting straight to the host', up || j.phase === 'mods'],
      i && i.mods.length > 0 && [j.phase === 'mods' ? `Downloading mods, ${Math.floor((j.progress || 0) * 100)}%` : 'Getting the mods', up],
      ['Starting your game', up && S.play.up], ['Loading the map', up && inGame()]].filter(Boolean)),
    up && j.players.length > 0 && el('ul', {}, j.players.map(p => el('li.row', {}, el('span.grow', {}, p.name), p.pid === j.me && el('span.dim', {}, 'you')))),
    up && gameNote(),
    up && el('p.dim', {}, 'Keep Convoy open while you play. In the game, press F9 for the menu and Y to chat.'),
    el('div.foot', {}, el('button', { onclick: act('leave') }, up ? 'Leave lobby' : 'Cancel'))];
  return [
    el('section', { id: 'stage' }, photo(map, i ? i.name : 'Looking for the lobby', i ? `${i.mapTitle}, up to ${i.max} players` : j.code)),
    el('aside', { id: 'side' }, body)];
}

const redraw = () => { lastKey = ''; render(S); };
function render(s) {
  S = s;
  const key = JSON.stringify(s);
  if (key === lastKey) return;
  lastKey = key;
  // Redraw, keeping the scroll place, the focus and any half-typed text.
  const f = document.activeElement, id = f && f.id, typed = f && f.tagName === 'INPUT' ? [f.value, f.selectionStart] : null;
  const strip = $('#stage #maps')?.scrollLeft || 0, side = $('#side')?.scrollTop || 0;
  $('#app').replaceChildren(...[s.hosting ? hostView() : s.joining ? guestView() : [hostStage(), joinSide()]].flat());
  const maps = $('#stage #maps'), pick = maps && maps.querySelector('[aria-pressed=true]');
  if (maps) {
    maps.scrollLeft = strip;
    if (pick && render.shown !== s.prefs.map) { pick.scrollIntoView({ inline: 'center', block: 'nearest' }); render.shown = s.prefs.map; }
    maps.onwheel = e => { if (e.deltaY) maps.scrollLeft += e.deltaY; };
  } else render.shown = null;
  $('#side').scrollTop = side;
  const again = id && document.getElementById(id);
  if (again && typed && !$('#dlg').open) { again.value = typed[0]; again.focus(); again.setSelectionRange(typed[1], typed[1]); }
}

// A code sitting on the clipboard fills itself in.
async function sniff() {
  if (!S || S.hosting || S.joining || draft || $('#dlg').open) return;
  const c = await call('clipboardCode').catch(() => null);
  if (c && !draft) { draft = c; lastKey = ''; render(S); }
}
window.addEventListener('focus', sniff);
window.convoy.onInvite(code => {
  if (S?.hosting || S?.joining) return toast('Leave this lobby first, then open the invite again.');
  openDialog(el('h2', {}, 'Join this lobby?'), el('div.plate', {}, code), el('p.dim', {}, 'Only join people you know. The game will start by itself.'),
    el('div.end', {}, el('button', { onclick: closeDialog }, 'Cancel'), el('button.main', { onclick: () => { closeDialog(); withName(act('join', code)); } }, 'Join lobby')));
});
window.convoy.onState(render);
call('state').then(s => { render(s); sniff(); });
