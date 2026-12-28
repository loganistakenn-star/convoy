// electron test/tools/icon.js : draws ui/icon.png
const { app, BrowserWindow } = require('electron');
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('about:blank');
  const url = await w.webContents.executeJavaScript(`(()=>{const c=document.createElement('canvas');c.width=c.height=512;const x=c.getContext('2d');x.scale(.5,.5);
    x.fillStyle='#0f0f0f';x.beginPath();x.roundRect(32,32,960,960,200);x.fill();x.save();x.clip();
    const poly=(p,f)=>{x.fillStyle=f;x.beginPath();p.forEach(([a,b],i)=>i?x.lineTo(a,b):x.moveTo(a,b));x.fill()};
    poly([[250,1000],[774,1000],[600,130],[424,130]],'#464e54');
    const w=y=>12+36*(y-130)/770;for(const [t,b] of [[740,920],[500,650],[330,430],[200,262]])poly([[512-w(t),t],[512+w(t),t],[512+w(b),b],[512-w(b),b]],'#ff6600');
    x.restore();return c.toDataURL()})()`);
  require('fs').writeFileSync(require('path').join(__dirname, '../../ui/icon.png'), Buffer.from(url.split(',')[1], 'base64'));
  app.quit();
});
