// The line between this app and the game on this PC.
// TCP carries messages with Convoy's in-game mod. UDP carries movement straight to and from each car.
const net = require('net');
const dgram = require('dgram');
const { EventEmitter } = require('events');

const MOVE = 1, HELLO = 2, MOVE_SIZE = 66;

class Link extends EventEmitter {
  constructor(token) {
    super();
    this.token = token;
    this.game = null;      // the connected game
    this.cars = new Map(); // "pid:slot" -> where that copy listens
    this.onMove = null;
  }

  async start(port) {
    this.tcp = net.createServer(s => this._accept(s));
    await new Promise((r, j) => { this.tcp.once('error', j); this.tcp.listen({ port, host: '127.0.0.1', exclusive: true }, r); });
    this.udp = dgram.createSocket('udp4');
    this.udp.on('error', () => {});
    this.udp.on('message', (b, from) => {
      if (b.length === MOVE_SIZE && b[0] === MOVE) this.onMove && this.onMove(b);
      else if (b.length === 3 && b[0] === HELLO) this.cars.set(b[1] + ':' + b[2], from.port);
    });
    await new Promise((r, j) => { this.udp.once('error', j); this.udp.bind(0, '127.0.0.1', r); });
    this.udpPort = this.udp.address().port;
  }

  _accept(s) {
    s.setNoDelay(true);
    s.setEncoding('utf8');
    let buf = '', ok = false;
    const t = setTimeout(() => ok || s.destroy(), 5000);
    s.on('error', () => {});
    s.on('data', d => {
      buf += d;
      if (buf.length > 16e6 || (!ok && buf.length > 2000)) return s.destroy();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try { m = JSON.parse(line); } catch { if (!ok) return s.destroy(); continue; }
        if (!ok) {
          if (m?.t !== 'hello' || m.token !== this.token) return s.destroy();
          ok = true;
          clearTimeout(t);
          if (this.game) this.game.destroy();
          this.game = s;
          this.send({ t: 'hello', token: this.token });
          this.emit('up');
        } else if (m && (m.t === 'call' || m.t === 'screen')) this.emit('screen', m); // the Convoy screen inside the game
        else if (m && typeof m.t === 'string') this.emit('msg', m);
      }
    });
    s.on('close', () => { clearTimeout(t); if (this.game === s) { this.game = null; this.cars.clear(); this.emit('down'); } });
  }

  get up() { return !!this.game; }
  send(m) { if (this.game) this.game.write(JSON.stringify(m) + '\n'); }
  // Goes straight to the in-game screen. The game's scripts pass it on without unpacking it.
  show(kind, data) { if (this.game) this.game.write(JSON.stringify({ t: 'ui', kind, data }) + '\n'); }
  move(buf) {
    const port = this.cars.get(buf[1] + ':' + buf[2]);
    if (!port) return;
    // With the moment it arrived. The game only looks once per frame, and guessing that wait puts cars half a metre off.
    const out = Buffer.allocUnsafe(MOVE_SIZE + 8);
    buf.copy(out); out.writeDoubleLE(Date.now() / 1000, MOVE_SIZE);
    this.udp.send(out, port, '127.0.0.1', () => {});
  }
}
module.exports = { Link, MOVE_SIZE };
