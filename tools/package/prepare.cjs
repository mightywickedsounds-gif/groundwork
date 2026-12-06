// Copies the game (the same files the website serves) into tools/package/game/, which the desktop app is built from.
// Run by `npm start` and the `npm run dist:*` builds; you never need to edit tools/package/game/ by hand.
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..'), OUT = path.join(__dirname, 'game');
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT);
const files = ['index.html', 'manifest.webmanifest', ...fs.readdirSync(ROOT).filter(f => f.endsWith('.js') && f !== 'sw.js')];
for (const f of files) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
for (const d of ['lib', 'assets', 'icons']) fs.cpSync(path.join(ROOT, d), path.join(OUT, d), { recursive: true });
const v = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8').match(/game\.js\?v=(\d+)/)[1];
console.log('game v' + v + ' copied to tools/package/game (' + files.length + ' files + lib, assets, icons)');
