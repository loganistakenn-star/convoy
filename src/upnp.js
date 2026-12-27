// Asks the home router to let friends in on one UDP port while the lobby is open.
// Only needed for strict networks; everything here is best effort.
const dgram = require('dgram');
const os = require('os');

function discover(ms = 2500) {
  return new Promise(resolve => {
    const s = dgram.createSocket('udp4');
    const done = v => { clearTimeout(t); try { s.close(); } catch {} resolve(v); };
    const t = setTimeout(() => done(null), ms);
    s.on('error', () => done(null));
    s.on('message', (m, from) => {
      const loc = /^location:\s*(\S+)/im.exec(m.toString());
      // Only trust a device that describes itself at its own address.
      try { if (loc && new URL(loc[1]).hostname === from.address) done(loc[1]); } catch {}
    });
    s.bind(() => {
      for (const st of ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:service:WANIPConnection:1'])
        s.send(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`, 1900, '239.255.255.250', () => {});
    });
  });
}

async function soap(svc, action, args) {
  const inner = Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('');
  const r = await fetch(svc.url, {
    method: 'POST', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${svc.type}#${action}"` },
    body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${svc.type}">${inner}</u:${action}></s:Body></s:Envelope>`,
  });
  const text = await r.text();
  if (!r.ok) throw new Error('router refused ' + action);
  return text;
}

function isPublic(ip) {
  const p = String(ip).split('.').map(Number);
  if (p.length !== 4 || p.some(n => !(n >= 0 && n < 256))) return false;
  const [a, b] = p;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128));
}

// Opens the port. Returns { ip, port, close } or null.
async function openPort(port) {
  try {
    const location = await discover();
    if (!location) return null;
    const xml = await (await fetch(location, { signal: AbortSignal.timeout(5000) })).text();
    const m = /<serviceType>(urn:schemas-upnp-org:service:WAN(?:IP|PPP)Connection:\d)<\/serviceType>[\s\S]*?<controlURL>([^<]+)<\/controlURL>/.exec(xml);
    if (!m) return null;
    const svc = { type: m[1], url: new URL(m[2], location).href };
    const gw = new URL(location).hostname;
    if (new URL(svc.url).hostname !== gw) return null;
    const local = await new Promise((res, rej) => {
      const s = dgram.createSocket('udp4');
      s.on('error', rej);
      s.connect(1900, gw, () => { const a = s.address().address; s.close(); res(a); });
    });
    const ip = /<NewExternalIPAddress>([^<]+)</.exec(await soap(svc, 'GetExternalIPAddress', {}))?.[1];
    if (!isPublic(ip)) return null; // the provider shares one address between homes
    const map = lease => soap(svc, 'AddPortMapping', {
      NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'UDP', NewInternalPort: port,
      NewInternalClient: local, NewEnabled: 1, NewPortMappingDescription: 'Convoy lobby', NewLeaseDuration: lease,
    });
    // One-hour lease, renewed while open, so a crash never leaves the port open for good.
    await map(3600);
    const timer = setInterval(() => map(3600).catch(() => {}), 30 * 60e3);
    return {
      ip, port,
      close: async () => {
        clearInterval(timer);
        await soap(svc, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'UDP' }).catch(() => {});
      },
    };
  } catch { return null; }
}
module.exports = { openPort, isPublic };
