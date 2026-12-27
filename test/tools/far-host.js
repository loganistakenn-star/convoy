// Opens a throwaway lobby that sends movement straight back. Prints its code. Used with far-friend.js.
const http = require('http'), crypto = require('crypto'); const { Host } = require('../../src/tunnel'), C = require('../../src/code');
(async () => {
  const file = crypto.randomBytes(10 << 20), srv = http.createServer((_q, r) => r.end(file)); await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const h = new Host({ filePort: srv.address().port, udpPort: 31940, getInfo: () => ({}) }), code = C.generate(); await h.start(code); await h.signal.whenReady();
  h.onMove = (p, b) => h.move(p, b); h.on('gone', p => console.log('friend left, last ping', p.ping)); console.log(code); setInterval(() => { const a = [...h.peers.values()]; if (h.watcher) console.log(`${(h.pace.rate / 1e3).toFixed(0)}k${h.pace.held ? ' paused' : ''} | ${a.map(p => p.ping + 'ms').join(' ')}`); }, 1000); setTimeout(() => process.exit(), 600e3);
})();
