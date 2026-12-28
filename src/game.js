// Finds BeamNG on this PC, reads maps and mods, and starts the game.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const yauzl = require('yauzl');

const LOCAL = process.env.LOCALAPPDATA;
const first = (...p) => p.find(x => x && fs.existsSync(x)) || null;
const read = f => { try { return fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''); } catch { return ''; } };
const run = (cmd, args) => new Promise(r => execFile(cmd, args, { windowsHide: true }, (_e, out) => r(out || '')));

const NAMES = {
  automation_test_track: 'Automation Test Track', cliff: 'Cliff', derby: 'Derby Arenas', driver_training: 'ETK Driver Experience',
  east_coast_usa: 'East Coast, USA', gridmap_v2: 'Grid Map', hirochi_raceway: 'Hirochi Raceway', industrial: 'Industrial Site',
  italy: 'Italy', johnson_valley: 'Johnson Valley', jungle_rock_island: 'Jungle Rock Island', small_island: 'Small Island, USA',
  smallgrid: 'Grid, Small, Pure', utah: 'Utah, USA', west_coast_usa: 'West Coast, USA', snowy_mountain: 'Snowy Mountain',
};
const HIDDEN = new Set(['autotest', 'template', 'showroom_v2', 'showroom_v2_lighting_simple', 'garage_v2', 'glow_city']);
const pretty = s => s.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase());

function locate() {
  const root = path.join(LOCAL, 'BeamNG', 'BeamNG.drive');
  const ini = read(root + '.ini');
  const val = k => (new RegExp(`^\\s*${k}\\s*=\\s*(.+?)\\s*$`, 'mi').exec(ini) || [])[1];
  const steam = ['C:\\Program Files (x86)\\Steam'];
  for (const m of read(path.join(steam[0], 'steamapps', 'libraryfolders.vdf')).matchAll(/"path"\s+"([^"]+)"/g)) steam.push(m[1].replace(/\\\\/g, '\\'));
  const install = [val('installPath'), ...steam.map(s => path.join(s, 'steamapps', 'common', 'BeamNG.drive'))]
    .find(p => p && fs.existsSync(path.join(p, 'content', 'levels'))) || null;
  const custom = val('userFolder') || val('userPath');
  return {
    install,
    user: first(custom && path.join(custom, 'current'), path.join(root, 'current')),
  };
}

function zipOpen(file) {
  return new Promise((res, rej) => yauzl.open(file, { lazyEntries: true, autoClose: false }, (e, z) => e ? rej(e) : res(z)));
}
async function zipEntries(z) {
  const all = [];
  await new Promise((res, rej) => {
    z.on('entry', e => { all.push(e); z.readEntry(); });
    z.on('end', res); z.on('error', rej); z.readEntry();
  });
  return all;
}
const zipRead = (z, e) => new Promise((res, rej) => z.openReadStream(e, (err, s) => {
  if (err) return rej(err);
  const b = []; s.on('data', d => b.push(d)); s.on('end', () => res(Buffer.concat(b))); s.on('error', rej);
}));

// Looks inside a map or mod zip once and remembers the answer.
async function inspect(file, cache) {
  const st = fs.statSync(file);
  const id = crypto.createHash('sha1').update(`2|${file}|${st.size}|${st.mtimeMs}`).digest('hex');
  const memo = path.join(cache, id + '.json');
  try { return JSON.parse(fs.readFileSync(memo, 'utf8')); } catch {}
  const out = { levels: [], vehicles: false };
  const z = await zipOpen(file);
  try {
    const list = await zipEntries(z);
    out.vehicles = list.some(e => /^vehicles\/(?!common\/)[^/]+\/.+/i.test(e.fileName));
    for (const e of list) {
      const m = /^levels\/([^/]+)\/info\.json$/i.exec(e.fileName);
      if (!m) continue;
      let info = {};
      try { info = JSON.parse((await zipRead(z, e)).toString('utf8').replace(/^\uFEFF/, '').replace(/,(\s*[}\]])/g, '$1')); } catch {}
      const base = `levels/${m[1]}/`.toLowerCase();
      const wanted = [].concat(info.previews || []).filter(s => typeof s === 'string').map(p => base + p.toLowerCase());
      const pic = wanted.map(p => list.find(x => x.fileName.toLowerCase() === p)).find(Boolean) ||
        list.find(x => x.fileName.toLowerCase().startsWith(base) && /preview[^/]*\.(jpe?g|png)$/i.test(x.fileName));
      let image = null;
      if (pic && pic.uncompressedSize < 12e6) {
        image = path.join(cache, `${id}-${out.levels.length}${path.extname(pic.fileName).toLowerCase()}`);
        fs.writeFileSync(image, await zipRead(z, pic));
      }
      const title = typeof info.title === 'string' && !/^levels\./.test(info.title) ? info.title.slice(0, 60) : null;
      out.levels.push({ id: m[1], title: NAMES[m[1].toLowerCase()] || title || pretty(m[1]), image });
    }
  } finally { z.close(); }
  fs.writeFileSync(memo, JSON.stringify(out));
  return out;
}

