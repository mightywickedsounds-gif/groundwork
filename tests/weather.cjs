// Weather you can see: node tests/weather.cjs [screenshot folder]. Needs Playwright with Chromium.
// The ground gets wet in the rain and puddles gather, then it dries off in patches (puddles last longest); the lights
// shine back off the wet road; cars throw up spray on a wet road; the wipers sweep in the rain (parked when it's dry);
// lightning lights the whole town for single frames in a storm (a gentle glow with reduced motion); the morning fog lies
// in the low ground on some mornings and is gone by 9. Pictures of each go to the folder. No errors on the page.
// Desktop runs the high setting (the full picture pipeline), the phone the low one.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.argv[2] || null;
let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', hdr: 'application/octet-stream', html: 'text/html', glb: 'model/gltf-binary', woff2: 'font/woff2', json: 'application/json', webmanifest: 'application/manifest+json' };
// test hooks, added to the end of game.js as it is served (same module: it sees the game's own variables).
// wt.force(t) = the weather at game time t, put over the game's own (rain, wet, gloom, storm)
const HOOKS = `
;{ const w0 = weatherAt; weatherAt = t => { const f = window.FT.wt.force; return f ? { ...w0(t), ...f(t) } : w0(t); };
  window.FT.wt = { force: null, DAY, get U() { return U; }, get weatherAt() { return weatherAt; }, get wipeT() { return wipeT; }, set wipeT(v) { wipeT = v; }, wiperAngle, tickSpray, get drawFrame() { return drawFrame; },
    follow(pid, dist, pitch) { select({ k: 'p', id: pid }); setFollow(pid); fly = null; cam.dist = dist; cam.pitch = pitch; placeCamera(); },
    frames(n, dt) { for (let i = 0; i < n; i++) { simStep(dt); selTick(dt); drawCars(); tickSpray(dt); } },
    look: LOOK, get spray() { return spray; },
    // the street light with the most others round it (the best-lit stretch of town), and how many street lights are in view
    lampSpot() { const H = lampsG && lampsG.userData.heads; if (!H || !H.length) return null; let best = H[0], bk = -1;
      for (const a of H) { let k = 0; for (const b of H) if ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 < 3600) k++; if (k > bk) { bk = k; best = a; } } return { x: best[0], z: best[1], n: bk }; },
    lampsInView() { const H = (lampsG && lampsG.userData.heads) || [], R = Math.min(650, cam.dist * 2 + 80); let k = 0;
      for (const q of H) { const dx = q[0] - cam.x, dz = q[1] - cam.z; if (dx * dx + dz * dz <= R * R && inView(q[0], 3, q[1], 9)) k++; } return k; },
    wipers() { const out = []; for (const [k, m] of Object.entries(fleet)) { const a = m.geometry.attributes.aWheel; if (a) for (let i = 0; i < m.count; i++) out.push([k, a.getZ(i)]); } return out; },
    shot() { FT.render(); return document.getElementById('view').toDataURL('image/png'); },
    lum() { FT.render(); const c = document.getElementById('view'), w = 160, h = Math.round(160 * c.height / c.width), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const g = cv.getContext('2d'); g.drawImage(c, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] * .2126 + d[i + 1] * .7152 + d[i + 2] * .0722; return s / (d.length / 4); } }; }`;
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const errs = [];
  for (const [tag, vp, mobile, q] of [['desktop', { width: 960, height: 600 }, false, 'high'], ['phone', { width: 390, height: 844 }, true, 'low']].filter(r => !process.env.ONLY || r[0] === process.env.ONLY)) {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
    const p = await ctx.newPage(); p.setDefaultTimeout(240000);
    await p.addInitScript(q => { localStorage.setItem('flowtown.quality', q); localStorage.setItem('flowtown.tut', 'done'); localStorage.setItem('flowtown.night', '1'); }, q);
    p.on('pageerror', e => errs.push(tag + ' PAGEERR ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(tag + ' ' + m.text()); });
    p.on('dialog', d => d.accept());
    await p.route('http://game.test/**', r => {
      const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
      if (!fs.existsSync(fp) || u.pathname.startsWith('/sw.js')) return r.fulfill({ status: 404, body: '' });
      let body = fs.readFileSync(fp); if (f === 'game.js') body = body.toString() + HOOKS;
      r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body });
    });
    const tap = sel => mobile ? p.tap(sel) : p.click(sel);
    const save = async (name, url) => { if (!OUT) return; fs.writeFileSync(path.join(OUT, `weather-${tag}-${name}.png`), Buffer.from(url.split(',')[1], 'base64')); };
    await p.goto('http://game.test/');
    await p.waitForFunction(() => window.FT && FT.net, null, { timeout: 240000 });
    await p.waitForSelector('#title.show'); await p.waitForTimeout(800);
    await tap('#playBtn'); await p.waitForSelector('#nameTown.show'); await p.fill('#townIn', 'Wet Creek'); await tap('#nameGo');
    await p.waitForFunction(() => !document.getElementById('title').classList.contains('show'), null, { timeout: 30000 });
    await p.waitForFunction(() => FT.glb, null, { timeout: 120000 });
    // a dry day to start: traffic out on the roads by noon
    await p.evaluate(() => { FT.wt.force = () => ({ rain: 0, wet: 0, gloom: 0, storm: false }); FT.setSpeed(0); FT.setHour(9); FT.step(600); FT.setHour(12); for (const el of document.querySelectorAll('.screen.show')) el.classList.remove('show'); FT.render(); });
    // the busiest stretch of road near the middle of town: look down it from behind the traffic, low
    const spot = await p.evaluate(() => {
      const n = new Map(); for (const c of FT.net.cars) if (c.lane && c.lane.edge && !c.lane.edge.lv && Math.hypot(c.x, c.z) < 500) n.set(c.lane.edge, (n.get(c.lane.edge) || 0) + 1);
      let e = null, k = 0; for (const [ed, m] of n) if (m > k && ed.len > 50) { e = ed; k = m; }
      if (!e) e = [...FT.net.edges.values()].find(ed => ed.len > 80 && !ed.lv);
      const P = e.pts, i = Math.floor(P.length / 2), a = P[Math.max(0, i - 1)], m = P[i], L = Math.hypot(m[0] - a[0], m[1] - a[1]) || 1;
      return { x: m[0], z: m[1], hx: (m[0] - a[0]) / L, hz: (m[1] - a[1]) / L, cars: k };
    });
    const view = (dist, pitch, back = 0) => p.evaluate(([s, dist, pitch, back]) => FT.look(s.x - s.hx * back, s.z - s.hz * back, dist, Math.atan2(-s.hx, -s.hz), pitch), [spot, dist, pitch, back]);
    await view(mobile ? 70 : 55, .32);

    // ---- the water on the ground: wet in the rain, puddles gather, then it dries in patches (puddles last longest) ----
    const T0 = await p.evaluate(() => FT.S.time);
    const water = await p.evaluate(T0 => {
      const D = FT.wt.DAY, at = h => FT.water.at(T0 + h / 24 * D, FT.wt.weatherAt);
      FT.wt.force = t => t < T0 ? { rain: .8, wet: 1, gloom: .95, storm: false } : { rain: 0, wet: Math.max(0, 1 - (t - T0) / D * 24 / 5), gloom: 0, storm: false };
      const W = FT.water, r = {}; for (const h of [-6, -.5, 0, 1, 3, 6, 10, 16]) { FT.water.q = NaN; const w = at(h); r[h] = [+w.film.toFixed(2), +w.pud.toFixed(2)]; }
      return r;
    }, T0);
    check(`${tag}: the road is soaked after hours of rain`, water[0][0] > .9 && water[0][1] > .6, JSON.stringify(water));
    check(`${tag}: it dries off after the rain, puddles last longer than the wet`, water[3][0] < water[0][0] && water[3][1] > water[3][0] - .05 && water[6][0] < .5, JSON.stringify({ 3: water[3], 6: water[6] }));
    check(`${tag}: dry again by the next day`, water[16][0] === 0 && water[16][1] === 0);

    // pictures: dry, raining (wet, puddles, spray), drying, night in the rain (the lights in the road)
    await p.evaluate(() => { FT.wt.force = () => ({ rain: 0, wet: 0, gloom: 0, storm: false }); FT.water.q = NaN; });
    await save('1-dry', await p.evaluate(() => FT.wt.shot()));
    check(`${tag}: dry: no water on the road`, await p.evaluate(() => FT.WX.film === 0 && FT.WX.pud === 0 && FT.wt.U.uWet.value === 0));
    await p.evaluate(() => { FT.wt.force = () => ({ rain: .75, wet: 1, gloom: .95, storm: false }); FT.water.q = NaN; FT.render(); });
    const wet = await p.evaluate(() => ({ film: FT.WX.film, pud: FT.WX.pud, uWet: FT.wt.U.uWet.value, uPud: FT.wt.U.uPud.value }));
    check(`${tag}: raining: the road is wet with puddles`, wet.uWet > .9 && wet.uPud > .6, JSON.stringify(wet));
    // spray: run the cars for a while in the rain (frames by hand: the town's clock at 1x)
    const sp = await p.evaluate(() => { FT.setSpeed(1); for (let f = 0; f < 40; f++) { FT.step(.1); FT.render(); FT.wt.tickSpray(.1); } FT.setSpeed(0); return { live: FT.spray.live, fast: FT.net.cars.filter(c => c.v > 5).length }; });
    console.log(`(${tag}: spray over the main road: ${JSON.stringify(sp)})`);
    await save('2-rain', await p.evaluate(() => FT.wt.shot()));
    // the wipers: sweeping in the rain on the cars close by, parked when it's dry
    const wp = await p.evaluate(() => { FT.wt.wipeT = 3.3; FT.render(); const w = FT.wt.wipers(), a = []; for (let t = 0; t < 6; t += .05) { FT.wt.wipeT = t; for (const c of FT.net.cars.slice(0, 40)) a.push(FT.wt.wiperAngle(c)); }
      return { n: w.length, on: w.filter(x => x[1] > 0).length, max: Math.max(...a), rest: a.filter(v => v === 0).length / a.length }; });
    check(`${tag}: wipers sweep in the rain (up the glass and back)`, wp.on > 0 && wp.max > 1.5 && wp.max <= 1.63 && wp.rest < .5, JSON.stringify(wp));
    // drying out: an hour, three, six after the rain
    for (const h of [1, 3, 6]) {
      await p.evaluate(([T0, h]) => { const D = FT.wt.DAY; FT.wt.force = t => t < T0 ? { rain: .8, wet: 1, gloom: .95, storm: false } : { rain: 0, wet: Math.max(0, 1 - (t - T0) / D * 24 / 5), gloom: Math.max(0, .95 - (t - T0) / D * 24 / 3), storm: false }; FT.S.time = T0 + h / 24 * D; FT.water.q = NaN; }, [T0, h]);
      await save(`3-drying-${h}h`, await p.evaluate(() => FT.wt.shot()));
    }
    const dryW = await p.evaluate(() => { FT.render(); return FT.wt.wipers().filter(x => x[1] !== 0).length; });
    check(`${tag}: wipers parked once the rain stops`, dryW === 0, dryW + ' sweeping');
    // the chase camera in the rain: a car at speed throws up spray; its wipers (the back one on a hatchback or SUV) sweep
    for (const want of ['hatch', 'suv', 'car']) {
      const pid = await p.evaluate(([T0, want]) => {
        FT.wt.force = () => ({ rain: .75, wet: 1, gloom: .95, storm: false }); FT.S.time = T0; FT.water.q = NaN; FT.setSpeed(1);
        for (let k = 0; k < 40; k++) { const c = FT.net.cars.find(c => c.pid && !c.hide && c.v > 11 && FT.wt.look(c) === want && c.lane && c.lane.edge && c.lane.edge.len - c.s > 120); if (c) return c.pid; FT.step(1); }
        return null;
      }, [T0, want]);
      if (!pid) { console.log(`(no ${want} at speed to follow)`); continue; }
      const r = await p.evaluate(pid => {
        FT.wt.follow(pid, 30, .5); FT.wt.frames(30, .1);
        const c = FT.net.cars.find(c => c.pid === pid); if (!c) return null;
        for (let t = 0; t < 30; t += .05) { FT.wt.wipeT = t; if (FT.wt.wiperAngle(c) > .75 && FT.wt.wiperAngle(c) < 1.1) break; }
        return { v: c.v, live: FT.wt.spray.live, ang: FT.wt.wiperAngle(c) };
      }, pid);
      if (!r) continue;
      if (want === 'hatch') check(`${tag}: a car at speed on the wet road throws up spray`, r.live > 15, JSON.stringify(r));
      await save(`7-follow-${want}`, await p.evaluate(() => FT.wt.shot()));
      // close up: from behind and above, then from in front
      for (const [nm, b, up] of [['close-back', -7, 4.2], ['close-front', 7.5, 3.4]]) await save(`7-follow-${want}-${nm}`, await p.evaluate(([pid, b, up]) => {
        const c = FT.net.cars.find(c => c.pid === pid); FT.closeCam(c.x + c.hx * b - c.hz * 1.2, (c.y || 0) + up, c.z + c.hz * b + c.hx * 1.2, c.x, (c.y || 0) + 1.1, c.z); FT.render(); const u = FT.wt.shot(); FT.closeCam(); return u; }, [pid, b, up]));
      await p.evaluate(() => { FT.select(null); FT.setSpeed(0); });
    }
    // night in the rain: the lights shine back off the wet road (looking at the best-lit stretch of town: every street
    // light in view leaves its reflection, and the cars' lights add theirs)
    await view(mobile ? 70 : 55, .32);
    await p.evaluate(T0 => { FT.wt.force = () => ({ rain: .7, wet: 1, gloom: .95, storm: false }); FT.S.time = T0; FT.setHour(21.5); FT.water.q = NaN; FT.step(30); FT.render(); }, T0);
    const ls = await p.evaluate(() => FT.wt.lampSpot());
    if (ls) await p.evaluate(([s, d]) => FT.look(s.x, s.z, d, .7, .42), [ls, mobile ? 85 : 70]);
    const [gl, lamps] = await p.evaluate(() => { FT.render(); FT.render(); return [FT.glints.count, FT.wt.lampsInView()]; });
    check(`${tag}: lights shine back off the wet road at night`, lamps >= 3 && gl >= lamps, `${gl} reflections, ${lamps} street lights in view`);
    await save('4-night-rain', await p.evaluate(() => FT.wt.shot()));
    const dryNight = await p.evaluate(() => { FT.wt.force = () => ({ rain: 0, wet: 0, gloom: 0, storm: false }); FT.water.q = NaN; FT.render(); return FT.glints.count; });
    check(`${tag}: no reflections on a dry road`, dryNight === 0, dryNight + ' reflections');

    // ---- lightning: single frames of light in a storm, the whole town lit ----
    await p.evaluate(T0 => { FT.S.time = T0; FT.setHour(16); FT.wt.force = () => ({ rain: .95, wet: 1, gloom: .95, storm: true }); FT.water.q = NaN; FT.lightning.next = 0; }, T0);
    const fl = await p.evaluate(() => {
      const L = FT.lightning, seq = []; L.next = 99; L.seq = []; L.i = 0; FT.wt.lum(); const before = FT.wt.lum(); L.next = 0; let lit = null, url = null;
      for (let f = 0; f < 30; f++) { const lum = FT.wt.lum(); seq.push(+FT.WX.flash.toFixed(2)); if (FT.WX.flash > .3 && lit === null) { lit = lum; url = document.getElementById('view').toDataURL('image/png'); } if (L.strikes && L.i >= L.seq.length && f > 10) break; }
      return { seq, lit, url, before, strikes: L.strikes };
    });
    const runs = []; { let r = 0; for (const v of fl.seq) { if (v > 0) r++; else if (r) { runs.push(r); r = 0; } } if (r) runs.push(r); }
    check(`${tag}: a storm has lightning`, fl.strikes > 0 && runs.length > 0, 'strikes ' + fl.strikes + ', flashes ' + runs.length);
    check(`${tag}: each flash lasts a single frame, three at most`, runs.length > 0 && runs.length <= 3 && runs.every(r => r === 1), JSON.stringify(fl.seq));
    check(`${tag}: the flash lights up the whole picture`, fl.lit > fl.before * 1.25, `lum ${fl.before && fl.before.toFixed(1)} -> ${fl.lit && fl.lit.toFixed(1)}`);
    if (fl.url) await save('5-lightning', fl.url);
    await save('5-storm', await p.evaluate(() => { FT.lightning.k = 0; FT.lightning.seq = []; FT.lightning.next = 99; return FT.wt.shot(); }));

    // ---- the morning fog: a fog morning, thickest at dawn, gone by 9 ----
    const fogDay = await p.evaluate(() => {
      FT.wt.force = () => ({ rain: 0, wet: 0, gloom: 0, storm: false }); FT.water.q = NaN;
      const D = FT.wt.DAY, d0 = Math.floor(FT.S.time / D) + 1;
      for (let d = d0; d < d0 + 60; d++) { FT.S.time = d * D + 6.5 / 24 * D; FT.render(); if (FT.FOG.k > .4) return d; }
      return -1;
    });
    check(`${tag}: some mornings are foggy`, fogDay >= 0, 'day ' + fogDay);
    if (fogDay >= 0) {
      await view(mobile ? 260 : 220, .2);
      const ks = {};
      for (const h of [5, 6.5, 7.5, 8.3, 8.8, 9, 10]) {
        ks[h] = await p.evaluate(([d, h]) => { FT.S.time = d * FT.wt.DAY + h / 24 * FT.wt.DAY; FT.render(); return +FT.FOG.k.toFixed(3); }, [fogDay, h]);
        if ([6.5, 7.5, 8.3, 9].includes(h)) await save(`6-fog-${String(h).replace('.', 'h')}`, await p.evaluate(() => FT.wt.shot()));
      }
      // as you'd play: higher up over the town at 6:30 and 8:00
      await view(mobile ? 420 : 340, .85);
      for (const h of [6.5, 8]) await save(`6-fog-play-${String(h).replace('.', 'h')}`, await p.evaluate(([d, h]) => { FT.S.time = d * FT.wt.DAY + h / 24 * FT.wt.DAY; return FT.wt.shot(); }, [fogDay, h]));
      // and in the street (photo mode's camera): a wall of white down the road
      await save('6-fog-street', await p.evaluate(([d, s]) => { FT.S.time = d * FT.wt.DAY + 6.5 / 24 * FT.wt.DAY; FT.closeCam(s.x - s.hx * 30, 1.7, s.z - s.hz * 30, s.x + s.hx * 60, 1.2, s.z + s.hz * 60); FT.render(); const u = FT.wt.shot(); FT.closeCam(); return u; }, [fogDay, spot]));
      check(`${tag}: the fog thins from 7 and is gone by 9`, ks[6.5] > .4 && ks[8.3] < ks[6.5] && ks[9] === 0 && ks[10] === 0, JSON.stringify(ks));
      check(`${tag}: the fog shader is on while it's foggy`, await p.evaluate(([d]) => { FT.S.time = d * FT.wt.DAY + 6.5 / 24 * FT.wt.DAY; FT.render(); return FT.GF.uGF.value.x > 0; }, [fogDay]));
    }
    await ctx.close();
  }
  // reduced motion: the flash is a soft glow over several frames, no bolt
  {
    const ctx = await b.newContext({ viewport: { width: 640, height: 400 }, reducedMotion: 'reduce' });
    const p = await ctx.newPage(); p.setDefaultTimeout(240000);
    await p.addInitScript(() => { localStorage.setItem('flowtown.quality', 'low'); localStorage.setItem('flowtown.tut', 'done'); });
    p.on('pageerror', e => errs.push('calm PAGEERR ' + e.message));
    await p.route('http://game.test/**', r => {
      const u = new URL(r.request().url()), f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1), fp = path.join(ROOT, f);
      if (!fs.existsSync(fp) || u.pathname.startsWith('/sw.js')) return r.fulfill({ status: 404, body: '' });
      let body = fs.readFileSync(fp); if (f === 'game.js') body = body.toString() + HOOKS;
      r.fulfill({ status: 200, contentType: TYPES[f.split('.').pop()] || 'text/plain', body });
    });
    await p.goto('http://game.test/');
    await p.waitForFunction(() => window.FT && FT.net && FT.lightning, null, { timeout: 240000 });
    const c = await p.evaluate(() => { const L = FT.lightning, seq = []; L.next = 0; for (let f = 0; f < 40; f++) seq.push(+L.tick(.05, 1, 0, 0).toFixed(2)); return { calm: L.calm, seq }; });
    const runs = []; { let r = 0; for (const v of c.seq) { if (v > 0) r++; else if (r) { runs.push(r); r = 0; } } if (r) runs.push(r); }
    check('reduced motion: a gentle glow, no strobe', c.calm && runs.length >= 1 && runs.every(r => r >= 5) && Math.max(...c.seq) <= .6, JSON.stringify(c.seq));
    await ctx.close();
  }
  await b.close();
  check('no errors on the page', errs.length === 0, errs.slice(0, 5).join(' | '));
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
