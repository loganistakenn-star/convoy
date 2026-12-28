// Draws the pictures the rain uses: the light of a storm. Run it again after a change:
//   node test/tools/rain-art.js
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const OUT = path.join(__dirname, '..', '..', 'game', 'mod', 'art', 'convoy');

const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = b => { let c = ~0 >>> 0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), e = Buffer.alloc(4); l.writeUInt32BE(d.length); e.writeUInt32BE(crc(b)); return Buffer.concat([l, b, e]); };
function png(name, w, h, at) {
  const raw = Buffer.alloc(h * (w * 4 + 1)), head = Buffer.alloc(13);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y).map(v => Math.max(0, Math.min(255, Math.round(v)))), y * (w * 4 + 1) + 1 + x * 4);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 6, 0, 0, 0], 8);
  fs.writeFileSync(path.join(OUT, name), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}
const mix = (a, b, t) => a + (b - a) * t, soft = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
fs.mkdirSync(OUT, { recursive: true });
// The game's own drops only make the splashes. The rain you see falling is drawn by shaders/convoy/drops.cs.hlsl.
png('streak.png', 8, 8, () => [128, 128, 128, 0]);
// The mist behind a car. The drops its tyres throw up are the game's own pictures.
let seed = 7; const any = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const grain = Array.from({ length: 4096 }, any), cell = (x, y) => grain[((y & 63) << 6) + (x & 63)];
const smooth = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = soft(0, 1, x - i), v = soft(0, 1, y - j); return mix(mix(cell(i, j), cell(i + 1, j), u), mix(cell(i, j + 1), cell(i + 1, j + 1), u), v); };
const puff = (x, y, n) => { const d = Math.hypot(x - n / 2, y - n / 2) / (n / 2); return (1 - soft(0.1, 0.95, d)) * soft(0.2, 0.85, smooth(x * 9 / n, y * 9 / n) * 0.5 + smooth(x * 23 / n, y * 23 / n) * 0.3 + smooth(x * 50 / n, y * 50 / n) * 0.2); };
png('mist.png', 128, 128, (x, y) => [255, 255, 255, 255 * puff(x, y, 128)]);
// The light through the day, from noon over sunset (a quarter), midnight (half) and sunrise back to noon.
const day = t => { const h = Math.abs(t < 0.5 ? t : 1 - t); return 1 - soft(0.2, 0.29, h); };
const LIGHT = { cloud: [[176, 186, 200], [30, 32, 38]], sun: [[9, 10, 12], [30, 32, 38]], ambient: [[222, 232, 250], [6, 9, 15]], fog: [[84, 98, 116], [2, 3, 6]], colorize: [[78, 92, 114], [40, 44, 56]] };
for (const [k, [noon, night]] of Object.entries(LIGHT)) png(`storm_${k}.png`, 512, 1, x => [...noon.map((c, i) => mix(night[i], c, day(x / 511))), 255]);
console.log(fs.readdirSync(OUT).map(f => f + ' ' + fs.statSync(path.join(OUT, f)).size).join('\n'));
