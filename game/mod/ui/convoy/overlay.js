// Convoy inside the game: its panel (F9, or the strip on the main menu), chat, and the bar while watching a friend.
// The screen itself is the app's own window, carried by the mod, so both always look and work the same.
// Names and messages come from other players, so they are only ever set as text.
(() => {
  if (window.convoyUi) return;
  const css = `
  #convoy{position:fixed;inset:0;z-index:9000;pointer-events:none;color:#f1f2ee;font:16px/1.4 Bahnschrift,"Segoe UI",sans-serif}
  #convoy *{box-sizing:border-box}
  #convoy .panel{background:rgba(21,24,26,.93);border-radius:8px}
  #convoy .chat{position:absolute;left:24px;bottom:515px;width:380px;display:flex;flex-direction:column;gap:4px}
  #convoy .line{align-self:flex-start;max-width:100%;padding:5px 10px;border-radius:6px;background:rgba(21,24,26,.8);overflow-wrap:anywhere;transition:opacity .6s}
  #convoy .line b{color:#f7c843;font-weight:600;margin-right:6px}
  #convoy .line.note{color:#c3c8c6}
  #convoy .line.old{opacity:0}
  #convoy .typing .line.old{opacity:1}
  #convoy input{pointer-events:auto;width:100%;padding:9px 12px;border:2px solid #f7c843;border-radius:6px;background:#15181a;color:inherit;font:inherit;outline:0}
  #convoy .watch{pointer-events:auto;position:absolute;left:50%;bottom:36px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;padding:8px;font-size:18px;white-space:nowrap}
  #convoy .watch b{min-width:170px;max-width:300px;padding:0 14px;overflow:hidden;text-overflow:ellipsis;text-align:center;font-size:24px;font-weight:600}
  #convoy .watch .speed{min-width:106px;padding-right:14px;text-align:center;font-variant-numeric:tabular-nums}
  #convoy .watch button{min-width:46px;height:46px;padding:0 16px;border:0;border-radius:5px;background:#2a3035;color:inherit;font:600 17px Bahnschrift,"Segoe UI",sans-serif;cursor:pointer}
  #convoy .watch button:hover{background:#3a4248}
  #convoy .watch button.main{background:#f7c843;color:#15181a}
  #convoy .watch svg{display:block;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
  #convoy .screen{pointer-events:auto;position:absolute;left:0;top:0;width:min(560px,100%);height:100%;border:0;background:#121517;box-shadow:0 0 40px rgba(0,0,0,.5)}
  #convoy .shade{pointer-events:auto;position:absolute;inset:0}
  #convoy .strip{pointer-events:auto;position:absolute;display:flex;align-items:center;gap:16px;height:62px;padding:0 20px 0 0;border:0;border-radius:4px;overflow:hidden;background:rgba(18,21,23,.88);color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background .15s}
  #convoy .strip:hover,#convoy .strip:focus-visible{background:#2a3035;outline:0}
  #convoy .strip i{align-self:stretch;width:12px;background:repeating-linear-gradient(#f7c843 0 14px,#121517 14px 24px)}
  #convoy .strip b{font-size:25px;font-weight:700}
  #convoy .strip span{flex:1;color:#c3c8c6}
  #convoy .strip kbd{padding:2px 9px;border-radius:4px;background:#f1f2ee;color:#15181a;font:600 15px Bahnschrift,"Segoe UI",sans-serif}
  #convoy .off{pointer-events:auto;position:absolute;left:0;top:0;bottom:0;width:min(560px,100%);padding:0 44px;display:grid;place-content:center;justify-items:start;gap:10px;background:#121517;font-size:20px}
  #convoy .off h2{margin:0;font-size:40px}
  #convoy .off p{margin:0;color:#c3c8c6}
  #convoy .off button{margin-top:14px;padding:12px 24px;border:0;border-radius:4px;background:#f7c843;color:#15181a;font:600 18px Bahnschrift,"Segoe UI",sans-serif;cursor:pointer}`;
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
  let watch = { on: false }, shade = null, open = false, input = null, linked = false, heard = false, info = {}, screen = null, last = null;

  const COLORS = ['#f7c843', '#5ab4ff', '#ff7d6b', '#69d58c', '#c79bff', '#ff9f45', '#55d6d0', '#ff8fc7']; // as on the name tags
  function add(name, text, pid) {
    const l = el('div', 'line' + (name ? '' : ' note'), name && el('b', '', name), text);
    if (name) l.firstChild.style.color = COLORS[(Number(pid) || 0) % 8];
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

  // ---------- the Convoy screen
  const answers = new Map();
  let asks = 0;
  window.convoyBridge = {
    call: (name, arg) => new Promise(done => { const id = ++asks; answers.set(id, done); send({ t: 'call', id, name, arg }); setTimeout(() => { if (answers.delete(id)) done({ error: 'Convoy did not answer. Is the app still open?' }); }, 60000); }),
    onState: fn => { last = fn; send({ t: 'screen', open: true }); },
    onInvite: () => {}, close: () => show(false),
    goTo: pid => { show(false); send({ t: 'goto', pid }); },
    watch: pid => { show(false); send({ t: 'watch', pid }); },
    quick: (what, value) => { if (what !== 'time' && what !== 'fog') show(false); send({ t: 'quick', what, value }); },
  };
  function show(on) {
    if (open === on) return;
    open = on;
    lua(`setCEFTyping(${on})`);
    if (!on) { last = null; screen?.remove(); shade?.remove(); screen = shade = null; send({ t: 'screen', open: false }); if (watch.on) send({ t: 'pad', open: true }); return; }
    place();
  }
  function place() {
    screen?.remove(); shade?.remove();
    shade = el('div', 'shade'); shade.onclick = () => show(false);   // a click on the game closes the panel
    if (linked) { screen = el('iframe', 'screen'); screen.src = '/ui/convoy/app/index.html'; screen.onload = () => screen?.contentWindow?.focus(); }
    else screen = el('div', 'off', el('h2', '', 'Convoy is not open'), el('p', '', 'Start the Convoy app on this PC and this screen connects by itself. You do not need to restart the game.'), btn('Back to the game', () => show(false)));
    root.append(shade, screen);
  }

  // The strip under the tiles of the main menu.
  const strip = btn('', () => show(true), 'strip'), stripText = el('span');
  strip.append(el('i'), el('b', '', 'Convoy'), stripText, el('kbd', '', 'F9'));
  strip.hidden = true;
  let greeted = false;
  setInterval(() => {
    const grid = !open && /^#\/menu\/?$/.test(location.hash) && document.querySelector('.center-wrap .primary'), r = grid && grid.getBoundingClientRect();
    const on = !!(r && r.width > 300);
    if (on) {
      const z = Number(root.style.zoom) || 1;
      Object.assign(strip.style, { left: r.left / z + 'px', top: (r.bottom + 7) / z + 'px', width: r.width / z + 'px' });
      stripText.textContent = !linked ? 'Open the Convoy app to play with friends' : info.inside ? 'You are in a lobby' : info.friends ? `${info.friends} friend${info.friends > 1 ? 's are' : ' is'} playing now` : 'Play with friends';
      if (!greeted && linked && info.auto !== undefined) { greeted = true; if (info.auto && !info.inside) show(true); }
    }
    if (on === strip.hidden) { strip.hidden = !on; strip.style.display = on ? '' : 'none'; }
  }, 250);
  strip.style.display = 'none';
  root.append(strip);

  // ---------- watching a friend: whose car, from where, and the way back
  const PATHS = { left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7' };
  function arrow(way, label, step) {
    const b = btn('', () => send({ t: 'watch', step }));
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[way]}"/></svg>`; b.setAttribute('aria-label', label);
    return b;
  }
  let speed = null, miles = false;
  function drawWatch() {
    speed = el('span', 'speed');
    window.bngApi?.engineLua('settings and settings.getValue("uiUnitLength") or ""', u => { miles = u === 'imperial'; });
    const who = el('b', '', watch.name);
    if (watch.on) who.style.color = COLORS[(Number(watch.pid) || 0) % 8];
    bar.replaceChildren(...(watch.on ? [el('div', 'panel watch', watch.many && arrow('left', 'Previous friend', 'back'), who, speed, watch.many && arrow('right', 'Next friend', 'next'),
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
    if (kind === 'app') {
      if (d.kind === 'state') last?.(d.data);
      else if (d.kind === 'answer') { answers.get(d.data.id)?.(d.data); answers.delete(d.data.id); }
      else if (d.kind === 'hello') { info = d.data; linked = heard = true; }
      return;
    }
    if (kind === 'chat') return add(d.name, d.text, d.pid);
    if (kind === 'link') { if (linked === d.up) return; linked = d.up; if (open) place(); return; }
    if (kind === 'open') { if (d.what === 'chat') return openChat(); return show(!open); }
    if (kind === 'speed') { if (speed) speed.textContent = miles ? Math.round(d / 1.609) + ' mph' : d + ' km/h'; return; }
    if (kind === 'watch') { const was = watch.on; watch = d; if (d.on && !was && !open) send({ t: 'pad', open: true }); drawWatch(); }
    if (kind === 'off') { watch = { on: false }; closeChat(); drawWatch(); }
  };
  // The game may not be listening yet right after it starts, so ask until it answers.
  send({ t: 'hello' });
  const asking = setInterval(() => heard ? clearInterval(asking) : send({ t: 'hello' }), 1000);
})();
