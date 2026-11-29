// The railroad: a freight line across the countryside beyond the land you can buy (on the side away from the lake), out
// through the hills both ways. Trains pass every so often. Where the line crosses a road there's a grade crossing:
// crossbucks, flashing lights and bells, gates that come down, and traffic stops for the train. The line's path comes
// from the town's number; nothing is saved (a train under way when you load a town just starts again later).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { along, halfW } from './net.js';
import { hash, vnoise, hillH } from './country.js';

const TRAIN_V = 20;   // m/s (about 45 mph)
const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace).toArray();
const tint = (g, rgb) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); const n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set(rgb, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
const box = (w, h, d, x, y, z, rgb) => tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), rgb);
function cumOf(P) { const c = [0]; for (let i = 1; i < P.length; i++) c.push(c[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); return c; }

// the ballast: crushed grey-brown stone, the ties showing through it (so the line reads as a railroad from afar too),
// rust stains along the rails. One tile is the bed's full width by 2.4 m (four ties).
function ballastTex() {
  const W = 128, H = 128, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  g.fillStyle = '#8b847a'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) { const x = hash(i, 1, 41) * W, y = hash(i, 2, 41) * H, v = 95 + hash(i, 3, 41) * 90, r = .8 + hash(i, 4, 41) * 1.6; g.fillStyle = `rgb(${v + 6},${v},${v - 10})`; g.fillRect(x, y, r, r); }
  const u = o => (o + 3) / 6 * W;
  g.fillStyle = 'rgba(120,112,96,.55)'; g.fillRect(0, 0, u(-2.1), H); g.fillRect(u(2.1), 0, W - u(2.1), H);    // shoulders: dustier
  for (let k = 0; k < 4; k++) { const y = (k * .25) * H - .05 * H; g.fillStyle = '#4f433a'; g.fillRect(u(-1.3), y, u(1.3) - u(-1.3), .1 * H); g.fillRect(u(-1.3), y + H, u(1.3) - u(-1.3), .1 * H); }
  g.fillStyle = 'rgba(110,62,34,.35)'; for (const o of [-.755, .755]) g.fillRect(u(o) - 3, 0, 6, H);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}

// the line: east-west, about 1,150 m out from the middle of town, gently curving, out to the horizon each way
export function railPath(seed) {
  const qz = hash(seed | 0, 952) < .5 ? -1 : 1, sz = -qz, P = [];   // (the lake is on the qz side)
  for (let x = -4600; x <= 4600; x += 40) { const w = vnoise(x / 900 + (seed % 37), 4.4) - .5, z = sz * (1165 + w * 70 + (Math.abs(x) > 1700 ? (Math.abs(x) - 1700) * .05 : 0)); P.push([x, z]); }
  return P;
}

// the rolling stock (each along +x, its middle at the origin)
function carGeos() {
  const D = lin(.1, .1, .11), trucks = L => [-1, 1].map(s => box(2.6, .7, 2.4, s * (L / 2 - 2.6), .75, 0, D));
  return {
    loco: { L: 22, g: mergeGeometries([box(21, 1, 3, 0, 1.6, 0, D), box(16, 3.2, 2.9, -1.5, 3.7, 0, lin(.85, .55, .1)), box(4, 3.6, 3.05, 8.4, 3.9, 0, lin(.85, .55, .1)), box(.1, 1.2, 2.6, 10.45, 4.8, 0, lin(.1, .12, .14)), box(16.2, .15, 2.95, -1.5, 5.35, 0, lin(.2, .2, .22)), box(.15, .5, 2.9, -1.5, 2.6, 0, lin(.7, .12, .1)), ...trucks(21)]) },
    box: { L: 17, g: mergeGeometries([box(16.5, 3.6, 3, 0, 3.1, 0, lin(.45, .2, .12)), box(16.5, .5, 2.6, 0, 1.1, 0, D), box(3, 3.2, .05, 0, 3, 1.52, lin(.38, .17, .1)), ...trucks(16.5)]) },
    hopper: { L: 16, g: mergeGeometries([box(15.5, 3.4, 3.1, 0, 3.1, 0, lin(.6, .6, .58)), box(15, .6, 2.4, 0, 1.2, 0, D), ...[-4, 0, 4].map(x => box(2.2, 1, 2.2, x, .9, 0, lin(.5, .5, .48))), ...trucks(15.5)]) },
    tank: { L: 18, g: mergeGeometries([tint(new THREE.CylinderGeometry(1.5, 1.5, 17, 14).rotateZ(Math.PI / 2).translate(0, 2.9, 0), lin(.1, .1, .1)), box(.8, .5, .8, 0, 4.6, 0, D), box(17.5, .4, 2.4, 0, 1.2, 0, D), ...trucks(17.5)]) },
    well: { L: 20, g: mergeGeometries([box(19.5, .6, 2.6, 0, 1.1, 0, D), box(12.2, 2.6, 2.45, -3.5, 2.8, 0, lin(.15, .3, .55)), box(6, 2.6, 2.45, 6.4, 2.8, 0, lin(.7, .2, .12)), box(12.2, 2.6, 2.45, -3.5, 5.4, 0, lin(.85, .85, .82)), ...trucks(19.5)]) },
  };
}

