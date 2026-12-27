// Joins the lobby in CODE from wherever this runs, and measures the connection both ways.
// The host must run test/tools/far-host.js, which sends movement back.
const { Guest } = require('../../src/tunnel');
(async () => {
  const { facts } = await require('../../src/check').check(false); console.log('this network:', facts.strict ? 'strict (a new port for every address, so direct can fail)' : 'normal', JSON.stringify(facts));
  const g = new Guest(); g.on('relay', () => console.log('direct did not work, using the backup route'));
  const kinds = s => [...s.matchAll(/typ (\w+)/g)].map(x => x[1]).join(' '), ask = g._ask.bind(g);
  g._ask = async (m, ...r) => { if (m.sdp) console.log('friend offers', kinds(m.sdp)); const a = await ask(m, ...r); if (a?.sdp) console.log('host offers', kinds(a.sdp), a.extra ? 'router port' : ''); return a; };
  await g.open(process.env.CODE); const t = Date.now(); await g.lookup(); await g.connect();
  console.log(`connected ${g.relay ? 'through the backup route' : 'directly'} after ${Date.now() - t} ms`);
  console.log(`::notice::${facts.strict ? 'strict' : 'normal'} network, ${g.relay ? 'backup route' : 'direct'}, ${Date.now() - t} ms`);
  // Movement alone first, then movement while a file downloads: the download must not make cars lag.
  const calm = [], busy = []; let sent = 0, lat = calm; g.onMove = b => lat.push(performance.now() - b.readDoubleLE(8));
  const pump = setInterval(() => { for (let i = 0; i < 2; i++) { const b = Buffer.alloc(66); b[0] = 1; b.writeDoubleLE(performance.now(), 8); g.move(b); sent++; } }, 33);
  await new Promise(r => setTimeout(r, 8000)); lat = busy; const t1 = Date.now();
  const f = Buffer.from(await (await fetch(`http://127.0.0.1:${g.port}/0`)).arrayBuffer()), took = Date.now() - t1;
  clearInterval(pump); await new Promise(r => setTimeout(r, 1500));
  const line = a => { a.sort((x, y) => x - y); const at = q => a[Math.floor(a.length * q)]?.toFixed(0); return `${at(.5)} ms median, ${at(.95)} ms 95%, ${at(.999)} ms worst`; };
  console.log(`::notice::there and back: driving ${line(calm)}; while downloading ${line(busy)}; ${calm.length + busy.length} of ${sent} came back; ${(f.length / 1e6).toFixed(0)} MB in ${took} ms`);
  g.close(); setTimeout(() => process.exit(calm.length + busy.length > sent * .9 ? 0 : 1), 500);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
