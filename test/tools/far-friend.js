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
  const lat = []; g.onMove = b => lat.push(performance.now() - b.readDoubleLE(8));
  for (let i = 0; i < 1200; i++) { const b = Buffer.alloc(96); b[0] = 1; b.writeDoubleLE(performance.now(), 8); g.move(b); await new Promise(r => setTimeout(r, 16)); }
  await new Promise(r => setTimeout(r, 1500)); lat.sort((a, b) => a - b); const at = q => lat[Math.floor(lat.length * q)]?.toFixed(0);
  console.log(`movement: ${lat.length} of 1200 came back, there and back median ${at(.5)} ms, 95% ${at(.95)} ms, worst ${at(.999)} ms`);
  const t1 = Date.now(), f = Buffer.from(await (await fetch(`http://127.0.0.1:${g.port}/0`)).arrayBuffer());
  console.log(`file: ${(f.length / 1e6).toFixed(0)} MB in ${Date.now() - t1} ms`); g.close(); setTimeout(() => process.exit(lat.length > 1000 ? 0 : 1), 500);
})().catch(e => { console.log('FAILED', e.message); process.exit(1); });