export function buildRail(net, path, Q, st = {}, ground = hillH, rural = null) {   // (st: the train under way, kept by the game across rebuilds)
  const G = new THREE.Group(), P = path, cum = cumOf(P), total = cum.at(-1), yAt = (x, z) => ground(x, z);
  const at = s => { const q = along(P, cum, Math.max(0, Math.min(total, s))); return [q[0], yAt(q[0], q[1]), q[1], q[2], q[3]]; };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .75, metalness: .15 });
  // ---- crossings: where the line meets a road (found first: the track is laid differently there) ----
  const crossings = [];
  for (const e of net.edges.values()) {
    if (e.lv) continue;
    for (let i = 1; i < P.length; i++) for (let j = 1; j < e.pts.length; j++) {
      const a = P[i - 1], b = P[i], c = e.pts[j - 1], dd = e.pts[j], den = (b[0] - a[0]) * (dd[1] - c[1]) - (b[1] - a[1]) * (dd[0] - c[0]); if (Math.abs(den) < 1e-9) continue;
      const t = ((c[0] - a[0]) * (dd[1] - c[1]) - (c[1] - a[1]) * (dd[0] - c[0])) / den, u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const s = cum[i - 1] + (cum[i] - cum[i - 1]) * t, es = e.cum[j - 1] + (e.cum[j] - e.cum[j - 1]) * u, q = along(e.pts, e.cum, es), r = at(s);
      const hw = halfW(e), edge = hw + (rural && rural(e) ? 3.2 : 3.4), sn = Math.max(.35, Math.abs(r[3] * q[3] - r[4] * q[2]));   // (out to the shoulders / sidewalks)
      crossings.push({ s, e, x: q[0], z: q[1], tx: q[2], tz: q[3], ux: r[3], uz: r[4], sn, hw, edge, span: (edge + .6) / sn, on: false, arm: 1, rang: false });
    }
  }
  const inZone = s => crossings.some(c => Math.abs(s - c.s) < c.span);
  // ---- the track: a ballast bed (gravel, with the ties showing in it from afar), ties, two steel rails ----
  // Low and flat, as seen from the air: ballast crown 10 cm, tie tops 13 cm, rail heads 21 cm over the ground.
  const BAL = [[-3.0, .01], [-2.05, .1], [2.05, .1], [3.0, .01]], GA = .755, RT = .21, RB = .13;
  const stops = s0 => { const out = []; for (let s = 0; s <= total; s += 4) out.push(s); for (const c of crossings) out.push(c.s - c.span, c.s + c.span); return out.filter(s => s >= 0 && s <= total).sort((p, q) => p - q); };
  { const S = stops(), pos = [], uv = [], idx = [];
    S.forEach((s, k) => { const q = at(s), nx = -q[4], nz = q[3]; for (const [o, y] of BAL) { pos.push(q[0] + nx * o, q[1] + y, q[2] + nz * o); uv.push((o + 3) / 6, s / 2.4); }
      if (k && !inZone((S[k - 1] + s) / 2)) for (let m = 0; m < 3; m++) { const a = (k - 1) * 4 + m, b = k * 4 + m; idx.push(a, b, a + 1, b, b + 1, a + 1); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const bm = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: ballastTex(), roughness: 1, side: THREE.DoubleSide })); bm.receiveShadow = true; G.add(bm);
    // ties (out to where the fog takes the view; the ballast picture carries them beyond)
    const ts = []; for (let s = 0; s <= total; s += .6) { if (inZone(s)) continue; const q = at(s); if (Math.max(Math.abs(q[0]), Math.abs(q[2])) < 2600) ts.push([q, s]); }
    const tie = new THREE.InstancedMesh(new THREE.BoxGeometry(.23, .09, 2.6).translate(0, .085, 0), new THREE.MeshStandardMaterial({ color: 0x5a4c40, roughness: .95 }), ts.length), d = new THREE.Object3D();
    ts.forEach(([q, s], i) => { d.position.set(q[0], q[1], q[2]); d.rotation.set(0, Math.atan2(-q[4], q[3]) + (hash(Math.round(s / .6), 3, 971) - .5) * .05, 0); d.updateMatrix(); tie.setMatrixAt(i, d.matrix); });
    tie.receiveShadow = true; G.add(tie);
    // the rails: a head (bright, worn by the wheels) on a rusty web, unbroken across the crossings
    const rp = [], rc = [], ri = [], TOP = lin(.6, .6, .62), RUST = lin(.36, .24, .16); let j = 0;
    for (let s = 0; s <= total + 2.9; s += 3) { const q = at(Math.min(s, total)), nx = -q[4], nz = q[3];
      for (const sd of [-1, 1]) for (const [o, y, col] of [[-.04, RB, RUST], [-.04, RT, TOP], [.04, RT, TOP], [.04, RB, RUST]]) { rp.push(q[0] + nx * (sd * GA + o), q[1] + y, q[2] + nz * (sd * GA + o)); rc.push(...col); }
      if (j) for (const r0 of [0, 4]) for (const m of [0, 1, 2]) { const a = (j - 1) * 8 + r0 + m, b = j * 8 + r0 + m; ri.push(a, b, a + 1, b, b + 1, a + 1); }
      j++; }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setAttribute('color', new THREE.Float32BufferAttribute(rc, 3)); rg.setIndex(ri); rg.computeVertexNormals();
    const rm = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .4, metalness: .7, side: THREE.DoubleSide })); rm.receiveShadow = true; G.add(rm); }
  // ---- at each crossing: concrete panels along the track (rail heads just proud of them), short asphalt ramps up to
  // them, and on each approach a signal post at the roadside: crossbuck, two red lamps, the gate on its counterweight ----
  const sig = [], arms = [], lamps = [];
  const WH = lin(.93, .93, .91), BLK = lin(.06, .06, .065), RED = lin(.75, .08, .07), GREY = lin(.55, .56, .57), CON = lin(.66, .65, .61), ASP = lin(.2, .2, .21);
  for (const c of crossings) {
    const nx = -c.tz, nz = c.tx, yawT = Math.atan2(-c.uz, c.ux), L = c.span * 2;
    const inT = g => g.rotateY(yawT).translate(c.x, 0, c.z);   // track frame: x along the rails, z across
    sig.push(inT(box(L, .19, 3.3, 0, .095, 0, CON)));
    for (const sd of [-1, 1]) {
      sig.push(inT(box(L, .02, .07, 0, .185, sd * (GA - .1), BLK)));                         // flangeway inside each rail
      for (let x = -c.span + 1.8; x < c.span; x += 1.8) sig.push(inT(box(.03, .02, 3.3, x, .185, 0, lin(.5, .5, .48))));   // panel joints
      // asphalt ramp from the road up to the panel
      const rg = new THREE.BufferGeometry(), x0 = -(c.hw + .2) / c.sn, x1 = -x0, z0 = sd * 1.65, z1 = sd * 3.6;
      const v = [[x0, .19, z0], [x1, .19, z0], [x1, .03, z1], [x0, .19, z0], [x1, .03, z1], [x0, .03, z1]]; if (sd > 0) { [v[1], v[2]] = [v[2], v[1]]; [v[4], v[5]] = [v[5], v[4]]; }   // (facing up either side)
      rg.setAttribute('position', new THREE.Float32BufferAttribute(v.flat(), 3));
      rg.setAttribute('color', new THREE.Float32BufferAttribute(Array(6).fill(ASP).flat(), 3)); rg.computeVertexNormals(); sig.push(inT(rg));
    }
    for (const sd of [-1, 1]) {   // sd 1: traffic heading along +t comes from -t, keeps right (+n)
      const back = 1.65 / c.sn + 3.2, side = c.edge - 1.2, px = c.x - c.tx * back * sd + nx * side * sd, pz = c.z - c.tz * back * sd + nz * side * sd;
      const face = Math.atan2(-c.tx * sd, -c.tz * sd);   // (local +z faces the oncoming traffic)
      const post = mergeGeometries([
        box(.6, .25, .6, 0, .125, 0, GREY),                                   // footing
        box(.15, 4.4, .15, 0, 2.2, 0, GREY),                                  // mast
        box(1.9, .24, .03, 0, 0, 0, WH).rotateZ(.79).translate(0, 4.0, .1), box(1.9, .24, .03, 0, 0, 0, WH).rotateZ(-.79).translate(0, 4.0, .1),   // crossbuck
        box(1.3, .08, .08, 0, 3.05, 0, BLK),                                  // lamp crossarm
        ...[-.5, .5].map(x => box(.42, .42, .06, x, 3.05, .06, BLK)),        // lamp backplates
        ...[-.5, .5].map(x => box(.2, .1, .2, x, 3.3, .14, BLK)),            // hoods
        box(.4, .55, .35, 0, 1.25, -.05, GREY),                              // gate mechanism
        box(.36, .8, .3, 0, .9, -.05, WH),                                   // bell / cabinet
      ]);
      post.rotateY(face).translate(px, 0, pz); sig.push(post);
      // the gate pivots beside the mast and reaches across the lanes coming this way, to the centre line
      arms.push({ c, x: px - nx * sd * .35, z: pz - nz * sd * .35, yaw: Math.atan2(nz * sd, -nx * sd), L: Math.max(2.5, side - .5) });
      for (const lx of [-.5, .5]) lamps.push({ c, x: px + Math.cos(face) * lx + Math.sin(face) * .1, y: 3.05, z: pz - Math.sin(face) * lx + Math.cos(face) * .1, side: lx < 0 ? 0 : 1, yaw: face });
    }
  }
  if (sig.length) { const m = new THREE.Mesh(mergeGeometries(sig), mat); m.castShadow = true; m.receiveShadow = true; G.add(m); }
  // gate arm: along +x from the pivot, white with red stripes, and a counterweight behind
  const armM = arms.length ? new THREE.InstancedMesh(mergeGeometries([box(1, .12, .12, .5, 0, 0, WH), ...[.12, .37, .62, .87].map(x => box(.1, .13, .13, x, 0, 0, RED)), box(.06, .14, .14, -.04, 0, 0, BLK)]), mat, arms.length) : null;
  const lampMat = new THREE.MeshBasicMaterial({ toneMapped: false }), lampM = lamps.length ? new THREE.InstancedMesh(new THREE.CircleGeometry(.14, 12), lampMat, lamps.length) : null;
  if (armM) { armM.castShadow = Q.shadows > 1; G.add(armM); }
  if (lampM) { const d = new THREE.Object3D(); lamps.forEach((l, i) => { d.position.set(l.x, l.y, l.z); d.rotation.set(0, l.yaw, 0); d.updateMatrix(); lampM.setMatrixAt(i, d.matrix); lampM.setColorAt(i, new THREE.Color(.15, .02, .02)); }); G.add(lampM); }
  // ---- trains ----
  const GEOS = carGeos(), kinds = Object.keys(GEOS), meshes = {};
  for (const k of kinds) { const m = new THREE.InstancedMesh(GEOS[k].g, mat, 80); m.count = 0; m.castShadow = true; m.frustumCulled = false; G.add(m); meshes[k] = m; }
  function newTrain(simT, seedN) {
    const r = k => hash(seedN, k, 977), cars = ['loco', 'loco'], n = 18 + Math.floor(r(1) * 22), mix = Math.floor(r(2) * 4);
    for (let k = 0; k < n; k++) { const h = r(10 + k); cars.push(mix === 0 ? (h < .7 ? 'hopper' : 'tank') : mix === 1 ? (h < .8 ? 'well' : 'box') : mix === 2 ? (h < .5 ? 'box' : h < .8 ? 'tank' : 'hopper') : 'box'); }
    if (r(3) < .4) cars.push('loco');   // (a pusher on the back now and then)
    const len = cars.reduce((a, k) => a + GEOS[k].L, 0), dir = r(4) < .5 ? 1 : -1;
    return { cars, len, dir, s: dir > 0 ? -50 : total + 50, horned: new Set() };
  }
  const d = new THREE.Object3D();
  function tick(dt, simT, flash) {
    if (dt > 0) {
      if (!st.train) { if (st.nextAt == null) st.nextAt = simT + 40 + hash(Math.floor(simT), 1, 978) * 120; if (simT > st.nextAt) { st.train = newTrain(simT, Math.floor(simT)); st.nextAt = null; } }
      else { st.train.s += st.train.dir * TRAIN_V * dt; if ((st.train.dir > 0 && st.train.s - st.train.len > total + 50) || (st.train.dir < 0 && st.train.s + st.train.len < -50)) { st.train = null; st.nextAt = simT + 200 + hash(Math.floor(simT), 2, 978) * 160; } }
    }
    const cnt = {}; for (const k of kinds) cnt[k] = 0;
    if (st.train) { let off = 0;
      for (const k of st.train.cars) { const L = GEOS[k].L, sc = st.train.s - st.train.dir * (off + L / 2); off += L; if (sc < -30 || sc > total + 30) continue;
        const a = at(sc - L * .35), b = at(sc + L * .35), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, mz = (a[2] + b[2]) / 2, yaw = Math.atan2(-(b[2] - a[2]), b[0] - a[0]) + (st.train.dir < 0 ? Math.PI : 0);
        const m = meshes[k], i = cnt[k]++; if (i >= 80) continue; d.position.set(mx, my - .18, mz); d.rotation.set(0, yaw, 0); d.updateMatrix(); m.setMatrixAt(i, d.matrix); } }
    for (const k of kinds) { meshes[k].count = cnt[k]; meshes[k].instanceMatrix.needsUpdate = true; }
    // the crossings: on from about 25 s before the st.train arrives until its tail has gone by; the gates come down after 4 s
    for (const c of crossings) {
      let on = false;
      if (st.train) { const front = st.train.s, rear = st.train.s - st.train.dir * st.train.len, lo = Math.min(front, rear), hi = Math.max(front, rear), ahead = st.train.dir > 0 ? c.s - front : front - c.s;
        on = (c.s >= lo - 8 && c.s <= hi + 8) || (ahead > 0 && ahead < TRAIN_V * 25); }
      if (on && !c.on) c.onT = 0; c.on = on; if (on) c.onT += dt;
      const want = on && c.onT > 4 ? 0 : 1; c.arm += (want - c.arm) * Math.min(1, dt * .8);
    }
    if (armM) { arms.forEach((a, i) => { d.position.set(a.x, 1.25, a.z); d.rotation.set(0, a.yaw, a.c.arm * Math.PI / 2 * .97, 'YXZ'); d.scale.set(a.L, 1, 1); d.updateMatrix(); armM.setMatrixAt(i, d.matrix); }); d.scale.set(1, 1, 1); armM.instanceMatrix.needsUpdate = true; }
    if (lampM) { const ph = (flash || 0) % 1 < .5; lamps.forEach((l, i) => lampM.setColorAt(i, l.c.on && (ph ? l.side === 0 : l.side === 1) ? new THREE.Color(3, .15, .08) : new THREE.Color(.15, .02, .02))); lampM.instanceColor.needsUpdate = true; }
  }
  // what traffic must stop for: points across the road a few metres either side of each active crossing
  function blockers() {
    const out = [];
    for (const c of crossings) { if (!c.on) continue; const nx = -c.tz, nz = c.tx;
      for (const sd of [-1, 1]) for (let o = -c.hw + .8; o < c.hw; o += 1.6) out.push({ x: c.x - c.tx * 3.5 * sd + nx * o, z: c.z - c.tz * 3.5 * sd + nz * o, hx: c.tx * sd, hz: c.tz * sd }); }   // (only for cars coming towards the tracks from that side: one already on them drives off)
    return out;
  }
  // for the sound: the train's nearest point to (x, z), its front, and the crossings it's about to reach
  function near(x, z) {
    if (!st.train) return null; let best = 1e9, bx = 0, bz = 0;
    for (let k = 0; k <= 10; k++) { const q = at(st.train.s - st.train.dir * st.train.len * k / 10), dd = Math.hypot(q[0] - x, q[2] - z); if (dd < best) { best = dd; bx = q[0]; bz = q[2]; } }
    const f = at(st.train.s); return { d: best, x: bx, z: bz, fx: f[0], fz: f[2], v: TRAIN_V };
  }
  function hornDue() {   // a crossing the st.train is about 400 m from, not yet sounded for
    if (!st.train) return null;
    for (const c of crossings) { const ahead = st.train.dir > 0 ? c.s - st.train.s : st.train.s - c.s; if (ahead > 0 && ahead < 420 && !st.train.horned.has(c)) { st.train.horned.add(c); const f = at(st.train.s); return { x: f[0], z: f[2] }; } }
    return null;
  }
  return { group: G, tick, blockers, near, hornDue, crossings, get train() { return st.train; }, path: P, total };
}
