// The land round the town: Hill Country pasture, limestone rocks and ledges, prickly pear, yucca and agave, barbed-wire
// ranch fences with cattle guards and gates. Everything comes from the street plan and hashes of the town's seed
// (no random draws, nothing saved), and is rebuilt with the city (land you buy stops being countryside).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { along, halfW } from './net.js';

export const HILL0 = 1650, HILL1 = 2700;   // the hills start beyond the last land you can build on
const EDGE = 1600;                          // countryside out to here (the flat land between the town and the hills)
export const hash = (a, b, c = 0) => { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function vnoise(x, z) {
  const h = (i, j) => { let n = (i * 374761393 + j * 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const i = Math.floor(x), j = Math.floor(z), f = x - i, g = z - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}
// the roads out of town carry on through the hills (looks only): where one runs, the hill is cut down to its grade
let CORR = [];
export function setCorridors(list) { CORR = list; }
export const corridors = () => CORR;
function hillRaw(x, z) {
  const m = Math.max(Math.abs(x), Math.abs(z)), t = Math.max(0, Math.min(1, (m - HILL0) / (HILL1 - HILL0)));
  if (t <= 0) return 0;
  const k = t * t * (3 - 2 * t);
  const n = vnoise(x / 900, z / 900) * .6 + vnoise(x / 380 + 7, z / 380 + 3) * .3 + vnoise(x / 150 + 2, z / 150 + 9) * .1;
  return k * (25 + n * n * 190);
}
const roadGrade = (x, z) => { const m = Math.max(Math.abs(x), Math.abs(z)), t = Math.max(0, Math.min(1, (m - HILL0) / (HILL1 - HILL0))); return t * t * (3 - 2 * t) * 22; };
export function corrDist(x, z) {
  let d = 1e9;
  for (const c of CORR) for (let k = 0; k + 1 < c.length; k++) {
    const a = c[k], b = c[k + 1], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2));
    d = Math.min(d, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
  }
  return d;
}
export const CUT_BAND = 90;   // the fine strip of hillside drawn along each road through the hills reaches this far out
export function hillH(x, z) {
  const h = hillRaw(x, z); if (!CORR.length || h <= 0) return h;
  const d = corrDist(x, z); if (d > 70) return h;
  const g = Math.min(h, roadGrade(x, z)), cut = h - g;
  // flat for the road and its shoulders, then a steep cut face (limestone shows in it), easing back to the hillside
  const w = d < 9 ? 0 : Math.min(1, (d - 9) / (4 + cut * .25));
  return g + (h - g) * w * w * (3 - 2 * w);
}
// the big ground mesh (75 m squares) can't show a road cut: near a road it's kept a little lower, and the fine strip covers it
export function hillCoarse(x, z) {
  const h = hillH(x, z); if (!CORR.length || h <= 0) return h;
  const d = corrDist(x, z); return d > CUT_BAND - 2 ? h : h - 6 * Math.min(1, (CUT_BAND - 2 - d) / 12);
}
// the height of the big ground mesh as drawn (its own triangles), so things stand on it
export const GRID = { S: 12000, N: 160 };
export function groundY(x, z) {
  if (Math.max(Math.abs(x), Math.abs(z)) < HILL0 - 80) return 0;
  if (CORR.length && corrDist(x, z) < CUT_BAND - 2) return hillH(x, z);   // (on the fine strip by a road)
  const sg = GRID.S / GRID.N, fx = (x + GRID.S / 2) / sg, fz = (z + GRID.S / 2) / sg, ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz;
  const P = (i, j) => hillCoarse(i * sg - GRID.S / 2, j * sg - GRID.S / 2);
  const ha = P(ix, iz), hb = P(ix, iz + 1), hc = P(ix + 1, iz + 1), hd = P(ix + 1, iz);
  return u + v <= 1 ? ha + (hd - ha) * u + (hb - ha) * v : hc + (hb - hc) * (1 - u) + (hd - hc) * (1 - v);
}
export const slopeAt = (x, z) => Math.hypot(hillH(x + 4, z) - hillH(x - 4, z), hillH(x, z + 4) - hillH(x, z - 4)) / 8;
// how dry the open land is here (0 green swale .. 1 bare dry rise): changes slowly across the map
export const dryness = (x, z, seed = 0) => vnoise(x / 420 + seed % 97, z / 420 + 11) * .65 + vnoise(x / 130 + 3, z / 130 + seed % 53) * .35;

// the town's land as a small picture for the ground shader (1 = bought land, 0 = countryside; 75 m a pixel)
export const MASK_N = 36, MASK_R = 1350;
export function townMask(city, out) {
  const N = MASK_N, px = 2 * MASK_R / N;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const v = city.inCity(-MASK_R + (i + .5) * px, -MASK_R + (j + .5) * px) ? 255 : 0; out[(j * N + i) * 4] = v; out[(j * N + i) * 4 + 3] = 255; }
  return out;
}

// ---------- what's where: roads, buildings and lots near a point ----------
export function landKit(net, city, rail = null) {
  const RC = 20, rg = new Map(), key = (i, j) => (i + 600) * 1300 + j + 600;
  const put = (m, x, z, o) => { const k = key(Math.floor(x / RC), Math.floor(z / RC)); let L = m.get(k); if (!L) m.set(k, L = []); L.push(o); };
  for (const e of net.edges.values()) { const hw = halfW(e); for (let s = 0; s <= e.len + 3.9; s += 4) { const q = along(e.pts, e.cum, Math.min(s, e.len)); put(rg, q[0], q[1], [q[0], q[1], hw, e, q[2], q[3]]); } }
  for (const b of city.bulbs || []) put(rg, b.x, b.z, [b.x, b.z, b.R, null, 1, 0]);
  if (rail) for (let k = 0; k + 1 < rail.length; k++) { const a = rail[k], b = rail[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let t = 0; t <= L; t += 4) put(rg, a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L, [a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L, 3.5, null, (b[0] - a[0]) / L, (b[1] - a[1]) / L]); }   // (the railroad: kept clear like a road)
  for (const c of CORR) for (let k = 0; k + 1 < c.length; k++) { const a = c[k], b = c[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let t = 0; t <= L; t += 4) put(rg, a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L, [a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L, 4, null, (b[0] - a[0]) / L, (b[1] - a[1]) / L]); }
  // nearest road: [distance from its edge, the point] (60 = nothing within 40 m)
  const road = (x, z) => {
    const ci = Math.floor(x / RC), cj = Math.floor(z / RC); let best = 60, hit = null;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { const L = rg.get(key(ci + i, cj + j)); if (L) for (const q of L) { const d = Math.hypot(q[0] - x, q[1] - z) - q[2]; if (d < best) { best = d; hit = q; } } }
    return [best, hit];
  };
  const roadD = (x, z) => road(x, z)[0];
  const bg = new Map();
  for (const b of city.buildings) put(bg, b.x, b.z, { x: b.x, z: b.z, hw: b.w / 2 + 4, hd: b.d / 2 + 4, r: b.rot || 0 });
  for (const l of city.lots) put(bg, l.x, l.z, { x: l.x, z: l.z, hw: l.w / 2 + 2, hd: l.d / 2 + 2, r: l.rot || 0 });
  const built = (x, z, pad = 0) => {
    const ci = Math.floor(x / RC), cj = Math.floor(z / RC);
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) { const L = bg.get(key(ci + i, cj + j)); if (L) for (const o of L) { const c = Math.cos(o.r), s = Math.sin(o.r), dx = x - o.x, dz = z - o.z; if (Math.abs(dx * c + dz * s) < o.hw + pad && Math.abs(-dx * s + dz * c) < o.hd + pad) return true; } }
    return false;
  };
  const town = (x, z) => city.inCity(x, z);
  // the lake: in one corner of the map, past the land you can buy and clear of the highway and the ranch road (from the seed)
  const sd = city.seed | 0, qx = hash(sd, 951) < .5 ? -1 : 1, qz = hash(sd, 952) < .5 ? -1 : 1;
  const lake = { x: qx * (1240 + hash(sd, 953) * 160), z: qz * (1200 + hash(sd, 954) * 200), R: 95 + hash(sd, 955) * 35, seed: sd };
  lake.r = a => lake.R * (.78 + vnoise(Math.cos(a) * 1.6 + 3, Math.sin(a) * 1.6 + sd % 17) * .45);   // the shoreline: its radius at angle a
  const inLake = (x, z, pad = 0) => { const dx = x - lake.x, dz = z - lake.z, d = Math.hypot(dx, dz); return d < lake.R * 1.25 + pad && d < lake.r(Math.atan2(dz, dx)) + pad; };
  const open = (x, z, pad = 4) => !town(x, z) && roadD(x, z) > pad && !built(x, z, pad) && !inLake(x, z, pad + 6);
  return { road, roadD, built, town, open, lake, inLake };
}

