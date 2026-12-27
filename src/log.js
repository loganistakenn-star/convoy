// A short diary of what happened, for the problem report. No addresses, codes or names go in it.
const lines = [];
const log = t => { lines.push(new Date().toISOString().slice(11, 19) + ' ' + t); if (lines.length > 400) lines.shift(); };
log.lines = lines;
module.exports = log;
