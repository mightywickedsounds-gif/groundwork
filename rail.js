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

export function buildRail(net, path, Q, st = {}, ground = hillH) {   // (st: the train under way, kept by the game across rebuilds)
  const G = new THREE.Group(), P = path, cum = cumOf(P), total = cum.at(-1), yAt = (x, z) => ground(x, z);
  const at = s => { const q = along(P, cum, Math.max(0, Math.min(total, s))); return [q[0], yAt(q[0], q[1]), q[1], q[2], q[3]]; };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .75, metalness: .15 });
  // ---- the track: a ballast bed, ties every 0.6 m, two steel rails ----
  { const bal = [], idx = []; let k = 0;
    for (let s = 0; s <= total; s += 6) { const q = at(s), nx = -q[4], nz = q[3]; for (const o of [-3.2, -2, 2, 3.2]) bal.push(q[0] + nx * o, q[1] + (Math.abs(o) < 3 ? .32 : .02), q[2] + nz * o); if (k) for (let m = 0; m < 3; m++) { const a = (k - 1) * 4 + m, b = k * 4 + m; idx.push(a, b, a + 1, b, b + 1, a + 1); } k++; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(bal, 3)); g.setIndex(idx); g.computeVertexNormals();
    const bm = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8d8478, roughness: 1 })); bm.receiveShadow = true; G.add(bm);
    const n = Math.floor(total / .6), tie = new THREE.InstancedMesh(new THREE.BoxGeometry(.24, .16, 2.6), new THREE.MeshStandardMaterial({ color: 0x4a3f36, roughness: .95 }), n), d = new THREE.Object3D();
    for (let i = 0; i < n; i++) { const q = at(i * .6); d.position.set(q[0], q[1] + .4, q[2]); d.rotation.set(0, Math.atan2(-q[4], q[3]), 0); d.updateMatrix(); tie.setMatrixAt(i, d.matrix); }
    tie.receiveShadow = true; G.add(tie);
    const rp = [], ri = []; let j = 0;
    for (let s = 0; s <= total; s += 3) { const q = at(s), nx = -q[4], nz = q[3]; for (const o of [-.82, -.68, .68, .82]) rp.push(q[0] + nx * o, q[1] + .58, q[2] + nz * o); if (j) for (const m of [0, 2]) { const a = (j - 1) * 4 + m, b = j * 4 + m; ri.push(a, b, a + 1, b, b + 1, a + 1); } j++; }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setIndex(ri); rg.computeVertexNormals();
    G.add(new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ color: 0x9a9da0, roughness: .3, metalness: .9 }))); }
  // ---- crossings: where the line meets a road ----
  const crossings = [];
  for (const e of net.edges.values()) {
    if (e.lv) continue;
    for (let i = 1; i < P.length; i++) for (let j = 1; j < e.pts.length; j++) {
      const a = P[i - 1], b = P[i], c = e.pts[j - 1], dd = e.pts[j], den = (b[0] - a[0]) * (dd[1] - c[1]) - (b[1] - a[1]) * (dd[0] - c[0]); if (Math.abs(den) < 1e-9) continue;
      const t = ((c[0] - a[0]) * (dd[1] - c[1]) - (c[1] - a[1]) * (dd[0] - c[0])) / den, u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const s = cum[i - 1] + (cum[i] - cum[i - 1]) * t, es = e.cum[j - 1] + (e.cum[j] - e.cum[j - 1]) * u, q = along(e.pts, e.cum, es);
      crossings.push({ s, e, x: q[0], z: q[1], tx: q[2], tz: q[3], hw: halfW(e), on: false, arm: 1, rang: false });
    }
  }
  const sig = [], arms = [], lamps = [];
  for (const c of crossings) {
    const nx = -c.tz, nz = c.tx;
    // a concrete crossing panel over the rails, and the signals: one each side of the road, before the tracks
    sig.push(box(c.hw * 2 + 1, .08, 4, 0, .05, 0, lin(.62, .61, .58)).rotateY(Math.atan2(-nz, nx)).translate(c.x, 0, c.z));
    for (const sd of [-1, 1]) {
      const px = c.x - c.tx * 6 * sd + nx * (c.hw + 1.2) * sd, pz = c.z - c.tz * 6 * sd + nz * (c.hw + 1.2) * sd, yaw = Math.atan2(c.tx * sd, c.tz * sd);
      const post = mergeGeometries([box(.2, 4.2, .2, 0, 2.1, 0, lin(.85, .85, .85)), box(1.8, .25, .05, 0, 3.8, .12, lin(.95, .95, .95)).rotateZ(.6), box(1.8, .25, .05, 0, 3.8, .12, lin(.95, .95, .95)).rotateZ(-.6), box(1.4, .5, .3, 0, 3, .05, lin(.1, .1, .1)), box(.5, .5, .5, .45, .25, .45, lin(.4, .4, .42))]);
      post.rotateY(yaw).translate(px, 0, pz); sig.push(post);
      arms.push({ c, x: px + nx * -sd * .3, z: pz + nz * -sd * .3, yaw: yaw + (sd > 0 ? 0 : Math.PI), L: c.hw + .6 });
      for (const lx of [-.45, .45]) lamps.push({ c, x: px + Math.cos(yaw) * lx, y: 3, z: pz - Math.sin(yaw) * lx, side: lx < 0 ? 0 : 1, yaw });
    }
  }
  if (sig.length) { const m = new THREE.Mesh(mergeGeometries(sig), mat); m.castShadow = true; m.receiveShadow = true; G.add(m); }
  const armM = arms.length ? new THREE.InstancedMesh(mergeGeometries([box(1, .14, .14, .5, 0, 0, lin(.95, .95, .95)), ...[.15, .45, .75].map(x => box(.12, .15, .15, x, 0, 0, lin(.8, .1, .1)))]), mat, arms.length) : null;
  const lampMat = new THREE.MeshBasicMaterial({ toneMapped: false }), lampM = lamps.length ? new THREE.InstancedMesh(new THREE.CircleGeometry(.13, 10), lampMat, lamps.length) : null;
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
        const m = meshes[k], i = cnt[k]++; if (i >= 80) continue; d.position.set(mx, my + .55, mz); d.rotation.set(0, yaw, 0); d.updateMatrix(); m.setMatrixAt(i, d.matrix); } }
    for (const k of kinds) { meshes[k].count = cnt[k]; meshes[k].instanceMatrix.needsUpdate = true; }
    // the crossings: on from about 25 s before the st.train arrives until its tail has gone by; the gates come down after 4 s
    for (const c of crossings) {
      let on = false;
      if (st.train) { const front = st.train.s, rear = st.train.s - st.train.dir * st.train.len, lo = Math.min(front, rear), hi = Math.max(front, rear), ahead = st.train.dir > 0 ? c.s - front : front - c.s;
        on = (c.s >= lo - 8 && c.s <= hi + 8) || (ahead > 0 && ahead < TRAIN_V * 25); }
      if (on && !c.on) c.onT = 0; c.on = on; if (on) c.onT += dt;
      const want = on && c.onT > 4 ? 0 : 1; c.arm += (want - c.arm) * Math.min(1, dt * .8);
    }
    if (armM) { arms.forEach((a, i) => { d.position.set(a.x, 1.1, a.z); d.rotation.set(0, a.yaw, a.c.arm * Math.PI / 2 * .98, 'YXZ'); d.scale.set(a.L, 1, 1); d.updateMatrix(); armM.setMatrixAt(i, d.matrix); }); d.scale.set(1, 1, 1); armM.instanceMatrix.needsUpdate = true; }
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
