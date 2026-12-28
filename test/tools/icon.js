// electron test/tools/icon.js : draws ui/icon.png from ui/mark.svg.
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), ui = f => path.join(__dirname, '../../ui', f);
app.whenReady().then(async () => {
  const svg = fs.readFileSync(ui('mark.svg'), 'utf8').replace('<svg ', '<svg width="512" height="512" ');
  const w = new BrowserWindow({ show: false });
  await w.loadURL('about:blank');
  const url = await w.webContents.executeJavaScript(`new Promise(done => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 512;
    c.getContext('2d').drawImage(i, 0, 0); done(c.toDataURL()); }; i.src = 'data:image/svg+xml,' + ${JSON.stringify(encodeURIComponent(svg))}; })`);
  fs.writeFileSync(ui('icon.png'), Buffer.from(url.split(',')[1], 'base64'));
  app.quit();
});