async function library(cache) {
  fs.mkdirSync(cache, { recursive: true });
  const { install, user } = locate();
  const maps = [], mods = [];
  const zips = d => { try { return fs.readdirSync(d).filter(f => /\.zip$/i.test(f)).map(f => path.join(d, f)); } catch { return []; } };
  if (install) for (const f of zips(path.join(install, 'content', 'levels'))) {
    if (HIDDEN.has(path.basename(f, '.zip').toLowerCase())) continue;
    try { for (const l of (await inspect(f, cache)).levels) maps.push({ ...l, path: `/levels/${l.id}/info.json`, mod: null }); } catch {}
  }
  if (user) for (const f of [...zips(path.join(user, 'mods')), ...zips(path.join(user, 'mods', 'repo'))]) {
    try {
      const i = await inspect(f, cache);
      const kind = i.levels.length ? 'Map' : i.vehicles ? 'Vehicle' : 'Other';
      if (/^convoy_/i.test(path.basename(f))) continue; // borrowed from a lobby
      mods.push({ file: f, id: path.basename(f).replace(/\.zip$/i, '').toLowerCase(), name: pretty(path.basename(f, path.extname(f))), kind, size: fs.statSync(f).size });
      for (const l of i.levels) maps.push({ ...l, path: `/levels/${l.id}/info.json`, mod: f });
    } catch {}
  }
  maps.sort((a, b) => !!a.mod - !!b.mod || a.title.localeCompare(b.title));
  return { maps, mods };
}

// Puts Convoy's own mod in the game and makes sure it, and the lobby's mods, are switched on.
// The mod carries a copy of this app's window, which the game shows as its Convoy screen.
const walk = (d, at = '') => fs.readdirSync(path.join(d, at), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(d, path.join(at, e.name)) : [path.join(at, e.name)]);
function installMod(source, token, port, running, wanted = [], ui = path.join(__dirname, '..', 'ui')) {
  const { user } = locate();
  if (!user) return;
  const to = path.join(user, 'mods', 'unpacked', 'convoy'), want = new Set();
  const put = (rel, data) => {
    const f = path.join(to, rel);
    want.add(path.resolve(f).toLowerCase());
    try { if (fs.readFileSync(f).equals(data)) return; } catch {}
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, data);
  };
  // The game keeps a built copy of each shader under its file name and does not notice when the file changes, which leaves
  // the screen black. So the name carries a stamp of what is inside.
  const files = walk(source), hash = require('crypto').createHash('md5');
  for (const rel of files) if (/\.hlsl$/.test(rel)) hash.update(fs.readFileSync(path.join(source, rel)));
  const stamp = hash.digest('hex').slice(0, 8);
  for (const rel of files) {
    const data = fs.readFileSync(path.join(source, rel));
    put(rel.replace(/\.cs\.hlsl$/, '-' + stamp + '.cs.hlsl'), /\.(png|jpg|ogg)$/.test(rel) ? data : Buffer.from(data.toString('utf8').replace('@TOKEN@', token).replace('@PORT@', port).replaceAll('@SHADERS@', stamp)));
  }
  for (const rel of walk(ui)) put(path.join('ui/convoy/app', rel), fs.readFileSync(path.join(ui, rel)));
  if (running) return;
  // Anything left from an older version goes, except the map pictures.
  for (const rel of walk(to)) if (!want.has(path.resolve(to, rel).toLowerCase()) && !/^ui[\\/]convoy[\\/]maps[\\/]/.test(rel)) fs.rmSync(path.join(to, rel), { force: true });
  const dbFile = path.join(user, 'mods', 'db.json');
  try {
    const db = JSON.parse(read(dbFile));
    let changed = false;
    for (const id of ['convoy', ...wanted]) if (db.mods?.[id]?.active === false) { db.mods[id].active = true; changed = true; }
    if (!changed) return;
    fs.writeFileSync(dbFile + '.convoy', JSON.stringify(db, null, 2));
    fs.renameSync(dbFile + '.convoy', dbFile);
  } catch {}
}

