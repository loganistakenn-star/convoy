// Convoy inside the game: its screen (F9, or the strip on the main menu), chat, and what a game mode shows.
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
  #convoy .big{position:absolute;top:24%;width:100%;text-align:center;font-size:76px;font-weight:700;text-shadow:0 2px 12px rgba(0,0,0,.7)}
  #convoy .big.long{font-size:44px}
  #convoy .task{position:absolute;top:26px;left:50%;transform:translateX(-50%);padding:9px 18px;display:flex;gap:16px;white-space:nowrap;font-size:18px}
  #convoy .task b{color:#f7c843;font-variant-numeric:tabular-nums}
  #convoy .score{position:absolute;right:24px;top:110px;width:250px;padding:12px 14px}
  #convoy .score h3{margin:0 0 6px;font-size:16px;font-weight:600}
  #convoy .score div{display:flex;justify-content:space-between;gap:12px;padding:2px 0}
  #convoy .score span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #convoy .score span:last-child{color:#c3c8c6;font-variant-numeric:tabular-nums;white-space:nowrap}
  #convoy .score .me span{color:#f7c843}
  #convoy .screen{pointer-events:auto;position:absolute;inset:0;width:100%;height:100%;border:0;background:#121517}
  #convoy .strip{pointer-events:auto;position:absolute;display:flex;align-items:center;gap:16px;height:62px;padding:0 20px 0 0;border:0;border-radius:4px;overflow:hidden;background:rgba(18,21,23,.88);color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background .15s}
  #convoy .strip:hover,#convoy .strip:focus-visible{background:#2a3035;outline:0}
  #convoy .strip i{align-self:stretch;width:12px;background:repeating-linear-gradient(#f7c843 0 14px,#121517 14px 24px)}
  #convoy .strip b{font-size:25px;font-weight:700}
  #convoy .strip span{flex:1;color:#c3c8c6}
  #convoy .strip kbd{padding:2px 9px;border-radius:4px;background:#f1f2ee;color:#15181a;font:600 15px Bahnschrift,"Segoe UI",sans-serif}
  #convoy .off{pointer-events:auto;position:absolute;inset:0;display:grid;place-content:center;justify-items:start;gap:10px;background:rgba(18,21,23,.96);font-size:20px}
  #convoy .off h2{margin:0;font-size:40px}
  #convoy .off p{margin:0;max-width:30em;color:#c3c8c6}
  #convoy .off button{margin-top:14px;padding:12px 24px;border:0;border-radius:4px;background:#f7c843;color:#15181a;font:600 18px Bahnschrift,"Segoe UI",sans-serif;cursor:pointer}`;
  const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids.filter(k => k || k === 0)); return n; };
  const btn = (t, fn, cls) => { const b = el('button', cls, t); b.type = 'button'; b.onclick = fn; return b; };
  // Percent-encoding leaves nothing that could end the quoted text it travels in.
  const lua = code => window.bngApi && window.bngApi.engineLua(code);
  const send = m => lua(`if convoy then convoy.ui("${encodeURIComponent(JSON.stringify(m)).replace(/[!'()*~]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}") end`);

  const root = el('div'); root.id = 'convoy';
  const style = el('style'); style.textContent = css;
  const lines = el('div', 'chat'), stage = el('div');
  root.append(style, lines, stage);
  document.body.append(root);
  // The same size on every screen.
  const fit = () => { const z = Math.max(.8, innerHeight / 1080); root.style.zoom = z; root.style.width = innerWidth / z + 'px'; root.style.height = innerHeight / z + 'px'; root.style.inset = '0 auto auto 0'; };
  fit(); addEventListener('resize', fit);
  let names = { list: [] }, mode = {}, open = false, input = null, linked = false, heard = false, info = {}, screen = null, last = null;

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
  };
  function show(on) {
    if (open === on) return;
    open = on;
    lua(`setCEFTyping(${on})`);
    if (!on) { last = null; screen?.remove(); screen = null; send({ t: 'screen', open: false }); return draw(); }
    draw();
  }
  function place() {
    screen?.remove();
    if (linked) { screen = el('iframe', 'screen'); screen.src = '/ui/convoy/app/index.html'; screen.onload = () => screen?.contentWindow?.focus(); }
    else screen = el('div', 'off', el('h2', '', 'Convoy is not open'), el('p', '', 'Start the Convoy app on this PC and this screen connects by itself. You do not need to restart the game.'), btn('Back to the game', () => show(false)));
    root.append(screen);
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

  function draw() {
    stage.replaceChildren();
    if (mode.phase) {
      if (mode.big) stage.append(el('div', 'big' + (mode.big.length > 10 ? ' long' : ''), mode.big));
      if (mode.task || mode.clock) stage.append(el('div', 'panel task', mode.clock && el('b', '', mode.clock), el('span', '', mode.task || '')));
      const s = el('div', 'panel score', el('h3', '', mode.title));
      for (const r of (Array.isArray(mode.rows) ? mode.rows : []).slice(0, 16)) s.append(el('div', r.pid === names.me ? 'me' : '', el('span', '', r.name), el('span', '', r.value)));
      stage.append(s);
    }
    if (open && !screen) place();
  }
  window.addEventListener('keydown', e => { if (open && (e.key === 'Escape' || e.key === 'F9')) { e.preventDefault(); e.stopPropagation(); show(false); } }, true);

  // Controller buttons belong to this screen while it is open, not to the game's menu behind it.
  window.addEventListener('ui_nav', e => {
    if (!open) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const { name, value } = e.detail || {}, page = screen?.contentWindow;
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
    if (kind === 'names') names = { ...d, list: Array.isArray(d.list) ? d.list : [] };
    if (kind === 'mode') mode = d;
    if (kind === 'off') { mode = {}; names = { list: [] }; closeChat(); }
    draw();
  };
  // The game may not be listening yet right after it starts, so ask until it answers.
  send({ t: 'hello' });
  const asking = setInterval(() => heard ? clearInterval(asking) : send({ t: 'hello' }), 1000);
})();
