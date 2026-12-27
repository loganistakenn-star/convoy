// Keeps Convoy up to date from its GitHub releases. Never restarts during a lobby.
const { app } = require('electron');
const log = require('./log');
module.exports = function updates(changed) {
  const u = { ready: '', install() {} };
  if (!app.isPackaged || process.env.CONVOY_NO_GAME) return u;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.logger = null;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-downloaded', i => { u.ready = i.version; log('update downloaded'); changed(); });
    autoUpdater.on('error', () => {}); // offline is fine, it tries again later
    u.install = () => u.ready && autoUpdater.quitAndInstall(true, true);
    const look = () => autoUpdater.checkForUpdates().catch(() => {});
    look();
    setInterval(look, 3 * 3600e3);
  } catch {}
  return u;
};
