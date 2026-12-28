// Cops and runners on screen: the clock at the top, the cops' radar or the runners' scanner, arrests, and who won.
// Names come from other players, so they are only ever set as text.
(() => {
  if (window.convoyChase || !document.body) return;
  // Made from what the game's own HUD is made of: its label boxes, its flash messages and its police bar.
  const css = `
  #convoyChase{position:fixed;inset:0;z-index:8990;pointer-events:none;color:var(--bng-off-white,#f2f2f2);font:500 1rem/1.5 "Noto Sans",var(--fnt-defs,sans-serif);--cop:#5b97ff;--run:#f7c843}
  #convoyChase *{box-sizing:border-box}
  #convoyChase.away{visibility:hidden}
  #convoyChase .box,#convoyChase .top>*{background:rgba(0,0,0,.6);border-radius:.25rem;box-shadow:inset 0 0 10px 2px rgba(0,0,0,.55)}
  #convoyChase .top{position:absolute;left:50%;top:1rem;transform:translateX(-50%);display:flex;align-items:center;gap:.15rem;animation:ccFade .3s ease}
  #convoyChase .team{display:flex;align-items:center;gap:.6rem;height:2.25rem;padding:0 .75rem 0 .4rem;font-weight:500}
  #convoyChase .team::before{content:"";width:4px;height:1.5rem;border-radius:2px;background:var(--c)}
  #convoyChase .team.runs{flex-direction:row-reverse;padding:0 .4rem 0 .75rem}
  #convoyChase .team b{font:700 1.35rem/1 Overpass,var(--fnt-defs,sans-serif);padding-top:.2rem}
  #convoyChase .cops{--c:var(--cop)}#convoyChase .runs{--c:var(--run)}
  #convoyChase .team.me{box-shadow:inset 0 0 0 2px var(--bng-orange-300,#ff9a52)}
  #convoyChase .clock{min-width:7rem;padding:.4rem .75rem 0;text-align:center;font:italic 700 2.25rem/1.1 Overpass,var(--fnt-defs,sans-serif);font-variant-numeric:tabular-nums}
  #convoyChase .clock.hurry{color:var(--bng-add-red-400,#ff6b5e)}
  #convoyChase .flash{position:absolute;left:50%;top:22%;width:90%;transform:translateX(-50%);text-align:center;filter:drop-shadow(0 0 .25rem rgba(0,0,0,.6))}
  #convoyChase .flash h1{margin:0;color:inherit;background:none;font:italic 700 2.75rem/1.1 Overpass,var(--fnt-defs,sans-serif);animation:ccIn .2s backwards}
  #convoyChase .flash.large h1{font-size:4.8rem}
  #convoyChase .flash p{margin:.25rem 0 0;font-size:1.15rem;animation:ccFade .3s .1s backwards}
  #convoyChase .flash.out{transition:opacity .2s,transform .2s;opacity:0;transform:translateX(-50%) scale(.6)}
  #convoyChase ol{margin:.9rem auto 0;padding:0;list-style:none;display:grid;gap:.2rem;width:27rem;max-width:100%;font-size:1.1rem;text-align:left}
  #convoyChase li{display:flex;gap:.6rem;align-items:center;padding:.3rem .75rem .3rem .3rem;border-radius:.25rem;background:rgba(0,0,0,.6);animation:ccFade .3s calc(.15s + var(--i)*.07s) backwards}
  #convoyChase li::before{content:"";width:4px;align-self:stretch;border-radius:2px;background:var(--c)}
  #convoyChase li b{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
  #convoyChase .arrest{position:absolute;left:50%;top:5rem;width:22rem;transform:translateX(-50%);transition:opacity .25s;opacity:0;text-align:center;font:1.5rem/1.5 Overpass,var(--fnt-defs,sans-serif);text-shadow:0 0 4px rgba(0,0,0,.6)}
  #convoyChase .arrest.on{opacity:1}
  #convoyChase .arrest i{display:block;height:.8rem;border:solid var(--bng-off-white,#f2f2f2);border-width:0 2px;background:rgba(0,0,0,.4)}
  #convoyChase .arrest u{display:block;height:100%;background:var(--bng-add-red-500,#f0412f);transform-origin:0 0;transform:scaleX(0);transition:transform .2s linear}
  #convoyChase .unit{position:absolute;animation:ccUp .45s cubic-bezier(.2,.9,.3,1)}
  #convoyChase .unit canvas{display:block;width:100%;height:100%}
  #convoyChase .tag{position:absolute;left:50%;bottom:calc(100% + .35rem);transform:translateX(-50%);display:flex;align-items:center;gap:.7rem;padding:.3rem .8rem;border-radius:.25rem;background:rgba(0,0,0,.6);white-space:nowrap;font-weight:600}
  #convoyChase .tag b{font-weight:600;max-width:11rem;overflow:hidden;text-overflow:ellipsis}
  #convoyChase .tag span{font:italic 800 1.45rem/1 Overpass,var(--fnt-defs,sans-serif);padding-top:.25rem;font-variant-numeric:tabular-nums}
  #convoyChase .tag span:empty{display:none}
  .convoyRadar .minimap-container-wrapper{visibility:hidden!important}
  @keyframes ccUp{from{opacity:0;transform:translateY(3rem) scale(.8)}}
  @keyframes ccFade{from{opacity:0}}
  @keyframes ccIn{from{opacity:0;text-shadow:0 0 2rem currentColor;transform:scale(1.3)}}`;
  const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids.filter(k => k || k === 0)); return n; };
  const COLORS = ['#ff6600', '#5ab4ff', '#ff7d6b', '#69d58c', '#c79bff', '#f7c843', '#55d6d0', '#ff8fc7'];
  const root = el('div'); root.id = 'convoyChase';
  const style = el('style'); style.textContent = css;
  document.head.append(style); document.body.append(root);
  const lua = c => window.bngApi?.engineLua(c), play = (n, v = 1) => lua(`Engine.Audio.playOnce('AudioGui','${n}',{volume=${v}})`);

  let s = null, end = 0, big = null, bigTimer = 0, scope = null, ui = null, frame = 0, tickSaid = '', miles = false, arrests = new Map();
  const now = () => performance.now();
  const LIVE = ['prep', 'count', 'head', 'go'], live = () => s && LIVE.includes(s.phase), role = p => s?.roles?.[p ?? s.me];
  const name = p => s?.names?.[p] || (Number(p) === s?.me ? 'You' : 'A friend');
  const clock = ms => { const t = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
  const far = m => miles ? (m < 160 ? Math.round(m * 3.281 / 10) * 10 + ' ft' : (m / 1609).toFixed(1) + ' mi') : m < 1000 ? Math.round(m / 5) * 5 + ' m' : (m / 1000).toFixed(1) + ' km';

  function shout(title, text, large, ms = 2600, list) {
    big?.remove(); clearTimeout(bigTimer);
    const mine = big = el('div', 'flash' + (large ? ' large' : ''), el('h1', '', title), text && el('p', '', text), list);
    root.append(big);
    if (ms) bigTimer = setTimeout(() => { mine.classList.add('out'); bigTimer = setTimeout(() => { mine.remove(); if (big === mine) big = null; }, 200); }, ms - 200);
  }
  const hush = () => { clearTimeout(bigTimer); big?.remove(); big = null; };

  // ---------- the bar at the top
  function build() {
    const cops = el('b'), runs = el('b'), time = el('div', 'clock'), what = el('span'), fill = el('u'), arrest = el('div', 'arrest', what, el('i', '', fill));
    const a = el('div', 'team cops', cops, el('span', '', 'Cops')), b = el('div', 'team runs', runs, el('span', '', 'Runners'));
    ui = { cops, runs, time, what, fill, arrest, a, b, top: el('div', 'top', a, time, b) };
    root.append(ui.top, arrest);
    scope = makeScope(); root.append(scope.unit);
    window.bngApi?.engineLua('settings and settings.getValue("uiUnitLength") or ""', u => { miles = u === 'imperial'; });
    document.documentElement.classList.add('convoyRadar');
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function clear() { hush(); arrests.clear(); if (ui) { for (const n of [ui.top, ui.arrest, scope.unit]) n.remove(); ui = scope = null; } cancelAnimationFrame(frame); document.documentElement.classList.remove('convoyRadar'); frame = 0; tickSaid = ''; }

  function text(n, t) { if (n.textContent !== t) n.textContent = t; }
  function paint() {
    if (!ui || !live()) return;
    const left = end - now(), r = role(), num = w => Object.values(s.roles).filter(x => x === w).length;
    text(ui.cops, String(num('cop'))); text(ui.runs, String(num('run')));
    ui.a.classList.toggle('me', r === 'cop'); ui.b.classList.toggle('me', r === 'run');
    text(ui.time, s.phase === 'go' || s.phase === 'head' ? clock(left) : clock(s.opts.minutes * 60000));
    ui.time.classList.toggle('hurry', s.phase === 'go' && left < 30000);
    // Three, two, one.
    const n = Math.ceil(left / 1000), said = s.phase + n;
    const counting = s.phase === 'count' && n <= 3 || s.phase === 'head' && r === 'cop' && n <= 3;
    if (counting && n > 0 && tickSaid !== said) { tickSaid = said; shout(String(n), '', true, 950); play('event:UI_Countdown1'); }
    // The arrest that matters to you: your own, or the one closest to done.
    let best = null; for (const [pid, a] of arrests) if (role(pid) === 'run' && a.v > 0 && (!best || pid === s.me || best.pid !== s.me && a.v > best.v)) best = { pid, ...a };
    const mine = best?.pid === s.me;
    ui.arrest.classList.toggle('on', !!best && s.phase === 'go');
    if (best) { text(ui.what, mine ? 'Get moving' : best.by === s.me ? `Arresting ${name(best.pid)}` : `${name(best.pid)} is being arrested`); ui.fill.style.transform = `scaleX(${best.v})`; }
  }

  // ---------- the radar: an instrument of its own, in the place of the game's map
  // Kept simple: a dark disc with the main roads, the cars, and one slim ring. For cops the ring fills until the radar
  // finds the runners again. For runners it shows from which side the cops come, longer and redder the closer they are.
  let me = null, shown = null, roads = [];
  const CELL = 400, RANGES = [100, 200, 400, 800, 1600, 3200, 6400, 12800];
  function setRoads(list) {
    const cells = new Map();
    for (const part of String(list || '').split(';')) {
      const [x1, y1, x2, y2, main] = part.split(',').map(Number); if (!Number.isFinite(y2)) continue;
      const cx = Math.floor((x1 + x2) / 2 / CELL), cy = Math.floor((y1 + y2) / 2 / CELL), k = cx + ',' + cy;
      let c = cells.get(k); if (!c) cells.set(k, c = { x: (cx + .5) * CELL, y: (cy + .5) * CELL, main: new Path2D(), side: new Path2D() });
      const p = main ? c.main : c.side; p.moveTo(x1, y1); p.lineTo(x2, y2);
    }
    roads = [...cells.values()];
  }
  function makeScope() {
    const canvas = el('canvas'), who = el('b'), dist = el('span'), tag = el('div', 'tag', who, dist), unit = el('div', 'unit', canvas, tag);
    canvas.width = canvas.height = 960;
    return { unit, who, dist, g: canvas.getContext('2d'), blips: new Map(), range: 200, goal: 200, every: s.opts.sweep * 1000, at: 0 };
  }
  const other = () => (role() === 'run' ? 'cop' : 'run');
  function ping(d) {
    if (!scope) return;
    for (const [k, b] of scope.blips) if (b.who === d.who && !d.list.some(x => x[0] === k)) scope.blips.delete(k);
    for (const [pid, x, y, , dx, dy, v] of d.list) {
      const was = scope.blips.get(pid);
      scope.blips.set(pid, { x, y, dx, dy, v, who: d.who, at: now(), trail: was?.who === d.who ? [[was.x, was.y], ...was.trail].slice(0, 5) : [] });
    }
    if (d.who === other()) { scope.at = now(); scope.every = d.every; }
  }
  // Sits where the player has put the game's map.
  function place() {
    const r = document.querySelector('.minimap-container-wrapper')?.getBoundingClientRect(), h = innerHeight, size = Math.max(h * .4, Math.min(h * .5, r?.width || 0));
    const x = r?.width > 20 ? r.left + r.width / 2 : size / 2 + h * .02, y = r?.width > 20 ? r.bottom - size / 2 : h * .98 - size / 2, m = size / 2 + 4;
    Object.assign(scope.unit.style, { width: size + 'px', height: size + 'px', left: Math.max(m, Math.min(innerWidth - m, x)) - size / 2 + 'px', top: Math.max(m, Math.min(h - m, y)) - size / 2 + 'px' });
  }
  const mix = (a, b, f) => a + (b - a) * f, RED = '255,59,48', ORANGE = '255,115,10';
  function drawScope(dt) {
    const c = scope, g = c.g, t = now(), run = role() === 'run', R = 288, W = 14, calm = t < c.at || !c.at;
    if (!me) return;
    // Between updates the car moves on at its own speed, so nothing stutters.
    const on = Math.min(.25, (t - me.at) / 1000), want = { x: me.x + me.dx * me.v * on, y: me.y + me.dy * me.v * on, a: Math.atan2(me.dx, me.dy) };
    if (!shown || Math.hypot(shown.x - want.x, shown.y - want.y) > 60) shown = { ...want };
    const f = 1 - Math.exp(-dt * 14); shown.x = mix(shown.x, want.x, f); shown.y = mix(shown.y, want.y, f);
    shown.a += Math.atan2(Math.sin(want.a - shown.a), Math.cos(want.a - shown.a)) * (1 - Math.exp(-dt * 9));
    const list = [...c.blips].map(([pid, b]) => ({ pid, ...b, d: Math.hypot(b.x - shown.x, b.y - shown.y) })).sort((a, b) => a.d - b.d), near = list.find(b => b.who === other()) || null;
    const goal = near ? RANGES.find(r => near.d * 1.15 < r) || RANGES.at(-1) : 400;
    if (goal > c.goal || near && near.d * 1.4 < goal) c.goal = goal; // no jumping to and fro
    c.range = Math.exp(mix(Math.log(c.range), Math.log(c.goal), 1 - Math.exp(-dt * 3.5)));
    const k = R / c.range, cos = Math.cos(shown.a), sin = Math.sin(shown.a), at = (x, y) => { const dx = x - shown.x, dy = y - shown.y; return [(dx * cos - dy * sin) * k, -(dx * sin + dy * cos) * k]; };
    const ring = (r, a = 0, b = Math.PI * 2) => { g.beginPath(); g.arc(0, 0, r, a, b); };
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 960, 960); g.setTransform(1.5, 0, 0, 1.5, 480, 480);

    const arc = (from, to, color) => { g.beginPath(); g.arc(0, 0, R + 16, from - Math.PI / 2, to - Math.PI / 2); g.lineWidth = W; g.lineCap = 'round'; g.strokeStyle = color; g.stroke(); };
    const age = calm ? 0 : (t - c.at) / 1000, part = calm ? 0 : Math.min(1, age * 1000 / c.every), danger = d => (d < 100 ? RED : d < 300 ? ORANGE : '255,255,255');
    const side = b => Math.atan2(b.x - shown.x, b.y - shown.y) - shown.a;

    const disc = g.createRadialGradient(0, 0, 0, 0, 0, R); disc.addColorStop(0, 'rgba(24,27,33,.86)'); disc.addColorStop(1, 'rgba(10,12,16,.9)'); ring(R + 10); g.fillStyle = disc; g.fill();
    g.save(); ring(R); g.clip();
    g.save(); g.transform(cos * k, -sin * k, -sin * k, -cos * k, 0, 0); g.translate(-shown.x, -shown.y); g.lineCap = g.lineJoin = 'round';
    const reach = c.range + CELL, seen = roads.filter(r => Math.abs(r.x - shown.x) < reach && Math.abs(r.y - shown.y) < reach);
    g.lineWidth = (c.range < 300 ? 20 : c.range < 900 ? 11 : 5) / k; g.strokeStyle = '#3d434e'; for (const r of seen) g.stroke(r.main);
    g.restore();

    if (!run) { // the sweep
      const w = g.createConicGradient(part * Math.PI * 2 - Math.PI / 2, 0, 0); w.addColorStop(0, 'rgba(91,151,255,0)'); w.addColorStop(.7, 'rgba(91,151,255,0)'); w.addColorStop(1, 'rgba(91,151,255,.5)'); g.fillStyle = w; g.fillRect(-R, -R, R * 2, R * 2);
    } else for (const b of list) if (b.who === 'cop' && b.d < 300) { // a warning from the side they come from
      const a = side(b), x = Math.sin(a) * R, y = -Math.cos(a) * R, w = g.createRadialGradient(x, y, 0, x, y, R * 1.1); w.addColorStop(0, `rgba(${danger(b.d)},${b.d < 100 ? .55 + .15 * Math.sin(t / 180) : .4})`); w.addColorStop(1, `rgba(${danger(b.d)},0)`); g.fillStyle = w; g.fillRect(-R, -R, R * 2, R * 2);
    }
    for (const b of [...list].reverse()) {
      const old = (t - b.at) / 1000, cop = b.who === 'cop', col = cop ? '64,132,255' : '255,196,40';
      let [x, y] = at(b.x, b.y); const l = Math.hypot(x, y), out = l > R - 34;
      if (out) { x *= (R - 34) / l; y *= (R - 34) / l; }
      else { const far = Math.min(R, Math.max(3, b.v) * old * k + 34), w = g.createRadialGradient(x, y, 0, x, y, far); w.addColorStop(0, `rgba(${col},.4)`); w.addColorStop(1, `rgba(${col},.1)`); g.beginPath(); g.arc(x, y, far, 0, 7); g.fillStyle = w; g.fill(); } // where it can be by now
      if (old < .7) { const f = old / .7; g.beginPath(); g.arc(x, y, 30 + 80 * (1 - (1 - f) ** 3), 0, 7); g.lineWidth = 6 * (1 - f); g.strokeStyle = `rgba(${col},${1 - f})`; g.stroke(); }
      arrow(x, y, out ? Math.atan2(x, -y) : Math.atan2(b.dx, b.dy) - shown.a, `rgb(${col})`, near?.pid === b.pid ? 1.3 : 1.05);
    }
    g.restore();
    arrow(0, 0, 0, '#fff', 1.15);

    arc(0, Math.PI * 2, 'rgba(10,12,16,.75)');
    if (!run) { if (part > .004) arc(0, part * Math.PI * 2, '#5b97ff'); }
    else for (const b of [...list].reverse()) if (b.who === 'cop') { const a = side(b), wide = .1 + 1.1 * Math.max(0, Math.min(1, 1 - Math.log(Math.max(b.d, 20) / 20) / Math.log(60))); arc(a - wide, a + wide, `rgb(${danger(b.d)})`); }
    readout(near, run);
  }
  function arrow(x, y, turn, fill, size) {
    const g = scope.g; g.save(); g.translate(x, y); g.rotate(turn); g.scale(size, size); g.beginPath(); g.moveTo(0, -26); g.lineTo(19, 20); g.lineTo(0, 11); g.lineTo(-19, 20); g.closePath(); g.lineJoin = 'round';
    g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 14; g.lineWidth = 7; g.strokeStyle = fill; g.stroke(); g.shadowBlur = 0; g.fillStyle = fill; g.fill(); g.restore();
  }
  function readout(b, run) {
    const c = scope; text(c.who, b ? name(b.pid) : run ? 'No cops in range' : 'Searching'); text(c.dist, b ? far(b.d) : '');
  }
  let last = 0, slowAt = 0;
  function draw(t) {
    frame = requestAnimationFrame(draw);
    if (t - last < 24) return;
    const dt = Math.min(.1, (t - last) / 1000); last = t;
    const away = !/^#\/play/.test(location.hash); root.classList.toggle('away', away);
    if (!ui) return;
    if (t > slowAt) { slowAt = t + 100; paint(); if (scope) place(); }
    if (scope && !away) drawScope(dt);
  }

  // ---------- what happens
  function results() {
    const rows = [], ran = Object.entries(s.busted).map(([pid, b]) => ({ pid, ms: b.ms, text: `Caught by ${name(b.by)} after ${clock(b.ms)}` }));
    for (const [pid, r] of Object.entries(s.roles)) if (r === 'run' && !s.busted[pid]) rows.push({ pid, text: 'Got away' });
    rows.push(...ran.sort((a, b) => b.ms - a.ms));
    const list = el('ol', '', ...rows.slice(0, 6).map((r, i) => { const li = el('li', '', el('b', '', name(r.pid)), el('span', '', r.text)); li.style.setProperty('--c', COLORS[r.pid % 8]); li.style.setProperty('--i', i); return li; }));
    const won = s.win === 'cop' ? 'The cops win' : 'The runners got away';
    shout(won, '', false, 9000, list);
  }
  function told(d) {
    const was = s; s = d; end = now() + (d.left || 0);
    const fresh = !was || was.n !== d.n, turned = fresh || was.phase !== d.phase;
    if (!live()) {
      if (d.phase === 'over' && was && was.n === d.n && turned) { const list = was; clear(); if (list) results(); play('event:UI_CountdownGo'); }
      else if (d.phase === 'idle') { if (was && LIVE.includes(was.phase)) { clear(); if (d.gone) shout('Chase over', 'Someone had to leave, so this round does not count.', false, 4000); } }
      return;
    }
    if (!ui || fresh) { clear(); build(); }
    const r = role();
    if (turned && d.phase === 'prep') shout(r === 'cop' ? 'You are a cop' : r === 'run' ? 'You are a runner' : 'A chase is starting', r === 'cop' ? 'Stop next to a runner and hold them for three seconds.' : r === 'run' ? `Stay away from the cops for ${d.opts.minutes} minutes.` : 'You can play in the next round.', false, 0);
    if (turned && d.phase === 'count') hush();
    if (turned && d.phase === 'head' && !fresh) { if (r === 'run') { shout('GO!', `The cops follow in ${d.opts.head} seconds`, true, 2200); play('event:UI_CountdownGo'); } }
    if (turned && d.phase === 'head' && r === 'cop' && !fresh) shout('Wait for it', 'The runners get a head start', false, 2400);
    if (turned && d.phase === 'go' && !fresh) { if (r === 'cop') { shout('GO!', '', true, 1300); play('event:UI_CountdownGo'); } else if (r === 'run') shout('The cops are coming', '', false, 1800); }
    if (!fresh) for (const pid of Object.keys(d.busted)) if (!was.busted[pid]) {
      arrests.delete(Number(pid)); play('event:>UI>Career>Speedcam_Snapshot');
      if (Number(pid) === d.me) { shout('Busted', d.roles[pid] === 'cop' ? 'You are a cop now. Catch the others!' : 'You are out of this round.', false, 3800); scope.unit.remove(); scope = makeScope(); root.append(scope.unit); }
      else shout(`${name(pid)} is busted`, d.busted[pid].by === d.me ? 'Your arrest!' : `Caught by ${name(d.busted[pid].by)}`, false, 3000);
    }
    paint();
  }
  window.convoyChase = (kind, d) => {
    if (kind === 'chase') told(d);
    else if (kind === 'blips') ping(d);
    else if (kind === 'arrest') arrests.set(d.pid, d);
    else if (kind === 'roads') setRoads(d.list);
    else if (kind === 'me') me = { x: d[0], y: d[1], dx: d[2], dy: d[3], v: d[4], at: now() };
    else return false;
    return true;
  };
  window.bngApi && window.convoyUi && window.bngApi.engineLua('if convoy then convoy.ui("%7B%22t%22%3A%22hello%22%7D") end');
})();
