// Photo mode checks: node tests/photo.cjs [screenshot folder]. Needs Playwright with Chromium.
// From the pause menu: every sign, button and on-map mark goes, the town stays paused, the camera may go down to the
// street, the time and weather sliders change the light (not the town's clock or weather), tilt-shift blurs above and
// below the focus band, Save PNG makes a picture at twice the window's size (phones: the share sheet), Hide / a tap
// hide and bring back the panel, and leaving puts the camera, the speed and the UI back.
// Desktop runs the high setting (the full picture pipeline), the phone the low one (tilt-shift without it).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || require('os').tmpdir();
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', hdr: 'application/octet-stream', html: 'text/html', glb: 'model/gltf-binary', woff2: 'font/woff2', json: 'application/json', webmanifest: 'application/manifest+json' };
// test hooks, added to the end of game.js as it is served (same module: it sees the game's own variables).
// marks = how many of the game's own marks were visible when the town was last drawn
const HOOKS = `
;window.FT.pt = { marks: -1, get uNight() { return U.uNight.value; }, get cover() { return U.uCover.value; }, get selRing() { return selRing; }, get speed() { return S.speed; }, get flying() { return !!fly; } };
{ const r0 = renderer.render; renderer.render = function (sc, cm) { if (sc === scene) FT.pt.marks = [overlay, selRing, coinMesh, cursor, ...jamMarks].filter(o => o && o.visible).length; return r0.call(this, sc, cm); }; }`;
// sharpness of a band of the picture: the mean difference between pixels side by side (a blurred band scores low)
const SHARP = `(() => { FT.render(); const c = document.getElementById('view'), w = 320, h = Math.round(320 * c.height / c.width), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'); g.drawImage(c, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data;
  const band = (y0, y1) => { let s = 0, n = 0; for (let y = Math.floor(y0 * h); y < y1 * h; y++) for (let x = 1; x < w; x++) { const i = (y * w + x) * 4, j = i - 4; s += Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]); n++; } return s / n; };
  return { top: band(0, .16), mid: band(.44, .56), bottom: band(.84, 1) }; })()`;
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const errs = [];
  for (const [tag, vp, mobile, q] of [['desktop', { width: 960, height: 600 }, false, 'high'], ['phone', { width: 390, height: 844 }, true, 'low']]) {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile, acceptDownloads: true });
    const p = await ctx.newPage(); p.setDefaultTimeout(240000);
    await p.addInitScript(q => { localStorage.setItem('flowtown.quality', q); localStorage.setItem('flowtown.tut', 'done'); }, q);
    // phones: a share sheet that records what it was given
    if (mobile) await p.addInitScript(() => { navigator.canShare = d => !!(d && d.files && d.files.length); navigator.share = async d => { window.__shared = { name: d.files[0].name, size: d.files[0].size, type: d.files[0].type }; }; });
    p.on('pageerror', e => errs.push(tag + ' PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(tag + ' ' + m.text()); });
    p.on('dialog', d => d.accept());
    await p.route('http://game.test/**', r => {
      const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
      if (!fs.existsSync(fp) || u.pathname.startsWith('/sw.js')) return r.fulfill({ status: 404, body: '' });
      let body = fs.readFileSync(fp); if (f === 'game.js') body = body.toString() + HOOKS;
      r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body });
    });
    const tap = sel => mobile ? p.tap(sel) : p.click(sel);
    const shown = sel => p.$eval(sel, e => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0);
    await p.goto('http://game.test/');
    await p.waitForFunction(() => window.FT && FT.net, null, { timeout: 240000 });
    await p.waitForSelector('#title.show'); await p.waitForTimeout(800);
    await tap('#playBtn'); await p.waitForSelector('#nameTown.show'); await p.fill('#townIn', 'Shutter Creek'); await tap('#nameGo');
    await p.waitForFunction(() => !document.getElementById('title').classList.contains('show'), null, { timeout: 30000 });
    await p.evaluate(() => { FT.setSpeed(0); FT.setHour(9); FT.step(600); FT.setHour(12); for (const el of document.querySelectorAll('.screen.show')) el.classList.remove('show'); FT.setSpeed(2); FT.render(); });
    // something to hide: the traffic view on and a car picked (its ring)
    await p.evaluate(() => { FT.toggleView(); const c = FT.net.cars.find(c => c.pid && !c.hide); if (c) FT.select({ k: 'p', id: c.pid }); FT.render(); });
    await p.waitForTimeout(400);
    check(`${tag}: the game's marks are drawn in play`, (await p.evaluate(() => FT.pt.marks)) > 0, 'marks ' + await p.evaluate(() => FT.pt.marks));
    const t0 = await p.evaluate(() => FT.S.time);

    // into photo mode from the pause menu
    await tap('#menuBtn'); await p.waitForSelector('#menu.show');
    check(`${tag}: Photo mode is in the pause menu`, await shown('#menuPhoto'));
    await tap('#menuPhoto'); await p.waitForTimeout(500);
    check(`${tag}: photo mode on`, await p.evaluate(() => FT.PH.on && document.body.classList.contains('photo')));
    const gone = await p.evaluate(() => ['hud', 'topr', 'bar', 'spdCol', 'card', 'menu', 'toast', 'undoBtn'].filter(id => { const e = document.getElementById(id); return e && getComputedStyle(e).display !== 'none'; }));
    check(`${tag}: every sign and button is hidden`, gone.length === 0, gone.join(', '));
    const pr = await p.evaluate(() => { const r = document.getElementById('photo').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: innerWidth, h: innerHeight }; });
    check(`${tag}: the photo panel is on screen`, pr.r - pr.l > 200 && pr.l >= 0 && pr.t >= 0 && pr.r <= pr.w && pr.b <= pr.h, JSON.stringify(pr));
    check(`${tag}: the town is paused`, (await p.evaluate(() => FT.pt.speed)) === 0);
    await p.evaluate(() => FT.render());
    check(`${tag}: no jam rings, coins, selection ring or traffic view in the picture`, (await p.evaluate(() => FT.pt.marks)) === 0, 'marks ' + await p.evaluate(() => FT.pt.marks));
    await p.screenshot({ path: path.join(OUT, `photo-${tag}-panel.png`) });

    // time of day: night, then noon (the light changes; the town's clock doesn't)
    const slide = (id, v) => p.evaluate(([id, v]) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); FT.render(); }, [id, v]);
    await slide('phTime', 22);
    check(`${tag}: time slider: night`, (await p.evaluate(() => FT.pt.uNight)) > .5, 'night ' + (await p.evaluate(() => FT.pt.uNight)).toFixed(2) + ', label ' + await p.$eval('#phTimeV', e => e.textContent));
    await p.screenshot({ path: path.join(OUT, `photo-${tag}-night.png`) });
    await slide('phTime', 12);
    check(`${tag}: time slider: noon`, (await p.evaluate(() => FT.pt.uNight)) === 0);
    // weather: overcast, then a storm (rain falling, wet roads); not the town's weather
    await slide('phWx', 1);
    check(`${tag}: weather slider: overcast`, (await p.evaluate(() => FT.pt.cover)) > .9 && (await p.evaluate(() => FT.WX.rain)) === 0, await p.$eval('#phWxV', e => e.textContent));
    await slide('phWx', 3);
    const wx = await p.evaluate(() => ({ ...FT.WX }));
    check(`${tag}: weather slider: storm`, wx.rain === 1 && wx.wet === 1 && wx.storm && (await p.$eval('#phWxV', e => e.textContent)) === 'Storm', JSON.stringify(wx));
    await p.screenshot({ path: path.join(OUT, `photo-${tag}-storm.png`) });
    await slide('phWx', 0);

    // tilt-shift: the top and bottom of the picture blur, the middle stays sharp
    const flat = await p.evaluate(SHARP);
    await slide('phTilt', 100); await slide('phFocus', 50);
    const ts = await p.evaluate(SHARP);
    check(`${tag}: tilt-shift blurs the top and bottom`, ts.top < flat.top * .7 && ts.bottom < flat.bottom * .7, JSON.stringify({ flat, ts }, (k, v) => typeof v === 'number' ? +v.toFixed(2) : v));
    check(`${tag}: tilt-shift keeps the focus band sharp`, ts.mid > flat.mid * .75, `${flat.mid.toFixed(2)} -> ${ts.mid.toFixed(2)}`);
    check(`${tag}: tilt-shift label`, (await p.$eval('#phTiltV', e => e.textContent)) === '100%');

    // the free camera: right down at the street, close in
    await p.evaluate(() => { Object.assign(FT.cam, { dist: 8, pitch: .05 }); FT.placeCamera(); FT.render(); });
    const fc = await p.evaluate(() => ({ dist: FT.cam.dist, pitch: FT.cam.pitch, y: FT.camera.position.y }));
    check(`${tag}: free camera goes down to the street`, fc.dist === 8 && fc.y < 3, JSON.stringify(fc));
    await p.screenshot({ path: path.join(OUT, `photo-${tag}-street.png`) });
    await p.evaluate(() => { Object.assign(FT.cam, { dist: 160, pitch: .6 }); FT.placeCamera(); FT.render(); });

    // Save PNG: twice the window's size (desktop downloads it, phones share it)
    let dl = null; if (!mobile) p.once('download', d => { dl = d; });
    await p.evaluate(() => { const e = document.getElementById('phSave'); window.__labels = []; new MutationObserver(() => window.__labels.push(e.textContent)).observe(e, { childList: true, characterData: true, subtree: true }); });
    await tap('#phSave');
    await p.waitForFunction(() => FT.lastPhoto, null, { timeout: 120000 });
    await p.waitForFunction(() => window.__labels.length, null, { timeout: 5000 }).catch(() => {});
    check(`${tag}: the button says Saved`, (await p.evaluate(() => window.__labels[0])) === 'Saved', JSON.stringify(await p.evaluate(() => window.__labels)));
    const lp = await p.evaluate(() => FT.lastPhoto);
    check(`${tag}: the picture is twice the window's size`, lp.w === vp.width * 2 && lp.h === vp.height * 2, `${lp.w}x${lp.h} for ${vp.width}x${vp.height}`);
    check(`${tag}: the picture has something in it`, lp.bytes > 60000, lp.bytes + ' bytes');
    check(`${tag}: the file is named after the town`, /^Shutter-Creek-\d{8}-\d{6}\.png$/.test(lp.name), lp.name);
    if (mobile) {
      const sh = await p.evaluate(() => window.__shared);
      check(`${tag}: phones get the share sheet with the PNG`, sh && sh.type === 'image/png' && sh.name === lp.name, JSON.stringify(sh));
    } else {
      for (let i = 0; i < 50 && !dl; i++) await p.waitForTimeout(100);
      let ok = false, info = 'no download';
      if (dl) { const f = path.join(OUT, 'photo-' + tag + '-saved.png'); await dl.saveAs(f); const buf = fs.readFileSync(f); const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20); ok = buf.slice(1, 4).toString() === 'PNG' && w === vp.width * 2 && h === vp.height * 2; info = `${dl.suggestedFilename()} ${w}x${h}`; }
      check(`${tag}: Save PNG downloads the picture`, ok, info);
    }
    const sz = await p.evaluate(() => [FT.renderer.domElement.width, FT.renderer.domElement.height]);
    check(`${tag}: the screen goes back to its own size`, sz[0] === vp.width && sz[1] === vp.height, sz.join('x'));
    check(`${tag}: still paused after the picture`, (await p.evaluate(() => FT.pt.speed)) === 0);

    // Hide: the panel goes; a tap on the picture (or H) brings it back
    await tap('#phHide'); await p.waitForTimeout(200);
    check(`${tag}: Hide hides the panel`, !(await shown('#photo')));
    await p.screenshot({ path: path.join(OUT, `photo-${tag}-clean.png`) });
    if (mobile) await p.touchscreen.tap(vp.width / 2, vp.height / 3); else await p.mouse.click(vp.width / 2, vp.height / 3);
    await p.waitForTimeout(400);
    check(`${tag}: a tap brings the panel back`, await shown('#photo'));
    check(`${tag}: the tap picked nothing`, !(await p.evaluate(() => document.getElementById('card').classList.contains('show'))));
    if (!mobile) { await p.keyboard.press('KeyH'); await p.waitForTimeout(100); const h1 = await shown('#photo'); await p.keyboard.press('KeyH'); await p.waitForTimeout(100); check(`${tag}: H hides and shows the panel`, !h1 && await shown('#photo')); }

    // leave: Esc on desktop, Exit on phones
    const camIn = await p.evaluate(() => ({ ...FT.PH.cam0 }));
    if (mobile) await tap('#phExit'); else await p.keyboard.press('Escape');
    await p.waitForTimeout(300); await p.waitForFunction(() => !FT.pt.flying, null, { timeout: 60000 }).catch(() => {});
    const after = await p.evaluate(() => ({ on: FT.PH.on, cls: document.body.classList.contains('photo'), hud: getComputedStyle(document.getElementById('hud')).display, bar: getComputedStyle(document.getElementById('bar')).display, speed: FT.pt.speed, tilt: FT.TILT.amt, cam: { ...FT.cam } }));
    check(`${tag}: leaving brings the UI back`, !after.on && !after.cls && after.hud !== 'none' && after.bar !== 'none', JSON.stringify(after));
    check(`${tag}: leaving carries on at the speed from before`, after.speed === 2, 'speed ' + after.speed);
    check(`${tag}: the camera flies back to where it was`, ['x', 'z', 'dist', 'yaw', 'pitch'].every(k => Math.abs(after.cam[k] - camIn[k]) < 1e-3 * Math.max(1, Math.abs(camIn[k]))), JSON.stringify([camIn, after.cam]));
    check(`${tag}: tilt-shift is off in play`, after.tilt === 0);
    await p.evaluate(() => { FT.setSpeed(0); FT.render(); });
    const real = await p.evaluate(() => ({ wx: { ...FT.WX }, want: FT.weatherAt(FT.S.time) }));
    check(`${tag}: the town's own weather is back`, Math.abs(real.wx.rain - real.want.rain) < 1e-6 && real.wx.storm === real.want.storm, JSON.stringify(real));
    const t1 = await p.evaluate(() => FT.S.time);
    check(`${tag}: photo mode didn't move the town's clock`, t1 - t0 < 120, `${t0.toFixed(0)} -> ${t1.toFixed(0)}`);
    check(`${tag}: the marks are drawn again`, (await p.evaluate(() => FT.pt.marks)) > 0);
    await ctx.close();
  }
  check('no page errors', errs.length === 0, errs.slice(0, 4).join(' | '));
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'all passed', '->', OUT);
  process.exit(fails ? 1 : 0);
})();
