// Drives a running Convoy window for tests.
module.exports = async port => {
  let t; for (let i = 0; i < 60 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page' && x.url.includes('index.html')); } catch {} if (!t) await new Promise(r => setTimeout(r, 300)); }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let n = 0; const w = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); w.get(m.id)?.(m); };
  const send = (method, params = {}) => new Promise(r => { w.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async s => { const r = (await send('Runtime.evaluate', { expression: s, awaitPromise: true, returnByValue: true })).result; if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };
  return { js, call: (a, b) => js(`window.convoy.call(${JSON.stringify(a)},${JSON.stringify(b) ?? 'undefined'})`),
    // A covered window never answers, so do not wait for it for long.
    shot: async f => { const r = await Promise.race([send('Page.captureScreenshot', { format: 'png' }), new Promise(r => setTimeout(r, 4000))]); r ? require('fs').writeFileSync(f, Buffer.from(r.result.data, 'base64')) : console.log('(no picture: window covered)'); },
    until: async (s, ms = 40000) => { const t = Date.now(); while (!(await js(s).catch(() => false))) { if (Date.now() - t > ms) throw new Error('timeout: ' + s + ' :: ' + await js('document.body.innerText')); await new Promise(r => setTimeout(r, 200)); } } };
};