// ---------- geometry ----------
const tint = (g, rgb, jit = 0, seed = 1) => {
  g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = 1 + (hash(i / 3 | 0, seed) - .5) * jit; c.set([rgb[0] * v, rgb[1] * v, rgb[2] * v], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
};
const merge = list => { const g = mergeGeometries(list); g.computeBoundingSphere(); return g; };
const lin = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace).toArray();
// a boulder: a lumpy, flattened ball (vertices pushed by a hash of where they are, so shared corners move together)
function rockGeo(seed, flat = .62) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = hash(Math.round(x * 50) + seed * 7, Math.round(y * 50) * 31 + Math.round(z * 50), seed);
    const s = .75 + k * .45; p.setXYZ(i, x * s, Math.max(-.35, y * s * flat) + .15, z * s * (.8 + hash(seed, 3) * .3));
  }
  g.computeVertexNormals(); return tint(g, lin(.64, .62, .56), .22, seed);
}
// a limestone ledge: thin stacked slabs, each a little smaller and shifted (the stepped layers of Hill Country rock)
function ledgeGeo(seed) {
  const parts = []; let y = 0;
  for (let k = 0; k < 3; k++) {
    const w = 1 - k * .22 + hash(seed, k) * .15, h = .22 + hash(seed, k, 2) * .18, g = new THREE.CylinderGeometry(w, w * 1.04, h, 7, 1);
    const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)), r = .78 + hash(Math.round(a * 10) + 20, seed, k) * .35; p.setX(i, p.getX(i) * r); p.setZ(i, p.getZ(i) * r * .55); }
    g.translate((hash(seed, k, 5) - .5) * .25, y + h / 2, (hash(seed, k, 6) - .5) * .12); g.computeVertexNormals();
    parts.push(tint(g, k ? lin(.6, .58, .52) : lin(.5, .48, .43), .25, seed + k)); y += h * .92;
  }
  return merge(parts);
}
// prickly pear: a clump of flat oval pads, some with purple fruit on top
function pearGeo(seed) {
  const parts = [], pad = (x, y, z, ry, rz, s) => parts.push(tint(new THREE.SphereGeometry(.34, 8, 6).scale(s, s * 1.25, s * .22).rotateZ(rz).rotateY(ry).translate(x, y, z), lin(.4, .48, .3), .18, seed));
  const n = 4 + Math.floor(hash(seed, 1) * 4);
  for (let k = 0; k < n; k++) {
    const a = hash(seed, k, 2) * 6.28, r = hash(seed, k, 3) * .55, s = .8 + hash(seed, k, 4) * .4, x = Math.cos(a) * r, z = Math.sin(a) * r, ry = hash(seed, k, 5) * 3.14;
    pad(x, .38 * s, z, ry, (hash(seed, k, 6) - .5) * .7, s);
    if (hash(seed, k, 7) < .6) { const s2 = s * .8, tilt = (hash(seed, k, 8) - .5) * 1.1; pad(x - Math.sin(tilt) * .3, .38 * s * 2 + .3 * s2, z, ry + .3, tilt, s2);
      if (hash(seed, k, 9) < .5) parts.push(tint(new THREE.SphereGeometry(.06, 5, 4).translate(x - Math.sin(tilt) * .55, .38 * s * 2 + .68 * s2, z), lin(.55, .12, .35))); }
  }
  return merge(parts);
}
// yucca: a ball of stiff narrow leaves on a short trunk, some with a tall flower stalk
function yuccaGeo(seed, stalk) {
  const parts = [tint(new THREE.CylinderGeometry(.1, .13, .5, 6).translate(0, .25, 0), lin(.42, .36, .28))];
  for (let k = 0; k < 26; k++) {
    const a = k * 2.4 + hash(seed, k) * .5, up = .2 + hash(seed, k, 2) * 1.2, len = .7 + hash(seed, k, 3) * .3;
    const g = new THREE.ConeGeometry(.035, len, 3).translate(0, len / 2, 0).rotateX(-up).rotateY(a).translate(0, .48, 0);
    parts.push(tint(g, lin(.3, .4, .24), .2, seed));
  }
  if (stalk) { parts.push(tint(new THREE.CylinderGeometry(.025, .035, 1.4, 4).translate(0, 1.6, 0), lin(.45, .45, .3)));
    for (let k = 0; k < 9; k++) parts.push(tint(new THREE.SphereGeometry(.07, 5, 4).translate((hash(seed, k, 4) - .5) * .25, 1.9 + k * .09, (hash(seed, k, 5) - .5) * .25), lin(.93, .92, .82))); }
  return merge(parts);
}
// agave: a low rosette of thick blue-grey leaves
function agaveGeo(seed) {
  const parts = [];
  for (let k = 0; k < 16; k++) {
    const a = k * 2.4 + hash(seed, k) * .4, up = .35 + (k / 16) * .9, len = 1 - k / 16 * .45;
    const g = new THREE.ConeGeometry(.11, len, 4).scale(1, 1, .45).translate(0, len / 2, 0).rotateX(-(1.5 - up)).rotateY(a).translate(0, .05, 0);
    parts.push(tint(g, lin(.48, .58, .55), .15, seed));
  }
  return merge(parts);
}
// fence bits: a gnarly cedar post, a steel T-post, a tube steel ranch gate, a cattle guard (steel bars over a pit)
const cedarPost = () => tint(new THREE.CylinderGeometry(.06, .085, 1.6, 6).translate(0, .8, 0), lin(.46, .43, .38), .2, 3);
const tPost = () => tint(new THREE.BoxGeometry(.05, 1.4, .05).translate(0, .7, 0), lin(.22, .3, .22));
function gateGeo() {   // 4.8 m wide, hinged at x=0
  const s = lin(.72, .74, .74), parts = [];
  for (const y of [.35, .6, .85, 1.1, 1.3]) parts.push(tint(new THREE.CylinderGeometry(.03, .03, 4.8, 5).rotateZ(Math.PI / 2).translate(2.4, y, 0), s));
  for (const x of [.05, 1.6, 3.2, 4.75]) parts.push(tint(new THREE.BoxGeometry(.05, 1.05, .04).translate(x, .82, 0), s));
  parts.push(tint(new THREE.CylinderGeometry(.03, .03, 1.75, 5).rotateZ(-.27).translate(2.4, .82, 0), s));
  for (const x of [-.12, 4.92]) parts.push(tint(new THREE.CylinderGeometry(.09, .1, 1.7, 7).translate(x, .85, 0), lin(.45, .42, .37)));
  return merge(parts);
}
function guardGeo() {   // unit width across the road (x), 2.4 m along it (z)
  const parts = [tint(new THREE.BoxGeometry(1, .02, 2.4).translate(0, .005, 0), [.02, .02, .02])];
  for (let k = 0; k < 10; k++) parts.push(tint(new THREE.BoxGeometry(1, .07, .09).translate(0, .05, -1.1 + k * .245), lin(.42, .42, .4)));
  return merge(parts);
}
const guardWing = () => merge([tint(new THREE.BoxGeometry(.3, .9, 2.6).translate(0, .45, 0), lin(.66, .65, .6)), tint(new THREE.CylinderGeometry(.05, .05, 1, 5).translate(0, 1.4, -1.1), lin(.6, .6, .58)), tint(new THREE.CylinderGeometry(.05, .05, 1, 5).translate(0, 1.4, 1.1), lin(.6, .6, .58))]);

