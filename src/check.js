// Finds out, before anyone tries to join, whether friends will be able to connect.
const dgram = require('dgram');
const dns = require('dns').promises;
const net = require('net');
const crypto = require('crypto');
const { Signal } = require('./signal');
const { openPort } = require('./upnp');

// Asks a STUN server which address and port the internet sees for this socket.
function seen(sock, host, port) {
  return new Promise(async res => {
    const id = crypto.randomBytes(12), q = Buffer.concat([Buffer.from([0, 1, 0, 0, 0x21, 0x12, 0xa4, 0x42]), id]);
    const done = v => { clearInterval(rep); clearTimeout(t); sock.off('message', on); res(v); };
    const on = b => {
      if (b.length < 20 || !b.subarray(8, 20).equals(id)) return;
      for (let i = 20; i + 8 <= b.length;) {
        const type = b.readUInt16BE(i), len = b.readUInt16BE(i + 2);
        if (type === 0x20) return done({ port: b.readUInt16BE(i + 6) ^ 0x2112, ip: [...b.subarray(i + 8, i + 12)].map((x, k) => x ^ [0x21, 0x12, 0xa4, 0x42][k]).join('.') });
        i += 4 + len + (len % 4 ? 4 - len % 4 : 0);
      }
    };
    let ip, rep;
    const t = setTimeout(() => done(null), 4000);
    sock.on('message', on);
    try { ip = (await dns.lookup(host, { family: 4 })).address; } catch { return done(null); }
    const send = () => sock.send(q, port, ip, () => {});
    rep = setInterval(send, 700);
    send();
  });
}
const reach = (host, port) => new Promise(r => {
  const s = net.connect({ host, port, timeout: 5000 }, () => { s.destroy(); r(true); });
  s.on('error', () => r(false)); s.on('timeout', () => { s.destroy(); r(false); });
});

async function check(router) {
  const sock = dgram.createSocket('udp4');
  sock.on('error', () => {});
  await new Promise(r => sock.bind(0, r));
  const sig = new Signal({ room: crypto.randomBytes(16).toString('hex'), key: crypto.randomBytes(32) }, 'x');
  const [a, b, meet, backup, map] = await Promise.all([
    seen(sock, 'stun.l.google.com', 19302), seen(sock, 'stun.cloudflare.com', 3478),
    sig.whenReady(10000).then(() => true, () => false), reach('api.trycloudflare.com', 443),
    router ? openPort(sock.address().port) : null,
  ]);
  if (map) await map.close();
  sock.close(); sig.close();
  const got = a || b, same = a && b && a.port === b.port;
  const facts = { meeting: meet, direct: !!got, strict: !!(a && b && !same), router: !!map, backup };
  let level, title, text;
  if (!meet) [level, title, text] = ['bad', 'Friends cannot find your lobby', 'You are offline, or this network blocks the meeting point.'];
  else if (map || same) [level, title, text] = ['good', 'Friends can join you', 'Your network allows direct connections, which are the fastest.'];
  else if (got && a && b) [level, title, text] = backup
    ? ['ok', 'Most friends can join you', 'Your network is strict. Some friends will use the backup route, which adds a little lag.']
    : ['ok', 'Some friends may not get in', 'Your network is strict and blocks the backup route. Let someone else host if a friend cannot join.'];
  else if (got) [level, title, text] = ['ok', 'Friends can probably join you', 'Only part of the check got an answer. Run it again to be sure.'];
  else [level, title, text] = backup
    ? ['ok', 'Friends will use the backup route', 'This network blocks direct connections, so expect some extra lag.']
    : ['bad', 'Friends cannot join you here', 'This network blocks both direct connections and the backup route.'];
  return { level, title, text, facts };
}
module.exports = { check };
