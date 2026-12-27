// node test/tools/relay.js : carries movement, messages and a file through the real backup route.
const http = require('http'), crypto = require('crypto'); const { Host, Guest } = require('../../src/tunnel'); const C = require('../../src/code');
process.env.CONVOY_FORCE_RELAY = '1';
(async () => {
  const file = crypto.randomBytes(8 << 20), srv = http.createServer((_q, r) => r.end(file)); await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const code = C.generate(), h = new Host({ filePort: srv.address().port, udpPort: 31950, getInfo: () => ({}) }); await h.start(code); await h.signal.whenReady();
  h.onMove = (p, b) => h.move(p, b);
  for (let n = 0; n < 2; n++) {
    const g = new Guest(); await g.open(code); const t = Date.now(); await g.connect(); console.log('connected after', Date.now() - t, 'ms');
    const lat = []; g.onMove = b => lat.push(performance.now() - b.readDoubleLE(8));
    for (let i = 0; i < 300; i++) { const b = Buffer.alloc(96); b[0] = 1; b.writeDoubleLE(performance.now(), 8); g.move(b); await new Promise(r => setTimeout(r, 16)); }
    await new Promise(r => setTimeout(r, 800)); lat.sort((a, b) => a - b);
    console.log('moves', lat.length, 'of 300, there and back: median', lat[lat.length >> 1]?.toFixed(0), 'ms, 95%', lat[Math.floor(lat.length * .95)]?.toFixed(0), 'ms');
    const t1 = Date.now(), got = Buffer.from(await (await fetch(`http://127.0.0.1:${g.port}/0`)).arrayBuffer()); console.log('8 MB file', got.equals(file) ? 'intact' : 'BROKEN', Date.now() - t1, 'ms', 'ping', g.ping);
    const ended = new Promise(r => g.once('ended', r)); if (n) { await h.close(); await ended; console.log('told the lobby closed'); } g.close();
  }
  setTimeout(() => process.exit(), 500);
})().catch(e => { console.log('FAILED', e); process.exit(1); });
