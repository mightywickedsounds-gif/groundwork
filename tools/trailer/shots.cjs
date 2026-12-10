// Records the trailer's shots, frame by frame, from the showcase town (town.cjs):
//   node tools/trailer/shots.cjs <town.json> <outdir> <shot> [shot...] [--preview]
// Each shot loads the town fresh, sets the hour, weather and fog, lets traffic build up, then films FRAMES frames with
// the camera on its path (eye and target eased between keys), 1/30 s of game time apart. --preview = first, middle and
// last frame only (the in-between frames are still simulated, not drawn), for checking framing quickly.
const fs = require('fs'), path = require('path');
const { rig } = require('./rig.cjs');
const args = process.argv.slice(2), PREVIEW = args.includes('--preview');
const [TOWN, OUT, ...NAMES] = args.filter(a => !a.startsWith('--'));
const FPS = 30;
const CLEAR = { rain: 0, wet: 0, gloom: 0, storm: false }, NOFOG = { k: 0, lift: 0, gaps: 1 };
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const smooth = t => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
// camera path: keys [[t 0-1, eye xyz, target xyz]], piecewise, eased by e within each piece
const path3 = (keys, e = smooth) => t => { let k = 0; while (k < keys.length - 2 && t > keys[k + 1][0]) k++; const [t0, e0, g0] = keys[k], [t1, e1, g1] = keys[k + 1]; const u = e(Math.min(1, Math.max(0, (t - t0) / (t1 - t0)))); return [...lerp(e0, e1, u), ...lerp(g0, g1, u)]; };
// orbit round a point: radius r, height h, angle a0 -> a1 (radians), target height ty
const orbit = (cx, cz, r, h, a0, a1, ty = 0, e = t => t) => t => { const a = a0 + (a1 - a0) * e(t); return [cx + Math.cos(a) * r, h, cz + Math.sin(a) * r, cx, ty, cz]; };

// page-side helpers, installed once per shot (FT.tr.h)
const HELPERS = () => {
  const H = FT.tr.h = {};
  H.HR = 20;   // game seconds per hour
  H.nearest = (x, z) => { let best = null, bd = 1e9; for (const e of FT.net.edges.values()) { if (e.lv || e.ring) continue; for (const p of e.pts) { const d = Math.hypot(p[0] - x, p[1] - z); if (d < bd) { bd = d; best = e; } } } return best; };
  H.mid = e => FT.along(e.pts, e.cum, e.len / 2);
  // an event, starting `lead` game hours from now, lasting `hrs`
  H.event = (k, lead = 1, hrs = 3) => { const E = FT.events, t = FT.S.time, d = Math.floor(t / 480); const ev = { id: E.n++, k, day: d, at: t + lead * H.HR, end: t + (lead + hrs) * H.HR, watch: t + (lead + hrs + .5) * H.HR, state: 'plan', jam: .6 }; E.list.push(ev); return ev; };
  // rush hour that never ends: the clock held at 5 pm while the cars pile up (for the gridlock shots)
  H.pile = (n = 45) => { for (let i = 0; i < n; i++) { FT.setHour(17.1); FT.step(10); } FT.setHour(17.55); FT.step(1); return { cars: FT.net.cars.length, meter: FT.S.meter }; };
  // chase camera behind car c: dist back, height up, looking ahead; heading smoothed from its motion
  H.chase = (c, back = 16, up = 6, ahead = 14, k = .15) => {
    const st = H.cs || (H.cs = { x: c.x, z: c.z, hx: 1, hz: 0 }); const dx = c.x - st.x, dz = c.z - st.z, m = Math.hypot(dx, dz);
    if (m > .05) { st.hx += (dx / m - st.hx) * k; st.hz += (dz / m - st.hz) * k; const n = Math.hypot(st.hx, st.hz); st.hx /= n; st.hz /= n; }
    st.x = c.x; st.z = c.z; const y = c.y || 0;
    return [c.x - st.hx * back, y + up, c.z - st.hz * back, c.x + st.hx * ahead, y + 1.5, c.z + st.hz * ahead];
  };
};