// cattle and horses: a body with legs (x forward) and a head on its own, turned at the neck to graze
function beastGeo(horse) {
  const W = [1, 1, 1], D = lin(.25, .23, .2), parts = [];
  const L = horse ? 2.1 : 2.0, H = horse ? .62 : .82, w = horse ? .52 : .72, y = horse ? 1.42 : 1.08, leg = horse ? 1.12 : .72;
  parts.push(tint(new THREE.CapsuleGeometry(w / 2, L - w, 3, 8).rotateZ(Math.PI / 2).scale(1, H / w, 1.12).translate(0, y, 0), W));
  for (const [lx, lz] of [[.75, .22], [.75, -.22], [-.75, .22], [-.75, -.22]]) parts.push(tint(new THREE.CylinderGeometry(.07, .06, leg + .15, 5).translate(lx * L / 2.1, leg / 2, lz * w * 1.2), horse ? lin(.3, .25, .2) : W));
  parts.push(tint(new THREE.CylinderGeometry(.03, .04, horse ? .8 : .7, 4).rotateZ(-.35).translate(-L / 2 - .12, y - .25, 0), horse ? D : W));
  return merge(parts);
}
function headGeo(horse) {   // from the neck pivot, pointing forward (+x) and a little up
  const W = [1, 1, 1], parts = [];
  if (horse) {
    parts.push(tint(new THREE.CylinderGeometry(.16, .24, .95, 6).rotateZ(-.75).translate(.32, .3, 0), W));
    parts.push(tint(new THREE.BoxGeometry(.62, .24, .22).rotateZ(-.9).translate(.78, .52, 0), W));
    parts.push(tint(new THREE.BoxGeometry(.5, .14, .05).rotateZ(-.75).translate(.3, .55, 0), lin(.12, .1, .09)));   // mane
  } else {
    parts.push(tint(new THREE.CylinderGeometry(.24, .3, .45, 6).rotateZ(-1.2).translate(.2, .05, 0), W));
    parts.push(tint(new THREE.BoxGeometry(.5, .34, .3).rotateZ(-.4).translate(.55, .02, 0), W));
    for (const s of [-1, 1]) parts.push(tint(new THREE.BoxGeometry(.06, .06, .22).translate(.4, .2, s * .25), lin(.85, .82, .72)));   // short horns
  }
  return merge(parts);
}
// a clump of wildflowers: stems with bright heads (bluebonnet spikes, paintbrush, coreopsis)
function flowerGeo(rgb, seed, spike) {
  const parts = [];
  for (let k = 0; k < 14; k++) {
    const a = hash(seed, k) * 6.28, r = Math.sqrt(hash(seed, k, 2)) * .45, x = Math.cos(a) * r, z = Math.sin(a) * r, h = .18 + hash(seed, k, 3) * .16;
    parts.push(tint(new THREE.BoxGeometry(.02, h, .02).translate(x, h / 2, z), lin(.3, .42, .2)));
    parts.push(tint(spike ? new THREE.ConeGeometry(.035, .12, 4).translate(x, h + .04, z) : new THREE.BoxGeometry(.07, .025, .07).translate(x, h, z), rgb, .15, seed + k));
  }
  return merge(parts);
}
const gaugeGeo = () => merge([tint(new THREE.BoxGeometry(.12, 1.6, .06).translate(0, .8, 0), lin(.92, .92, .9)), ...[.3, .7, 1.1, 1.5].map(y => tint(new THREE.BoxGeometry(.125, .05, .065).translate(0, y, 0), [.03, .03, .03]))]);
// an old farm windmill: a steel lattice tower, a platform, the fan wheel (drawn on its own so it can turn) and a tail vane
function towerGeo() {
  const S = lin(.55, .56, .57), parts = [], H = 9;
  for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {   // legs: from the corners of a 2 m square up to a 0.2 m one
    const d = new THREE.Vector3(-a * .9, H, -b * .9), g = new THREE.CylinderGeometry(.05, .06, d.length(), 4).translate(0, d.length() / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())); g.translate(a, 0, b); parts.push(tint(g, S));
  }
  for (let k = 1; k < 5; k++) { const y = k * 1.8, w = 2 * (1 - y / H * .9) + .1; for (const [rx, x, z] of [[0, 0, w / 2], [0, 0, -w / 2], [1, w / 2, 0], [1, -w / 2, 0]]) { const g = new THREE.BoxGeometry(w, .04, .04); if (rx) g.rotateY(Math.PI / 2); parts.push(tint(g.translate(x, y, z), S)); } }
  parts.push(tint(new THREE.BoxGeometry(.9, .06, .9).translate(0, H - .3, 0), lin(.45, .4, .34)));
  parts.push(tint(new THREE.CylinderGeometry(.04, .04, 1.6, 5).rotateX(Math.PI / 2).translate(0, H + .2, -.7), S));
  parts.push(tint(new THREE.BoxGeometry(.03, .9, 1.4).translate(0, H + .3, -1.9), lin(.75, .74, .7)));   // tail vane
  parts.push(tint(new THREE.CylinderGeometry(.04, .04, H, 4).translate(.15, H / 2, .15), S));           // pump rod
  return merge(parts);
}
function fanGeo() {   // the wheel, facing +z, centred on its hub
  const parts = [tint(new THREE.CylinderGeometry(.18, .18, .25, 8).rotateX(Math.PI / 2), lin(.3, .3, .3))];
  for (let k = 0; k < 18; k++) { const a = k / 18 * 6.283; parts.push(tint(new THREE.BoxGeometry(.24, 1.25, .02).translate(0, 1.15, 0).rotateY(.35).rotateZ(a), lin(.78, .78, .76))); }
  for (const r of [.6, 1.75]) parts.push(tint(new THREE.TorusGeometry(r, .025, 4, 24), lin(.5, .5, .5)));
  return merge(parts);
}
const tankGeo = () => merge([tint(new THREE.CylinderGeometry(2.4, 2.4, .8, 20, 1, true).translate(0, .4, 0), lin(.68, .7, .7)), tint(new THREE.CylinderGeometry(2.38, 2.38, .02, 20).translate(0, .62, 0), lin(.2, .26, .22))]);
// tall rough bunchgrass and weeds: a tuft of thin leaning blades
function weedGeo(seed, rgb) {
  const parts = [];
  for (let k = 0; k < 16; k++) { const a = hash(seed, k) * 6.28, h = .35 + hash(seed, k, 2) * .55, lean = .15 + hash(seed, k, 3) * .45, r = hash(seed, k, 4) * .25;
    parts.push(tint(new THREE.ConeGeometry(.035, h, 3).translate(0, h / 2, 0).rotateZ(lean).rotateY(a).translate(Math.cos(a) * r, 0, Math.sin(a) * r), rgb, .3, seed + k)); }
  return merge(parts);
}
// a "For Sale" sign on two posts
let saleTex = null;
function saleGeo() {
  const g = new THREE.BoxGeometry(1.2, .8, .04); g.translate(0, 1.15, 0);
  const posts = merge([tint(new THREE.BoxGeometry(.08, 1.5, .08).translate(-.5, .75, -.05), lin(.85, .85, .82)), tint(new THREE.BoxGeometry(.08, 1.5, .08).translate(.5, .75, -.05), lin(.85, .85, .82))]);
  return { board: g, posts };
}
function saleMaterial() {
  if (saleTex || typeof document === 'undefined') return saleTex;
  const c = document.createElement('canvas'); c.width = 256; c.height = 170; const x = c.getContext('2d');
  x.fillStyle = '#f4f2ec'; x.fillRect(0, 0, 256, 170); x.fillStyle = '#b3241c'; x.fillRect(0, 0, 256, 60); x.fillRect(0, 150, 256, 20);
  x.fillStyle = '#fff'; x.font = '800 40px Overpass, sans-serif'; x.textAlign = 'center'; x.fillText('FOR SALE', 128, 45);
  x.fillStyle = '#222'; x.font = '700 26px Overpass, sans-serif'; x.fillText('LAND', 128, 100); x.font = '600 20px Overpass, sans-serif'; x.fillText('555-0142', 128, 135);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  saleTex = new THREE.MeshStandardMaterial({ map: t, roughness: .6 }); return saleTex;
}
// a high-voltage H-frame: two tall wooden poles, a crossarm, X bracing and three strings of insulators
function hframeGeo() {
  const W = lin(.4, .34, .27), parts = [];
  for (const s of [-1, 1]) parts.push(tint(new THREE.CylinderGeometry(.17, .23, 17, 7).translate(s * 2.8, 8.5, 0), W));
  parts.push(tint(new THREE.BoxGeometry(8.4, .32, .26).translate(0, 15.2, 0), W));
  for (const s of [-1, 1]) { const g = new THREE.BoxGeometry(.1, 7.6, .1).rotateZ(s * .66).translate(0, 11, .2); parts.push(tint(g, W)); }
  for (const x of [-3.6, 0, 3.6]) parts.push(tint(new THREE.CylinderGeometry(.11, .11, 1.3, 6).translate(x, 14.4, 0), lin(.55, .6, .55)));
  for (const s of [-1, 1]) parts.push(tint(new THREE.CylinderGeometry(.04, .04, 1, 4).translate(s * 2.8, 17.4, 0), lin(.5, .5, .5)));
  return merge(parts);
}
let TEXL = null;
const GEO = {}, geo = (k, f) => GEO[k] || (GEO[k] = f());
let MAT = null;
const material = () => MAT || (MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .92 }));
// instance a list of [x, y, z, yaw, sx, sy, sz, tilt]
function inst(G, g, list, shadow, recv = true) {
  if (!list.length) return null;
  const m = new THREE.InstancedMesh(g, material(), list.length), d = new THREE.Object3D();
  list.forEach((q, i) => { d.position.set(q[0], q[1], q[2]); d.rotation.set(q[7] || 0, q[3], q[8] || 0); d.scale.set(q[4], q[5] ?? q[4], q[6] ?? q[4]); d.updateMatrix(); m.setMatrixAt(i, d.matrix); });
  m.castShadow = shadow; m.receiveShadow = recv; G.add(m); if (!['tower', 'hframe', 'gate', 'tank'].some(k => GEO[k] === g)) (G.userData.small || (G.userData.small = [])).push(m); return m;
}

// a flat ribbon on the ground with vertex colours and alpha: cols = [[offset, [r,g,b,a]], ...] across it, P = centre points
function ribbon(acc, P, cols, yOf, jit = 0, seed = 0) {
  let prev = null;
  for (let k = 0; k < P.length; k++) {
    if (!P[k]) { prev = null; continue; }
    const a = P[Math.max(0, k - 1)] || P[k], b = P[Math.min(P.length - 1, k + 1)] || P[k], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = -dz / L, nz = dx / L;
    const [x, z] = P[k], y = yOf(x, z), row = [];
    cols.forEach(([o, c], m) => { const oo = o + (jit ? (hash(k, m, seed) - .5) * jit : 0), px = x + nx * oo, pz = z + nz * oo; row.push(acc.p.length / 3); acc.p.push(px, y, pz); acc.c.push(...lin(c[0], c[1], c[2]), c[3]); acc.uv.push(px / 10, pz / 10); });
    if (prev) for (let m = 0; m + 1 < cols.length; m++) acc.i.push(prev[m], row[m + 1], row[m], prev[m], prev[m + 1], row[m + 1]);
    prev = row;
  }
}
function ribbonMesh(acc, mat) {
  if (!acc.i.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(acc.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(acc.c, 4)); g.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2)); g.setIndex(acc.i);
  g.setAttribute('normal', new THREE.Float32BufferAttribute(acc.p.map((v, k) => k % 3 === 1 ? 1 : 0), 3));
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.renderOrder = -1; return m;
}
const groundMat = (k, tex, rep) => {
  if (GEO[k]) return GEO[k];
  const m = GEO[k] = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  if (tex) m.map = tex;   // (the ribbons' own texture coordinates are a tenth of a metre)
  return m;
};

