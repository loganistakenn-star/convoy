// The meeting point. The two apps swap connection details here, encrypted with a key made
// from the lobby code. Several public message brokers are used at once, so one being down
// does not matter. No game data ever goes through them.
const mqtt = require('mqtt');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { seal, open } = require('./code');

const BROKERS = (process.env.CONVOY_BROKERS || [
  'mqtts://broker.hivemq.com:8883',
  'mqtts://broker.emqx.io:8883',
  'mqtts://test.mosquitto.org:8886',
].join(',')).split(',');

class Signal extends EventEmitter {
  constructor({ room, key }, inbox) {
    super();
    this.key = key;
    this.base = `cnvy1/${room}`;
    this.inbox = `${this.base}/${inbox}`;
    this.seen = new Set();
    this.ready = new Set();
    this.clients = BROKERS.map(url => {
      const c = mqtt.connect(url, {
        clientId: 'c' + crypto.randomBytes(8).toString('hex'),
        connectTimeout: 8000, reconnectPeriod: 4000, keepalive: 30, queueQoSZero: false,
      });
      c.on('connect', () => c.subscribe(this.inbox, { qos: 1 }, err => {
        if (err) return;
        this.ready.add(url);
        this.emit('ready', this.ready.size);
      }));
      c.on('close', () => { if (this.ready.delete(url)) this.emit('ready', this.ready.size); });
      c.on('error', () => {});
      c.on('message', (_t, buf) => this._receive(buf));
      return c;
    });
  }

  _receive(buf) {
    if (buf.length > 64 * 1024) return;
    const msg = open(this.key, buf);
    if (!msg || typeof msg.id !== 'string' || this.seen.has(msg.id)) return;
    this.seen.add(msg.id);
    if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value);
    this.emit('message', msg.data);
  }

  whenReady(ms = 12000) {
    if (this.ready.size) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.off('ready', ok); reject(new Error('offline')); }, ms);
      const ok = n => { if (n) { clearTimeout(t); this.off('ready', ok); resolve(); } };
      this.on('ready', ok);
    });
  }

  send(to, data) {
    const payload = seal(this.key, { id: crypto.randomBytes(9).toString('base64'), data });
    for (const c of this.clients) if (c.connected) c.publish(`${this.base}/${to}`, payload, { qos: 1 });
  }

  close() { for (const c of this.clients) c.end(true); this.removeAllListeners(); }
}
module.exports = { Signal, BROKERS };
