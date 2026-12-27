// Convoy inside the game: chat, the lobby menu (F9) and what a game mode shows.
// Names and messages come from other players, so they are only ever set as text.
(() => {
  if (window.convoyUi) return;
  const css = `
  #convoy{position:fixed;inset:0;z-index:9000;pointer-events:none;color:#f1f2ee;font:16px/1.4 Bahnschrift,"Segoe UI",sans-serif}
  #convoy *{box-sizing:border-box}
  #convoy .panel{background:rgba(21,24,26,.93);border-radius:8px}
  #convoy .chat{position:absolute;left:24px;bottom:290px;width:380px;display:flex;flex-direction:column;gap:4px}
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
  #convoy .score h3,#convoy .menu h3{margin:0 0 6px;font-size:16px;font-weight:600}
  #convoy .score div{display:flex;justify-content:space-between;gap:12px;padding:2px 0}
  #convoy .score span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #convoy .score span:last-child{color:#c3c8c6;font-variant-numeric:tabular-nums;white-space:nowrap}
  #convoy .score .me span{color:#f7c843}
  #convoy .menu{pointer-events:auto;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:620px;max-width:94vw;max-height:80vh;overflow:auto;padding:22px 24px}
  #convoy .menu header{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}
  #convoy .menu h2{margin:0;font-size:24px}
  #convoy .menu section{margin-top:18px}
  #convoy .menu p{margin:0 0 8px;color:#c3c8c6}
  #convoy .row{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #30363a}
  #convoy .row span{flex:1;overflow:hidden;text-overflow:ellipsis}
  #convoy button{pointer-events:auto;padding:7px 14px;border:0;border-radius:6px;background:#30363a;color:inherit;font:inherit;cursor:pointer}
  #convoy button:hover,#convoy button:focus-visible{background:#444c51;outline:0}
  #convoy button.main{background:#f7c843;color:#15181a}
  #convoy .wrap{display:flex;flex-wrap:wrap;gap:8px}`;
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
  let names = { list: [] }, mode = {}, menu = {}, open = false, input = null, heard = false;

  function add(name, text) {
    const l = el('div', 'line' + (name ? '' : ' note'), name && el('b', '', name), text);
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

  function menuPanel() {
    const box = el('div', 'panel menu'), go = m => () => { open = false; draw(); send(m); };
    const act = m => go({ t: 'do', ...m });
    box.append(el('header', '', el('h2', '', 'Convoy'), btn('Close', () => { open = false; draw(); })));
    const people = el('section', '', el('h3', '', 'Players'));
    for (const p of names.list || []) people.append(el('div', 'row', el('span', '', p.name + (p.pid === names.me ? ' (you)' : '')),
      p.pid !== names.me && btn('Go to', go({ t: 'goto', pid: p.pid })), menu.host && p.pid !== names.me && btn('Remove', act({ what: 'kick', pid: p.pid }))));
    box.append(people);
    if (!menu.host) box.append(el('section', '', el('p', '', 'The host picks the games and the map. Press Y to chat.')));
    else {
      const games = el('section', '', el('h3', '', 'Games')), w = el('div', 'wrap');
      if (mode.phase) w.append(btn(`Stop ${String(mode.title).toLowerCase()}`, act({ what: 'stop' }), 'main'));
      else for (const g of menu.games || []) {
        if (g.id === 'race') for (const km of [2, 5, 10]) w.append(btn(`Race, ${km} km`, act({ what: 'race', km })));
        else { const b = btn(g.title, act({ what: 'game', id: g.id })); if ((names.list || []).length < g.min) { b.disabled = true; b.style.opacity = .45; b.title = `Needs ${g.min} players`; } w.append(b); }
      }
      games.append(el('p', '', 'A race follows the roads from where you are now.'), w);
      const maps = el('section', '', el('h3', '', 'Change map')), mw = el('div', 'wrap');
      for (const m of menu.maps || []) if (m.map !== menu.map) mw.append(btn(m.title, act({ what: 'map', map: m.map })));
      maps.append(el('p', '', 'Everyone moves there together.'), mw);
      box.append(games, maps);
    }
    return box;
  }
  function draw() {
    const at = stage.querySelector('.menu')?.scrollTop || 0;
    stage.replaceChildren();
    if (mode.phase) {
      if (mode.big) stage.append(el('div', 'big' + (mode.big.length > 10 ? ' long' : ''), mode.big));
      if (mode.task || mode.clock) stage.append(el('div', 'panel task', mode.clock && el('b', '', mode.clock), el('span', '', mode.task || '')));
      const s = el('div', 'panel score', el('h3', '', mode.title));
      for (const r of (Array.isArray(mode.rows) ? mode.rows : []).slice(0, 16)) s.append(el('div', r.pid === names.me ? 'me' : '', el('span', '', r.name), el('span', '', r.value)));
      stage.append(s);
    }
    if (open) { const m = menuPanel(); stage.append(m); m.scrollTop = at; }
  }
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && open) { open = false; draw(); } });

  window.convoyUi = (kind, d) => {
    if (kind === 'chat') return add(d.name, d.text);
    if (kind === 'open') { if (d.what === 'chat') return openChat(); open = !open; }
    if (kind === 'names') names = { ...d, list: Array.isArray(d.list) ? d.list : [] };
    if (kind === 'mode') mode = d;
    if (kind === 'menu') { menu = d; heard = true; }
    if (kind === 'off') { mode = {}; menu = {}; open = false; names = { list: [] }; closeChat(); }
    // The score changes twice a second; do not rebuild an open menu under the mouse for that.
    if (kind === 'mode' && open) return;
    draw();
  };
  // The game may not be listening yet right after it starts, so ask until it answers.
  send({ t: 'hello' });
  const asking = setInterval(() => heard ? clearInterval(asking) : send({ t: 'hello' }), 1000);
})();