export function buildCountry(net, city, Q, opt = {}) {
  const G = new THREE.Group(), seed = city.seed | 0, K = landKit(net, city, opt.rail), rural = opt.rural || (() => false);
  const rich = Q.shadows > 0 ? 1 : .55;   // fewer props on the low quality setting
  const sh = Q.shadows > 1;
  // ---- rocks: loose boulders and stepped limestone ledges, on open land and up the hills ----
  const rocks = [[], [], []], ledges = [[], []];
  for (let i = -66; i <= 66; i++) for (let j = -66; j <= 66; j++) {
    const x0 = i * 36, z0 = j * 36, m = Math.max(Math.abs(x0), Math.abs(z0)); if (m > 2500) continue;
    const hills = m > HILL0 - 30, h = hash(i, j, seed + 101);
    const slope = hills ? slopeAt(x0, z0) : 0, pr = (hills ? .1 + slope * .8 : .07 + dryness(x0, z0, seed) * .12) * rich;
    if (h > pr) continue;
    const x = x0 + hash(i, j, seed + 102) * 30, z = z0 + hash(i, j, seed + 103) * 30;
    if (!hills && !K.open(x, z, 5)) continue;
    if (hills && K.roadD(x, z) < 10) continue;
    const ledge = hash(i, j, seed + 104) < (hills ? .25 + slope : .18);
    if (ledge) { const s = 1.2 + hash(i, j, seed + 105) * 1.8, y = groundY(x, z) - .15; ledges[hash(i, j, seed + 106) < .5 ? 0 : 1].push([x, y, z, hash(i, j, seed + 107) * 6.28, s * (1.2 + hash(i, j, 9)), s * .45, s * .8]); }
    const n = 1 + Math.floor(hash(i, j, seed + 108) * 4);
    for (let k = 0; k < n; k++) {
      const a = hash(i, j, seed + 110 + k) * 6.28, r = k ? 1 + hash(i, j, seed + 120 + k) * 4 : 0, bx = x + Math.cos(a) * r, bz = z + Math.sin(a) * r, s = (k ? .25 : .45) + hash(i, j, seed + 130 + k) * (k ? .5 : .9);
      rocks[(((i + j + k) % 3) + 3) % 3].push([bx, groundY(bx, bz) - s * .12, bz, a * 3, s, s * (.7 + hash(i, j, k) * .5), s * (.8 + hash(j, i, k) * .4)]);
    }
  }
  rocks.forEach((L, v) => inst(G, geo('rock' + v, () => rockGeo(v * 13 + 5)), L, sh));
  ledges.forEach((L, v) => inst(G, geo('ledge' + v, () => ledgeGeo(v * 7 + 2)), L, Q.shadows > 0));
  // ---- prickly pear, yucca and agave on the dry open ground outside town ----
  const PL = { pear0: [], pear1: [], yucca: [], yuccaF: [], agave: [] };
  for (let i = -90; i <= 90; i++) for (let j = -90; j <= 90; j++) {
    const x0 = i * 18, z0 = j * 18; if (Math.max(Math.abs(x0), Math.abs(z0)) > EDGE + 300) continue;
    const dry = dryness(x0, z0, seed), h = hash(i, j, seed + 201);
    if (dry < .42 || h > (dry - .38) * .9 * rich) continue;
    const x = x0 + hash(i, j, seed + 202) * 16, z = z0 + hash(i, j, seed + 203) * 16;
    if (!K.open(x, z, 3.5)) continue;
    const t = hash(i, j, seed + 204), s = .7 + hash(i, j, seed + 205) * .7, y = groundY(x, z);
    if (t < .55) { const n = 1 + Math.floor(hash(i, j, seed + 206) * 3); for (let k = 0; k < n; k++) { const a = hash(i, j, 210 + k) * 6.28, r = k * 1.3; PL[k % 2 ? 'pear1' : 'pear0'].push([x + Math.cos(a) * r, y, z + Math.sin(a) * r, a, s * (.8 + k * .1)]); } }
    else if (t < .8) PL[hash(i, j, seed + 207) < .3 ? 'yuccaF' : 'yucca'].push([x, y, z, t * 40, s * 1.1]);
    else PL.agave.push([x, y, z, t * 40, s]);
  }
  inst(G, geo('pear0', () => pearGeo(3)), PL.pear0, sh); inst(G, geo('pear1', () => pearGeo(8)), PL.pear1, sh);
  inst(G, geo('yucca', () => yuccaGeo(4, false)), PL.yucca, sh); inst(G, geo('yuccaF', () => yuccaGeo(6, true)), PL.yuccaF, sh);
  inst(G, geo('agave', () => agaveGeo(2)), PL.agave, sh);
  // ---- barbed-wire ranch fences: cedar posts every 12 m with steel T-posts between, four strands of wire ----
  const posts = [], tposts = [], wires = [], gates = [], guards = [], wings = [], mailB = [];
  const guardAt = new Set();
  const cattleGuard = q => {   // q = a road sample [x, z, hw, edge, tx, tz]
    if (!q || !q[3] || q[3].lv || q[3].ring) return;
    const k = Math.round(q[0] / 12) + ',' + Math.round(q[1] / 12); if (guardAt.has(k)) return; guardAt.add(k);
    const yaw = Math.atan2(q[4], q[5]), w = q[2] * 2 + .4;
    guards.push([q[0], .03, q[1], yaw, w, 1, 1]);
    for (const sg of [-1, 1]) wings.push([q[0] - q[5] * sg * (w / 2 + .3), 0, q[1] + q[4] * sg * (w / 2 + .3), yaw, 1, 1, 1]);
  };
  // walk a fence line through the points of P (spaced ~4 m), starting and stopping where the land isn't open
  function fenceLine(P, id, side = 0) {
    let run = [], gateS = -1;
    const flush = () => {
      for (let k = 0; k < run.length; k++) {
        const [x, z] = run[k], y = hillH(x, z), tl = (hash(id, k, side) - .5) * .08;
        if (k % 3 === 0 || k === run.length - 1) posts.push([x, y, z, hash(k, id) * 6, 1, 1 + hash(id, k) * .15, 1, tl, (hash(k, id, 2) - .5) * .08]); else tposts.push([x, y, z, 0, 1, 1, 1, tl]);
        if (k) for (const wy of [.55, .8, 1.05, 1.3]) wires.push(run[k - 1][0], hillH(run[k - 1][0], run[k - 1][1]) + wy, run[k - 1][1], x, y + wy, z);
      }
      run = [];
    };
    for (let k = 0; k < P.length; k++) {
      const [x, z] = P[k], [d, q] = K.road(x, z);
      if (d < 1.2 && q) {   // the fence line meets a road: a cattle guard where it crosses (not where it runs alongside)
        const a = P[Math.max(0, k - 1)], b = P[Math.min(P.length - 1, k + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        if (Math.abs((b[0] - a[0]) / L * q[4] + (b[1] - a[1]) / L * q[5]) < .6 && q[3] && (q[3].nl || 1) === 1 && !q[3].tl) cattleGuard(q);
        flush(); continue;
      }   // the fence line meets a road: a cattle guard where it crosses
      if (K.town(x, z) || K.built(x, z, 1) || d < 2.5 || Math.max(Math.abs(x), Math.abs(z)) > EDGE || K.inLake(x, z, 4)) { flush(); continue; }
      // now and then a tube steel gate into the pasture (the fence leaves a gap for it)
      if (side && run.length > 6 && gateS < 0 && hash(id, k, 77) < .012 && k + 2 < P.length) {
        const nx = P[k + 1][0] - x, nz = P[k + 1][1] - z, L = Math.hypot(nx, nz) || 1; run.push([x, z]); flush();
        gates.push([x, hillH(x, z), z, Math.atan2(-nz / L, nx / L), 1, 1, 1]); gateS = k;
        { const [rd, rq] = K.road(x, z); if (rq && rd < 16) { const dx = x - rq[0], dz = z - rq[1], dl = Math.hypot(dx, dz) || 1, o = rq[2] + 3.9; mailB.push([rq[0] + dx / dl * o, 0, rq[1] + dz / dl * o, Math.atan2(-dz, dx) + Math.PI, 1]); } }   // the ranch's mailbox out by the road
        k += 1; continue;
      }
      run.push([x, z]);
    }
    flush();
  }
  // along the country roads (about 14 m out from the middle, outside the gravel shoulder)
  for (const e of net.edges.values()) {
    if (!rural(e) || e.lv || e.ring || e.len < 50) continue;
    for (const side of [-1, 1]) {
      const o = halfW(e) + 13, P = [];
      for (let s = 18; s < e.len - 18; s += 4) { const q = along(e.pts, e.cum, s); P.push([q[0] - q[3] * o * side, q[1] + q[2] * o * side]); }
      fenceLine(P, e.id * 2 + (side > 0 ? 1 : 0), side);
    }
  }
  // pasture fences on the old survey lines (the edges of the squares of land), which roads cross on cattle guards
  for (let k = -5; k <= 6; k++) for (const ax of [0, 1]) {
    const c = -150 + k * 300; if (hash(k, ax, seed + 301) < .35) continue;
    const P = []; for (let t = -EDGE; t <= EDGE; t += 4) P.push(ax ? [c + 1.5, t] : [t, c + 1.5]);
    fenceLine(P, 9000 + k * 2 + ax, 0);
  }
  inst(G, geo('post', cedarPost), posts, sh); inst(G, geo('tpost', tPost), tposts, false);
  inst(G, geo('gate', gateGeo), gates, sh);
  inst(G, geo('ruralBox', () => merge([tint(new THREE.BoxGeometry(.1, 1.1, .1).translate(0, .55, 0), lin(.45, .4, .32)), tint(new THREE.BoxGeometry(.5, .2, .24).translate(.1, 1.18, 0), lin(.6, .61, .62)), tint(new THREE.CylinderGeometry(.12, .12, .5, 8, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).translate(.1, 1.28, 0), lin(.6, .61, .62))])), mailB, false);
  inst(G, geo('guard', guardGeo), guards, false); inst(G, geo('wing', guardWing), wings, sh);
  if (wires.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
    const wl = new THREE.LineSegments(g, GEO.wireMat || (GEO.wireMat = new THREE.LineBasicMaterial({ color: 0x5d5a55 }))); G.add(wl); G.userData.wires = wl;
  }
  // ---- dry creek beds: white limestone gravel winding across the land, trees along the banks, low-water crossings ----
  const trees = [], cb = { p: [], c: [], uv: [], i: [] }, slabs = [], gauges = [];
  const crossAt = new Set(), bedRocks = [];
  for (let c = 0; c < 3; c++) {
    const side = Math.floor(hash(c, seed, 401) * 4), t0 = (hash(c, seed, 402) - .5) * 2200;
    let x = side === 0 ? -1720 : side === 1 ? 1720 : t0, z = side === 2 ? -1720 : side === 3 ? 1720 : t0;
    const base = [0, Math.PI, Math.PI / 2, -Math.PI / 2][side], P = [];
    for (let s = 0; s < 5200; s += 6) {
      const hd = base + (vnoise(s / 300 + c * 31, c * 7.7) - .5) * 2 + (vnoise(s / 60 + c * 5, 3.3) - .5) * .8;
      x += Math.cos(hd) * 6; z += Math.sin(hd) * 6; P.push([x, z, 2.2 + vnoise(s / 90, c * 3.1) * 3.2]);
      if (s > 60 && Math.max(Math.abs(x), Math.abs(z)) > 1760) break;
    }
    let prev = null;
    for (let k = 0; k + 1 < P.length; k++) {
      const [x0, z0, w0] = P[k], [x1, z1, w1] = P[k + 1], dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz) || 1, nx = -dz / L, nz = dx / L;
      const [d, q] = K.road(x0, z0);
      if (d < w0 + 1 && q && q[3] && !q[3].lv) {   // a road crosses the creek: a concrete low-water crossing with depth gauges
        const kk = Math.round(q[0] / 20) + ',' + Math.round(q[1] / 20);
        if (!crossAt.has(kk) && !K.town(q[0], q[1])) { crossAt.add(kk); const yaw = Math.atan2(q[4], q[5]); slabs.push([q[0], .035, q[1], yaw, q[2] * 2 + 2.4, 1, 12]);
          for (const sg of [-1, 1]) for (const e of [-1, 1]) gauges.push([q[0] - q[5] * sg * (q[2] + 1.6) + q[4] * e * 5, 0, q[1] + q[4] * sg * (q[2] + 1.6) + q[5] * e * 5, yaw, 1]); }
        prev = null; continue;
      }
      if (d < w0 + 1 || K.town(x0, z0) || K.built(x0, z0, w0)) { prev = null; continue; }
      const y = groundY(x0, z0) + .022, row = [], j = q => (hash(k, c, q) - .5) * 1.4;
      // across the bed: grass bank fading in, a muddy edge, pale gravel in the middle (a darker, damper channel down it)
      const BANK = [.3, .28, .18, 0], MUD = [.32, .27, .2, .95], GRAV = [.86, .84, .78, 1], CH = [.66, .64, .58, 1];
      for (const [o, col] of [[-w0 - 3 + j(1), BANK], [-w0 + j(2) * .5, MUD], [-w0 * .55 + j(3) * .4, GRAV], [-w0 * .1 + j(4) * .5, CH], [w0 * .2 + j(5) * .5, GRAV], [w0 + j(6) * .5, MUD], [w0 + 3 + j(7), BANK]]) {
        row.push(cb.p.length / 3); cb.p.push(x0 + nx * o, y, z0 + nz * o); cb.c.push(...lin(col[0], col[1], col[2]), col[3]); cb.uv.push((x0 + nx * o) / 2.5, (z0 + nz * o) / 2.5);
      }
      if (prev) for (let m = 0; m < 6; m++) cb.i.push(prev[m], row[m + 1], row[m], prev[m], prev[m + 1], row[m + 1]);
      prev = row;
      if (hash(k, c, 41) < .35) { const o = (hash(k, c, 42) - .5) * w0 * 1.6, r = .18 + hash(k, c, 43) * .45; bedRocks.push([x0 + nx * o, -r * .15, z0 + nz * o, k, r, r * .7, r]); }   // stones in the bed
      // trees along the banks (pecans, live oaks, the odd cedar), and scrub
      if (k % 2 === 0) for (const sg of [-1, 1]) {
        const h = hash(c * 7919 + k, sg + 5, seed); if (h > .55) continue;
        const o = sg * (w0 + 3 + h * 7), tx = x0 + nx * o, tz = z0 + nz * o;
        if (K.open(tx, tz, 3)) trees.push([tx, tz, .85 + hash(k, c, 3) * .5, hash(k, c, sg) * .85, h < .12 ? 's' : undefined]);
      }
    }
  }
  if (cb.i.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(cb.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cb.c, 4)); g.setAttribute('uv', new THREE.Float32BufferAttribute(cb.uv, 2)); g.setIndex(cb.i); g.setAttribute('normal', new THREE.Float32BufferAttribute(cb.p.map((v, k) => k % 3 === 1 ? 1 : 0), 3));
    if (!GEO.bedMat) { GEO.bedMat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
      if (typeof document !== 'undefined') { const t = new THREE.TextureLoader().load('assets/tex/gravel.jpg'); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; GEO.bedMat.map = t; } }
    const m = new THREE.Mesh(g, GEO.bedMat); m.receiveShadow = true; m.renderOrder = -1; G.add(m);
  }
  inst(G, geo('rock1', () => rockGeo(18)), bedRocks, false);
  inst(G, geo('slab', () => tint(new THREE.BoxGeometry(1, .06, 1), lin(.55, .54, .5))), slabs, false);
  inst(G, geo('gauge', gaugeGeo), gauges, sh);
  // ---- mesquites and scrub brush out on the open pasture ----
  for (let i = -55; i <= 55; i++) for (let j = -55; j <= 55; j++) {
    const x = i * 30 + hash(i, j, seed + 501) * 26, z = j * 30 + hash(i, j, seed + 502) * 26; if (Math.max(Math.abs(x), Math.abs(z)) > EDGE) continue;
    const h = hash(i, j, seed + 503), dry = dryness(x, z, seed);
    const kind = h < .05 + dry * .08 ? 'm' : h < .17 + dry * .1 ? 's' : null; if (!kind || !K.open(x, z, 4)) continue;
    trees.push([x, z, kind === 'm' ? .75 + hash(i, j, 504) * .45 : .8 + hash(i, j, 505) * .9, hash(i, j, 506) * .99, kind]);
    if (kind === 's' && hash(i, j, 507) < .5) trees.push([x + 2.5, z + 1.2, .7 + hash(i, j, 508) * .6, hash(i, j, 509) * .99, 's']);
  }
  G.userData.trees = trees;
  // ---- wildflowers along the country road shoulders (they bloom in spring: see bloom()) ----
  const FL = [[lin(.2, .3, .78), true], [lin(.88, .28, .12), true], [lin(.98, .8, .12), false]], fls = [[], [], []];
  for (const e of net.edges.values()) {
    if (!rural(e) || e.lv || e.ring) continue;
    for (const side of [-1, 1]) for (let s = 10; s < e.len - 10; s += 2.2) {
      const q = along(e.pts, e.cum, s), patch = vnoise(q[0] / 40 + 5, q[1] / 40 + side * 9);
      if (patch < .55) continue;
      const o = halfW(e) + 3.6 + hash(e.id, s * 10 | 0, side) * 7, x = q[0] - q[3] * o * side, z = q[1] + q[2] * o * side;
      if (!K.open(x, z, 1.5)) continue;
      const v = Math.floor(vnoise(q[0] / 90, q[1] / 90 + 40) * 3.2) % 3;
      fls[v].push([x, 0, z, hash(e.id, s | 0, 3) * 6, .8 + patch]);
    }
  }
  const flowerMeshes = fls.map((L, v) => inst(G, geo('fl' + v, () => flowerGeo(FL[v][0], v * 5 + 1, FL[v][1])), L, false)).filter(Boolean);
  G.userData.bloom = b => { for (const m of flowerMeshes) m.visible = b > .2; };
  // ---- cattle and horses grazing in the pastures ----
  const herds = [];
  for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
    if (herds.length >= 9) break;
    const x = i * 190 + hash(i, j, seed + 601) * 150, z = j * 190 + hash(i, j, seed + 602) * 150;
    if (hash(i, j, seed + 603) > .22 || Math.max(Math.abs(x), Math.abs(z)) > EDGE - 60 || !K.open(x, z, 30)) continue;
    herds.push({ x, z, horse: hash(i, j, seed + 604) < .3, n: 0, i, j });
  }
  const beasts = [];
  for (const hd of herds) {
    const n = hd.horse ? 2 + Math.floor(hash(hd.i, hd.j, 610) * 3) : 4 + Math.floor(hash(hd.i, hd.j, 611) * 6);
    const COAT = hd.horse ? [[.32, .17, .08], [.5, .26, .12], [.12, .1, .09], [.6, .58, .55], [.42, .3, .18]] : [[.07, .065, .06], [.07, .065, .06], [.45, .2, .1], [.6, .42, .25], [.82, .78, .7]];
    for (let k = 0; k < n; k++) {
      const a = hash(hd.i * 31 + k, hd.j, 612) * 6.28, r = 4 + hash(hd.i, hd.j * 31 + k, 613) * 18, x = hd.x + Math.cos(a) * r, z = hd.z + Math.sin(a) * r;
      if (!K.open(x, z, 8)) continue;
      const c = COAT[Math.floor(hash(k, hd.i, hd.j) * COAT.length)];
      beasts.push({ hd, x, z, tx: x, tz: z, yaw: a * 3, mode: 0, t: hash(k, hd.j, 614) * 20, pitch: 1, horse: hd.horse, col: lin(...c) });
    }
  }
  // (the red cattle are white-faced)
  const mk = horse => { const L = beasts.filter(b => b.horse === horse); if (!L.length) return null;
    const body = new THREE.InstancedMesh(geo('beast' + horse, () => beastGeo(horse)), material(), L.length), head = new THREE.InstancedMesh(geo('head' + horse, () => headGeo(horse)), material(), L.length);
    const c = new THREE.Color(); L.forEach((b, i) => { c.setRGB(...b.col); body.setColorAt(i, c); head.setColorAt(i, b.horse || b.col[0] < .1 || b.col[0] > .25 ? c : c.setRGB(.9, .88, .82)); });
    body.castShadow = head.castShadow = Q.shadows > 0; body.receiveShadow = true; G.add(body, head); return { L, body, head, horse }; };
  const herdM = [mk(false), mk(true)].filter(Boolean);
  const d = new THREE.Object3D(), pv = new THREE.Matrix4(), rz = new THREE.Matrix4(), hm = new THREE.Matrix4();
  function tickBeasts(dt) {
    for (const H of herdM) {
      H.L.forEach((b, i) => {
        b.t -= dt;
        if (b.mode === 1) {   // walking slowly to a new patch of grass
          const dx = b.tx - b.x, dz = b.tz - b.z, L = Math.hypot(dx, dz);
          if (L < .3) { b.mode = Math.random() < .7 ? 0 : 2; b.t = 8 + Math.random() * 30; }
          else { const want = Math.atan2(-dz, dx); let dy = want - b.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); b.yaw += Math.max(-dt * .8, Math.min(dt * .8, dy)); if (Math.abs(dy) < .6) { const v = Math.min(L, (b.horse ? .9 : .6) * dt); b.x += Math.cos(b.yaw) * v; b.z -= Math.sin(b.yaw) * v; } }
        } else if (b.t < 0) {   // grazing (head down) or standing about (head up): now and then wander a few metres
          const a = Math.random() * 6.28, r = 2 + Math.random() * 8, tx = b.x + Math.cos(a) * r, tz = b.z + Math.sin(a) * r;
          if (Math.hypot(tx - b.hd.x, tz - b.hd.z) < 28 && K.open(tx, tz, 8)) { b.tx = tx; b.tz = tz; b.mode = 1; } else { b.mode = b.mode ? 0 : 2; b.t = 5 + Math.random() * 20; }
        }
        const want = b.mode === 0 ? 1 : b.mode === 2 ? -.15 : .15; b.pitch += (want - b.pitch) * Math.min(1, dt * 1.5);
        const y = hillH(b.x, b.z) + (b.mode === 1 ? Math.abs(Math.sin(b.t * 6)) * .03 : 0);
        d.position.set(b.x, y, b.z); d.rotation.set(0, b.yaw, 0); d.scale.set(1, 1, 1); d.updateMatrix(); H.body.setMatrixAt(i, d.matrix);
        pv.makeTranslation(H.horse ? 1.0 : .95, H.horse ? 1.6 : 1.2, 0); rz.makeRotationZ(-b.pitch * (H.horse ? 1.05 : .9)); hm.copy(d.matrix).multiply(pv).multiply(rz); H.head.setMatrixAt(i, hm);
      });
      H.body.instanceMatrix.needsUpdate = H.head.instanceMatrix.needsUpdate = true;
    }
  }
  tickBeasts(0);
  // ---- stock ponds: brown-green water in a scraped hollow, muddy banks, an old windmill and a round stock tank ----
  const ponds = { p: [], c: [], uv: [], i: [] }, banks = { p: [], c: [], uv: [], i: [] }, towers = [], fans = [], tanks = [];
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    if (towers.length >= 6) break;
    const x = i * 260 + hash(i, j, seed + 701) * 180, z = j * 260 + hash(i, j, seed + 702) * 180;
    if (hash(i, j, seed + 703) > .3 || Math.max(Math.abs(x), Math.abs(z)) > EDGE - 40 || !K.open(x, z, 34)) continue;
    const R = 9 + hash(i, j, seed + 704) * 8, N = 28, ci = ponds.p.length / 3;
    ponds.p.push(x, .06, z); ponds.c.push(...lin(.2, .24, .17), 1); ponds.uv.push(0, 0);
    const rim = [];
    for (let k = 0; k <= N; k++) { const a = k / N * 6.283, r = R * (.78 + vnoise(Math.cos(a) * 2 + i * 3, Math.sin(a) * 2 + j * 3) * .45); rim.push([x + Math.cos(a) * r, z + Math.sin(a) * r, a]); }
    rim.forEach(([px, pz]) => { ponds.p.push(px, .06, pz); ponds.c.push(...lin(.24, .26, .19), 1); ponds.uv.push(0, 0); });
    for (let k = 0; k < N; k++) ponds.i.push(ci, ci + 2 + k, ci + 1 + k);
    // the bank: wet mud at the water's edge, dry cracked mud, fading into the grass (cattle trample it bare)
    const b0 = banks.p.length / 3;
    rim.forEach(([px, pz, a]) => { const dx = Math.cos(a), dz = Math.sin(a); for (const [o, c] of [[-.6, [.55, .45, .35, 1]], [1.6, [.85, .72, .55, 1]], [4.5, [1, .88, .68, .9]], [8, [1, .9, .7, 0]]]) { banks.p.push(px + dx * o, .045, pz + dz * o); banks.c.push(...lin(c[0], c[1], c[2]), c[3]); banks.uv.push((px + dx * o) / 10, (pz + dz * o) / 10); } });
    for (let k = 0; k < N; k++) for (let m = 0; m < 3; m++) { const a = b0 + k * 4 + m, b = b0 + (k + 1) * 4 + m; banks.i.push(a, b, a + 1, b, b + 1, a + 1); }
    const wa = hash(i, j, seed + 705) * 6.28, wx = x + Math.cos(wa) * (R + 9), wz = z + Math.sin(wa) * (R + 9);
    if (K.open(wx, wz, 3)) { towers.push([wx, 0, wz, 0, 1]); fans.push({ x: wx, z: wz, y: 9.2, a: hash(i, j, 9) * 6, v: .8 + hash(i, j, 10) * .8 }); tanks.push([wx + 4, 0, wz + 1.5, 0, 1]); }
  }
  if (ponds.i.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(ponds.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(ponds.c, 4)); g.setIndex(ponds.i);
    g.setAttribute('normal', new THREE.Float32BufferAttribute(ponds.p.map((v, k) => k % 3 === 1 ? 1 : 0), 3));
    const m = new THREE.Mesh(g, GEO.pondMat || (GEO.pondMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .12, metalness: .05, envMapIntensity: .9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })));
    m.receiveShadow = true; G.add(m);
  }
  const bm = ribbonMesh(banks, groundMat('mud', opt.tex && opt.tex.dry, .5)); if (bm) G.add(bm);
  inst(G, geo('tower', towerGeo), towers, Q.shadows > 0); inst(G, geo('tank', tankGeo), tanks, sh);
  const fanM = fans.length ? new THREE.InstancedMesh(geo('fan', fanGeo), material(), fans.length) : null;
  if (fanM) { fanM.castShadow = Q.shadows > 0; G.add(fanM); }
  const fd = new THREE.Object3D();
  const tickFans = dt => { if (!fanM) return; fans.forEach((f, i) => { f.a += dt * f.v * 2; fd.position.set(f.x, f.y, f.z + .05); fd.rotation.set(0, 0, f.a); fd.updateMatrix(); fanM.setMatrixAt(i, fd.matrix); }); fanM.instanceMatrix.needsUpdate = true; };
  tickFans(0);
  // ---- mown strips along the country roads (stripes from the mower), rough tall grass beyond ----
  const mown = { p: [], c: [], uv: [], i: [] }, tall = [[], []];
  for (const e of net.edges.values()) {
    if (!rural(e) || e.lv || e.ring || e.len < 30) continue;
    const hw = halfW(e);
    for (const side of [-1, 1]) {
      const P = [];
      for (let s = 6; s < e.len - 6; s += 3) { const q = along(e.pts, e.cum, s), x = q[0] - q[3] * (hw + 6) * side, z = q[1] + q[2] * (hw + 6) * side; P.push(K.town(x, z) || K.built(x, z, 2) || K.roadD(x, z) < hw + 2 ? null : [x, z]); }
      // two passes of the mower: a light band and a dark band, the outer edge ragged
      ribbon(mown, side > 0 ? P : P.slice().reverse(), [[-2.8, [1, 1.05, .8, 0]], [-2.6, [1, 1.05, .8, .6]], [0, [1, 1.05, .8, .6]], [.05, [.8, .9, .66, .6]], [2.4, [.8, .9, .66, .55]], [3, [.8, .9, .66, 0]]], hillH, .5, e.id);
      for (let s = 8; s < e.len - 8; s += 2.5) { const h = hash(e.id, s * 10 | 0, side + 3); if (h > .45) continue; const q = along(e.pts, e.cum, s), o = hw + 9.3 + h * 6, x = q[0] - q[3] * o * side, z = q[1] + q[2] * o * side; if (K.open(x, z, 1)) tall[h < .2 ? 0 : 1].push([x, hillH(x, z), z, h * 60, .8 + h, .8 + h * 1.4, .8 + h]); }
    }
  }
  const mm = ribbonMesh(mown, groundMat('mown', opt.tex && opt.tex.grass, .25)); if (mm) G.add(mm);
  // ---- vacant lots in town: a mown edge, tall weeds in the middle, tyre tracks in, a For Sale sign on some, worn footpaths ----
  const vac = { p: [], c: [], uv: [], i: [] }, paths = { p: [], c: [], uv: [], i: [] }, signs = [], seen = [];
  for (const e of net.edges.values()) {
    if (e.lv || e.ring || e.len < 30 || !K.town(e.cx, e.cz)) continue;
    const hw = halfW(e);
    for (const side of [-1, 1]) for (let s = 16; s < e.len - 16; s += 22) {
      const q = along(e.pts, e.cum, s), tx = q[2], tz = q[3], nx = -tz * side, nz = tx * side, front = hw + 3.6, D = 26, W = 20;
      const cx = q[0] + nx * (front + D / 2), cz = q[1] + nz * (front + D / 2);
      const corners = [[-W / 2, 0], [W / 2, 0], [W / 2, D], [-W / 2, D], [0, D / 2]].map(([a, d]) => [q[0] + tx * a + nx * (front + d), q[1] + tz * a + nz * (front + d)]);
      const inLot = (o, x, z) => { const dx = x - o[0], dz = z - o[1]; return Math.abs(dx * o[2] + dz * o[3]) < W / 2 + 1 && Math.abs(dx * o[4] + dz * o[5]) < D / 2 + 1; };
      if (!K.town(cx, cz) || seen.some(o => Math.hypot(o[0] - cx, o[1] - cz) < 22 || corners.some(([x, z]) => inLot(o, x, z)) || o[6].some(([x, z]) => inLot([cx, cz, tx, tz, nx, nz], x, z)))) continue;
      if (corners.some(([x, z]) => K.built(x, z, 3) || K.roadD(x, z) < 1.2 || !K.town(x, z))) continue;
      if (K.roadD(cx, cz) < 8) continue;
      seen.push([cx, cz, tx, tz, nx, nz, corners]);
      const h = hash(e.id, s | 0, side + 11);
      // the lot: a mown band round the edge, rough weeds inside
      const quad = (a0, a1, d0, d1, col) => { const k = vac.p.length / 3; for (const [a, d] of [[a0, d0], [a1, d0], [a1, d1], [a0, d1]]) { const x = q[0] + tx * a + nx * (front + d), z = q[1] + tz * a + nz * (front + d); vac.p.push(x, .03, z); vac.c.push(...lin(col[0], col[1], col[2]), col[3]); vac.uv.push(x / 10, z / 10); } vac.i.push(k, k + 2, k + 1, k, k + 3, k + 2); };
      quad(-W / 2, W / 2, .3, D, [1.05, 1.2, .85, .7]);
      quad(-W / 2 + 2.2, W / 2 - 2.2, 2.6, D - 2.2, [1.3, 1.18, .78, .85]);
      for (let k = 0; k < 26; k++) { const a = (hash(e.id, k, s | 0) - .5) * (W - 5), d = 3 + hash(s | 0, k, e.id) * (D - 6); tall[k % 2].push([q[0] + tx * a + nx * (front + d), 0, q[1] + tz * a + nz * (front + d), k, .9 + hash(k, s | 0) * .6, 1 + hash(k, e.id) * 1.2, .9 + hash(k, s | 0) * .6]); }
      // tyre tracks: someone drives in now and then
      if (h < .5) for (const o of [-.8, .8]) quad(-3 + o - .25, -3 + o + .25, .3, 9 + h * 8, [.7, .6, .45, .75]);
      if (h > .65) { const x = q[0] + tx * (W / 2 - 2) + nx * (front + 1.2), z = q[1] + tz * (W / 2 - 2) + nz * (front + 1.2); signs.push([x, 0, z, Math.atan2(nx, nz), 1]); }
      // a worn footpath where people cut across: corner to corner when the lot backs onto another street
      const back = [q[0] + nx * (front + D + 6), q[1] + nz * (front + D + 6)], sideP = [q[0] + tx * (W / 2 + 6) + nx * (front + D / 2), q[1] + tz * (W / 2 + 6) + nz * (front + D / 2)];
      const to = K.roadD(back[0], back[1]) < 6 ? [W * (h - .5) * .6, D] : K.roadD(sideP[0], sideP[1]) < 6 ? [W / 2, D * .6] : null;
      if (to) {
        const P = [], a0 = -W * .3, bend = (h - .5) * 5;
        for (let k = 0; k <= 12; k++) { const t = k / 12, a = a0 + (to[0] - a0) * t + Math.sin(t * Math.PI) * bend, d = .3 + (to[1] - .3) * t; P.push([q[0] + tx * a + nx * (front + d), q[1] + tz * a + nz * (front + d)]); }
        ribbon(paths, P, [[-1, [1.1, .95, .75, 0]], [-.35, [1.15, 1, .78, .75]], [.35, [1.15, 1, .78, .75]], [1, [1.1, .95, .75, 0]]], () => .036, .3, e.id + s);
      }
    }
  }
  const vm = ribbonMesh(vac, groundMat('vac', opt.tex && opt.tex.dry, .25)); if (vm) G.add(vm);
  const pm = ribbonMesh(paths, groundMat('path', opt.tex && opt.tex.dry, .3)); if (pm) { pm.renderOrder = 0; G.add(pm); }
  tall.forEach((L, v) => inst(G, geo('weed' + v, () => weedGeo(v * 9 + 4, v ? lin(.6, .55, .36) : lin(.42, .46, .26))), L, false));
  if (signs.length && saleMaterial()) { const sg = geo('sale', saleGeo); const b = inst(G, sg.board, signs, sh); if (b) b.material = saleMaterial(); inst(G, sg.posts, signs, false); }
  // ---- the roads out of town carry on over the hills to the horizon (two lanes, gravel shoulders, through rock cuts) ----
  const far = { p: [], c: [], uv: [], i: [] }, farLine = { p: [], c: [], uv: [], i: [] };
  for (const c of CORR) {
    if (c === opt.rail) continue;   // (the railroad draws its own track)
    const P = []; for (let k = 0; k + 1 < c.length; k++) { const a = c[k], b = c[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let t = 0; t < L; t += 6) P.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]); } P.push(c.at(-1));
    ribbon(far, P, [[-6.5, [.5, .47, .4, 0]], [-5.2, [.52, .49, .42, 1]], [-3.6, [.24, .24, .25, 1]], [3.6, [.24, .24, .25, 1]], [5.2, [.52, .49, .42, 1]], [6.5, [.5, .47, .4, 0]]], (x, z) => hillH(x, z) + .05);
    const D = []; for (let k = 0; k < P.length; k++) D.push(k % 2 ? P[k] : null);   // dashed yellow down the middle
    ribbon(farLine, D.map((p, k) => p || (D[k + 1] ? P[k] : null)), [[-.08, [.85, .65, .1, 1]], [.08, [.85, .65, .1, 1]]], (x, z) => hillH(x, z) + .07);
  }
  // the fine strip of hillside along each road through the hills: the road cut with its rock faces (drawn with the ground's own look)
  if (opt.groundMat) for (const c of CORR) {
    const P = []; for (let k = 0; k + 1 < c.length; k++) { const a = c[k], b = c[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let t = 0; t < L; t += 5) P.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]); }
    const OFF = [-CUT_BAND, -70, -55, -42, -32, -25, -20, -16, -13, -11, -9.5, -8, -5, 0, 5, 8, 9.5, 11, 13, 16, 20, 25, 32, 42, 55, 70, CUT_BAND];
    const pos = [], idx = []; let rows = 0;
    for (let k = 0; k < P.length; k++) {
      const [x, z] = P[k]; if (Math.max(Math.abs(x), Math.abs(z)) < HILL0 - 120) continue;
      const a = P[Math.max(0, k - 1)], b = P[Math.min(P.length - 1, k + 1)], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = -dz / L, nz = dx / L;
      for (const o of OFF) { const px = x + nx * o, pz = z + nz * o; pos.push(px, hillH(px, pz), pz); }
      if (rows) { const r0 = (rows - 1) * OFF.length, r1 = rows * OFF.length; for (let m = 0; m + 1 < OFF.length; m++) idx.push(r0 + m, r1 + m, r1 + m + 1, r0 + m, r1 + m + 1, r0 + m + 1); }
      rows++;
    }
    if (rows > 1) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); g.setIndex(idx); g.computeVertexNormals(); const m = new THREE.Mesh(g, opt.groundMat); m.receiveShadow = true; G.add(m); }
  }
  const fmat = GEO.farMat || (GEO.farMat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, roughness: .9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  const fr = ribbonMesh(far, fmat), fl = ribbonMesh(farLine, fmat); if (fr) G.add(fr); if (fl) { fl.renderOrder = 0; G.add(fl); }
  // ---- a high-voltage line across the countryside: H-frame poles every 140 m, three sagging conductors and two shield wires ----
  const hf = [], hw = [];
  {
    const side = Math.floor(hash(seed, 801) * 4), off = 1250 + hash(seed, 802) * 220, P = [];
    for (let t = -3200; t <= 3200; t += 140) { const w = off + (vnoise(t / 900, seed % 31) - .5) * 160, x = side < 2 ? t : (side === 2 ? -w : w), z = side < 2 ? (side ? -w : w) : t; P.push([x, z]); }
    let last = null;
    for (let k = 0; k < P.length; k++) {
      let [x, z] = P[k]; const a = P[Math.max(0, k - 1)], b = P[Math.min(P.length - 1, k + 1)], yaw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]) + Math.PI / 2;
      if (K.roadD(x, z) < 8 || K.town(x, z) || K.built(x, z, 6) || K.inLake(x, z, 6)) { last = null; continue; }   // never in the road or in town (the line just skips a pole)
      const y = groundY(x, z), cy = Math.cos(yaw), sy = Math.sin(yaw);
      hf.push([x, y, z, yaw, 1]);
      if (last) {
        const arms = [[-3.6, 13.75, .025], [0, 13.75, .025], [3.6, 13.75, .025], [-2.8, 17.9, .012], [2.8, 17.9, .012]];
        for (const [o, h] of arms) {
          const x0 = last.x + last.cy * o, z0 = last.z - last.sy * o, y0 = last.y + h, x1 = x + cy * o, z1 = z - sy * o, y1 = y + h, L = Math.hypot(x1 - x0, z1 - z0), sag = L * .03;
          let px = x0, py = y0, pz = z0;
          for (let i = 1; i <= 10; i++) { const t = i / 10, nx = x0 + (x1 - x0) * t, ny = y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * sag * (h > 15 ? .8 : 1), nz = z0 + (z1 - z0) * t; hw.push(px, py, pz, nx, ny, nz); px = nx; py = ny; pz = nz; }
        }
      }
      last = { x, y, z, cy, sy };
    }
  }
  inst(G, geo('hframe', hframeGeo), hf, Q.shadows > 0);
  if (hw.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(hw, 3)); const wl = new THREE.LineSegments(g, GEO.hvMat || (GEO.hvMat = new THREE.LineBasicMaterial({ color: 0x3e3f40 }))); G.add(wl); G.userData.hv = wl; }
  // ---- cedar-covered hill slopes (thick on the steep ground), a few oaks in the hollows ----
  const hillTrees = [];
  for (let i = -75; i <= 75; i++) for (let j = -75; j <= 75; j++) {
    const x = i * 34 + hash(i, j, seed + 901) * 30, z = j * 34 + hash(i, j, seed + 902) * 30, m = Math.max(Math.abs(x), Math.abs(z));
    if (m < HILL0 - 20 || m > 2550) continue;
    const brake = vnoise(x / 160 + 5, z / 160) * .7 + slopeAt(x, z) * 1.2, h = hash(i, j, seed + 903);
    if (h > (brake - .05) * rich * 1.3 || K.roadD(x, z) < 12) continue;
    const y = hillH(x, z), n = 1 + Math.floor(hash(i, j, seed + 904) * 3);
    for (let k = 0; k < n; k++) { const tx = x + (hash(i, j, 910 + k) - .5) * 14, tz = z + (hash(j, i, 910 + k) - .5) * 14; hillTrees.push([tx, tz, .8 + hash(i, j, 920 + k) * .5, .72 + hash(i, k, 921) * .27, undefined, groundY(tx, tz) - .2]); }
    if (hash(i, j, 930) < .08) hillTrees.push([x + 6, z - 4, 1, hash(i, j, 931) * .6, undefined, groundY(x + 6, z - 4) - .2]);
  }
  const cap = Q.shadows > 0 ? 9000 : 3500, every = Math.max(1, hillTrees.length / cap);   // (thinned evenly all the way round)
  G.userData.trees = G.userData.trees.concat(hillTrees.filter((_, k) => Math.floor(k / every) !== Math.floor((k - 1) / every)));
  // ---- the country highways: rumble strips on the shoulder, white delineator posts, mile markers, guardrails on the bends ----
  const rum = { p: [], uv: [], i: [] }, dels = [], delGlow = [], miles = [], rails = [], railPosts = [];
  for (const e of net.edges.values()) {
    if (!rural(e) || e.lv || e.ring || e.len < 40) continue;
    const hw = halfW(e);
    for (const side of [-1, 1]) {
      // rumble strip: just outside the edge line, a groove every 30 cm (one textured strip)
      let prev = null;
      for (let s = 3; s <= e.len - 3; s += 4) {
        const q = along(e.pts, e.cum, s), row = [];
        for (const o of [hw + .15, hw + .55]) { row.push(rum.p.length / 3); rum.p.push(q[0] - q[3] * o * side, .031, q[1] + q[2] * o * side); rum.uv.push(s / .3, o === hw + .15 ? 0 : 1); }
        if (prev) rum.i.push(prev[0], row[0], row[1], prev[0], row[1], prev[1]); prev = row;
      }
      for (let s = 20 + hash(e.id, side, 51) * 30; s < e.len - 10; s += 60) {   // delineators: a white post with a reflector facing the traffic
        const q = along(e.pts, e.cum, s), o = hw + 3.7, x = q[0] - q[3] * o * side, z = q[1] + q[2] * o * side; if (!K.open(x, z, .5) && !K.town(x, z)) continue;
        dels.push([x, 0, z, Math.atan2(-q[3], q[2]) + (side > 0 ? 0 : Math.PI), 1]); delGlow.push([x, 0, z, Math.atan2(-q[3], q[2]) + (side > 0 ? 0 : Math.PI), 1]);
      }
      if (side > 0) for (let s = 120 + hash(e.id, 52) * 200; s < e.len - 20; s += 400) { const q = along(e.pts, e.cum, s), o = hw + 4.2; miles.push([q[0] - q[3] * o, 0, q[1] + q[2] * o, Math.atan2(-q[3], q[2]), 1]); }
      // guardrail round the outside of the tighter bends
      let run = null;
      for (let s = 15; s < e.len - 15; s += 2) {
        const a = along(e.pts, e.cum, s - 12), b = along(e.pts, e.cum, s + 12); let d = Math.atan2(b[3], b[2]) - Math.atan2(a[3], a[2]); d = Math.atan2(Math.sin(d), Math.cos(d));
        const R = 24 / Math.max(1e-4, Math.abs(d)), outside = d * side < 0;   // (turning one way: the rail goes on the other side)
        const q = along(e.pts, e.cum, s), o = hw + 2.9, x = q[0] - q[3] * o * side, z = q[1] + q[2] * o * side;
        if (R < 320 && outside && !K.town(x, z)) { railPosts.push([x, 0, z, Math.atan2(-q[3], q[2]), 1]); if (run) rails.push([(run[0] + x) / 2, 0, (run[1] + z) / 2, Math.atan2(-(z - run[1]), x - run[0]), Math.hypot(x - run[0], z - run[1]), 1, 1]); run = [x, z]; }
        else run = null;
      }
    }
  }
  // guardrails each side of a low-water crossing too (a drop into the creek)
  for (const sl of slabs) for (const sg of [-1, 1]) for (let f = -9; f <= 9; f += 2) {
    const yaw = sl[3], dx = Math.sin(yaw), dz = Math.cos(yaw), nx = dz, nz = -dx, o = sl[4] / 2 + .4, x = sl[0] + dx * f + nx * o * sg, z = sl[2] + dz * f + nz * o * sg;
    railPosts.push([x, 0, z, yaw - Math.PI / 2, 1]); if (f > -9) { const px = x - dx * 2, pz = z - dz * 2; rails.push([(px + x) / 2, 0, (pz + z) / 2, yaw - Math.PI / 2, 2, 1, 1]); }
  }
  if (rum.i.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(rum.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(rum.uv, 2)); g.setIndex(rum.i);
    g.setAttribute('normal', new THREE.Float32BufferAttribute(rum.p.map((v, k) => k % 3 === 1 ? 1 : 0), 3));
    if (!GEO.rumMat && typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = 16; c.height = 4; const x = c.getContext('2d'); x.fillStyle = 'rgba(0,0,0,0)'; x.fillRect(0, 0, 16, 4); x.fillStyle = 'rgba(20,20,22,.55)'; x.fillRect(0, 0, 6, 4);
      const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; GEO.rumMat = new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: .9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }); }
    if (GEO.rumMat) { const m = new THREE.Mesh(g, GEO.rumMat); m.receiveShadow = true; G.add(m); }
  }
  inst(G, geo('delPost', () => tint(new THREE.BoxGeometry(.1, 1.15, .06).translate(0, .57, 0), lin(.92, .92, .9))), dels, false);
  inst(G, geo('milePost', () => merge([tint(new THREE.BoxGeometry(.06, 1.3, .06).translate(0, .65, 0), lin(.55, .56, .58)), tint(new THREE.BoxGeometry(.03, .55, .3).translate(.04, 1.3, 0), lin(.05, .38, .2)), tint(new THREE.BoxGeometry(.032, .3, .2).translate(.045, 1.27, 0), lin(.9, .9, .88))])), miles, false);
  inst(G, geo('railPost', () => tint(new THREE.BoxGeometry(.15, .8, .15).translate(0, .4, 0), lin(.6, .58, .5))), railPosts, false);
  inst(G, geo('rail', () => tint(new THREE.BoxGeometry(1, .32, .08).translate(0, .62, .1), lin(.72, .74, .75))), rails, Q.shadows > 1);
  if (delGlow.length) { GEO.delGlowMat = GEO.delGlowMat || new THREE.MeshBasicMaterial({ color: 0x664a14, toneMapped: false });
    const m = new THREE.InstancedMesh(geo('delGlow', () => new THREE.BoxGeometry(.08, .18, .02).translate(0, 1, .04)), GEO.delGlowMat, delGlow.length), d = new THREE.Object3D();
    delGlow.forEach((q, i) => { d.position.set(q[0], q[1], q[2]); d.rotation.set(0, q[3] - Math.PI / 2, 0); d.updateMatrix(); m.setMatrixAt(i, d.matrix); }); G.add(m); }
  G.userData.glow = n => { if (GEO.delGlowMat) GEO.delGlowMat.color.setRGB(.35 + n * 1.6, .26 + n * 1.1, .08 + n * .3); };
  // ---- the lake: open water that ripples and reflects the sky, a pale limestone and gravel shore, bald cypresses along
  // the water, a wooden dock with a fishing boat ----
  { const L = K.lake, sd = L.seed, N = 64, wp = [L.x, .07, L.z], wi = [], sh = { p: [], c: [], uv: [], i: [] }, cyp = [];
    for (let k = 0; k <= N; k++) { const a = k / N * 6.2832, r = L.r(a); wp.push(L.x + Math.cos(a) * r, .07, L.z + Math.sin(a) * r); }
    for (let k = 0; k < N; k++) wi.push(0, k + 2, k + 1);
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); wg.setIndex(wi);
    wg.setAttribute('normal', new THREE.Float32BufferAttribute(wp.map((v, k) => k % 3 === 1 ? 1 : 0), 3));
    wg.setAttribute('uv', new THREE.Float32BufferAttribute(wp.flatMap((v, k) => k % 3 === 0 ? [v / 7.3] : k % 3 === 2 ? [v / 6.1] : []), 2));
    if (!GEO.lakeMat) {
      GEO.lakeMat = new THREE.MeshStandardMaterial({ color: 0x1d3f3c, roughness: .12, metalness: .15, envMapIntensity: .9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
      if (typeof document !== 'undefined') {   // a ripple normal map, scrolled by the wind (see tick)
        const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S; const x = cv.getContext('2d'), img = x.createImageData(S, S);
        const H = (u, v) => Math.sin(u * 6.2832 * 3 + Math.sin(v * 6.2832 * 2) * 1.3) * .5 + Math.sin(v * 6.2832 * 5 + u * 6.2832 * 2) * .3 + Math.sin((u + v) * 6.2832 * 7) * .2;
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const u = i / S, v = j / S, e = 1 / S, dx = (H(u + e, v) - H(u - e, v)) * 1.2, dy = (H(u, v + e) - H(u, v - e)) * 1.2, o = (j * S + i) * 4;
          img.data[o] = 128 + dx * 60; img.data[o + 1] = 128 + dy * 60; img.data[o + 2] = 255; img.data[o + 3] = 255; }
        x.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; GEO.lakeMat.normalMap = t; GEO.lakeMat.normalScale = new THREE.Vector2(.35, .35);
      }
    }
    const wm = new THREE.Mesh(wg, GEO.lakeMat); wm.receiveShadow = true; G.add(wm);
    // the shore: wet dark edge, pale limestone and gravel, fading into the grass
    let prev = null;
    for (let k = 0; k <= N; k++) { const a = k / N * 6.2832, r = L.r(a), row = [];
      for (const [o, c] of [[-2, [.3, .3, .26, 1]], [1, [.62, .6, .54, 1]], [5 + vnoise(a * 4, 3) * 4, [.72, .7, .64, .9]], [12, [.6, .58, .45, 0]]]) { const px = L.x + Math.cos(a) * (r + o), pz = L.z + Math.sin(a) * (r + o); row.push(sh.p.length / 3); sh.p.push(px, .05, pz); sh.c.push(...lin(c[0], c[1], c[2]), c[3]); sh.uv.push(px / 10, pz / 10); }
      if (prev) for (let m = 0; m < 3; m++) sh.i.push(prev[m], row[m + 1], row[m], prev[m], prev[m + 1], row[m + 1]); prev = row;
      if (k % 3 === 0 && hash(k, sd, 961) < .7) { const o = 2 + hash(k, sd, 962) * 6; cyp.push([L.x + Math.cos(a) * (r + o), L.z + Math.sin(a) * (r + o)]); }
    }
    const sm = ribbonMesh(sh, groundMat('shore', opt.tex && opt.tex.dry, .3)); if (sm) G.add(sm);
    // bald cypresses: tall, narrow, feathery cones standing at the water's edge, their knees in the shallows
    inst(G, geo('cypress', () => merge([tint(new THREE.CylinderGeometry(.25, .7, 4, 7).translate(0, 2, 0), lin(.4, .3, .22)), tint(new THREE.ConeGeometry(2.8, 13, 9).translate(0, 10, 0), lin(.24, .3, .17), .3, 3), tint(new THREE.ConeGeometry(2.2, 7, 8).translate(.6, 7, .4), lin(.26, .3, .16), .3, 5)])),
      cyp.map(([x, z], k) => [x, 0, z, k * 1.3, .8 + hash(k, sd, 963) * .5]), Q.shadows > 0);
    // a wooden dock out into the water and a small boat tied up beside it
    { const a = hash(sd, 964) * 6.2832, r = L.r(a), dx = -Math.cos(a), dz = -Math.sin(a), bx = L.x + Math.cos(a) * (r + 3), bz = L.z + Math.sin(a) * (r + 3), yaw = Math.atan2(-dz, dx);
      inst(G, geo('dock', () => merge([tint(new THREE.BoxGeometry(14, .15, 2.2).translate(7, .55, 0), lin(.5, .4, .3)), ...[0, 3.5, 7, 10.5, 14].flatMap(x => [-1, 1].map(s2 => tint(new THREE.CylinderGeometry(.1, .1, 1.2, 5).translate(x, .1, s2), lin(.35, .28, .2))))])), [[bx, 0, bz, yaw, 1]], Q.shadows > 0);
      inst(G, geo('boat', () => merge([tint(new THREE.BoxGeometry(4, .5, 1.5).translate(0, .25, 0), lin(.85, .85, .82)), tint(new THREE.BoxGeometry(3.4, .1, 1.2).translate(0, .52, 0), lin(.2, .45, .3)), tint(new THREE.BoxGeometry(.3, .5, .4).translate(-1.9, .55, 0), lin(.1, .1, .1))])), [[bx + dx * 9 - dz * 2, .02, bz + dz * 9 + dx * 2, yaw + .2, 1]], false); }
    G.userData.lake = L; G.userData.inLake = K.inLake;
  }
  G.userData.vacant = seen;   // (for the footpaths: where the empty lots are)
  G.userData.animals = beasts.length; G.userData.info = { hf: hf.slice(20, 23).map(t => [t[0] | 0, t[2] | 0]), corr: CORR.map(c => c[Math.min(c.length - 1, 12)].map(v => v | 0)), ponds: towers.map(t => [t[0] | 0, t[2] | 0]), vacant: seen.slice(0, 4).map(v => [v[0] | 0, v[1] | 0]), creekTris: cb.i.length / 3, creekAt: [cb.p[3000], cb.p[3002]], herdAt: herds.slice(0, 3).map(h => [h.x | 0, h.z | 0]), crossings: slabs.length, guards: guards.length, gates: gates.length, posts: posts.length, rocks: rocks.reduce((a, l) => a + l.length, 0), herds: herds.length, beasts: beasts.length, trees: trees.length, flowers: fls.map(l => l.length) };
  G.userData.tick = (dt, wind = .3, t = 0) => { tickFans(dt); if (dt > 0) tickBeasts(Math.min(dt, .5)); if (GEO.lakeMat && GEO.lakeMat.normalMap) { const o = GEO.lakeMat.normalMap.offset; o.x = (o.x + dt * (.004 + wind * .02)) % 1; o.y = (o.y + dt * (.002 + wind * .008)) % 1; GEO.lakeMat.normalScale.setScalar(.08 + wind * .22); } };
  return G;
}
