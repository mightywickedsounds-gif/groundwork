// Renders tools/package/icon.svg into the PNG icons: icons/ (web app + favicon) and tools/package/build/ (desktop app).
// node tools/package/icons.cjs   (needs Playwright with Chromium)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const HERE = __dirname, ROOT = path.resolve(HERE, '../..');
const svg = fs.readFileSync(path.join(HERE, 'icon.svg'), 'utf8');
(async () => {
const b = await chromium.launch(), p = await b.newPage();
async function shot(file, size, round) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>html,body{margin:0;background:transparent}div{width:${size}px;height:${size}px;overflow:hidden;border-radius:${round ? size * .19 : 0}px}svg{display:block;width:100%;height:100%}</style><div>${svg}</div>`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await p.screenshot({ path: file, omitBackground: true });
}
await shot(path.join(ROOT, 'icons/icon-192.png'), 192, true);
await shot(path.join(ROOT, 'icons/icon-512.png'), 512, true);
await shot(path.join(ROOT, 'icons/maskable-512.png'), 512, false);
await shot(path.join(ROOT, 'icons/apple-180.png'), 180, false);
await shot(path.join(HERE, 'build/icon.png'), 1024, true);
await b.close();
console.log("icons written");
})();
