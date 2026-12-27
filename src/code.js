// Lobby codes, and the keys made from them.
const crypto = require('crypto');
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1

function generate() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return s.slice(0, 4) + '-' + s.slice(4);
}

// Returns "ABCD-EFGH", or null when the text is not a code.
function normalize(text) {
  const s = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== 8 || [...s].some(c => !ALPHABET.includes(c))) return null;
  return s.slice(0, 4) + '-' + s.slice(4);
}

// Finds a code inside pasted text such as "Join my lobby: ABCD-EFGH".
function find(text) {
  const m = String(text || '').toUpperCase().match(/\b[A-Z2-9]{4}-[A-Z2-9]{4}\b/);
  return m ? normalize(m[0]) : null;
}

function derive(code) {
  return new Promise((resolve, reject) =>
    crypto.scrypt(code, 'convoy-lobby-v1', 48, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 }, (e, k) =>
      e ? reject(e) : resolve({ room: k.subarray(0, 16).toString('hex'), key: k.subarray(16) })));
}

function seal(key, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

function open(key, buf) {
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
  } catch { return null; }
}

module.exports = { generate, normalize, find, derive, seal, open };