// Small pictures of the maps, for the lists here and for the screen inside the game.
async function pictures(maps, cache, shrink, share) {
  const { user } = locate(), dir = share && user && path.join(user, 'mods', 'unpacked', 'convoy', 'ui', 'convoy', 'maps');
  for (const m of maps) {
    if (!m.image) continue;
    const small = path.join(cache, path.basename(m.image).replace(/\.\w+$/, '') + '-small.jpg');
    try {
      if (!fs.existsSync(small)) { fs.writeFileSync(small, shrink(m.image, 520)); await new Promise(r => setTimeout(r)); }
      m.thumb = small;
      if (!dir) continue;
      const pic = path.basename(small), big = pic.replace('-small', '');
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.existsSync(path.join(dir, pic))) fs.copyFileSync(small, path.join(dir, pic));
      if (!fs.existsSync(path.join(dir, big))) fs.writeFileSync(path.join(dir, big), shrink(m.image, 1400));
    } catch {}
  }
}

// Gets the lobby's mods from the host, skipping any already installed here.
// Returns the names the game knows them by.
async function fetchMods(list, port, mine, progress, stopped) {
  const { user } = locate();
  if (!user) throw new Error('BeamNG.drive was not found on this PC.');
  const total = list.reduce((a, m) => a + m.size, 0), ids = [];
  let done = 0;
  for (const m of list) {
    const base = path.basename(m.file).replace(/[^\w .()+-]/g, '_');
    if (!/^[^.].*\.zip$/i.test(base)) throw new Error('The host sent a mod with a bad file name.');
    const own = mine.find(x => path.basename(x.file).toLowerCase() === m.file.toLowerCase() && x.size === m.size);
    if (own) { ids.push(own.id); done += m.size; continue; }
    const name = 'convoy_' + base, to = path.join(user, 'mods', name);
    ids.push(name.slice(0, -4).toLowerCase());
    if (fs.existsSync(to) && fs.statSync(to).size === m.size) { done += m.size; continue; }
    const part = to + '.part', out = fs.createWriteStream(part);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/${m.n}`);
      if (!r.ok) throw new Error('The host could not send ' + m.name);
      let size = 0;
      for await (const chunk of r.body) {
        if (stopped()) throw new Error('stopped');
        size += chunk.length; done += chunk.length;
        if (size > m.size) throw new Error('The host sent the wrong file for ' + m.name);
        if (!out.write(chunk)) await new Promise(r => out.once('drain', r));
        progress(done / total);
      }
      await new Promise((res, rej) => out.end(e => e ? rej(e) : res()));
      if (size !== m.size) throw new Error('The download of ' + m.name + ' was cut off.');
      fs.renameSync(part, to);
    } catch (e) { out.destroy(); fs.rmSync(part, { force: true }); throw e; }
  }
  return ids;
}
// A mod from an earlier lobby that is still here.
function kept(m) {
  try { return fs.statSync(path.join(locate().user, 'mods', 'convoy_' + path.basename(m.file).replace(/[^\w .()+-]/g, '_'))).size === m.size; } catch { return false; }
}
// Removes mods borrowed from lobbies. Only when the game is closed, since it keeps them open.
function clearBorrowed() {
  const { user } = locate();
  try {
    for (const f of fs.readdirSync(path.join(user, 'mods')))
      if (/^convoy_.*\.(zip|part)$/i.test(f)) fs.rmSync(path.join(user, 'mods', f), { force: true });
  } catch {}
}

const running = async () => (await run('tasklist', ['/FO', 'CSV', '/NH'])).toLowerCase().includes('"beamng.drive.x64.exe"');

// Starts the game directly, which skips BeamNG's own start window.
function launch() {
  const { install } = locate();
  const exe = install && path.join(install, 'Bin64', 'BeamNG.drive.x64.exe');
  if (!exe || !fs.existsSync(exe)) throw new Error('BeamNG.drive was not found on this PC.');
  const p = spawn(exe, [], { cwd: install, detached: true, stdio: 'ignore' });
  p.on('error', () => {});
  p.unref();
}
module.exports = { locate, library, installMod, pictures, fetchMods, kept, clearBorrowed, running, launch };