const SHOTS = {
  // opening: in over the hills along the highway at golden hour, toward the town
  open: { hour: 17.7, frames: 96, fov: 38, cam: path3([[0, [-1150, 95, -40], [-700, 10, -80]], [1, [-760, 42, -64], [-250, 12, -60]]], t => t) },
  // the big reveal: up and back from downtown at sunset
  reveal: { hour: 17.55, frames: 96, fov: 42, cam: path3([[0, [60, 28, 40], [-20, 14, -60]], [1, [300, 210, 360], [-40, 0, -60]]], ease) },
  // the roundabout from above, turning slowly
  ring: { hour: 17.6, frames: 48, fov: 36, cam: orbit(26.7, 53, 55, 70, -1.2, -.8) },
  // the interchange: along the bridge at a low angle
  ichg: { hour: 17.4, frames: 48, fov: 34, cam: path3([[0, [600, 38, -20], [744, 6, -66]], [1, [650, 30, -130], [760, 4, -60]]], t => t) },
  // downtown towers at dusk, low and turning
  downtown: { hour: 18.9, frames: 48, fov: 40, cam: orbit(-20, -60, 120, 34, .3, .6, 18) },
  // the stadium on game night, fans' cars round it
  stadium: { hour: 18.5, frames: 48, fov: 38, gameDay: true, cam: orbit(544, 38, 150, 70, 2.0, 2.35, 0) },
  // drawing a road: a curve across new land, then sparkles (with the game's own signs and buttons)
  draw: {
    hour: 10.3, frames: 104, fov: 40, ui: true, marks: { cursor: true, coin: false },
    cam: path3([[0, [-535, 165, 500], [-608, 0, 292]], [1, [-548, 140, 468], [-608, 0, 292]]], t => t),
    setup() {
      const C = FT.city, net = FT.net, e0 = net.eid; C.unlock(-2, 1, true);
      for (const e of [...net.edges.values()]) if (e.id >= e0 && e.kind === 'street' && e.pts.every(p => p[0] < -495)) net.removeEdge(e.id);
      C.sync(); FT.life.sync(); FT.life.coins = 48250; FT.tr.snapHud();
      FT.tr.css('#scan, #toast { display: none !important; }');
    },
    each: [(k, n) => {
      const A = [-721, 300], B = [-487, 300], BEND = [-604, 352];
      if (k === 2) FT.setTool('curve');
      if (k === 8) FT.click(A[0], A[1]);
      const lerp = (p, q, u) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u], sm = u => u * u * (3 - 2 * u);
      if (k > 8 && k < 44) { const q = lerp(A, B, sm((k - 8) / 35)); FT.hover(q[0], q[1]); FT.tr.mouse = q; }
      if (k === 44) FT.click(B[0], B[1]);
      const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
      const END = lerp(mid, BEND, .96);   // (the preview vanishes with the pointer right on BEND, though the click there works)
      if (k > 44 && k < 72) { const q = lerp(mid, END, sm(Math.min(1, (k - 44) / 25))); FT.hover(q[0], q[1]); FT.tr.mouse = q; }
      if (k === 72) FT.click(END[0], END[1]);
      if (k === 73) FT.setTool('');   // (else the tool carries on from the new road's end, its preview chasing the pointer)
      if (k > 72 && k < 90) FT.tr.mouse = [END[0] + (k - 72) * 1.6, END[1] + (k - 72) * 1.1];
      const m = FT.tr.mouse; window.__cursor = m && k < 90 ? FT.toScreen(m[0], m[1]) : null;
    }],
  },
  // the same land growing: most of a day in three seconds, homes going up along the new road
  grow: {
    hour: 10.3, frames: 90, fov: 40, marks: { coin: false },
    cam: path3([[0, [-548, 140, 468], [-608, 0, 292]], [1, [-520, 210, 560], [-608, 0, 280]]], t => t),
    setup() {
      const C = FT.city, net = FT.net, e0 = net.eid; C.unlock(-2, 1, true);
      for (const e of [...net.edges.values()]) if (e.id >= e0 && e.kind === 'street' && e.pts.every(p => p[0] < -495)) net.removeEdge(e.id);
      FT.life.coins = 1e6; FT.setTool('curve'); FT.click(-721, 300); FT.click(-487, 300); FT.hover(-604, 352); FT.click(-604, 352); FT.setTool('');
      C.sync(); FT.life.sync(); FT.life.wantHomes = () => 60;
    },
    each: [(k, n) => { FT.step(1.3); FT.city.regrow(8, 400); }],
  },
  // rush hour gone wrong: queues everywhere, the jam rings up (too many cars for the roads)
  jam: { hour: 17.6, frames: 48, fov: 30, cap: 1600, marks: { jam: true, coin: false }, setup() { FT.tr.h.pile(); }, cam: path3([[0, [-300, 70, 60], [-20, 0, -50]], [1, [-270, 60, 40], [-20, 0, -50]]], t => t) },
  // the same streets in the traffic view: red
  jamview: { hour: 17.6, frames: 40, fov: 30, cap: 1600, marks: { coin: false }, setup() { FT.tr.h.pile(60); for (let i = 0; i < 8; i++) FT.step(.5); FT.toggleView(); }, cam: path3([[0, [-270, 60, 40], [-20, 0, -50]], [1, [-250, 52, 26], [-20, 0, -50]]], t => t) },
  // fixed: the same view, flowing green
  flowview: { hour: 17.6, frames: 40, fov: 30, cap: 260, marks: { coin: false }, setup() { for (let i = 0; i < 8; i++) FT.step(.5); FT.toggleView(); }, cam: path3([[0, [-270, 60, 40], [-20, 0, -50]], [1, [-250, 52, 26], [-20, 0, -50]]], t => t) },
  // the fix: a roundabout dropped onto a junction, with the game's sparkles (signs and buttons on)
  fix: {
    hour: 16.8, frames: 60, fov: 36, ui: true, marks: { cursor: true, coin: false },
    setup() {
      const net = FT.net, want = [-150, 150]; let best = null, bd = 1e9;
      for (const n of net.nodes.values()) { if (n.ring || n.edges.size < 4) continue; const legs = [...n.edges].map(id => net.edges.get(id)); if (legs.some(e => e.lv || e.kind === 'avenue')) continue; const d = Math.hypot(n.x - want[0], n.z - want[1]); if (d < bd) { bd = d; best = n; } }
      if (!best) for (const n of net.nodes.values()) { if (n.ring || n.edges.size < 3) continue; const legs = [...n.edges].map(id => net.edges.get(id)); if (legs.some(e => e.lv || e.kind === 'avenue')) continue; const d = Math.hypot(n.x - want[0], n.z - want[1]); if (d < bd) { bd = d; best = n; } }
      FT.life.coins = 52400; FT.tr.snapHud(); window.__fixAt = [best.x, best.z];
      FT.tr.css('#scan, #toast { display: none !important; }');
      return { x: best.x, z: best.z };
    },
    cam: (t, I) => { const a = 2.3 + .25 * t, r = 95 - 12 * t; return [I.x + Math.cos(a) * r, 62 - 8 * t, I.z + Math.sin(a) * r, I.x, 0, I.z]; },
    each: [(k, n, I) => {
      if (k === 4) FT.setTool('ring');
      if (k > 4 && k < 22) { const u = (k - 4) / 18, q = [I.x + 40 * (1 - u), I.z + 25 * (1 - u)]; FT.hover(q[0], q[1]); FT.tr.mouse = q; }
      if (k === 21) FT.tr.css('#scan { display: none !important; }');
      if (k === 22) { FT.hover(I.x, I.z); FT.click(I.x, I.z); }
      if (k === 23) FT.setTool('');   // (done: no preview left over the new roundabout)
      if (k > 22 && k < 44) FT.tr.mouse = [I.x - (k - 22) * .9, I.z + (k - 22) * .7];
      const m = FT.tr.mouse; window.__cursor = m && k < 44 ? FT.toScreen(m[0], m[1]) : null;
    }],
  },
  // a thunderstorm at dusk, low along an avenue: rain, spray, wipers, a lightning strike
  storm: {
    hour: 18.7, frames: 54, fov: 42, cap: 950, wx: { rain: 1, wet: 1, gloom: 1, storm: true }, marks: { coin: false },
    setup() {   // down the middle of Main St through downtown, looking west into what's left of the light
      const zAt = x => { let best = null, bd = 1e9; for (const e of FT.net.edges.values()) { if (e.lv || FT.life.streetName(e) !== 'Main St') continue; for (const p of e.pts) { const d = Math.abs(p[0] - x); if (d < bd) { bd = d; best = p; } } } return best ? best[1] : -50; };
      return { z0: zAt(130), z1: zAt(104), z2: zAt(-120) };
    },
    cam: (t, I) => [130 - 26 * t, 8 - t, I.z0 + (I.z1 - I.z0) * t, -120, 2, I.z2],   // (starts past the signal mast at x 137)
    each: [(k) => { FT.lightning.next = k === 14 || k === 38 ? .0001 : Math.max(FT.lightning.next, 30); }],   // (strikes on cue only)
  },
  // a wet night downtown: lights mirrored in the road
  nightwet: {
    hour: 20.6, frames: 48, fov: 40, marks: { coin: false },
    wx: { rain: 0, wet: 1, gloom: 0, storm: false, wetFrom: 13, wetTo: 19.8, during: { rain: .8, wet: 1, gloom: .6, storm: false } },   // (rained all afternoon, stopped an hour ago: the road is still soaked)
    setup() {   // straight down the middle of Main St
      const zAt = x => { let best = null, bd = 1e9; for (const e of FT.net.edges.values()) { if (e.lv || FT.life.streetName(e) !== 'Main St') continue; for (const p of e.pts) { const d = Math.abs(p[0] - x); if (d < bd) { bd = d; best = p; } } } return best ? best[1] : -50; };
      return { z0: zAt(-138), z1: zAt(-110), z2: zAt(120) };
    },
    cam: (t, I) => [-138 + 28 * t, 7.5 - t, I.z0 + (I.z1 - I.z0) * t, 120, 1, I.z2],   // (starts just past the signal mast)
  },
  // Saturday parade down Main St
  parade: {
    hour: 10.4, frames: 48, fov: 36, marks: { coin: false },
    setup() {   // start it, then let it walk until the middle of the parade is half way down the street
      const ev = FT.tr.h.event('parade', .5, 3); for (let i = 0; i < 40 && ev.state !== 'on'; i++) FT.step(1);
      if (!ev.route) return { st: ev.state };
      const P = ev.route; let L = 0; for (let i = 1; i < P.length; i++) L += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
      const v = Math.max(1.8, Math.min(4, L / 50)), head = Math.min(L * .92, L * .5 + 60), need = head / v - (FT.S.time - ev.at);
      for (let left = need; left > 0; left -= 5) FT.step(Math.min(5, left));
      FT.tr.pev = ev; return { st: ev.state, L, v };
    },
    cam: null,
    each: [(k, n) => {   // beside the middle of the parade, a little ahead, looking back along it as it comes
      const ev = FT.tr.pev, P = ev.route, cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
      const L = cum[cum.length - 1], v = Math.max(1.8, Math.min(4, L / 50)), head = (FT.S.time - ev.at) * v, s = Math.max(0, Math.min(L, head - 55));
      const q = FT.along(P, cum, s), qa = FT.along(P, cum, Math.max(0, s - 40)), qb = FT.along(P, cum, Math.min(L, s + 40));   // (heading over 80 m: smooth through the bends)
      const m = Math.hypot(qb[0] - qa[0], qb[1] - qa[1]) || 1, dx = (qb[0] - qa[0]) / m, dz = (qb[1] - qa[1]) / m, side = 26 - 4 * k / n;
      FT.tr.CV = [q[0] + dx * 26 - dz * side, 15, q[1] + dz * 26 + dx * side, q[0] - dx * 4, 1.5, q[1] - dz * 4];
    }],
  },
  // cattle out on the road
  cattle: {
    hour: 12.5, frames: 48, fov: 34,
    setup() { const ev = FT.tr.h.event('cattle', .5, 3); FT.step(14); const e = FT.net.edges.get(ev.eid); const q = e ? FT.along(e.pts, e.cum, ev.s) : [ev.x, ev.z]; return { x: q[0], z: q[1], st: ev.state }; },
    cam: (t, I) => { const a = .6 + .35 * t; return [I.x + Math.cos(a) * 45, 16, I.z + Math.sin(a) * 45, I.x, 1, I.z]; },
  },
  // a fire truck threading through traffic, everyone pulling over (chase camera)
  siren: {
    hour: 17.4, frames: 60, fov: 44, cap: 900,
    setup() {
      const H = FT.tr.h, net = FT.net, b = H.nearest(520, -50), pb = b.pts[Math.floor(b.pts.length / 2)];
      const near = [...net.edges.values()].filter(e => !e.lv && !e.ring).map(e => [e, Math.hypot(e.cx - -420, e.cz - -60)]).filter(q => q[1] < 160).sort((p, q) => p[1] - q[1]).map(q => q[0]);
      let u = 'none';   // (a start spot with room in the lane: rush hour, so try along a few roads)
      for (const a of near) { for (const pa of a.pts) { u = net.spawn({ e: a, x: pa[0], z: pa[1] }, { e: b, x: pb[0], z: pb[1] }, 0, 0, 'fire'); if (typeof u !== 'string') break; } if (typeof u !== 'string') break; }
      if (typeof u === 'string') return { err: u };
      u.keep = true; u.siren = true; window.__u = u; FT.step(5); H.cs = null; for (let i = 0; i < 20; i++) { FT.step(.1); H.chase(window.__u, 24, 9, 30, .3); }
      return { ok: 1 };
    },
    cam: null,
    each: [(k) => { const u = window.__u; if (!u) return; FT.tr.CV = FT.tr.h.chase(u, 24, 9, 30, .12); }],
  },
  // morning fog over the town at sunrise
  fog: {
    hour: 7.1, frames: 48, fov: 38, fog: { k: .5, lift: .3, gaps: .6 },   // (a thinner layer, lifting and breaking up: the rooftops stand out of it)
    cam: path3([[0, [-380, 34, 220], [120, 14, -160]], [1, [-345, 32, 198], [160, 14, -170]]], t => t),
  },
  // collecting coins: a strip of shops, each one paying out in turn (signs and buttons on, the coin count going up)
  coins: {
    hour: 15.5, frames: 60, fov: 38, ui: true, marks: { coin: true },
    setup() {
      FT.life.coins = 31250; FT.tr.snapHud(); FT.tr.css('#scan { display: none !important; }');
      for (const b of FT.city.buildings) if (b.biz && b.biz.cash != null) b.biz.cash = Math.max(b.biz.cash, 400 + (b.id % 7) * 90);
      return {};
    },
    cam: path3([[0, [130, 150, 170], [-10, 0, -40]], [1, [110, 130, 140], [-10, 0, -40]]], t => t),
    each: [(k) => {
      if (k < 6 || k % 5) return;
      const L = FT.life, cv = FT.tr.CV, inView = b => { const s = FT.toScreen(b.x, b.z); return s[0] > 300 && s[0] < 1620 && s[1] > 200 && s[1] < 900; };
      const bs = FT.city.buildings.filter(b => b.biz && b.biz.cash > 50 && inView(b)).sort((a, b) => FT.toScreen(a.x, a.z)[0] - FT.toScreen(b.x, b.z)[0]);
      const b = bs[0]; if (b) FT.tr.collectAt(b);
    }],
  },
  // the finale: high and wide over the whole town at sunset as the lights come on, turning slowly
  finale: { hour: 17.85, frames: 84, fov: 40, cam: orbit(20, -40, 620, 230, 1.95, 2.25, 0) },
};
(async () => {
  const R = await rig({});
  const town = JSON.parse(fs.readFileSync(TOWN));
  for (const name of NAMES) {
    const S = SHOTS[name]; if (!S) { console.log('no shot', name); continue; }
    const dir = path.join(OUT, name); fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
    const t0 = Date.now();
    await R.manual(false);
    await R.ev(([d, cap]) => { FT.tr.Q.maxCars = cap; FT.tr.loadTown(d); }, [town, S.cap || 750]);
    await R.manual(true);
    await R.ev(([S, CLEAR, NOFOG]) => {
      FT.tr.enter(); FT.tr.shadows(); FT.tr.css(''); FT.setTool(''); if (FT.S.view) FT.toggleView();
      // (a load leaves the last shot's Traffic tile lit)
      for (const id of ['viewBtn', 'viewTile']) { const el = document.getElementById(id); if (el) el.classList.toggle('on', !!FT.S.view); }
      FT.setSpeed(1); FT.tr.marks = Object.assign({ jam: false, coin: true, rage: false, sel: false, cursor: false, spark: true }, S.marks || {});
      const wx = S.wx || CLEAR; FT.tr.wx = t => { if (wx.during) { const h = ((t / 480 * 24) % 24 + 24) % 24; if (h >= wx.wetFrom && h < wx.wetTo) return wx.during; } return wx; }; const fog = S.fog || NOFOG; FT.tr.fog = () => fog;
      if (S.day != null) FT.S.time = S.day * 480; const w = S.warm ?? Math.max(1, S.hour - 6); FT.setHour(S.hour - w); FT.step(w * 20);
    }, [{ hour: S.hour, warm: S.warm, day: S.day, wx: S.wx, fog: S.fog, marks: S.marks }, CLEAR, NOFOG]);
    await R.ev(HELPERS); await R.ev(() => { window.__cursor = null; FT.tr.mouse = null; });
    if (S.gameDay) await R.ev(h => { const L = FT.life; let d = Math.floor(FT.S.time / 480); while (L.gameOf(d) !== 19) d++; FT.S.time = d * 480 + (h - 6) / 24 * 480; FT.step(6 * 20); }, S.hour);
    const info = S.setup ? await R.ev(S.setup, S.arg) : null;
    if (info) console.log(name, 'setup', JSON.stringify(info).slice(0, 200));
    // the clock must be running: anything that paused it on the way (a day's summary, a sign) is put away
    const st = await R.ev(() => { const was = { speed: FT.S.speed, open: [...document.querySelectorAll('.screen.show, #daySum.show')].map(e => e.id) }; FT.tr.enter(); if (!FT.S.speed) FT.setSpeed(1); return was; });
    if (!st.speed || st.open.length) console.log(name, 'was paused or had a sign up:', JSON.stringify(st));
    const n = S.frames, cursor = [];
    for (let i = 0; i < n + 2; i++) {   // (2 frames to settle first: buildings, shadows, instance lists)
      const k = Math.max(0, i - 2), t = n > 1 ? k / (n - 1) : 0;
      if (S.cam) await R.ev(([V, fov]) => { FT.tr.CV = V; FT.tr.fov = fov; }, [S.cam(t, info), S.fov || 40]);
      else await R.ev(fov => { FT.tr.fov = fov; }, S.fov || 40);
      if (S.each) await R.ev(([f, a]) => (0, eval)('(' + f + ')')(...a), [S.each[0].toString(), [k, n, info]]);
      const want = i >= 2 && (!PREVIEW || k === 0 || k === n - 1 || k === Math.floor(n / 2));
      const file = want ? path.join(dir, `f${String(k).padStart(4, '0')}.jpg`) : null;
      if (PREVIEW && !want && i >= 2) await R.ev(ms => { FT.tr.noDraw = true; try { __rig.tick(ms); } finally { FT.tr.noDraw = false; } }, 1000 / FPS);
      else await R.frame(1000 / FPS, file, { ui: !!S.ui });
      if (i >= 2) cursor.push(await R.ev(() => window.__cursor || null));
    }
    if (cursor.some(c => c)) fs.writeFileSync(path.join(dir, 'cursor.json'), JSON.stringify(cursor));
    console.log(name, 'done', ((Date.now() - t0) / 1000).toFixed(0) + ' s', await R.ev(() => ({ cars: FT.net.cars.length, hour: +((FT.S.time / 480 * 24) % 24).toFixed(2) })));
  }
  if (R.errs.length) console.log('errors', R.errs.slice(0, 8));
  await R.close();
})();
