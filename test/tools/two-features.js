// Keeps two joined games open and runs each script put in <folder>/do.js, for trying doors, hitches, walking and menus.
const fs = require('fs'), path = require('path');
require('./two-games')(async ctx => {
  const f = path.join(ctx.out, 'do.js'); console.log('READY');
  for (;;) {
    await ctx.wait(300); if (!fs.existsSync(f)) continue;
    const code = fs.readFileSync(f, 'utf8'); fs.rmSync(f); if (/^quit/.test(code)) return;
    let r; try { r = await new (Object.getPrototypeOf(async () => {}).constructor)('c', 'require', 'with(c){' + code + '}')(ctx, require); } catch (e) { r = 'FAILED ' + e.message; }
    fs.writeFileSync(path.join(ctx.out, 'done.txt'), typeof r === 'string' ? r : JSON.stringify(r, null, 1) ?? '');
  }
});
