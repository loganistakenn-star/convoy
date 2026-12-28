// Convoy inside the game: the Online tile, chat, and the bar while watching a friend.
// The Online pages themselves are BeamNG pages, in ui/ui-vue/mods/convoy. If a game update ever breaks those, the app's own window is shown instead.
// Names and messages come from other players, so they are only ever set as text.
(() => {
  if (window.convoyUi || !document.body) return;   // too early: the game script tries again
  // The fonts are the game's own, already loaded by its menus.
  const css = `
  #convoy{position:fixed;inset:0;z-index:9000;pointer-events:none;color:#ebebeb;font:16px/1.4 "Noto Sans","Segoe UI",sans-serif}
  #convoy *{box-sizing:border-box}
  #convoy .chat{position:absolute;left:24px;bottom:515px;width:380px;display:flex;flex-direction:column;gap:4px}
  #convoy .chat{transition:bottom .2s} #convoy.asked .chat{bottom:700px} /* above the game's own prompt */
  #convoy .line{position:relative;align-self:flex-start;max-width:100%;padding:5px 12px 5px 22px;border-radius:4px;background:rgba(0,0,0,.6);overflow-wrap:anywhere;transition:opacity .6s;animation:convoyRise .3s cubic-bezier(.25,.1,.25,1)}
  #convoy .line::before{content:"";position:absolute;left:8px;top:8px;width:5px;height:17px;background:var(--c,#808696);transform:skewX(-20deg)}
  #convoy .line b{color:var(--c);font-weight:600;margin-right:6px}
  #convoy .line.note{color:#b6bdcf}
  #convoy .line.old{opacity:0}
  #convoy.open .chat,#convoy.covered .chat{visibility:hidden}
  #convoy .typing .line.old{opacity:1}
  #convoy input{pointer-events:auto;width:100%;height:40px;padding:4px 10px;border:0;border-bottom:2px solid #f60;border-radius:4px 4px 0 0;background:#1f222a;color:inherit;font:inherit;outline:0}
  #convoy .watch{pointer-events:auto;position:absolute;left:50%;bottom:36px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;height:62px;padding:0 44px;font-size:18px;white-space:nowrap;background:rgba(0,0,0,.65);clip-path:polygon(22px 0,100% 0,calc(100% - 22px) 100%,0 100%);animation:convoyUp .35s cubic-bezier(.25,.1,.25,1)}
  #convoy .watch::before,#convoy .watch::after{content:"";position:absolute;top:0;bottom:0;width:7px;background:#f60;transform:skewX(-20deg)}
  #convoy .watch::before{left:13px}#convoy .watch::after{right:13px}
  #convoy .watch b{min-width:170px;max-width:300px;padding:3px 14px 0;overflow:hidden;text-overflow:ellipsis;text-align:center;font:italic 800 26px/1.2 Overpass,"Noto Sans",sans-serif}
  #convoy .watch .speed{min-width:106px;padding-right:14px;text-align:center;font-variant-numeric:tabular-nums}
  #convoy button{color:inherit;font:400 17px/1.5 "Noto Sans","Segoe UI",sans-serif;border:0;border-radius:4px;cursor:pointer;transition:background-color 75ms ease-in}
  #convoy .watch button{min-width:42px;height:42px;padding:0 16px;margin:0;background:rgba(0,0,0,.4);box-shadow:inset 0 0 0 1px #606570}
  #convoy .watch button:hover{background:#a54106;box-shadow:inset 0 0 0 1px #f60}
  #convoy .watch button.main,#convoy .off button{background:#da5706;box-shadow:none}
  #convoy .watch button.main:hover,#convoy .off button:hover{background:#f60}
  #convoy .watch button.arrow{padding:0 10px}
  #convoy .watch svg{display:block;width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:3}
  #convoy .screen,#convoy .off{pointer-events:auto;position:absolute;left:0;top:0;width:min(560px,100%);height:100%;border:0;border-right:4px solid #f60;animation:convoyIn .3s cubic-bezier(.25,.1,.25,1)}
  #convoy .screen.full,#convoy .off.full{width:100%;border:0;animation:convoyFade .25s}
  html.convoy-full .center-wrap,html.convoy-full .info-bar,html.convoy-full .mainmenu-title{visibility:hidden!important}
  .convoy-tag{position:absolute;top:0;right:0;padding:0 .5em .1em;font-weight:500;font-style:italic;border-radius:0 .5rem 0 .5rem;color:#ffe0d2;background:#a54106}
  #convoy .shade{pointer-events:auto;position:absolute;inset:0}
  #convoy .off{padding:0 44px;display:grid;place-content:center;justify-items:start;gap:10px;background:rgba(15,15,15,.85);font-size:19px}
  #convoy .off h2{position:relative;margin:0;padding-left:36px;font:italic 800 36px/1.2 Overpass,"Noto Sans",sans-serif}
  #convoy .off h2::before{content:"";position:absolute;left:8px;top:2px;width:16px;height:34px;background:#f60;transform:skewX(-20deg)}
  #convoy .off p{margin:0;color:#b6bdcf}
  #convoy .off button{margin-top:14px;padding:9px 24px}
  @keyframes convoyRise{from{opacity:0;transform:translateY(12px)}}
  @keyframes convoyUp{from{opacity:0;transform:translate(-50%,30px)}}
  @keyframes convoyFade{from{opacity:0}}
  @keyframes convoyIn{from{opacity:0;transform:translateX(-60px)}}`;
  const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids.filter(k => k || k === 0)); return n; };
  const btn = (t, fn, cls) => { const b = el('button', cls, t); b.type = 'button'; b.onclick = fn; return b; };
  // Percent-encoding leaves nothing that could end the quoted text it travels in.
  const lua = code => window.bngApi && window.bngApi.engineLua(code);
  const send = m => lua(`if convoy then convoy.ui("${encodeURIComponent(JSON.stringify(m)).replace(/[!'()*~]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}") end`);

  const root = el('div'); root.id = 'convoy';
  const style = el('style'); style.textContent = css;
  const lines = el('div', 'chat'), bar = el('div');
  root.append(style, lines, bar);
  document.body.append(root);
  // The same size on every screen.
  const fit = () => { const z = Math.max(.8, innerHeight / 1080); root.style.zoom = z; root.style.width = innerWidth / z + 'px'; root.style.height = innerHeight / z + 'px'; root.style.inset = '0 auto auto 0'; };
  fit(); addEventListener('resize', fit);
  let watch = { on: false }, shade = null, open = false, full = false, input = null, linked = false, heard = false, info = {}, screen = null, last = null, linkUp = null, people = {}, onPeople = null;

  const COLORS = ['#ff6600', '#5ab4ff', '#ff7d6b', '#69d58c', '#c79bff', '#f7c843', '#55d6d0', '#ff8fc7']; // as on the name tags
  function add(name, text, pid) {
    const l = el('div', 'line' + (name ? '' : ' note'), name && el('b', '', name), text);
    if (name) l.style.setProperty('--c', COLORS[(Number(pid) || 0) % 8]);
    input ? lines.insertBefore(l, input) : lines.append(l);
    setTimeout(() => l.classList.add('old'), 12000);
    const all = lines.querySelectorAll('.line');
    if (all.length > 8) all[0].remove();
  }
  function closeChat() { if (!input) return; const i = input; input = null; i.remove(); lines.classList.remove('typing'); lua('setCEFTyping(false)'); }
  function openChat() {
    if (input) return;
    input = el('input'); input.maxLength = 200; input.placeholder = 'Message everyone, then press Enter';
    input.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Enter') { const text = input.value.trim(); if (text) send({ t: 'chat', text }); closeChat(); }
      else if (e.key === 'Escape') closeChat();
    };
    input.onblur = () => setTimeout(closeChat, 0);
    lines.classList.add('typing'); lines.append(input);
    lua('setCEFTyping(true)');
    setTimeout(() => input && input.focus(), 30); // so the key that opened it is not typed
  }

  // The game's own menu sounds.
  const SOUNDS = { bigHover: ['bng_main_primary', 'mouseenter'], bigClick: ['bng_main_primary', 'click'], hover: ['bng_click_hover_generic', 'mouseenter'], click: ['bng_click_hover_generic', 'click'], back: ['bng_back_hover_generic', 'click'], select: ['bng_selector', 'click'], switch: ['bng_switch', 'click'] };
  const sound = what => SOUNDS[what] && lua(`if ui_audio then ui_audio.playEventSound("${SOUNDS[what][0]}","${SOUNDS[what][1]}") end`);
  root.addEventListener('mouseover', e => { const b = e.target.closest('button'); if (b && !b.contains(e.relatedTarget)) sound('hover'); });
  root.addEventListener('click', e => { if (e.target.closest('button')) sound('click'); }, true);

  // ---------- the Convoy screen
  const answers = new Map();
  let asks = 0;
  window.convoyBridge = {
    call: (name, arg) => new Promise(done => { const id = ++asks; answers.set(id, done); send({ t: 'call', id, name, arg }); setTimeout(() => { if (answers.delete(id)) done({ error: 'Convoy did not answer. Is the app still open?' }); }, 60000); }),
    onState: fn => { last = fn; send({ t: 'screen', open: true }); },
    // For the game's own pages: what the app says, and whether it is there at all.
    listen: (fn, up) => { last = fn; linkUp = up; up(linked); send({ t: 'screen', open: true, native: true }); return () => { last = linkUp = null; send({ t: 'screen', open: false, native: true }); }; },
    people: fn => { onPeople = fn; if (fn) fn(people); },
    act: (what, pid) => { hide(); send({ t: 'act', what, pid }); },
    sound, full: () => full, onInvite: () => {}, close: () => hide(),
    goTo: pid => { hide(); send({ t: 'goto', pid }); },
    watch: pid => { hide(); send({ t: 'watch', pid }); },
    quick: (what, value) => { if (what !== 'time' && what !== 'weather') hide(); send({ t: 'quick', what, value }); },
  };
  const native = () => window.convoyNative === true;
  const state = s => lua(`guihooks.trigger('ChangeState',{state='${s}'})`);
  const inEsc = () => /^#\/pause/.test(location.hash);
  function hide() { if (open) show(false); else if (inEsc()) state('play'); }
  // Opens the Esc menu on its Online tab, or closes it again.
  function online() {
    if (/^#\/online/.test(location.hash)) return;
    if (/^#\/menu/.test(location.hash)) return state('menu.online');
    const tab = () => [...document.querySelectorAll('.pause-layout .menu-tabs .tab-list > .tab-item')].find(b => b.textContent.trim().endsWith('Online'));
    if (inEsc() && tab()?.classList.contains('tab-active-tab')) return state('play');
    if (!inEsc()) state('pause');
    let tries = 0, held = 0;   // the menu may still be filling itself in and jump back to its first tab
    const look = setInterval(() => { const t = tab(); if (t?.classList.contains('tab-active-tab')) held++; else if (t) { held = 0; t.click(); } if (held > 3 || ++tries > 40) clearInterval(look); }, 100);
  }
  function show(on) {
    if (open === on) return;
    open = on;
    root.classList.toggle('open', on);
    lua(`setCEFTyping(${on})`);
    if (!on) sound('back');
    if (!on) { last = null; screen?.remove(); shade?.remove(); screen = shade = null; document.documentElement.classList.remove('convoy-full'); if (full) document.querySelector('.convoy-tile')?.focus(); full = false; lua('if convoy and convoy.blur then convoy.blur(0) end'); send({ t: 'screen', open: false }); if (watch.on) send({ t: 'pad', open: true }); return; }
    place();
  }
  // From the main menu it is a screen of its own, like the game's other modes; over a map it is a panel at the side.
  function place() {
    screen?.remove(); shade?.remove();
    full = !!inMenu(); document.documentElement.classList.toggle('convoy-full', full);
    shade = el('div', 'shade'); shade.onclick = () => show(false);   // a click on the game closes the panel
    if (linked) { screen = el('iframe', 'screen'); screen.src = '/ui/convoy/app/index.html'; screen.onload = () => screen?.contentWindow?.focus(); }
    else screen = el('div', 'off', el('h2', '', 'Convoy is not open'), el('p', '', 'Start the Convoy app on this PC and this screen connects by itself. To never need this again, turn on Always ready in its settings.'), btn('Back to the game', () => show(false)));
    if (full) screen.classList.add('full');
    root.append(shade, screen);
    if (!full) lua(`if convoy and convoy.blur then convoy.blur(${Math.min(1, screen.offsetWidth * (Number(root.style.zoom) || 1) / innerWidth)}) end`);   // the game blurs the road behind the panel
  }

  // ---------- "Online" in the main menu
  // One of the game's own tiles, copied, so it looks, moves and takes a controller exactly like the ones beside it.
  function makeTile(like) {
    const t = like.cloneNode(true);
    t.classList.remove('tile-splitscreen', 'focus-visible'); t.classList.add('convoy-tile');
    t.querySelectorAll('.tag').forEach(x => x.remove()); t.removeAttribute('bng-route-target'); t.tabIndex = 0; t.style.flexGrow = 3;
    t.style.setProperty('--artwork-image', "url('/ui/convoy/app/online.jpg')");
    const icon = t.querySelector('.icon-inline'), text = t.querySelector('.text');
    if (icon) icon.textContent = '\uee2f';
    if (text) text.textContent = 'Online'; else t.append('Online');
    t.addEventListener('mouseenter', () => sound('bigHover')); t.addEventListener('focus', () => sound('bigHover'));
    t.addEventListener('click', () => { sound('bigClick'); native() ? online() : show(true); });
    return t;
  }
  // The Online pages show the chat themselves.
  const covered = () => { root.classList.toggle('covered', !!document.querySelector('.cv-side, .cv') || /bigmap/.test(location.hash)); root.classList.toggle('asked', !!document.querySelector('.activity-start')); }; setInterval(covered, 200);
  const inMenu = () => /^#\/menu\/?$/.test(location.hash) && document.querySelector('.center-wrap .row-big');
  setInterval(() => {
    const row = inMenu();
    if (!row) return;
    let tile = row.querySelector('.convoy-tile');
    if (!tile) { const like = row.querySelector('.tile-splitscreen') || row.querySelector('.tile-freeroam'); if (!like) return; tile = makeTile(like); (row.querySelector('.tile-freeroam') || like).after(tile); }
    const note = !linked ? '' : info.inside ? 'In a lobby' : info.friends ? `${info.friends} playing now` : '';
    let tag = tile.querySelector('.convoy-tag');
    if (note && !tag) { tag = el('div', 'convoy-tag'); tile.append(tag); }
    if (tag) { if (note) { if (tag.textContent !== note) tag.textContent = note; } else tag.remove(); }
  }, 100);

  // ---------- watching a friend: whose car, from where, and the way back
  const PATHS = { left: 'M15 4l-8 8 8 8', right: 'M9 4l8 8-8 8' };
  function arrow(way, label, step) {
    const b = btn('', () => send({ t: 'watch', step }), 'arrow');
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[way]}"/></svg>`; b.setAttribute('aria-label', label);
    return b;
  }
  let speed = null, miles = false;
  function drawWatch() {
    speed = el('span', 'speed');
    window.bngApi?.engineLua('settings and settings.getValue("uiUnitLength") or ""', u => { miles = u === 'imperial'; });
    const who = el('b', '', watch.name);
    if (watch.on) who.style.color = COLORS[(Number(watch.pid) || 0) % 8];
    bar.replaceChildren(...(watch.on ? [el('div', 'watch', watch.many && arrow('left', 'Previous friend', 'back'), who, speed, watch.many && arrow('right', 'Next friend', 'next'),
      btn('Camera: ' + watch.view, () => send({ t: 'watch', step: 'view' })), btn('Back to my car', () => send({ t: 'watch', step: 'stop' }), 'main'))] : []));
  }
  let turnedAt = 0;
  function steer(name, value) {
    if (value < .6 && value > -.6) return;
    const step = name === 'focus_l' || name === 'focus_lr' && value < 0 ? 'back' : name === 'focus_r' || name === 'focus_lr' ? 'next' : name === 'back' ? 'stop' : name === 'ok' || name === 'focus_u' || name === 'focus_d' ? 'view' : '';
    if (!step || Date.now() - turnedAt < 250) return;
    turnedAt = Date.now(); send({ t: 'watch', step });
  }
  window.addEventListener('keydown', e => { if (open && (e.key === 'Escape' || e.key === 'F9')) { e.preventDefault(); e.stopPropagation(); show(false); } }, true);

  // Controller buttons belong to this screen while it is open, not to the game's menu behind it.
  window.addEventListener('ui_nav', e => {
    if (!open && !watch.on) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const { name, value } = e.detail || {}, page = screen?.contentWindow;
    if (!open) return steer(name, value);
    if (page?.convoyNav) page.convoyNav(name, value); else if (value === 1 && (name === 'back' || name === 'ok')) show(false);
  }, true);

  window.convoyUi = (kind, d) => {
    if (window.convoyChase?.(kind, d)) return;
    if (kind === 'call') return void window.convoyBridge.call(d.name, d.arg);
    if (kind === 'app') {
      if (d.kind === 'state') last?.(d.data);
      else if (d.kind === 'answer') { answers.get(d.data.id)?.(d.data); answers.delete(d.data.id); }
      else if (d.kind === 'hello') { info = d.data; linked = heard = true; }
      return;
    }
    if (kind === 'chat') return add(d.name, d.text, d.pid);
    if (kind === 'link') { if (linked === d.up) return; linked = d.up; linkUp?.(linked); if (linked && linkUp) send({ t: 'screen', open: true, native: true }); if (open) place(); return; }
    if (kind === 'load') return hide();   // the map is loading: make room for the loading screen
    if (kind === 'open') { if (d.what === 'chat') return openChat(); return native() ? online() : show(!open); }
    if (kind === 'join') { window.convoyBridge.call('join', d.code); return native() ? online() : show(true); }   // the Online page shows how it is going
    if (kind === 'people') { people = d; onPeople?.(d); return; }
    if (kind === 'speed') { if (speed) speed.textContent = miles ? Math.round(d / 1.609) + ' mph' : d + ' km/h'; return; }
    if (kind === 'watch') { const was = watch.on; watch = d; if (d.on && !was && !open) send({ t: 'pad', open: true }); drawWatch(); }
    if (kind === 'off') { watch = { on: false }; people = {}; onPeople?.(people); closeChat(); drawWatch(); }
  };
  // The game may not be listening yet right after it starts, so ask until it answers.
  send({ t: 'hello' });
  const asking = setInterval(() => heard ? clearInterval(asking) : send({ t: 'hello' }), 1000);
})();
