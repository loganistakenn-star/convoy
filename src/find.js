// Which friends have a lobby open, and which public lobbies exist. Uses the same meeting points.
// Friends' lobbies are asked with their own code. Public lobbies announce themselves, only if
// the host ticked "Public lobby".
const crypto = require('crypto');
const mqtt = require('mqtt');
const { EventEmitter } = require('events');
const { derive, seal, open, normalize } = require('./code');
const { BROKERS } = require('./signal');

const PUBLIC = 'cnvy1/public', VERSION = 4;
const clean = (t, n) => String(t ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, n);
const keys = new Map();
const keysOf = async code => { if (!keys.has(code)) keys.set(code, await derive(code)); return keys.get(code); };

class Finder extends EventEmitter {
  constructor() { super(); this.id = crypto.randomBytes(12).toString('hex'); this.friends = new Map(); this.lobbies = new Map(); this.rooms = new Map(); }
  start() {
    if (this.clients) return;
    this.clients = BROKERS.map(url => {
      const c = mqtt.connect(url, { clientId: 'f' + crypto.randomBytes(8).toString('hex'), connectTimeout: 8000, reconnectPeriod: 8000, queueQoSZero: false });
      c.on('error', () => {});
      c.on('connect', () => { c.subscribe(PUBLIC); for (const r of this.rooms.keys()) c.subscribe(`cnvy1/${r}/g/${this.id}`); this.ask(); });
      c.on('message', (t, b) => t === PUBLIC ? this._public(b) : this._friend(t, b));
      return c;
    });
    this.timer = setInterval(() => { this.ask(); this._tidy(); }, 15000);
  }
  async watch(codes) {
    this.codes = codes.slice(0, 20);
    for (const code of this.codes) {
      const k = await keysOf(code);
      if (this.rooms.has(k.room)) continue;
      this.rooms.set(k.room, { code, key: k.key });
      for (const c of this.clients || []) if (c.connected) c.subscribe(`cnvy1/${k.room}/g/${this.id}`);
    }
    this.ask();
  }
  ask() {
    for (const [room, r] of this.rooms) {
      if (!this.codes?.includes(r.code)) continue;
      const m = seal(r.key, { id: crypto.randomBytes(9).toString('base64'), data: { t: 'info', from: this.id, v: VERSION } });
      for (const c of this.clients || []) if (c.connected) c.publish(`cnvy1/${room}/h`, m);
    }
  }
  _friend(topic, b) {
    const r = this.rooms.get(topic.split('/')[1]), m = r && b.length < 65536 && open(r.key, b);
    if (m?.data?.t !== 'info') return;
    const i = m.data.info || {};
    this.friends.set(r.code, { name: clean(i.name, 40), by: clean(i.by, 24), map: clean(i.mapTitle, 60), players: Number(i.players) || 0, max: Number(i.max) || 0, at: Date.now() });
    this.emit('change');
  }
  _public(b) {
    if (b.length > 1000) return;
    let m; try { m = JSON.parse(b); } catch { return; }
    const code = normalize(m?.code);
    if (!code || (this.lobbies.size >= 200 && !this.lobbies.has(code))) return;
    if (m.gone) this.lobbies.delete(code);
    else if (m.v === VERSION) this.lobbies.set(code, { code, name: clean(m.name, 40) || 'Lobby', map: clean(m.map, 60), players: Math.max(0, Number(m.players) | 0), max: Math.max(0, Number(m.max) | 0), mods: Math.max(0, Number(m.mods) | 0), at: Date.now() });
    this.emit('change');
  }
  _tidy() {
    for (const m of [this.friends, this.lobbies]) for (const [k, v] of m) if (Date.now() - v.at > 50000) m.delete(k);
    this.emit('change');
  }
  announce(m) { for (const c of this.clients || []) if (c.connected) c.publish(PUBLIC, JSON.stringify({ v: VERSION, ...m })); }
  stop() { clearInterval(this.timer); for (const c of this.clients || []) c.end(true); this.clients = null; }
}
module.exports = { Finder };
