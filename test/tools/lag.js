// Loaded before the app in tests: adds internet delay to the movement one PC hands to its game.
// CONVOY_FAKE_LAG = "delay,wobble,loss", in milliseconds and a share from 0 to 1.
const [delay, wobble, loss] = String(process.env.CONVOY_FAKE_LAG || '0,0,0').split(',').map(Number);
if (delay) {
  const { Link } = require('../../src/link'), { HostLobby } = require('../../src/lobby'), move = Link.prototype.move, lag = HostLobby.prototype._lag;
  Link.prototype.move = function (b) { if (Math.random() < loss) return; const c = Buffer.from(b); setTimeout(() => move.call(this, c), delay + Math.random() ** 3 * wobble); };
  HostLobby.prototype._lag = function () { const send = this.link.send, out = this.host.send; const more = m => m.t === 'lag' ? { ...m, ms: m.ms + delay } : m;
    this.link.send = m => send.call(this.link, more(m)); this.host.send = (p, m) => out.call(this.host, p, more(m)); try { lag.call(this); } finally { delete this.link.send; delete this.host.send; } };
}
