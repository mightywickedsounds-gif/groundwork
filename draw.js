// Everything you see: roads, junctions, markings, buildings, trees, cars, people, signals.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ONEWAY_W, WALK_W, LANE_W, along, halfW, laneOff, rng, closestOnPoly, edgeH, FLAT, HUMP_H, HUMP_L } from './net.js';
import { frame as FR, layout as LAYOUT, entries as ENTRIES, pumpZone } from './parking.js';
import { WET } from './weather.js';


const Y_ROAD = .03, Y_WALK = .16, Y_MARK = .045;
export const hwOf = halfW;

// ---------- geometry builder ----------
class Geo {
  // color: per-vertex colours (col, else this.cur); aux: a road attribute per vertex (this.curX: age, lane layout, near a stop line)
  constructor(color = false, aux = false) { this.p = []; this.n = []; this.uv = []; this.c = color ? [] : null; this.x = aux ? [] : null; this.i = []; this.cur = null; this.curX = [1, 0, 0]; }
  v(x, y, z, nx = 0, ny = 1, nz = 0, u = x / 10, w = z / 10, col) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, w); if (this.c) this.c.push(...(col || this.cur || [1, 1, 1])); if (this.x) this.x.push(...this.curX); return this.p.length / 3 - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  // flat quad on the ground, points [x,z]; winding fixed so it faces up
  flat(a, b, c, d, y, col) { const i = this.v(a[0], y, a[1], 0, 1, 0, undefined, undefined, col), j = this.v(b[0], y, b[1], 0, 1, 0, undefined, undefined, col), k = this.v(c[0], y, c[1], 0, 1, 0, undefined, undefined, col), l = this.v(d[0], y, d[1], 0, 1, 0, undefined, undefined, col); this.up(i, j, k); this.up(i, k, l); }
  up(a, b, c) { const P = this.p; const ux = P[b * 3] - P[a * 3], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vz = P[c * 3 + 2] - P[a * 3 + 2]; if (ux * vz - uz * vx > 0) this.i.push(a, c, b); else this.i.push(a, b, c); }
  // vertical wall between two ground points
  wall(a, b, y0, y1) {
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = dz / L, nz = -dx / L;
    const i = this.v(a[0], y0, a[1], nx, 0, nz), j = this.v(b[0], y0, b[1], nx, 0, nz), k = this.v(b[0], y1, b[1], nx, 0, nz), l = this.v(a[0], y1, a[1], nx, 0, nz);
    this.i.push(i, k, j, i, l, k); this.i.push(i, j, k, i, k, l);
  }
  wallY(a, b, y0, ya, yb) {   // a wall whose top runs from height ya at a to yb at b
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = dz / L, nz = -dx / L;
    const i = this.v(a[0], y0, a[1], nx, 0, nz), j = this.v(b[0], y0, b[1], nx, 0, nz), k = this.v(b[0], yb, b[1], nx, 0, nz), l = this.v(a[0], ya, a[1], nx, 0, nz);
    this.i.push(i, k, j, i, l, k); this.i.push(i, j, k, i, k, l);
  }
  fan(c, ring, y) { const ci = this.v(c[0], y, c[1]); const ids = ring.map(p => this.v(p[0], y, p[1])); for (let k = 0; k < ids.length; k++) this.up(ci, ids[k], ids[(k + 1) % ids.length]); }
  // strip between two polylines of equal length
  strip(A, B, y, col) { for (let k = 0; k + 1 < A.length; k++) this.flat(A[k], A[k + 1], B[k + 1], B[k], y, col); }
  // like strip, but the texture runs along it: u = metres along / size, v = metres across / size (sidewalk panels line up)
  stripUV(A, B, y, size = 1.5) {
    let u = 0;
    for (let k = 0; k + 1 < A.length; k++) {
      const m0 = [(A[k][0] + B[k][0]) / 2, (A[k][1] + B[k][1]) / 2], m1 = [(A[k + 1][0] + B[k + 1][0]) / 2, (A[k + 1][1] + B[k + 1][1]) / 2], du = Math.hypot(m1[0] - m0[0], m1[1] - m0[1]) / size;
      const w0 = Math.hypot(B[k][0] - A[k][0], B[k][1] - A[k][1]) / size, w1 = Math.hypot(B[k + 1][0] - A[k + 1][0], B[k + 1][1] - A[k + 1][1]) / size;
      const i = this.v(A[k][0], y, A[k][1], 0, 1, 0, u, 0), j = this.v(A[k + 1][0], y, A[k + 1][1], 0, 1, 0, u + du, 0), l = this.v(B[k + 1][0], y, B[k + 1][1], 0, 1, 0, u + du, w1), m = this.v(B[k][0], y, B[k][1], 0, 1, 0, u, w0);
      this.up(i, j, l); this.up(i, l, m); u += du;
    }
  }
  append(o) { const k = this.p.length / 3; this.p.push(...o.p); this.n.push(...o.n); this.uv.push(...o.uv); if (this.c) this.c.push(...(o.c || o.p.map(() => 1))); if (this.x) this.x.push(...(o.x || o.p.map((_, j) => j % 3 ? 0 : 1))); for (const i of o.i) this.i.push(i + k); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.c) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.x) g.setAttribute('aRoad', new THREE.Float32BufferAttribute(this.x, 3));
    g.setIndex(this.i); return g;
  }
}
function normals(pts) { const n = pts.length, out = []; for (let i = 0; i < n; i++) { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)]; let dx = b[0] - a[0], dz = b[1] - a[1]; const L = Math.hypot(dx, dz) || 1; out.push([-dz / L, dx / L]); } return out; }
const off = (pts, nr, o) => pts.map((p, i) => [p[0] + nr[i][0] * o, p[1] + nr[i][1] * o]);
function cumOf(pts) { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return c; }
function cutPts(pts, cum, s0, s1) { const out = [along(pts, cum, s0).slice(0, 2)]; for (let i = 0; i < pts.length; i++) if (cum[i] > s0 + .05 && cum[i] < s1 - .05) out.push(pts[i]); out.push(along(pts, cum, s1).slice(0, 2)); return out; }
function lineX(p, d, q, e) { const den = d[0] * e[1] - d[1] * e[0]; if (Math.abs(den) < 1e-4) return null; const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den; const u = ((q[0] - p[0]) * d[1] - (q[1] - p[1]) * d[0]) / den; return [t, u]; }
function quad(a, c, b, K) { const out = []; for (let i = 0; i <= K; i++) { const t = i / K, u = 1 - t; out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); } return out; }
// rounded corner between two road edges (A heading back along dA, B along dB); C = junction centre.
// A proper curb return when the edges meet in front of the junction, else a smooth arc round the centre (no spikes)
function corner(A, dA, B, dB, C, K = 8) {
  const x = lineX(A, dA, B, dB), rA = Math.hypot(A[0] - C[0], A[1] - C[1]), rB = Math.hypot(B[0] - C[0], B[1] - C[1]);
  if (x && x[0] < .3 && x[1] < .3 && x[0] > -40 && x[1] > -40) {
    const c = [A[0] + dA[0] * x[0], A[1] + dA[1] * x[0]];
    if (Math.hypot(c[0] - C[0], c[1] - C[1]) < Math.max(rA, rB) * 1.02) return quad(A, c, B, K);
  }
  let a0 = Math.atan2(A[1] - C[1], A[0] - C[0]), a1 = Math.atan2(B[1] - C[1], B[0] - C[0]);
  while (a1 < a0) a1 += Math.PI * 2;
  const out = [];
  for (let i = 0; i <= K; i++) { const t = i / K, a = a0 + (a1 - a0) * t, r = rA + (rB - rA) * t; out.push([C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r]); }
  out[0] = A; out[K] = B; return out;
}
// dashes along a polyline
function dashes(G, pts, w, dash, gap, y, start = 0) {
  const cum = cumOf(pts), L = cum[cum.length - 1];
  for (let s = start; s < L; s += dash + gap) { const e = Math.min(L, s + dash); if (e - s < .3) break; line(G, cutPts(pts, cum, s, e), w, y); }
}
function line(G, pts, w, y) { if (pts.length < 2) return; const nr = normals(pts); G.strip(off(pts, nr, -w / 2), off(pts, nr, w / 2), y); }

// ---------- textures ----------
function canvasTex(size, draw, repeat = true) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); draw(g, size);
  const t = new THREE.CanvasTexture(c); if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function noiseFill(g, S, base, amp, n, seed = 1) {
  g.fillStyle = base; g.fillRect(0, 0, S, S); let s = seed;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) { const v = (r() - .5) * amp; g.fillStyle = `rgba(${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${Math.abs(v)})`; const z = 1 + r() * 2.5; g.fillRect(r() * S, r() * S, z, z); }
}
// one 1.5 m sidewalk panel (512 px): fine aggregate, a broom finish across the walk, tooled joints with smooth borders
function walkTex(joints) {
  const S = 512, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d');
  let sd = 9; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  g.fillStyle = '#c9c5bb'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 26000; i++) { const v = r(); g.fillStyle = v < .5 ? `rgba(90,84,74,${.05 + r() * .1})` : `rgba(255,252,245,${.05 + r() * .1})`; const z = .8 + r() * 1.6; g.fillRect(r() * S, r() * S, z, z); }
  for (let i = 0; i < 520; i++) { const x = r() * S, a = .025 + r() * .035; g.strokeStyle = r() < .5 ? `rgba(70,64,56,${a})` : `rgba(255,255,255,${a})`; g.lineWidth = .6 + r(); g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (r() - .5) * 10, S); g.stroke(); }   // broom marks across the walk
  for (let i = 0; i < 7; i++) { const x = r() * S, y = r() * S, rr = 10 + r() * 40, gr = g.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, `rgba(80,74,64,${.04 + r() * .05})`); gr.addColorStop(1, 'rgba(80,74,64,0)'); g.fillStyle = gr; g.fillRect(x - rr, y - rr, 2 * rr, 2 * rr); }   // faint stains
  if (joints) {
    for (const [x, y, w, h] of [[0, 0, S, 22], [0, S - 22, S, 22], [0, 0, 22, S], [S - 22, 0, 22, S]]) { g.fillStyle = 'rgba(232,228,220,.35)'; g.fillRect(x, y, w, h); }   // the trowelled border of each panel
    g.fillStyle = 'rgba(58,54,48,.85)'; g.fillRect(0, 0, S, 4); g.fillRect(0, 0, 4, S);
    g.fillStyle = 'rgba(58,54,48,.4)'; g.fillRect(0, 4, S, 2); g.fillRect(4, 0, 2, S);
  }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
// photo textures (Poly Haven, CC0), shrunk for the web
const TL = typeof document !== 'undefined' ? new THREE.TextureLoader() : null;
function photo(f, aniso, srgb = true) {
  const t = TL.load('assets/tex/' + f + '.jpg'); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}
// surface detail (round 58): <name>_d.jpg holds a surface's bumps (red, green = which way it leans) and its roughness
// (blue) in one picture, made by tools/textures/make_maps.py. Loaded once; a material that lays it out at another size
// gets a copy that shares the picture (and its memory on the graphics chip)
const DETAIL = new Map();
function detailMap(name, aniso, rx = 1, ry = rx) {
  let d = DETAIL.get(name);
  if (!d) { d = { copies: [], ready: false }; DETAIL.set(name, d); d.base = TL.load('assets/tex/' + name + '_d.jpg', () => { d.ready = true; for (const t of d.copies) t.needsUpdate = true; }); d.base.wrapS = d.base.wrapT = THREE.RepeatWrapping; d.base.anisotropy = aniso; }
  if (rx === 1 && ry === 1) return d.base;
  const t = d.base.clone(); t.repeat.set(rx, ry); if (!d.ready) { t.version = 0; d.copies.push(t); } return t;   // (a copy asks to be sent to the graphics chip straight away: not before the picture's there)
}
// each surface's average roughness (make_maps.py prints it): what's left of the detail once it's too far off to see
const DETAIL_ROUGH = { asphalt: .80, brick: .83, stone: .76, shingle: .82, walk: .80, concrete: .77 };
// detailAt = the bumps (x, y, z up) and the roughness (w) of a spot. Where a pixel covers more than ~9 of the picture's
// own pixels there's nothing left to see: no look-up at all (most of the screen in a view over the town, the saving on
// phones), eased in from 4 so nothing pops. dx, dy = how uv changes across a pixel, worked out by the caller outside any
// branch (inside one a graphics chip may give garbage). lift = extra steepness, half as much again by the middle distance,
// where the smaller copies of the picture have averaged some of it away (walls and roofs; 1 = none, for the ground)
const DETAIL_AT = `vec4 detailAt(sampler2D t, vec2 uv, vec2 dx, vec2 dy, float avg, float lift) {
  float px = float(textureSize(t, 0).x) * sqrt(sqrt(dot(dx, dx) * dot(dy, dy))), k = 1. - smoothstep(4., 9., px);
  if (k <= 0.) return vec4(0., 0., 1., avg);
  vec3 d = textureGrad(t, uv, dx, dy).xyz; vec2 n = (d.xy * 2. - 1.) * k * (lift > 1. ? lift * (1. + .5 * smoothstep(1., 4., px)) : 1.);
  return vec4(n, sqrt(max(1. - dot(n, n), .04)), mix(avg, d.z, k));
}
`;
// how much of the bumps is left on wet ground: the water fills the hollows, so a wet road or parking lot shines evenly
// with only a trace of them left; none at all under a puddle
const WET_FLAT = '(1. - .97 * wq.x) * (1. - wq.y)';
// give a material the bumps and the roughness of a surface (the map holds the real roughness, so its own goes to 1).
// uv = where to look, as GLSL, for a surface laid out in world space (its right = east, its up = south).
// wear = GLSL that changes `roughnessFactor` by what has happened to the surface (the asphalt). It goes in here, straight
// after the surface's own roughness and before the rain's, so it can't end up on the wrong side of either; it's put in on
// the low setting too, which has no detail maps
function relief(M, m, name, k = 1, rx = 1, ry = rx, uv = '', wear = '') {
  if (!M.detail && !wear) return m;
  if (M.detail) { m.normalMap = detailMap(name, M.detail, rx, ry); m.normalScale.set(k, k); m.roughness = 1; }
  const before = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.onBeforeCompile = function (sh, r) {
    before.call(this, sh, r); const wet = sh.fragmentShader.includes('vec2 wq ='), RG = '#include <roughnessmap_fragment>';
    if (!sh.fragmentShader.includes(RG)) console.error('relief ' + name + ': the roughness is already worked out, nothing to add to');
    if (wear) sh.fragmentShader = sh.fragmentShader.replace(RG, RG + '\n' + wear);
    if (!M.detail) return;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + DETAIL_AT)
      .replace('#include <roughnessmap_fragment>', `vec2 dUv = ${uv || 'vNormalMapUv'}; vec4 dMap = detailAt(normalMap, dUv, dFdx(dUv), dFdy(dUv), ${DETAIL_ROUGH[name].toFixed(2)}, 1.);
 float roughnessFactor = roughness * dMap.w;`)
      .replace('#include <normal_fragment_maps>', `{ vec2 dn = dMap.xy * normalScale${wet ? ' * ' + WET_FLAT : ''};
 normal = normalize(${uv ? 'normal * dMap.z + mat3(viewMatrix) * vec3(dn.x, 0., dn.y)' : 'tbn * vec3(dn, dMap.z)'}); }`);
  };
  m.customProgramCacheKey = () => [key, 'relief', M.detail ? name + uv : '', wear].join('|');
  return m;
}
// break up the repeat of a ground texture with soft patches (world space)
const PATCHY = `float ph1(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float pn1(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(ph1(i), ph1(i + vec2(1, 0)), f.x), mix(ph1(i + vec2(0, 1)), ph1(i + vec2(1, 1)), f.x), f.y); }`;
// shadows of the drifting clouds on the ground, roofs and trees (they cross the town at a few metres a second)
export const CLOUD = `uniform float uTime; uniform float uCloudSh; uniform float uCover; uniform float uLeaf;
float csh(vec2 p) { vec2 q = p / 480. + vec2(uTime * .0085, uTime * .003);
  float n = pn1(q) * .6 + pn1(q * 2.3 + 3.1) * .3 + pn1(q * 5.3 + 7.) * .1; return smoothstep(.64 - uCover * .2, .8 - uCover * .14, n) * uCloudSh; }`;
let CU = null;   // the shared uniforms (time, cloud shadow strength, how wet the ground is)
const ZERO = { value: 0 };
export function cloudUniforms(sh) { if (CU) { sh.uniforms.uTime = CU.uTime; sh.uniforms.uCloudSh = CU.uCloudSh; sh.uniforms.uCover = CU.uCover; sh.uniforms.uLeaf = CU.uLeaf || ZERO; sh.uniforms.uWet = CU.uWet || ZERO; sh.uniforms.uPud = CU.uPud || ZERO; sh.uniforms.uRainA = CU.uRainA || ZERO; } }
// A ground surface in the rain (weather.js's water map): darker and glossy where it's wet, mirror-flat and darker still in
// the puddles, with rain rings on the standing water close up. w = { dark (colour wet), pdark (in a puddle), wetRough
// (roughness when wet: lower = shinier), bias (+ dries sooner), pb (+ more puddles; -1 none) }, the last two as GLSL (they may use the shader's
// own values). The water lies where the world-space map says, so the paint and the road under it agree.
const SKY_SPAN = 140;   // (metres: how far along the street the mirrored skyline changes much)
function wetCode(w) {
  return {
    // even (paint): the film follows only wetAt's widest drying pattern (9 m), with a soft edge. Paint is smooth and pale,
    // so the road's patchy drying (lumps under a metre, a 10 cm edge) showed on a crossing as sharp camouflage blotches,
    // matt white against shiny grey. Water standing on it (wq.y) still wets it fully.
    col: `vec2 wq = wetAt(vPw, ${w.bias || '0.'}, ${w.pb || '0.'});${w.even ? ` if (uWet > 0.) { float se = pn1(vPw / 9.3 + 1.7) * .55 + .225 + ${w.bias || '0.'}, th = uWet * 1.35 - .2;
      wq.x = max(1. - smoothstep(th - .3, th + .3, se), wq.y); }` : ''} diffuseColor.rgb *= mix(1., ${(w.dark ?? .5).toFixed(2)}, wq.x) * mix(1., ${(w.pdark ?? .7).toFixed(2)}, wq.y)${w.rim ? ` * (1. - ${w.rim.toFixed(2)} * wq.y * (1. - wq.y) * 4.)` : ''};`,
    rough: `roughnessFactor = mix(roughnessFactor, ${(w.wetRough ?? .2).toFixed(2)}, wq.x); roughnessFactor = mix(roughnessFactor, ${(w.prough ?? .03).toFixed(2)}, wq.y);`,
    norm: `{ float wfp = length(fwidth(vPw)); if (wq.y > 0.) { vec2 rg = uRainA > 0. ? rings(vPw, uTime) * uRainA * (1. - smoothstep(.025, .07, wfp)) : vec2(0.);
        normal = normalize(mix(normal, normalize(mat3(viewMatrix) * normalize(vec3(-rg.x * .45, 1., -rg.y * .45))), wq.y)); } }`,
    spec: `material.specularColor = mix(material.specularColor, vec3(${(w.pspec ?? .035).toFixed(3)}), wq.y);`,
    // the sky in the water, greyed a little (the film is dirty and the road under it grey: pure sky turned a wet road navy).
    // A puddle also mirrors what stands along the street: seen at a low angle it shows the dark line of trees and houses,
    // not the bright sky at the horizon (the reflections only hold the sky, which made puddles look like pale paint).
    // pr = where the mirrored line of sight goes (off still water: a raindrop's ring would flick it to black), sk = how high the trees and houses stand there.
    // The skyline goes with the way you look (pq), and only slowly with where the water is (SKY_SPAN m): with a few metres
    // of ground in it too (round 63) the edge between mirrored sky and mirrored trees was a ragged shape fixed to the
    // ground, which at a low angle (the sky in it near white) showed as a pale patch in the gutter where a curb drops to a ramp
    env: `#if defined( RE_IndirectSpecular )\n radiance = mix(radiance, vec3(dot(radiance, vec3(.2126, .7152, .0722))), max(wq.x * .6, wq.y * .35)); radiance *= 1. + wq.y * .1 + wq.x * .15;${w.sheen ? `
 { float stp = abs(inverseTransformDirection(geometryViewDir, viewMatrix).y); radiance *= 1. + wq.y * ${w.sheen.toFixed(2)} * stp * stp; }` : ''}
 if (${w.low ? 'false' : 'wq.y > 0.'}) { vec3 pr = inverseTransformDirection(-geometryViewDir, viewMatrix); pr.y = abs(pr.y); vec2 pq = pr.xz / max(length(pr.xz), 1e-3);
  float sk = .07 + .2 * pn1(pq * 6. + vPw / ${SKY_SPAN.toFixed(1)}) + .07 * pn1(pq * 27.);
  radiance *= mix(vec3(1.), vec3(.17, .2, .16), (1. - smoothstep(sk - .06, sk + .09, pr.y)) * wq.y); }\n#endif`,
  };
}
function patchy(m, amt, scale = 14, tint = '', wet = null) {
  const W = wet && wetCode(wet);
  m.onBeforeCompile = sh => {
    cloudUniforms(sh);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPw;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vPw = (modelMatrix * vec4(transformed, 1.)).xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vPw;\n' + PATCHY + CLOUD + (W ? WET : ''))
      .replace('#include <map_fragment>', `#include <map_fragment>
        { float n = pn1(vPw / ${scale.toFixed(1)}) * .65 + pn1(vPw / ${(scale / 3.7).toFixed(2)}) * .35; diffuseColor.rgb *= (1. + (n - .5) * ${amt.toFixed(2)}) * (1. - csh(vPw) * .45); ${tint} }`);
    if (W) sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + W.col)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + W.rough)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + W.norm)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n' + W.spec)
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + W.env);
  };
  m.customProgramCacheKey = () => ['patchy', amt, scale, tint, wet ? JSON.stringify(wet) : ''].join('|');
  return m;
}
// how each surface takes the rain
// Low (no detail maps, no shading pass): seen from above, the near-black puddles of round 63 read as oil stains there, with
// nothing round them to say "water", and round 66's lighter grey still read as a darker blotch. From above real puddles
// show mostly the sky: on Low (round 67) a puddle barely darkens the road (.95), has a thin darker wet rim where it
// thins out (rim), and its sky reflection is lifted the more steeply you look down on it (sheen x (view's steepness)^2,
// so a puddle seen at a low angle is as before), with the plain sky (low: no mirrored skyline, the High work).
// Concrete on Low: puddles a little rougher (prough) so the bright low sky in them is a soft sheen, not white smears, and
// its wet film dries in the wide soft pattern only (even, as paint): the fine one left pale dry blotches on the sidewalk from above.
const WET_ROAD_LOW = { dark: .45, pdark: .95, wetRough: .26, pspec: .06, rim: .22, sheen: 2.5, low: true };
const WET_CONC_LOW = { dark: .7, pdark: .9, wetRough: .32, pb: '-.12', prough: .2, rim: .15, even: true, low: true };
const WET_ROAD = { dark: .4, pdark: .3, wetRough: .26 }, WET_CONC = { dark: .7, pdark: .75, wetRough: .32, pb: '-.12' }, WET_PAINT = { dark: .8, pdark: .7, wetRough: .3, bias: '.1', even: true };
export function makeMaterials(maxAniso = 8, U = null, detail = true) {   // (detail: with the normal and roughness maps; off on the low setting)
  if (U) CU = U;
  const A = Math.min(8, maxAniso);
  const asphaltMap = photo('asphalt', A), lotMap = photo('asphalt', A);
  asphaltMap.repeat.set(.85, .85); lotMap.repeat.set(1.1, 1.1);
  const M = {
    asphalt: patchy(new THREE.MeshStandardMaterial({ map: asphaltMap, roughness: .9, metalness: 0, color: 0x9a9a9a }), .35, 22,
      // the wear of a real street: wiggly black crack sealant in places, darker square repair patches here and there
      `{ float zone = smoothstep(.62, .8, pn1(vPw / 46. + 9.));
         vec2 cq = vPw / 5.3 + 2.1; float cn = pn1(cq), ce = .02;
         float cg = length(vec2(pn1(cq + vec2(ce, 0.)) - pn1(cq - vec2(ce, 0.)), pn1(cq + vec2(0., ce)) - pn1(cq - vec2(0., ce)))) / (2. * ce) / 5.3;   // slope per metre
         float cr = (1. - smoothstep(.012, .028, abs(cn - .5) / max(cg, .02))) * step(.55, pn1(vPw / 3.1 + 7.)) * step(.03, cg);   // a thin line where the noise crosses the middle, in short pieces
         diffuseColor.rgb *= 1. - cr * zone * .3; gRgh -= cr * zone * .3;   // (the sealant is smooth tar: it shines)
         vec2 cc = floor(vPw / 13.), ff = fract(vPw / 13.); float hh = ph1(cc + 4.);
         if (hh > .9) { float r = step(.12 + hh * .1, ff.x) * step(ff.x, .62 + hh * .2) * step(.2, ff.y) * step(ff.y, .55 + hh * .3); diffuseColor.rgb *= 1. - r * (.16 + (hh - .9) * 1.2); gRgh += r * .06; } }`,
      { ...(detail ? WET_ROAD : WET_ROAD_LOW), bias: 'wTrk * .22' }),   // (the wheel paths dry first: the tyres wring them out)
    // sidewalks: poured concrete in 1.5 m panels (tooled joints, broom finish), each panel a slightly different shade, a little dirt
    walk: patchy(new THREE.MeshStandardMaterial({ map: walkTex(true), roughness: .93, color: 0xd6d3cc }), .16, 11,
      // each panel its own shade; on some a stain (spilled drinks, rust, oil from a parked bike), on some a crack across
      `{ vec2 pc = floor(vMapUv), pf = fract(vMapUv); float hh = ph1(pc + 9.1);
         diffuseColor.rgb *= .94 + ph1(pc + 3.7) * .1;
         if (hh > .82) { vec2 sc = vec2(ph1(pc + 1.3), ph1(pc + 2.9)) * .5 + .25; float d = length((pf - sc) * vec2(1., 1.3)) + (pn1(vPw * 2.3) - .5) * .12; diffuseColor.rgb *= 1. - (.1 + .1 * ph1(pc + 4.)) * smoothstep(.22, .04, d); }
         if (hh < .11) { float a = (ph1(pc + 6.) - .5) * 1.4, y = .25 + .5 * ph1(pc + 5.) + (pf.x - .5) * a + (pn1(vPw * 9.) - .5) * .06; diffuseColor.rgb *= 1. - .5 * (1. - smoothstep(.006, .016, abs(pf.y - y))); }
         if (hh > .11 && hh < .15) { float x = .2 + .6 * ph1(pc + 8.) + (pn1(vPw * 7.) - .5) * .08; diffuseColor.rgb *= 1. - .45 * (1. - smoothstep(.006, .016, abs(pf.x - x))) * step(pf.y, .7); } }`, detail ? WET_CONC : WET_CONC_LOW),
    curb: new THREE.MeshStandardMaterial({ color: 0xb4b1a8, roughness: .9 }),
    mark: patchy(new THREE.MeshStandardMaterial({ color: 0xe6e5df, roughness: .65, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), .3, 2.5, '', WET_PAINT),   // paint a little worn
    markY: patchy(new THREE.MeshStandardMaterial({ color: 0xe2b53a, roughness: .65, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), .3, 2.5, '', WET_PAINT),
    lot: patchy(new THREE.MeshStandardMaterial({ map: lotMap, roughness: .9, color: 0xa6a4a0 }), .4, 9, '', detail ? WET_ROAD : WET_ROAD_LOW),
    island: new THREE.MeshStandardMaterial({ color: 0x5d7a3a, roughness: 1 }),
    pole: new THREE.MeshStandardMaterial({ color: 0x3b3e42, roughness: .5, metalness: .6 }),
    tex: { brick: photo('brick', A), stone: photo('stone', A), stucco: photo('stucco', A), gravel: photo('gravel', A), shingle: photo('shingle', A), lawn: photo('lawn', A) },
  };
  M.detail = detail && TL ? A : 0;
  relief(M, M.lot, 'asphalt', .9, 1.1); relief(M, M.walk, 'walk', .9);   // (the sidewalk's own map: its joints lie on the painted ones)
  if (M.detail) M.tex.relief = Object.fromEntries(['brick', 'stone', 'shingle'].map(k => [k, detailMap(k, A)]));   // (walls and roofs: laid out in their own shaders)
  // road paint: its vertex colour says how worn it is (new: bright and whole; old: dimmer, chipped and worn through in places)
  // Round 65: the chips were soft blobs 10 to 30 cm across in a flat light grey (.26), lighter than the asphalt, so worn
  // crossings looked like camouflage, wet or dry. Now old paint is a little thinner all over (the road shows through), and
  // its chips are flecks a few centimetres across (three sizes of noise, the finest fading out where a pixel covers more
  // than a few millimetres, so it doesn't shimmer far off) with a crisp edge, at about the asphalt's own darkness (.06).
  // Round 66: how much of the paint is chipped is set as a share (cov) and turned into the noise's threshold (the noise is
  // close to a bell curve, mean .5, spread .132: t = .5 + .132 * z, z from the share). Old paint loses about 1%, the bars
  // in the wheel paths (wear 1) about 4%, and in some places (heavy: about one crossing in six, over 30 m) up to 30%.
  const WEAR = `{ float wear = clamp((1. - vColor.r) * 3., 0., 1.); float fine = 1. - clamp(length(fwidth(vPw)) * 160. - .3, 0., 1.);
     float n = pn1(vPw * 14.) * .5 + pn1(vPw * 41.) * .3 + (pn1(vPw * 113.) * fine + .5 * (1. - fine)) * .2, e = fwidth(n) + .006;
     float heavy = smoothstep(.62, .85, pn1(vPw / 30. + 7.3)), cov = max(wear * wear * (.04 + .26 * heavy) + .002 * wear, .0005);
     float t = .5 + .132 * (sqrt(-2. * log(cov)) - .8);
     float chip = smoothstep(t - e, t + e, n) * step(.01, wear); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.06, .06, .065), max(chip, wear * .12)); }`;
  M.roadMark = patchy(new THREE.MeshStandardMaterial({ color: 0xe6e5df, vertexColors: true, roughness: .65, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), .3, 2.5, WEAR, WET_PAINT);
  M.roadMarkY = patchy(new THREE.MeshStandardMaterial({ color: 0xe2b53a, vertexColors: true, roughness: .65, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), .3, 2.5, WEAR, WET_PAINT);
  // the asphalt's age, tyre tracks in the wheel paths, an oil line down the middle of each lane, dark oily patches where cars stop
  { const pa = M.asphalt.onBeforeCompile;
    M.asphalt.onBeforeCompile = sh => { pa(sh);
      // the photo laid out by world position (round 57): roads, junctions and roundabouts all one surface, no seam where
      // one piece meets the next (the texture coordinates still run along and across each road, for the wear below)
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#ifdef USE_MAP\n diffuseColor *= texture2D(map, vPw * .085);\n#endif');
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aRoad; varying vec3 vRoad;').replace('#include <uv_vertex>', '#include <uv_vertex>\n vRoad = aRoad;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoad; float gRgh = 0.;')
        .replace('#include <color_fragment>', `#include <color_fragment>
        float wTrk = 0.;
        { float ageF = vRoad.x, mode = vRoad.y;
          diffuseColor.rgb *= mix(.5, 1., ageF);
          if (mode > .1 && mode < .9) {
            float lat = vMapUv.y / .085, x;   // metres across (the texture repeats .85 times every 10 m)
            if (mode < .35) x = mod(abs(lat), 3.5) - 1.75;
            else if (mode < .6) x = abs(lat) < 1.75 ? 9. : mod(abs(lat) - 1.75, 3.5) - 1.75;
            else x = mod(lat, 3.5) - 1.75;
            float wt = (1. - smoothstep(.14, .42, abs(abs(x) - .86))) * (.6 + .4 * pn1(vPw * .7)); wTrk = wt;
            float od = (1. - smoothstep(.08, .36, abs(x))) * smoothstep(.35, .75, pn1(vPw * 1.9) * .6 + pn1(vPw * 5.) * .4);
            gRgh -= .1 * od * ageF;
            diffuseColor.rgb *= (1. - .11 * wt * (.3 + .7 * ageF)) * (1. - .2 * od * ageF) * (1. - .3 * vRoad.z * (1. - smoothstep(.3, 1.4, abs(x))) * smoothstep(.3, .7, pn1(vPw * 1.3)) * (.3 + .7 * ageF));
            // utility work: a trench cut across the road now and then (darker, newer asphalt with sealed edges), a long one
            // down beside the curb on some stretches, and on old roads the odd pothole
            float al = vMapUv.x / .085, tc = floor(al / 41.), tp = mod(al, 41.) - 20.5, th = ph1(vec2(tc, floor(vPw.x / 300.) + floor(vPw.y / 300.) * 7.));
            if (th > .82 && abs(tp) < .4) diffuseColor.rgb *= abs(tp) > .33 ? .55 : .8;
            float lc = floor(al / 90.), lh = ph1(vec2(lc + 3., floor(vPw.y / 250.)));
            if (lh > .78 && mode < .6 && abs(abs(lat) - 2.6 - lh) < .3 && mod(al, 90.) > 12. && mod(al, 90.) < 70.) diffuseColor.rgb *= abs(abs(lat) - 2.6 - lh) > .24 ? .55 : .82;
          }
          vec2 pc = floor(vPw / 7.), pf = fract(vPw / 7.) - .5 - (vec2(ph1(pc + 2.), ph1(pc + 5.)) - .5) * .6; float ph = ph1(pc + 11.);
          if (ph > .985 - ageF * .01 && ageF > .6 && mode > .1) { float d = length(pf * 7.) * (1. + .3 * (pn1(vPw * 3.) - .5)); diffuseColor.rgb *= d < .32 ? .35 : d < .42 ? 1.25 : 1.; }
        }`);
    };
    M.asphalt.customProgramCacheKey = () => 'asphalt-aged'; }
  // (its bumps lie the way the photo does). The wear: wheel paths polished by the tyres, the oil line smoother still, sealed
  // cracks smoothest, fresh patches rough. Each takes a share of what's left rather than a fixed step, so the smoothest and
  // the roughest spots still differ from each other: nothing is cut off at a limit (about .26 to .98)
  relief(M, M.asphalt, 'asphalt', .9, 1, 1, 'vPw * .085',
    '{ float g = gRgh - .16 * wTrk; roughnessFactor = g < 0. ? roughnessFactor * exp(1.5 * g) : 1. - (1. - roughnessFactor) * exp(-5. * g); }');
  // the same concrete for slabs laid out in world space (house driveways, decks), and a plain one with no joints (gutters, curbs)
  M.slab = patchy(new THREE.MeshStandardMaterial({ map: (() => { const t = M.walk.map.clone(); t.repeat.set(10 / 1.5, 10 / 1.5); t.needsUpdate = true; return t; })(), roughness: .93, color: 0xd6d3cc }), .2, 9, '', detail ? WET_CONC : WET_CONC_LOW);
  relief(M, M.slab, 'walk', .9, 10 / 1.5);
  M.plainMap = walkTex(false);
  // mown lawns (yards, grass strips, islands): the same grass as the fields, a little greener and finer (watered and cut)
  M.tex.grass = (() => { const t = TL.load('assets/grass.jpg'); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = A; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(1.1, 1.1); return t; })();
  M.island = patchy(new THREE.MeshStandardMaterial({ map: M.tex.grass, color: 0xb2c48a, roughness: 1 }), .22, 6);
  M.tex.lawn.repeat.set(.4, .4);
  return M;
}

// ---------- roads + junctions + markings ----------
export function buildRoads(net, M, opt = {}) {
  let RA = new Geo(), A = new Geo(false, true), W = new Geo(), K = new Geo(), MK = new Geo(true), MY = new Geo(true), IS = new Geo(), GU = new Geo(), CT = new Geo(), TP = new Geo(), SH = new Geo(), GR = new Geo(), inlets = [], holes = [];
  let bare = false;   // drawing the raised/sunken middle of an over/underpass: road and paint only (no sidewalk, curb or drains)
  let ST = new Geo(true), MASK = new Geo();   // bridge and cutting concrete; the ground cut out over open cuttings
  const GW = .55, CW = .2;   // concrete gutter along every curb, and the curb's own top
  const PKW = 1.45, parkway = e => e.kind === 'street' && (e.nl || 1) === 1 && !e.tl && !e.ring && !e.oneway && Math.hypot(e.cx, e.cz) > (opt.coreR || 0);
  let PW = new Geo(), TX = new Geo();   // grass strips by the curb; painted words (ONLY, SCHOOL, the bike symbol)
  const nodes = net.nodes, ringCenters = new Map(), deco = [];
  for (const n of nodes.values()) if (n.ring && !ringCenters.has(n.ring)) ringCenters.set(n.ring, net.ringCenter(n.ring));
  let lamps = [], reflectors = [], joints = [];
  // ---- a road being built (game.js passes opt.sites: edge id -> { key, at(x, z) }): everything drawn for its edges goes
  // into pieces of its own (D = the graded earth under it), each sorted along the road by at(), so the game can show them
  // from one end: dirt and curbs behind the grader, asphalt behind the paver, paint behind the striping truck ----
  let D = null;
  const sites = new Map(), siteOf = id => (opt.sites && opt.sites.get(id)) || null;
  function into(s, fn) {
    if (!s) return fn();
    let k = sites.get(s.key);
    if (!k) sites.set(s.key, k = { at: s.at, RA: new Geo(), A: new Geo(false, true), W: new Geo(), K: new Geo(), MK: new Geo(true), MY: new Geo(true), GU: new Geo(), CT: new Geo(), TP: new Geo(),
      SH: new Geo(), GR: new Geo(), PW: new Geo(), ST: new Geo(true), MASK: new Geo(), TX: new Geo(), D: new Geo(), inlets: [], holes: [], joints: [], lamps: [], reflectors: [] });
    const keep = { RA, A, W, K, MK, MY, GU, CT, TP, SH, GR, PW, ST, MASK, TX, D, inlets, holes, joints, lamps, reflectors };
    ({ RA, A, W, K, MK, MY, GU, CT, TP, SH, GR, PW, ST, MASK, TX, D, inlets, holes, joints, lamps, reflectors } = k);
    A.curX = keep.A.curX; MK.cur = keep.MK.cur; MY.cur = keep.MY.cur;   // (the age and wear the caller has just set)
    try { fn(); } finally { ({ RA, A, W, K, MK, MY, GU, CT, TP, SH, GR, PW, ST, MASK, TX, D, inlets, holes, joints, lamps, reflectors } = keep); }
  }
  // the graded earth: a strip along centreline c, half width w (only hw + a little up on an over/underpass's ramps, between
  // the barriers), a little under the road; hAt(s) = the road's height s metres along c
  const Y_DIRT = .018;
  function dirt(c, w, hw, hAt = null) {
    if (c.length < 2) return;
    const nr = normals(c), cc = cumOf(c), L = [], R = [];
    for (let k = 0; k < c.length; k++) {
      const h = hAt ? hAt(cc[k]) : 0, ww = Math.abs(h) > .05 ? hw + .06 : w;
      L.push(D.v(c[k][0] - nr[k][0] * ww, Y_DIRT + h, c[k][1] - nr[k][1] * ww, 0, 1, 0, cc[k] / 4, -ww / 4));
      R.push(D.v(c[k][0] + nr[k][0] * ww, Y_DIRT + h, c[k][1] + nr[k][1] * ww, 0, 1, 0, cc[k] / 4, ww / 4));
    }
    for (let k = 0; k + 1 < c.length; k++) { D.up(L[k], L[k + 1], R[k + 1]); D.up(L[k], R[k + 1], R[k]); }
  }
  const dirtW = (e, hw) => opt.rural && opt.rural(e) ? hw + 3.4 : hw + WALK_W + .5;
  const day = opt.day ?? 0, ageOf = b => b == null || b < -50 ? 1 : Math.max(0, Math.min(1, (day - b) / 12));   // 0 brand new .. 1 weathered (12 days)
  // how close a point is to where cars stop for a junction (oil drips, darker asphalt)
  const stopNear = (e, x, z) => { let f = 0; for (const nid of [e.a, e.b]) { const n = nodes.get(nid); if (!n || n.edges.size < 3) continue; const d = Math.hypot(x - n.x, z - n.z) - (n.trim || 0); f = Math.max(f, 1 - Math.max(0, d) / 16); } return f; };
  // one stretch of road along centreline c: asphalt, sidewalks, curbs, markings, lights
  // a painted line at offset o (right of a->b) between arc lengths s0..s1 of polyline m
  function seg(G, m, cm, o, s0, s1, w = .13, dashed = false) {
    s0 = Math.max(0, s0); s1 = Math.min(cm.at(-1), s1); if (s1 - s0 < .4) return;
    const p = cutPts(m, cm, s0, s1), q = off(p, normals(p), o);
    if (dashed) dashes(G, q, w, 3, 6, Y_MARK, 1); else line(G, q, w, Y_MARK);
  }
  // diagonal hatching across the strip between offsets o0..o1 (a painted median)
  function hatch(G, m, cm, o0, o1, s0, s1) {
    for (let s = s0 + 1; s + 3.4 < s1; s += 5) {
      const a = along(m, cm, s), b = along(m, cm, s + 3.4);
      const p = [a[0] - a[3] * (o0 + .25), a[1] + a[2] * (o0 + .25)], q = [b[0] - b[3] * (o1 - .25), b[1] + b[2] * (o1 - .25)];
      line(G, [p, q], .3, Y_MARK);
    }
  }
  // ---- curbs (round 57): the curb's top edge is bevelled, a 5 cm chamfer that catches the light along every curb ----
  const BEV = .05, S2 = Math.SQRT1_2;
  // the curb's face along a -> b, facing the road on the side (dz, -dx) of a -> b, its top edge chamfered back onto the
  // curb top; ya/yb = how high the curb stands at a/b
  function kerb(a, b, ya = Y_WALK, yb = ya, y0 = Y_ROAD - .02) {
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); if (L < 1e-4) return;
    const nx = dz / L, nz = -dx / L, bv = Math.max(0, Math.min(BEV, ya - y0 - .01, yb - y0 - .01));
    const i = K.v(a[0], y0, a[1], nx, 0, nz), j = K.v(b[0], y0, b[1], nx, 0, nz), k = K.v(b[0], yb - bv, b[1], nx, 0, nz), l = K.v(a[0], ya - bv, a[1], nx, 0, nz);
    K.i.push(i, k, j, i, l, k);
    const m = K.v(a[0], ya - bv, a[1], nx * S2, S2, nz * S2), o = K.v(b[0], yb - bv, b[1], nx * S2, S2, nz * S2),
      p = K.v(b[0] - nx * bv, yb, b[1] - nz * bv, nx * S2, S2, nz * S2), q = K.v(a[0] - nx * bv, ya, a[1] - nz * bv, nx * S2, S2, nz * S2);
    K.i.push(m, p, o, m, q, p);
  }
  // a sidewalk's outer edge round a curb line cv (normals cn; out = the side the sidewalk is on): w out from the curb, from
  // a1 to b1. Round a corner too tight for that (the offset line would fold back on itself) it cuts straight across from
  // end to end instead: a bevelled corner
  function walkEdge(cv, cn, out, a1, b1, w = WALK_W) {
    const co = off(cv, cn, out * w); co[0] = a1; co[co.length - 1] = b1;
    for (let k = 0; k + 1 < cv.length; k++) {
      const dx = cv[k + 1][0] - cv[k][0], dz = cv[k + 1][1] - cv[k][1], ex = co[k + 1][0] - co[k][0], ez = co[k + 1][1] - co[k][1];
      if (dx * ex + dz * ez <= .05 * Math.hypot(dx, dz) * Math.hypot(ex, ez)) {
        const cc = cumOf(cv), L = cc.at(-1) || 1;
        return cv.map((_, j) => [a1[0] + (b1[0] - a1[0]) * cc[j] / L, a1[1] + (b1[1] - a1[1]) * cc[j] / L]);
      }
    }
    return co;
  }
  // a run of curb along p with the road on its right: gutter, curb (bevelled), curb top and sidewalk. ends = the exact
  // normals (unit, toward the road) at its two ends, so it meets the next run without a step
  function curbRun(p, ends = null, w = WALK_W) {
    if (p.length < 2) return;
    const nr = normals(p);
    if (ends) { if (ends[0]) nr[0] = ends[0]; if (ends[1]) nr[p.length - 1] = ends[1]; }
    GU.stripUV(off(p, nr, GW), p, Y_ROAD + .006, GW);
    for (let k = 0; k + 1 < p.length; k++) kerb(p[k + 1], p[k]);
    const ib = off(p, nr, -BEV), last = p.length - 1;
    CT.strip(ib, off(p, nr, -CW), Y_WALK + .004);
    W.stripUV(ib, walkEdge(p, nr, -1, [p[0][0] - nr[0][0] * w, p[0][1] - nr[0][1] * w], [p[last][0] - nr[last][0] * w, p[last][1] - nr[last][1] * w], w), Y_WALK);
  }
  // cut: where a roundabout's flared mouth takes over a road's curbs (round 57): { a: {'-1': m, '1': m}, b: {...} } = how far
  // in from each end each side's curb and sidewalk start; ca/cb = how far in its centre line starts (the splitter island)
  function piece(c, e, hw, inner, lights, pk = [0, 0], ends = null, cut = null) {
    if (c.length < 2) return;
    const nr = normals(c);
    if (ends) for (const [i, t] of [[0, ends[0]], [c.length - 1, ends[1]]]) { const L = Math.hypot(t[0], t[1]); if (L > 1e-6) nr[i] = [-t[1] / L, t[0] / L]; }   // exact ends: no slivers where pieces meet
    const cl0 = cumOf(c), Lc0 = cl0.at(-1);
    const side = sg => {   // this side's stretch of c and its normals (the ends exact)
      const s0 = cut && cut.a ? cut.a[sg] || 0 : 0, s1 = Lc0 - (cut && cut.b ? cut.b[sg] || 0 : 0);
      if (s0 <= .001 && s1 >= Lc0 - .001) return [c, nr];
      if (s1 - s0 < .3) return [[], []];
      const P = [], N = [], p0 = along(c, cl0, s0), p1 = along(c, cl0, s1);
      P.push(s0 <= .001 ? c[0] : [p0[0], p0[1]]); N.push(s0 <= .001 ? nr[0] : [-p0[3], p0[2]]);
      for (let k = 1; k + 1 < c.length; k++) if (cl0[k] > s0 + .05 && cl0[k] < s1 - .05) { P.push(c[k]); N.push(nr[k]); }
      P.push(s1 >= Lc0 - .001 ? c[c.length - 1] : [p1[0], p1[1]]); N.push(s1 >= Lc0 - .001 ? nr[c.length - 1] : [-p1[3], p1[2]]);
      return [P, N];
    };
    const skip = (sg, s) => cut && ((cut.a && s < (cut.a[sg] || 0) + 2) || (cut.b && s > Lc0 - (cut.b[sg] || 0) - 2));   // (no street light or grate out where the curb has swung away)
    {   // the asphalt: dark when new, greying over the days; a widened road's new outer lanes are darker than the old middle.
        // Its texture coordinates run along and across the road (tens of metres) so the shader can find the wheel paths
      const aB = ageOf(e.born), aW = e.wid != null && e.oldHw && e.oldHw < hw - .2 ? ageOf(e.wid) : aB, mode = e.ring ? 1 : e.oneway ? .75 : e.tl ? .5 : .25, cc = cumOf(c);
      const ow = aW !== aB ? e.oldHw : -1, wE = hw + (bare ? .12 : 0), cuts = ow > 0 ? [-wE, -ow, ow, wE] : [-wE, wE];
      const bank = c.map((_, k) => { if (!(e.kind === 'avenue' || (e.nl || 1) > 1 || (opt.rural && opt.rural(e))) || k === 0 || k === c.length - 1) return 0;
        const a = Math.atan2(c[k][1] - c[k - 1][1], c[k][0] - c[k - 1][0]), b = Math.atan2(c[k + 1][1] - c[k][1], c[k + 1][0] - c[k][0]); let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d));
        return Math.max(-.06, Math.min(.06, -d / Math.max(1, (cc[k + 1] - cc[k - 1]) / 2) * 14)); });
      for (let j = 0; j + 1 < cuts.length; j++) {
        const age = ow > 0 && j !== 1 ? aW : aB, ids = [];
        for (let k = 0; k < c.length; k++) for (const o of [cuts[j], cuts[j + 1]]) {
          const x = c[k][0] + nr[k][0] * o, z = c[k][1] + nr[k][1] * o; A.curX = [age, mode, stopNear(e, x, z)];
          // crowned (the surface falls away from the middle to drain) and banked into the bends on the main roads
          const tilt = (e.oneway || e.ring ? 0 : .045 * o / wE) + bank[k];
          ids.push(A.v(x, Y_ROAD, z, nr[k][0] * tilt, 1, nr[k][1] * tilt, cc[k] / 10, (mode === .75 ? o + hw : o) / 10));
        }
        for (let k = 0; k + 1 < c.length; k++) { A.up(ids[2 * k], ids[2 * k + 2], ids[2 * k + 3]); A.up(ids[2 * k], ids[2 * k + 3], ids[2 * k + 1]); }
      }
      A.curX = [aB, 0, 0];
      const pk2 = 1 - .14 * aB; MK.cur = MY.cur = [pk2, pk2, pk2];   // paint: bright when new, dimmer and chipped as it wears
      // raised reflectors down the lane lines of the main roads and highways (they catch the headlights at night)
      if (!bare && !e.ring && (e.kind === 'avenue' || (e.nl || 1) > 1 || (opt.rural && opt.rural(e)))) {
        const L = cc.at(-1), offs = e.oneway ? [] : [[0, 1]];
        for (let i = 0; i + 1 < (e.nl || 1); i++) { const o = (laneOff(e, i) + laneOff(e, i + 1)) / 2; offs.push([o, 0]); if (!e.oneway) offs.push([-o, 0]); }
        for (let s0 = 6; s0 < L - 6; s0 += 12) { const p = along(c, cc, s0); for (const [o, y] of offs) reflectors.push([p[0] - p[3] * o, p[1] + p[2] * o, y]); }
      }
    }
    const rural = !bare && opt.rural && opt.rural(e);   // out of town: a country road (gravel shoulders, no curb, no sidewalk)
    if (rural) for (const sg of [-1, 1]) {
      SH.strip(off(c, nr, sg * hw), off(c, nr, sg * (hw + 1.8)), Y_ROAD - .012);
      GR.strip(off(c, nr, sg * (hw + 1.8)), off(c, nr, sg * (hw + 3.2)), Y_ROAD - .018);
    }
    for (const sg of [-1, 1]) {
      if (sg === inner || rural || bare) continue;
      const [cs, ns] = side(sg); if (cs.length < 2) continue;
      const i0 = off(cs, ns, sg * hw), i1 = off(cs, ns, sg * (hw + WALK_W)), ib = off(cs, ns, sg * (hw + BEV));
      if (parkway(e)) {   // a house street: a grass strip (parkway) between the curb and the sidewalk
        const g1 = off(cs, ns, sg * (hw + PKW));
        PW.strip(off(cs, ns, sg * (hw + CW)), g1, Y_WALK - .012); W.stripUV(g1, i1, Y_WALK);
      } else W.stripUV(ib, i1, Y_WALK);
      for (let k = 0; k + 1 < i0.length; k++) sg > 0 ? kerb(i0[k], i0[k + 1]) : kerb(i0[k + 1], i0[k]);   // (the face toward the road)
      GU.stripUV(off(cs, ns, sg * (hw - GW)), i0, Y_ROAD + .006, GW); CT.strip(ib, off(cs, ns, sg * (hw + CW)), Y_WALK + .004);
    }
    const cl = cumOf(c), m = cutPts(c, cl, Math.min(.8, cl.at(-1) / 3), cl.at(-1) - Math.min(.8, cl.at(-1) / 3));
    if (m.length >= 2 && cl.at(-1) > 1.5) {
      const mn = normals(m), cm = cumOf(m), Lm = cm.at(-1), nl = e.ring ? 1 : (e.nl || 1), tl = !e.ring && e.tl;
      const Pa = Math.max(0, pk[0] - .8), Pb = Math.max(0, pk[1] - .8);   // turn lane lengths at each end
      if (!e.oneway && !e.ring) {
        if (tl) {   // a painted middle: turn lanes at the ends, hatching between; yellow toward oncoming traffic, white beside your own lanes
          const H = LANE_W / 2;
          seg(MY, m, cm, H, 0, Lm - Pb); seg(MK, m, cm, H, Lm - Pb, Lm);
          seg(MY, m, cm, -H, Pa, Lm); seg(MK, m, cm, -H, 0, Pa);
          // between the turn bays: a two-way left-turn lane (solid yellow outside, dashed yellow inside, both sides)
          seg(MY, m, cm, H - .32, Pa + 1, Lm - Pb - 1, .12, true); seg(MY, m, cm, -(H - .32), Pa + 1, Lm - Pb - 1, .12, true);
        } else if (e.kind === 'avenue' || nl > 1 || e.kind !== 'street') {
          // (a roundabout's painted splitter island takes over the middle near the ring)
          const m0 = Math.min(.8, cl.at(-1) / 3), ca = cut ? Math.max(0, (cut.ca || 0) - m0) : 0, cb = cut ? Math.max(0, (cut.cb || 0) - m0) : 0;
          const mc = ca || cb ? (Lm - ca - cb > .5 ? cutPts(m, cm, ca, Lm - cb) : []) : m;
          if (mc.length >= 2) {
            if (e.kind === 'avenue' || nl > 1) { const mcn = normals(mc); line(MY, off(mc, mcn, -.16), .12, Y_MARK); line(MY, off(mc, mcn, .16), .12, Y_MARK); }
            else dashes(MY, mc, .12, 3, 6, Y_MARK, 2);   // a two-way road: dashed yellow down the middle (US style; white lines only part lanes going the same way)
          }
        }
        // (a quiet residential street has no paint at all)
        for (let i = 0; i + 1 < nl; i++) { const o = (laneOff(e, i) + laneOff(e, i + 1)) / 2; seg(MK, m, cm, o, 0, Lm, .13, true); seg(MK, m, cm, -o, 0, Lm, .13, true); }
      } else if (e.ring) {   // a two-lane roundabout: dashed line between its lanes
        if (nl > 1) seg(MK, m, cm, (e.oneway || 1) * (laneOff(e, 0) + laneOff(e, 1)) / 2, 0, Lm, .13, true);
      } else {
        const sg = e.oneway;   // lane offsets face the way of travel
        for (let i = 0; i + 1 < nl; i++) seg(MK, m, cm, sg * (laneOff(e, i) + laneOff(e, i + 1)) / 2, 0, Lm, .13, true);
        if (tl) {
          const o = sg * (laneOff(e, nl - 1) + laneOff(e, nl)) / 2, P = sg > 0 ? Pb : Pa, e0 = sg > 0 ? Lm - P : 0, e1 = sg > 0 ? Lm : P;
          if (P) seg(MK, m, cm, o, e0, e1);
          const edge = -sg * (hw - .35), h0 = sg > 0 ? 0 : P, h1 = sg > 0 ? Lm - P : Lm;
          seg(MY, m, cm, o, h0, h1); hatch(MY, m, cm, Math.min(o, edge), Math.max(o, edge), h0 + 1, h1 - 1);
        }
      }
      if (e.kind !== 'street' || nl > 1 || e.oneway || e.ring) { line(MK, off(m, mn, -(hw - GW - .25)), .13, Y_MARK); line(MK, off(m, mn, hw - GW - .25), .13, Y_MARK); }   // edge lines on the bigger roads only
      if (e.oneway && !e.ring) { const dir = e.oneway; for (let s = 12; s < Lm - 22; s += 26) { const p = along(m, cm, s); for (let i = 0; i < nl; i++) { const o = dir * laneOff(e, i); arrow(MK, p[0] - p[3] * o, p[1] + p[2] * o, p[2] * dir, p[3] * dir); } } }
    }
    // storm drain grates in the gutter near each end, manhole covers down the lanes now and then
    if (!e.ring && !rural && !bare && cl.at(-1) > 24) {
      const Lc = cl.at(-1), hsh = (k) => { const v = Math.sin(e.id * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
      for (const sg of [-1, 1]) { if (sg === inner) continue; for (const s of [3.2, Lc - 3.2]) { if (skip(sg, s)) continue; const p = along(c, cl, s); inlets.push([p[0] - p[3] * sg * (hw - .32), p[1] + p[2] * sg * (hw - .32), Math.atan2(-p[3], p[2])]); } }
      for (let s = 14 + hsh(1) * 20; s < Lc - 10; s += 48 + hsh(s) * 30) { const p = along(c, cl, s), o = (hsh(s + 3) < .5 ? -1 : 1) * (e.oneway ? 0 : laneOff(e, 0)); holes.push([p[0] - p[3] * o, p[1] + p[2] * o, hsh(s + 5) * 6.28]); }
    }
    if (lights && !rural) { const L = cl.at(-1); for (let s = 10, k = 0; s < L - 6; s += 34, k++) { const p = along(c, cl, s), sg = k % 2 ? 1 : -1; if (skip(sg, s)) continue; const lo = parkway(e) ? hw + .85 : hw + WALK_W - .7; lamps.push([p[0] - p[3] * sg * lo, p[1] + p[2] * sg * lo, Math.atan2(p[3] * sg, -p[2] * sg)]); } }
  }
  function edgePiece(e) {
    if (e.ring && RL.has(e.ring)) return;   // (drawn whole, with its roundabout)
    const a = nodes.get(e.a), b = nodes.get(e.b), hw = hwOf(e), mc = mouthCut.get(e.id);
    const tA = mc && mc.a ? mc.a.s0 : a.edges.size > 1 || a.bulb ? a.trim : 0, tB = mc && mc.b ? mc.b.s0 : b.edges.size > 1 || b.bulb ? b.trim : 0;   // (a cul-de-sac: the road stops where its turning circle starts)
    if (e.len - tA - tB < .5) return;
    // (where it meets a roundabout: its curbs give way to the flared mouth; the b end's sides are the other way round)
    const cut = mc ? { a: mc.a && { '-1': mc.a.side['-1'], '1': mc.a.side['1'] }, b: mc.b && { '-1': mc.b.side['1'], '1': mc.b.side['-1'] }, ca: mc.a ? mc.a.cen : 0, cb: mc.b ? mc.b.cen : 0 } : null;
    if (D) dirt(cutPts(e.pts, e.cum, tA, e.len - tB), dirtW(e, hw), hw, e.lv ? s => edgeH(e, tA + s) : null);
    if (e.lv && gradeSep(e, tA, tB, hw)) return;
    const c = cutPts(e.pts, e.cum, tA, e.len - tB), nr = normals(c);
    let inner = 0;   // the island side of a roundabout has no sidewalk
    if (e.ring) { const C = ringCenters.get(e.ring); const m = c[c.length >> 1], q = nr[c.length >> 1]; inner = ((C[0] - m[0]) * q[0] + (C[1] - m[1]) * q[1]) > 0 ? 1 : -1; }
    const h0 = along(e.pts, e.cum, tA), h1 = along(e.pts, e.cum, e.len - tB);
    piece(c, e, hw, inner, !e.ring && opt.lights !== false, e.pk, [[h0[2], h0[3]], [h1[2], h1[3]]], cut);
  }
  // ---- roundabouts (round 57): one round carriageway with its island, a curb and sidewalk all the way round, and each
  // road coming in opened out to meet it: its curbs swing out on wide arcs (fillets) that run on into the ring's own
  // curb, so the road merges into the ring instead of butting into it. Laid out before the roads are drawn (each road
  // coming in is cut back where its mouth takes over); a ring that can't be laid out like that is drawn the old way ----
  const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a)), RL = new Map(), mouthCut = new Map();
  // the ring's grid of angles, a point about every 1.2 m round its outer curb: the carriageway, each mouth and the curbs
  // between them take their points on the ring's edge from it, so they meet exactly (no crack, nothing drawn twice)
  function arcAngs(O, a0, a1) {
    const Ro = O.rho(0), st = 2 * Math.PI / Math.max(48, Math.min(160, Math.ceil(2 * Math.PI * Ro / 1.2))), eps = .3 / Ro, out = [a0];
    for (let k = Math.floor(a0 / st) + 1; k * st < a1 - eps; k++) if (k * st > a0 + eps) out.push(k * st);
    out.push(a1); return out;
  }
  for (const [rid, C] of ringCenters) { const L = C && ringLayout(rid, C); if (L) RL.set(rid, L); }
  if (opt.debug) opt.debug.RL = RL;   // (tests)
  const dropRing = rid => { const L = RL.get(rid); if (!L) return; RL.delete(rid);
    for (const m of L.mouths) for (const l of m.legs) { const c = mouthCut.get(l.e.id); if (!c) continue; delete c[l.fromA ? 'a' : 'b']; if (!c.a && !c.b) mouthCut.delete(l.e.id); } };
  for (const [id, c] of [...mouthCut]) {
    if (!c.a || !c.b) continue;
    const e = net.edges.get(id), ext = q => q.s0 + Math.max(q.side['-1'], q.side['1'], q.cen);
    if (e.len - ext(c.a) - ext(c.b) < 1.5) { dropRing(nodes.get(e.a).ring); dropRing(nodes.get(e.b).ring); }
  }
  function ringLayout(rid, C) {
    const no = why => { if (opt.debug) (opt.debug.why || (opt.debug.why = [])).push([rid, why]); return null; };   // (tests: why a ring is drawn the old way)
    const re = [], rural = e => !!(opt.rural && opt.rural(e)); for (const e of net.edges.values()) if (e.ring === rid) re.push(e);
    if (!re.length || re.some(e => e.lv || rural(e))) return no('ring lv/rural');
    const R = net.ringR(rid), hwR = Math.max(...re.map(e => hwOf(e))), Ro = R + hwR, Rk = R - hwR - .05, O = outline(C, re), mouths = [];
    for (const n of nodes.values()) {
      if (n.ring !== rid) continue;
      const sp = []; for (const id of n.edges) { const e = net.edges.get(id); if (e && !e.ring) sp.push(e); }
      if (!sp.length) continue;
      if (sp.some(e => e.lv || rural(e))) return no('spoke lv/rural');
      const m = mouthOf(n, sp, C, R, O); if (!m) return no('mouth ' + n.id + ' ' + sp.length + ' legs ' + mouthOf.why);
      mouths.push(m);
    }
    mouths.sort((p, q) => p.th - q.th);
    // the widest fillets that fit: the curb between two roads coming in at least 1.5 m long, each mouth a clean outline
    for (let guard = 0; guard < 200; guard++) {
      let busy = false;
      for (let i = 0; i < mouths.length; i++) {
        const A = mouths[i], B = mouths[(i + 1) % mouths.length], bth = A.th + ((B.th - A.th + 4 * Math.PI) % (2 * Math.PI) || 2 * Math.PI);
        const g = (bth + wrapA(B.lo.f().thQ - B.th)) - (A.th + wrapA(A.hi.f().thQ - A.th));
        if (g * Ro >= 1.5) continue;
        busy = true; const big = A.hi.f().rf >= B.lo.f().rf ? A.hi : B.lo, small = big === A.hi ? B.lo : A.hi;
        if (!big.shrink() && !small.shrink()) return no('mouths too close ' + (g * Ro).toFixed(2) + ' th ' + A.th.toFixed(2) + '/' + B.th.toFixed(2) + ' legs ' + A.legs.length + '/' + B.legs.length + ' hw ' + A.legs.at(-1).hw + '/' + B.legs[0].hw);
        break;
      }
      if (busy) continue;
      for (const m of mouths) if (!mouthShape(m, C, O)) { busy = true; const big = m.lo.f().rf >= m.hi.f().rf ? m.lo : m.hi; if (!big.shrink() && !(big === m.lo ? m.hi : m.lo).shrink()) return no('outline ' + m.n.id); break; }
      if (!busy) break;
      if (guard === 199) return no('guard');
    }
    for (const m of mouths) for (const L of m.legs) {
      const sk = { '-1': L.s0, '1': L.s0 };
      if (L === m.legs[0]) sk['-1'] = Math.max(L.s0, m.lo.f().s);
      if (L === m.legs.at(-1)) sk['1'] = Math.max(L.s0, m.hi.f().s);
      const ent = { s0: L.s0, side: { '-1': sk['-1'] - L.s0, '1': sk['1'] - L.s0 }, cen: m.split && m.split.L === L ? Math.max(0, m.split.tip - L.s0) : 0 };
      const c = mouthCut.get(L.e.id) || {}; if (L.fromA) c.a = ent; else c.b = ent; mouthCut.set(L.e.id, c);
    }
    let age = 1; for (const e of re) age = Math.min(age, ageOf(e.born));
    return { rid, C, R, hwR, Ro, Rk, O, re, two: (re[0].nl || 1) > 1, mouths, age };
  }
  // the ring's outer curb: each ring edge's own curve (the one the cars drive round) pushed out by its half width. The arcs
  // between the roads coming in are gentle curves a little outside a true circle mid-way (most on a ring with few roads
  // in), so this isn't quite round. rho(a) = how far out it is at angle a, at(a) = that point, out(q, m) = how far q is
  // outside it (less m)
  function outline(C, re) {
    const P = [];
    for (const e of re) {
      const nr = normals(e.pts), hw = hwOf(e), k = e.pts.length >> 1, sg = (e.pts[k][0] - C[0]) * nr[k][0] + (e.pts[k][1] - C[1]) * nr[k][1] >= 0 ? hw : -hw;
      for (let i = 0; i < e.pts.length; i++) { const x = e.pts[i][0] + nr[i][0] * sg - C[0], z = e.pts[i][1] + nr[i][1] * sg - C[1]; P.push([Math.atan2(z, x), x, z]); }
    }
    P.sort((p, q) => p[0] - q[0]);
    const A = []; for (const p of P) if (!A.length || p[0] - A[A.length - 1][0] > 1e-5) A.push(p);
    const first = A[0], last = A[A.length - 1]; A.unshift([last[0] - 2 * Math.PI, last[1], last[2]]); A.push([first[0] + 2 * Math.PI, first[1], first[2]]);
    const rho = a => {
      a -= 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
      let lo = 0, hi = A.length - 1; while (hi - lo > 1) { const mm = (lo + hi) >> 1; if (A[mm][0] <= a) lo = mm; else hi = mm; }
      const p = A[lo], q = A[hi], ux = Math.cos(a), uz = Math.sin(a), dx = q[1] - p[1], dz = q[2] - p[2], den = dx * uz - dz * ux, t = Math.abs(den) < 1e-12 ? 0 : -(p[1] * uz - p[2] * ux) / den;
      return (p[1] + dx * t) * ux + (p[2] + dz * t) * uz;
    };
    return { rho, at: a => { const r = rho(a); return [C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r]; },
      out: (q, m = 0) => Math.hypot(q[0] - C[0], q[1] - C[1]) - rho(Math.atan2(q[1] - C[1], q[0] - C[0])) - m };
  }
  // the roads coming in at ring node n: each one's outward way, where its own piece starts (s0: both its curbs clear of
  // the ring and of the road beside it), and a fillet for the outer curb of the first and last of them
  function mouthOf(n, sp, C, R, O) {
    const th = Math.atan2(n.z - C[1], n.x - C[0]);
    const legs = sp.map(e => {
      const fromA = e.a === n.id, hw = hwOf(e);
      const at = s => { const p = along(e.pts, e.cum, fromA ? s : e.len - s); return fromA ? p : [p[0], p[1], -p[2], -p[3]]; };   // s m out from the ring: the point and the way out
      const far = nodes.get(fromA ? e.b : e.a), tFar = far && (far.edges.size > 1 || far.bulb) ? far.trim || 0 : 0, h = at(Math.min(n.trim || 0, e.len / 2));
      return { e, fromA, hw, at, s0: n.trim || 0, sMax: e.len - tFar - .5, rel: wrapA(Math.atan2(h[3], h[2]) - th) };   // (sMax: as far out as the mouth may reach)
    }).sort((p, q) => p.rel - q.rel);
    const kp = (L, sg, s) => { const p = L.at(s); return [p[0] - p[3] * sg * L.hw, p[1] + p[2] * sg * L.hw]; };   // its curb on side sg (+1 = right of the way out)
    const clear = q => O.out(q, .05) >= 0;
    for (const L of legs) while (L.s0 < L.sMax && !(clear(kp(L, -1, L.s0)) && clear(kp(L, 1, L.s0)))) L.s0 += .25;
    const lat = (L, s, q) => { const p = L.at(s); return (q[0] - p[0]) * -p[3] + (q[1] - p[1]) * p[2]; };
    for (let k = 0; k + 1 < legs.length; k++) {   // (two roads sharing one way in: apart before either starts)
      const A = legs[k], B = legs[k + 1];
      while (A.s0 < A.sMax && B.s0 < B.sMax && !(lat(B, B.s0, kp(A, 1, A.s0)) < -B.hw - 1 && lat(A, A.s0, kp(B, -1, B.s0)) > A.hw + 1)) { A.s0 += .25; B.s0 += .25; }
    }
    if (legs.some(L => L.s0 > L.sMax)) { mouthOf.why = 'short ' + legs.map(L => L.s0.toFixed(1) + '/' + L.sMax.toFixed(1)).join(','); return null; }
    // (opt.keep(x, z): a building or lot there. The widest fillet whose sidewalk keeps clear of them; the smallest if none does)
    const clearOf = f => !opt.keep || f.arc.every(q => { const dx = f.F[0] - q[0], dz = f.F[1] - q[1], L = Math.hypot(dx, dz) || 1;
      for (const w of [.8, 1.8, 2.8]) if (w < f.rf - .3 && opt.keep(q[0] + dx / L * w, q[1] + dz / L * w)) return false; return true; });
    const side = (L, sg) => {
      const list = [], rfMax = Math.max(4, Math.min(12, R * .6)); let last = null;
      for (let rf = rfMax; rf >= 1.5; rf *= .85) { const f = fillet(L, sg, rf, C, O); if (f && f.s <= L.s0 + 4 && f.s <= L.sMax) { last = f; if (clearOf(f)) list.push(f); } }
      if (!list.length && last) list.push(last);
      if (!list.length) return null;
      let i = 0; return { f: () => list[i], shrink: () => i + 1 < list.length ? (i++, true) : false };
    };
    const lo = side(legs[0], -1), hi = side(legs.at(-1), 1); if (!lo || !hi) { mouthOf.why = 'fillet ' + !!lo + ' ' + !!hi + ' s0 ' + legs[0].s0.toFixed(1) + ' sMax ' + legs[0].sMax.toFixed(1); return null; }
    return { n, th, legs, kp, lo, hi };
  }
  // the fillet of radius rf on curb side sg of road L: a circle touching both the road's curb line and the ring's outer
  // curb (from outside). s = where it leaves the road's curb, K that point, Q where it meets the ring, arc = Q .. K
  function fillet(L, sg, rf, C, O) {
    const f = s => { const p = L.at(s), k = sg * (L.hw + rf); return O.out([p[0] - p[3] * k, p[1] + p[2] * k]) - rf; };
    if (f(0) >= 0) return null;
    let s0 = 0, s1 = -1; const top = Math.min(L.sMax, L.s0 + 6);
    for (let s = .25; s <= top; s += .25) { if (f(s) >= 0) { s1 = s; break; } s0 = s; }
    if (s1 < 0) return null;
    for (let i = 0; i < 24; i++) { const m = (s0 + s1) / 2; if (f(m) >= 0) s1 = m; else s0 = m; }
    const s = s1, p = L.at(s), r = [-p[3], p[2]], K = [p[0] + r[0] * sg * L.hw, p[1] + r[1] * sg * L.hw], F = [K[0] + r[0] * sg * rf, K[1] + r[1] * sg * rf];
    const thQ = Math.atan2(F[1] - C[1], F[0] - C[0]), Q = O.at(thQ), dQ = Math.hypot(C[0] - Q[0], C[1] - Q[1]);
    const a0 = Math.atan2(Q[1] - F[1], Q[0] - F[0]), da = wrapA(Math.atan2(K[1] - F[1], K[0] - F[0]) - a0), N = Math.max(4, Math.ceil(Math.abs(da) * rf / .6)), arc = [];
    for (let i = 0; i <= N; i++) { const a = a0 + da * i / N; arc.push([F[0] + Math.cos(a) * rf, F[1] + Math.sin(a) * rf]); }
    arc[0] = Q; arc[N] = K;
    return { s, K, F, Q, arc, rf, thQ, nQ: [(C[0] - Q[0]) / dQ, (C[1] - Q[1]) / dQ] };
  }
  // a mouth's outline (its asphalt, outside the ring's curb), its curb runs (road on their right) and its paint
  function mouthShape(m, C, O) {
    const { legs, kp } = m, lo = m.lo.f(), hi = m.hi.f(), L0 = legs[0], Ln = legs.at(-1), P = [];
    const push = q => { const l = P[P.length - 1]; if (!l || Math.hypot(l[0] - q[0], l[1] - q[1]) > .02) P.push(q); };
    const run = (L, sg, a, b) => { const o = [], k = Math.max(1, Math.ceil(Math.abs(b - a))); for (let i = 0; i <= k; i++) o.push(kp(L, sg, a + (b - a) * i / k)); return o; };
    const rOf = (L, s) => { const p = L.at(s); return [-p[3], p[2]]; }, neg = v => [-v[0], -v[1]];
    m.corners = [];
    for (let k = 0; k + 1 < legs.length; k++) {   // (between two roads sharing the way in: an ordinary curb return)
      const A = legs[k], B = legs[k + 1], a0 = kp(A, 1, A.s0), b0 = kp(B, -1, B.s0), hA = A.at(A.s0), hB = B.at(B.s0);
      const kk = Math.max(8, Math.min(20, Math.round(Math.hypot(b0[0] - a0[0], b0[1] - a0[1]) / .9)));
      m.corners.push({ cv: corner(a0, [hA[2], hA[3]], b0, [hB[2], hB[3]], [m.n.x, m.n.z], kk), ends: [neg(rOf(A, A.s0)), rOf(B, B.s0)] });
    }
    lo.arc.forEach(push); run(L0, -1, lo.s, L0.s0).forEach(push);
    for (let k = 0; k < legs.length; k++) { const L = legs[k]; push(kp(L, -1, L.s0)); push(kp(L, 1, L.s0)); if (k + 1 < legs.length) m.corners[k].cv.forEach(push); }
    run(Ln, 1, Ln.s0, hi.s).forEach(push); hi.arc.slice().reverse().forEach(push);
    // (closed along the ring's outer edge, on the ring's grid of angles: the ring's carriageway has the very same points there)
    m.aLo = m.th + wrapA(lo.thQ - m.th); m.aHi = m.th + wrapA(hi.thQ - m.th);
    if (!(m.aLo < m.th && m.th < m.aHi)) return false;
    const ra = arcAngs(O, m.aLo, m.aHi); P[0] = O.at(m.aLo); P[P.length - 1] = O.at(m.aHi);
    for (let i = ra.length - 2; i >= 1; i--) push(O.at(ra[i]));
    if (Math.hypot(P[0][0] - P.at(-1)[0], P[0][1] - P.at(-1)[1]) < .02) P.pop();
    if (P.length < 3 || !simplePoly(P)) return false;
    m.poly = P; m.tris = THREE.ShapeUtils.triangulateShape(P.map(q => new THREE.Vector2(q[0], q[1])), []);
    if (!m.tris.length) return false;
    // the curb runs: out along the first road's fillet to its own curb, and in along the last one's back to the ring
    const eLo = Math.max(lo.s, L0.s0), eHi = Math.max(hi.s, Ln.s0);
    m.pLo = { p: lo.s < L0.s0 ? [...lo.arc, ...run(L0, -1, lo.s, L0.s0).slice(1)] : lo.arc, ends: [lo.nQ, rOf(L0, eLo)] };
    m.pHi = { p: hi.s < Ln.s0 ? [...run(Ln, 1, Ln.s0, hi.s).slice(0, -1), ...hi.arc.slice().reverse()] : hi.arc.slice().reverse(), ends: [neg(rOf(Ln, eHi)), hi.nQ] };
    // a painted splitter island down the middle of a two-way road coming in alone (not one with a turn lane: its middle is painted already)
    m.split = null;
    if (legs.length === 1 && !L0.e.oneway && !L0.e.tl) {
      const crossAt = r => { let a = 0, b = L0.sMax; if (O.out(L0.at(b), r) < 0) return -1; for (let i = 0; i < 30; i++) { const mm = (a + b) / 2; if (O.out(L0.at(mm), r) < 0) a = mm; else b = mm; } return b; };
      const sb = crossAt(.35), len = Math.min(10 + 2 * ((L0.e.nl || 1) - 1), L0.sMax - 4 - sb);
      if (sb > 0 && len >= 4) m.split = { L: L0, sb, tip: sb + len, w: .6 };   // (1.2 m wide: clear of the cars either side)
    }
    return true;
  }
  // a simple polygon (no edge crossing another)?
  function simplePoly(P) {
    const n = P.length, cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const X = (a, b, c, d) => { const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d); return d1 * d2 < -1e-9 && d3 * d4 < -1e-9; };
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (i === 0 && j === n - 1) continue; if (X(P[i], P[(i + 1) % n], P[j], P[(j + 1) % n])) return false; }
    return true;
  }
  const inPoly = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > z) !== (P[j][1] > z) && x < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
  for (const e of net.edges.values()) into(siteOf(e.id), () => edgePiece(e));
  // ---- an over/underpass: level road with sidewalks by each junction, then up onto an embankment and over the street on a
  // bridge deck (overpass), or down into a cutting between retaining walls and under the street (underpass) ----
  function gradeSep(e, tA, tB, hw) {
    const F0 = Math.max(tA, FLAT), F1 = Math.min(e.len - tB, e.len - FLAT); if (F1 - F0 < 4) return false;
    const hd = s => { const p = along(e.pts, e.cum, s); return [p[2], p[3]]; }, lights = opt.lights !== false;
    if (F0 > tA + .3) piece(cutPts(e.pts, e.cum, tA, F0), e, hw, 0, lights, [e.pk ? e.pk[0] : 0, 0], [hd(tA), hd(F0)]);
    if (F1 < e.len - tB - .3) piece(cutPts(e.pts, e.cum, F1, e.len - tB), e, hw, 0, lights, [0, e.pk ? e.pk[1] : 0], [hd(F1), hd(e.len - tB)]);
    // the middle: road and paint into their own pieces, lifted onto the height profile, then added in
    const keep = [A, MK, MY]; A = new Geo(false, true); MK = new Geo(true); MY = new Geo(true); bare = true;
    const c = cutPts(e.pts, e.cum, F0, F1);
    piece(c, e, hw, 0, false, [0, 0], [hd(F0), hd(F1)]);
    bare = false;
    for (const G of [A, MK, MY]) for (let k = 0; k < G.p.length; k += 3) G.p[k + 1] += edgeH(e, closestOnPoly(e.pts, e.cum, G.p[k], G.p[k + 2]).s);
    keep[0].append(A); keep[1].append(MK); keep[2].append(MY); [A, MK, MY] = keep;
    // where other roads cross underneath (overpass: open spans on a deck) or over the top (underpass: covered, a tunnel mouth each side)
    const spans = [];
    for (const f of net.edges.values()) {
      if (f === e || f.bb[0] > e.bb[1] + 2 || f.bb[1] < e.bb[0] - 2 || f.bb[2] > e.bb[3] + 2 || f.bb[3] < e.bb[2] - 2) continue;
      for (let i = 1; i < e.pts.length; i++) for (let j = 1; j < f.pts.length; j++) {
        const x = lineX(e.pts[i - 1], [e.pts[i][0] - e.pts[i - 1][0], e.pts[i][1] - e.pts[i - 1][1]], f.pts[j - 1], [f.pts[j][0] - f.pts[j - 1][0], f.pts[j][1] - f.pts[j - 1][1]]);
        if (!x || x[0] < 0 || x[0] > 1 || x[1] < 0 || x[1] > 1) continue;
        const sE = e.cum[i - 1] + (e.cum[i] - e.cum[i - 1]) * x[0]; if (sE < F0 || sE > F1) continue;
        const a = hd(sE), b = along(f.pts, f.cum, f.cum[j - 1] + (f.cum[j] - f.cum[j - 1]) * x[1]), sin = Math.max(.26, Math.abs(a[0] * b[3] - a[1] * b[2]));
        const half = (hwOf(f) + WALK_W + 1.2) / sin; spans.push([sE - half, sE + half]);
      }
    }
    spans.sort((p, q) => p[0] - q[0]);
    const sp = []; for (const q of spans) { const l = sp.at(-1); if (l && q[0] <= l[1] + 4) l[1] = Math.max(l[1], q[1]); else sp.push(q.slice()); }
    const inSpan = s => sp.some(q => s > q[0] && s < q[1]);
    // samples down the middle, finer where spans begin and end so the walls stop square
    const S = []; for (let s = F0; s < F1; s += 2) S.push(s); S.push(F1);
    for (const q of sp) for (const s of [q[0], q[1]]) if (s > F0 && s < F1) S.push(s - .01, s + .01);
    S.sort((p, q) => p - q);
    const P = S.map(s => { const p = along(e.pts, e.cum, s); return { s, x: p[0], z: p[1], n: [-p[3], p[2]], y: edgeH(e, s), span: inSpan(s) }; });
    const up = e.lv > 0, BO = hw + .75, BI = hw + .08, DECK = 1.6, CEIL = -1.2;
    const at = (q, o) => [q.x + q.n[0] * o, q.z + q.n[1] * o];
    // a quad between samples i and i+1: two points at offsets oa/ob and heights from y-functions, normal nn, colour tone
    const quadS = (i, oa, ya, ob, yb, nn, tone, uScale = 3, vScale = 1.5) => {
      const q0 = P[i], q1 = P[i + 1], col = [tone, tone, tone];
      const pa0 = at(q0, oa), pb0 = at(q0, ob), pa1 = at(q1, oa), pb1 = at(q1, ob);
      const n0 = nn(q0), n1 = nn(q1);
      const v = (p, y, n, q) => ST.v(p[0], y, p[1], n[0], n[1], n[2], q.s / uScale, y / vScale + (oa + ob) * .13, col);
      const k0 = v(pa0, ya(q0), n0, q0), k1 = v(pb0, yb(q0), n0, q0), k2 = v(pb1, yb(q1), n1, q1), k3 = v(pa1, ya(q1), n1, q1);
      ST.tri(k0, k1, k2); ST.tri(k0, k2, k3);
    };
    const side = (q, sg) => [q.n[0] * sg, 0, q.n[1] * sg], upN = () => [0, 1, 0], downN = () => [0, -1, 0];
    for (let i = 0; i + 1 < P.length; i++) {
      const q0 = P[i], q1 = P[i + 1];
      if (Math.abs(q0.y) < .02 && Math.abs(q1.y) < .02) continue;
      const span = q0.span && q1.span;
      for (const sg of [-1, 1]) {
        // concrete traffic barrier along each edge (sloped face toward the road, flat top, straight back)
        quadS(i, sg * BI, q => q.y + .02, sg * (BI + .22), q => q.y + .82, q => side(q, -sg), .92);
        quadS(i, sg * (BI + .22), q => q.y + .82, sg * BO, q => q.y + .82, upN, .97);
        if (up) {
          // embankment: a retaining wall straight down to the ground; over a span, just the deck's edge (fascia)
          quadS(i, sg * BO, q => span ? q.y - DECK : 0, sg * BO, q => q.y + .82, q => side(q, sg), .86);
        } else {
          quadS(i, sg * BO, q => q.y + .82, sg * BO, () => 0, q => side(q, -sg), .8);                 // the cutting's wall
          quadS(i, sg * BO, () => 0, sg * (BO + .35), () => 0, upN, .95);                              // coping
          quadS(i, sg * (BO + .35), () => 0, sg * (BO + .35), () => .95, q => side(q, sg), .9);       // parapet at street level
          quadS(i, sg * BO, () => .95, sg * (BO + .35), () => .95, upN, .97);
          quadS(i, sg * BO, () => 0, sg * BO, () => .95, q => side(q, -sg), .88);
        }
      }
      if (up && span) {   // under the deck: the slab and its beams
        quadS(i, -BO, q => q.y - DECK, BO, q => q.y - DECK, downN, .62);
        for (let k = -2; k <= 2; k++) { const o = k * (BO - .6) / 2; quadS(i, o - .35, q => q.y - DECK - .9, o + .35, q => q.y - DECK - .9, downN, .55); quadS(i, o - .35, q => q.y - DECK, o - .35, q => q.y - DECK - .9, q => side(q, -1), .58); quadS(i, o + .35, q => q.y - DECK, o + .35, q => q.y - DECK - .9, q => side(q, 1), .58); }
      }
      if (!up && span) quadS(i, -BO, () => CEIL, BO, () => CEIL, downN, .4);                         // the roof of the short tunnel
      if (!up && !span && (q0.y < -.02 || q1.y < -.02)) { const a0 = at(q0, -BO), b0 = at(q0, BO), a1 = at(q1, -BO), b1 = at(q1, BO); MASK.flat(a0, b0, b1, a1, 0); }   // no grass over the open cutting
    }
    // the ends of each span: abutments (overpass) or the tunnel mouths' faces (underpass), straight across the road
    for (const q of sp) for (const [s, dir] of [[q[0], -1], [q[1], 1]]) {
      if (s <= F0 || s >= F1) continue;
      const p = along(e.pts, e.cum, s), y = edgeH(e, s), n = [-p[3], p[2]], d = [p[2] * dir, 0, p[3] * dir];
      if (up) joints.push([p[0], y + Y_ROAD + .012, p[1], Math.atan2(-p[3], p[2]), hw * 2 + .2]);   // a steel expansion joint where the deck meets the abutment
      const L = [p[0] - n[0] * BO, p[1] - n[1] * BO], R = [p[0] + n[0] * BO, p[1] + n[1] * BO], col = up ? [.8, .8, .8] : [.7, .7, .7];
      const y0 = up ? 0 : CEIL, y1 = up ? y - DECK : 0;
      if (y1 - y0 < .1) continue;
      const k0 = ST.v(L[0], y0, L[1], ...(up ? d.map(v => -v) : d), s / 3, y0 / 1.5, col), k1 = ST.v(R[0], y0, R[1], ...(up ? d.map(v => -v) : d), s / 3 + 4, y0 / 1.5, col),
        k2 = ST.v(R[0], y1, R[1], ...(up ? d.map(v => -v) : d), s / 3 + 4, y1 / 1.5, col), k3 = ST.v(L[0], y1, L[1], ...(up ? d.map(v => -v) : d), s / 3, y1 / 1.5, col);
      ST.tri(k0, k1, k2); ST.tri(k0, k2, k3);
    }
    return true;
  }
  // a bend where two roads join end to end: one smooth curved stretch, not a junction
  const elbow = new Set();
  for (const n of nodes.values()) {
    if (n.ring || n.edges.size !== 2) continue;
    const [e1, e2] = [...n.edges].map(id => net.edges.get(id));
    if (hwOf(e1) !== hwOf(e2) || !!e1.oneway !== !!e2.oneway || (e1.nl || 1) !== (e2.nl || 1) || !!e1.tl !== !!e2.tl) continue;
    // each road's end point and its heading toward the joint
    const end = e => { const fromA = e.a === n.id, p = along(e.pts, e.cum, fromA ? n.trim : e.len - n.trim); return [[p[0], p[1]], fromA ? [-p[2], -p[3]] : [p[2], p[3]]]; };
    const [P1, d1] = end(e1), [P2, d2] = end(e2);
    // bend through where the two headings meet, so it leaves each road at the road's own angle
    // (aiming at the joint itself tore the sidewalk where a curved road meets the bend)
    let ctl = [n.x, n.z]; const x = lineX(P1, d1, P2, d2), lim = Math.max(3, n.trim * 3);
    if (x && x[0] > 0 && x[1] > 0 && x[0] < lim && x[1] < lim) ctl = [P1[0] + d1[0] * x[0], P1[1] + d1[1] * x[0]];
    else if (!x || d1[0] * d2[0] + d1[1] * d2[1] < -.98) ctl = [(P1[0] + P2[0]) / 2, (P1[1] + P2[1]) / 2];   // straight on
    const inward = (e1.oneway === 1 && e1.b === n.id) || (e1.oneway === -1 && e1.a === n.id), bend = quad(P1, ctl, P2, Math.max(6, Math.ceil(n.trim * 1.6)));
    into(siteOf(e1.id) || siteOf(e2.id), () => {   // (joining a road being built: part of it)
      if (D && !e1.lv && !e2.lv) dirt(bend, dirtW(e1, hwOf(e1)), hwOf(e1));
      piece(bend, { oneway: e1.oneway ? (inward ? 1 : -1) : 0, kind: e1.kind, nl: e1.nl, tl: e1.tl, cx: e1.cx, cz: e1.cz, pts: e1.pts, id: e1.id, born: Math.max(e1.born ?? -99, e2.born ?? -99) }, hwOf(e1), 0, false, [0, 0], [d1, [-d2[0], -d2[1]]]);
    });
    elbow.add(n.id);
  }
  // junction patches (one where a road being built meets older roads stays with the older roads: they keep their surface)
  for (const n of nodes.values()) {
    if (elbow.has(n.id) || !n.edges.size || (n.ring && RL.has(n.ring))) continue;
    const ids = [...n.edges], s0 = siteOf(ids[0]);
    into(s0 && ids.every(id => { const s = siteOf(id); return s && s.key === s0.key; }) ? s0 : null, () => junction(n));
  }
  function junction(n) {
    const aJ = Math.min(...[...n.edges].map(id => ageOf(net.edges.get(id).born))), pj = 1 - .14 * aJ; A.curX = [aJ, 0, 0]; MK.cur = MY.cur = [pj, pj, pj];
    const legs = [];
    for (const id of n.edges) {
      const e = net.edges.get(id), hw = hwOf(e), t = n.edges.size > 1 || n.bulb ? n.trim : 0;
      const fromA = e.a === n.id, s = fromA ? t : e.len - t, p = along(e.pts, e.cum, s);
      const d = fromA ? [p[2], p[3]] : [-p[2], -p[3]];
      legs.push({ e, hw, P: [p[0], p[1]], d, r: [-d[1], d[0]], ang: Math.atan2(d[1], d[0]), into: fromA ? -1 : 1 });
    }
    if (!legs.length) return;
    legs.sort((p, q) => p.ang - q.ang);
    const C = n.ring ? ringCenters.get(n.ring) : null;
    if (legs.length === 1 && n.bulb) {   // a cul-de-sac: a round turning circle, curb and sidewalk all round, open where the street comes in
      const L = legs[0], B = n.bulb, C = [B.x, B.z], R = B.R, f0 = Math.PI - Math.asin(Math.min(.95, L.hw / R)), cap = [], outer = [], ring = [];
      const at = (f, r) => [C[0] + (-L.d[0] * Math.cos(f) + L.r[0] * Math.sin(f)) * r, C[1] + (-L.d[1] * Math.cos(f) + L.r[1] * Math.sin(f)) * r];
      const N = 40; for (let k = 0; k <= N; k++) { const f = -f0 + 2 * f0 * k / N; cap.push(at(f, R)); outer.push(at(f, R + WALK_W)); }
      outer[0] = [L.P[0] - L.r[0] * (L.hw + WALK_W), L.P[1] - L.r[1] * (L.hw + WALK_W)]; outer[N] = [L.P[0] + L.r[0] * (L.hw + WALK_W), L.P[1] + L.r[1] * (L.hw + WALK_W)];   // (meets the street's own sidewalks)
      for (let k = 0; k <= 48; k++) ring.push(at(Math.PI * 2 * k / 48, R));
      A.fan(C, ring, Y_ROAD - .003);
      if (D) D.fan(C, ring.map(p => [C[0] + (p[0] - C[0]) * (R + WALK_W + .5) / R, C[1] + (p[1] - C[1]) * (R + WALK_W + .5) / R]), Y_DIRT - .002);
      const tw = (p, f) => [C[0] + (p[0] - C[0]) * f, C[1] + (p[1] - C[1]) * f], cb = cap.map(p => tw(p, (R + BEV) / R));
      W.stripUV(cb, outer, Y_WALK); for (let k = 0; k + 1 < cap.length; k++) kerb(cap[k], cap[k + 1]);
      GU.stripUV(cap.map(p => tw(p, (R - GW) / R)), cap, Y_ROAD + .006, GW); CT.strip(cb, cap.map(p => tw(p, (R + CW) / R)), Y_WALK + .004);
      return;
    }
    if (legs.length === 1) {       // dead end: round cap
      const L = legs[0], cap = [], outer = [];
      for (let k = 0; k <= 12; k++) { const f = -Math.PI / 2 + Math.PI * k / 12, dx = -L.d[0] * Math.cos(f) + L.r[0] * Math.sin(f), dz = -L.d[1] * Math.cos(f) + L.r[1] * Math.sin(f); cap.push([L.P[0] + dx * L.hw, L.P[1] + dz * L.hw]); outer.push([L.P[0] + dx * (L.hw + WALK_W), L.P[1] + dz * (L.hw + WALK_W)]); }
      if (D) { const w = dirtW(L.e, L.hw); D.fan(L.P, cap.map(p => [L.P[0] + (p[0] - L.P[0]) * w / L.hw, L.P[1] + (p[1] - L.P[1]) * w / L.hw]), Y_DIRT); }   // (graded past the end)
      if (opt.rural && opt.rural(L.e)) { A.fan(L.P, cap, Y_ROAD); return; }
      const tw = (p, f) => [L.P[0] + (p[0] - L.P[0]) * f, L.P[1] + (p[1] - L.P[1]) * f], cb = cap.map(p => tw(p, (L.hw + BEV) / L.hw));
      A.fan(L.P, cap, Y_ROAD); W.stripUV(cb, outer, Y_WALK); for (let k = 0; k + 1 < cap.length; k++) kerb(cap[k], cap[k + 1]);
      GU.stripUV(cap.map(p => tw(p, (L.hw - GW) / L.hw)), cap, Y_ROAD + .006, GW); CT.strip(cb, cap.map(p => tw(p, (L.hw + CW) / L.hw)), Y_WALK + .004);
      return;
    }
    // the junction's asphalt is one fan from the middle; at each leg's mouth it takes on the leg's own crown (falling away
    // to the gutters) and age, so the road runs on into the junction without a seam (round 57)
    const ring = [], aOf = e => e.wid != null && e.oldHw && e.oldHw < hwOf(e) - .2 ? ageOf(e.wid) : ageOf(e.born), crown = L => L.e.oneway || L.e.ring ? 0 : .045;
    for (let i = 0; i < legs.length; i++) {
      const L = legs[i], N = legs[(i + 1) % legs.length], aL = aOf(L.e), aN = aOf(N.e), tL = crown(L);
      ring.push({ p: [L.P[0] - L.r[0] * L.hw, L.P[1] - L.r[1] * L.hw], t: [-L.r[0] * tL, -L.r[1] * tL], a: aL }, { p: [L.P[0] + L.r[0] * L.hw, L.P[1] + L.r[1] * L.hw], t: [L.r[0] * tL, L.r[1] * tL], a: aL });
      const a0 = [L.P[0] + L.r[0] * L.hw, L.P[1] + L.r[1] * L.hw], b0 = [N.P[0] - N.r[0] * N.hw, N.P[1] - N.r[1] * N.hw];
      let gap = N.ang - L.ang; if (gap <= 0) gap += Math.PI * 2;
      // (a smooth curb return: a point every 0.9 m or so, more round a big corner)
      const kk = Math.max(8, Math.min(20, Math.round(Math.hypot(b0[0] - a0[0], b0[1] - a0[1]) / .9)));
      // a road carrying straight on past the junction: a straight kerb, not a bulge round the middle
      const cv = gap > 2.7 && gap < 3.25 ? Array.from({ length: kk + 1 }, (_, k) => [a0[0] + (b0[0] - a0[0]) * k / kk, a0[1] + (b0[1] - a0[1]) * k / kk]) : corner(a0, L.d, b0, N.d, [n.x, n.z], kk);
      for (let k = 1; k < cv.length - 1; k++) ring.push({ p: cv[k], t: [0, 0], a: aL + (aN - aL) * k / (cv.length - 1) });
      // is this corner the island side of a roundabout?
      let island = false;
      if (C) { const mid = cv[cv.length >> 1]; const tc = [C[0] - n.x, C[1] - n.z], tm = [mid[0] - n.x, mid[1] - n.z]; island = tc[0] * tm[0] + tc[1] * tm[1] > 0 && L.e.ring && N.e.ring; }
      if (!island) {
        const a1 = [L.P[0] + L.r[0] * (L.hw + WALK_W), L.P[1] + L.r[1] * (L.hw + WALK_W)], b1 = [N.P[0] - N.r[0] * (N.hw + WALK_W), N.P[1] - N.r[1] * (N.hw + WALK_W)];
        // the sidewalk's outer edge follows the kerb a sidewalk-width out (worked out on its own, it could swing
        // the other way round and paint sidewalk over the whole junction)
        const cn = normals(cv), mid = cv.length >> 1, out = (cn[mid][0] * (cv[mid][0] - n.x) + cn[mid][1] * (cv[mid][1] - n.z)) >= 0 ? 1 : -1;
        const co = walkEdge(cv, cn, out, a1, b1);
        // where a crosswalk meets this corner: a sloped curb ramp down to the street with a yellow warning pad (one for
        // each leg's crossing). The sidewalk is cut back over the ramp and the curb drops with it.
        const RD = 1.5, ramp = new Set();
        if (n.edges.size >= 3 && !n.ring) for (const [Lg, sgn] of [[L, 1], [N, -1]]) {
          if (Lg.e.ring) continue;
          const zc = [Lg.P[0] - Lg.d[0] * 2.1, Lg.P[1] - Lg.d[1] * 2.1];
          let bi = -1, bd = 1e9;
          for (let k = 0; k < cv.length; k++) { const dx = cv[k][0] - zc[0], dz = cv[k][1] - zc[1], along2 = Math.abs(dx * Lg.d[0] + dz * Lg.d[1]), side = (dx * Lg.r[0] + dz * Lg.r[1]) * sgn; if (side > 0 && along2 < bd) { bd = along2; bi = k; } }
          if (bi < 0 || bd > 1.6) continue;
          ramp.add(bi);
          for (const k of [bi - 1, bi + 1]) if (k > 0 && k < cv.length - 1 && Math.hypot(cv[k][0] - cv[bi][0], cv[k][1] - cv[bi][1]) < .95) ramp.add(k);   // (a ramp about 1.8 m wide)
          const p = cv[bi], nn = [cn[bi][0] * out, cn[bi][1] * out], tg = [-nn[1], nn[0]], yAt = d => Y_ROAD + .014 + (Y_WALK - Y_ROAD) * d / RD + .006;
          const pd = (d, w) => [p[0] + nn[0] * d + tg[0] * w, p[1] + nn[1] * d + tg[1] * w];
          const q0 = pd(.25, -.7), q1 = pd(.25, .7), q2 = pd(.9, .7), q3 = pd(.9, -.7);
          const i0 = TP.v(q0[0], yAt(.25), q0[1]), i1 = TP.v(q1[0], yAt(.25), q1[1]), i2 = TP.v(q2[0], yAt(.9), q2[1]), i3 = TP.v(q3[0], yAt(.9), q3[1]); TP.up(i0, i1, i2); TP.up(i0, i2, i3);
        }
        const inner = cv.map((q, k) => { const d = ramp.has(k) ? RD : BEV; return [q[0] + cn[k][0] * out * d, q[1] + cn[k][1] * out * d]; });
        W.stripUV(inner, co, Y_WALK);
        const yc = k => ramp.has(k) ? Y_ROAD + .014 : Y_WALK;
        for (let k = 0; k + 1 < cv.length; k++) {
          if (ramp.has(k) || ramp.has(k + 1)) {
            // the ramp: concrete sloping from the sidewalk down to the gutter, with flared sides; the curb face drops with it
            const a = cv[k], b = cv[k + 1], ai = inner[k], bi2 = inner[k + 1];
            const i = RA.v(a[0], yc(k), a[1]), j = RA.v(b[0], yc(k + 1), b[1]), kk = RA.v(bi2[0], Y_WALK, bi2[1]), mm = RA.v(ai[0], Y_WALK, ai[1]); RA.up(i, j, kk); RA.up(i, kk, mm);
            K.wallY(b, a, Y_ROAD - .02, yc(k + 1), yc(k));
          } else { kerb(cv[k + 1], cv[k]); const c2 = off([cv[k], cv[k + 1]], [cn[k], cn[k + 1]], out * CW); CT.flat(inner[k], inner[k + 1], c2[1], c2[0], Y_WALK + .004); }
        }
        GU.stripUV(off(cv, cn, -out * GW), cv, Y_ROAD + .006, GW);
      }
    }
    { const ci = A.v(n.x, Y_ROAD - .004, n.z);
      const ids = ring.map(q => { A.curX = [q.a, 0, 0]; return A.v(q.p[0], Y_ROAD - .004, q.p[1], q.t[0], 1, q.t[1]); });
      for (let k = 0; k < ids.length; k++) A.up(ci, ids[k], ids[(k + 1) % ids.length]);
      A.curX = [aJ, 0, 0]; }
    // stop lines + zebra crossings (a road being built: its own leg's are painted with the rest of its lines)
    if (n.edges.size >= 3) for (const L of legs) {
      if (L.e.ring) continue;
      into(siteOf(L.e.id), () => {
        const entering = !(L.e.oneway && L.e.oneway === -L.into);   // traffic comes in on this leg
        const sgIn = -1;     // incoming lane is on the leg's left looking out = -r
        const two = !L.e.oneway, pkHere = L.e.tl && L.e.pk && L.e.pk[L.e.b === n.id ? 1 : 0];
        if (entering) {
          const o0 = two ? (L.e.tl ? (pkHere ? LANE_W / 2 : -LANE_W / 2) : 0) : -L.hw + .2, o1 = two ? sgIn * (L.hw - .25) : L.hw - .2;
          const p0 = [L.P[0] + L.r[0] * o0, L.P[1] + L.r[1] * o0], p1 = [L.P[0] + L.r[0] * o1, L.P[1] + L.r[1] * o1];
          if (n.ring) { // give-way line: short dashes
            const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
            for (let s = .1; s < d - .3; s += .9) { const a = [p0[0] + (p1[0] - p0[0]) * s / d, p0[1] + (p1[1] - p0[1]) * s / d], b = [p0[0] + (p1[0] - p0[0]) * (s + .5) / d, p0[1] + (p1[1] - p0[1]) * (s + .5) / d]; line(MK, [[a[0] + L.d[0] * .5, a[1] + L.d[1] * .5], a], .5, Y_MARK); void b; }
          } else stop(MK, p0, p1, L.d);
        }
        if (!n.ring) {   // zebra just inside the junction mouth
          const tracks = []; for (let i = 0; i < (L.e.nl || 1) + (L.e.tl ? 1 : 0); i++) { const c0 = laneOff(L.e, i); for (const sg of L.e.oneway ? [1, -1] : [1, -1]) for (const w of [-.85, .85]) tracks.push(sg * c0 + w); }
          for (let o = -L.hw + .5; o < L.hw - .3; o += 1.1) {
            const worn = Math.min(...tracks.map(t => Math.abs(o + .275 - t))) < .42;   // the bars wear through where the tyres run
            MK.cur = worn ? [pj - .1 - .14 * aJ, pj - .1 - .14 * aJ, pj - .1 - .14 * aJ] : [pj, pj, pj];
            const q = [L.P[0] + L.r[0] * o - L.d[0] * 3.4, L.P[1] + L.r[1] * o - L.d[1] * 3.4];
            const q2 = [q[0] + L.r[0] * .55, q[1] + L.r[1] * .55];
            MK.flat(q, q2, [q2[0] + L.d[0] * 2.6, q2[1] + L.d[1] * 2.6], [q[0] + L.d[0] * 2.6, q[1] + L.d[1] * 2.6], Y_MARK);
          }
        }
      });
    }
  }
  // arrows painted in each lane before a junction: which way that lane may go ("ONLY" behind a turn-only arrow)
  const word = (cell, x, z, dx, dz, len, w) => {   // a painted word or symbol from the atlas, read by drivers coming along (dx, dz)
    const u0 = (cell % 2) / 2, u1 = u0 + .5, v1 = 1 - Math.floor(cell / 2) / 2, v0 = v1 - .5, P = (f, sd) => [x + dx * f - dz * sd, z + dz * f + dx * sd];
    const c = [[P(-len / 2, -w / 2), u0, v0], [P(-len / 2, w / 2), u1, v0], [P(len / 2, w / 2), u1, v1], [P(len / 2, -w / 2), u0, v1]].map(([p, u, v]) => TX.v(p[0], Y_MARK + .002, p[1], 0, 1, 0, u, v));
    TX.up(c[0], c[1], c[2]); TX.up(c[0], c[2], c[3]);
  };
  for (const n of nodes.values()) {
    if (n.ring || n.edges.size < 3 || !n.ins) continue;
    for (const L of n.ins) {
      const e = L.edge; if (e.ring || !(L.pk || (e.nl || 1) > 1 || e.tl) || L.len < 12 || !L.mv) continue;
      into(siteOf(e.id), () => {
        const aL = ageOf(e.born), pl = 1 - .14 * aL; MK.cur = [pl, pl, pl];
        for (const back of L.pk || L.len < 40 || e.lv ? [4.6] : [4.6, 26]) { const p = along(L.pts, L.cum, L.len - back); turnArrow(MK, p[0], p[1], p[2], p[3], L.mv);
          if ((L.pk || L.mv === 2 || L.mv === 4) && L.len - back - 9 > 1 && !e.lv) { const q = along(L.pts, L.cum, L.len - back - 6.6); word(0, q[0], q[1], q[2], q[3], 2.6, 1.6); } }
      });
    }
  }
  // shared-lane bike markings down some of the longer neighbourhood streets (the town's bike routes: no room for a lane of their own)
  for (const e of net.edges.values()) {
    if (e.kind !== 'street' || e.oneway || e.ring || e.lv || e.tl || (e.nl || 1) > 1 || e.len < 120) continue;
    const ch = net.roadChain ? net.roadChain(e) : [e], k0 = Math.min(...ch.map(f => f.id)); if (((k0 * 2654435761) >>> 0) % 100 > 30) continue;
    into(siteOf(e.id), () => { for (let s0 = 25; s0 < e.len - 25; s0 += 55) for (const sd of [1, -1]) { const p = along(e.pts, e.cum, s0 + sd * 4), o = laneOff(e, 0) + .55, dx = p[2] * sd, dz = p[3] * sd; word(2, p[0] - p[3] * o * sd, p[1] + p[2] * o * sd, dx, dz, 2.4, 1.1); } });
  }
  // school zones: SCHOOL painted in each lane coming in at both ends
  if (opt.school) for (const id of opt.school) { const e = net.edges.get(id); if (!e || e.len < 40 || e.lv || e.ring) continue;
    into(siteOf(id), () => { for (const L of e.lanes || []) { if (L.pk || L.len < 30) continue; const q = along(L.pts, L.cum, 14); word(1, q[0], q[1], q[2], q[3], 3.2, 2.2); } }); }
  // speed humps: a raised hump of asphalt across the street with white bars on the crown
  for (const e of net.edges.values()) for (const hs of e.humps || []) into(siteOf(e.id), () => {
    const hw = hwOf(e), rows = [], aH = ageOf(e.born); A.curX = [aH, 0, 0];
    for (let k = 0; k <= 8; k++) { const f = -HUMP_L / 2 + HUMP_L * k / 8, p = along(e.pts, e.cum, hs + f), y = Y_ROAD + .004 + HUMP_H * Math.cos(f / (HUMP_L / 2) * Math.PI / 2) ** 2;
      rows.push([A.v(p[0] + p[3] * hw, y, p[1] - p[2] * hw), A.v(p[0] - p[3] * hw, y, p[1] + p[2] * hw)]); }
    for (let k = 0; k < 8; k++) { A.up(rows[k][0], rows[k + 1][0], rows[k + 1][1]); A.up(rows[k][0], rows[k + 1][1], rows[k][1]); }
    const p = along(e.pts, e.cum, hs); MK.cur = [1, 1, 1];
    for (let o = -hw + .9; o < hw - .6; o += 1.4) { const a = [p[0] - p[3] * o, p[1] + p[2] * o], b = [p[0] - p[3] * (o + .55), p[1] + p[2] * (o + .55)];
      MK.flat([a[0] - p[2] * .5, a[1] - p[3] * .5], [b[0] - p[2] * .5, b[1] - p[3] * .5], [b[0] + p[2] * .5, b[1] + p[3] * .5], [a[0] + p[2] * .5, a[1] + p[3] * .5], Y_ROAD + HUMP_H + .02); }
  });
  // roundabouts laid out with flared mouths (round 57); any other ring the old way below
  for (const L of RL.values()) {
    drawRing(L);
    for (const m of L.mouths) into(m.legs.map(l => siteOf(l.e.id)).find(Boolean) || null, () => drawMouth(L, m));
  }
  function drawRing(L) {
    const { C, Rk, O, mouths, rid } = L, pt = (a, r) => [C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r];
    const sn = [...nodes.values()].filter(n => n.ring === rid && n.edges.size >= 3);
    const near = (x, z) => { let f = 0; for (const n of sn) f = Math.max(f, 1 - Math.max(0, Math.hypot(x - n.x, z - n.z) - (n.trim || 0)) / 16); return f; };
    // round the outer edge: each mouth's span, then the curb from it to the next mouth
    const angs = [], curbs = [];
    if (!mouths.length) curbs.push(arcAngs(O, 0, 2 * Math.PI));
    for (let i = 0; i < mouths.length; i++) {
      const m = mouths[i], nx = mouths[(i + 1) % mouths.length], b = m.th + ((nx.th - m.th + 4 * Math.PI) % (2 * Math.PI) || 2 * Math.PI) + (nx.aLo - nx.th);
      const ms = arcAngs(O, m.aLo, m.aHi), cs = arcAngs(O, m.aHi, b);
      angs.push(...(angs.length ? ms.slice(1) : ms), ...cs.slice(1)); curbs.push(cs);
    }
    if (!mouths.length) angs.push(...curbs[0]);
    // the carriageway: one surface from under the island's curb out to the outer curb
    A.curX = [L.age, 1, 0];
    const ids = angs.map(a => { const o = O.at(a), i = pt(a, Rk - .1);
      A.curX = [L.age, 1, near(o[0], o[1])]; const j = A.v(o[0], Y_ROAD - .003, o[1], 0, 1, 0, o[0] / 10, o[1] / 10);
      A.curX = [L.age, 1, near(i[0], i[1])]; return [j, A.v(i[0], Y_ROAD - .003, i[1], 0, 1, 0, i[0] / 10, i[1] / 10)]; });
    for (let k = 0; k + 1 < ids.length; k++) { A.up(ids[k][0], ids[k + 1][0], ids[k + 1][1]); A.up(ids[k][0], ids[k + 1][1], ids[k][1]); }
    A.curX = [L.age, 0, 0];
    // the outer curb and sidewalk between the mouths (meeting each mouth's curb square on, radially)
    for (const cs of curbs) { const p = cs.map(a => O.at(a)), a0 = cs[0], a1 = cs.at(-1); curbRun(p, [[-Math.cos(a0), -Math.sin(a0)], [-Math.cos(a1), -Math.sin(a1)]]); }
    // the island: a raised curb with a bevelled edge, a concrete apron inside it, grass in the middle
    const Ni = Math.max(40, Math.min(120, Math.ceil(2 * Math.PI * Rk / 1.2))), isl = [];
    for (let k = 0; k < Ni; k++) isl.push(pt(k / Ni * Math.PI * 2, Rk));
    IS.fan(C, isl, Y_WALK + .02);
    const tw = (q, f) => [C[0] + (q[0] - C[0]) * f, C[1] + (q[1] - C[1]) * f], outer = isl.map(q => tw(q, (Rk - BEV) / Rk)), inner = isl.map(q => tw(q, .9));
    W.stripUV([...outer, outer[0]], [...inner, inner[0]], Y_WALK + .03);
    for (let k = 0; k < Ni; k++) kerb(isl[k], isl[(k + 1) % Ni], Y_WALK + .03, Y_WALK + .03);
    // paint: a yellow edge line along the island (the driver's left), dashes between two ring lanes
    const pj = 1 - .14 * L.age, circ = r => { const o = [], n = 120; for (let k = 0; k <= n; k++) o.push(pt(k / n * Math.PI * 2, r)); return o; };
    MK.cur = MY.cur = [pj, pj, pj];
    line(MY, circ(Rk + .45), .13, Y_MARK);
    for (const e of L.re) if ((e.nl || 1) > 1) dashes(MK, off(e.pts, normals(e.pts), (e.oneway || 1) * (laneOff(e, 0) + laneOff(e, 1)) / 2), .13, 2.5, 3.5, Y_MARK, .5);
    // landscaping: a ring of shrubs and a few limestone boulders on the island
    const ri = Rk * .9 - 1.2;
    if (ri > 2) {
      const n = Math.max(5, Math.round(ri * 1.2));
      for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2 + rid, d = ri * (.55 + .35 * ((k * 7) % 3) / 2); deco.push([C[0] + Math.cos(a) * d, C[1] + Math.sin(a) * d, k % 3 === 0 ? 1 : 0, .7 + ((k * 13) % 5) / 10]); }
      deco.push([C[0], C[1], 0, Math.min(2, ri * .35)]);
    }
  }
  // one mouth: its asphalt (the road's own crown and age where it meets the road, the ring's along the ring), the curbs
  // swinging out on their fillets into the ring's curb, the yield line (shark's teeth) across the way in, a painted
  // splitter island down the middle of a two-way road
  function drawMouth(L, m) {
    const { O } = L, P = m.poly, aE = e => e.wid != null && e.oldHw && e.oldHw < hwOf(e) - .2 ? ageOf(e.wid) : ageOf(e.born);
    const ends = m.legs.map(l => { const p = l.at(l.s0); return { l, x: p[0], z: p[1], d: [p[2], p[3]], r: [-p[3], p[2]], a: aE(l.e), crown: l.e.oneway ? 0 : .045 }; });
    const ids = P.map(q => {
      let y = Y_ROAD - .003, nx = 0, nz = 0, age = L.age;
      if (Math.abs(O.out(q)) > .02) {
        let E = ends[0], bd = 1e9; for (const F of ends) { const dd = Math.hypot(q[0] - F.x, q[1] - F.z); if (dd < bd) { bd = dd; E = F; } }
        const lat = (q[0] - E.x) * E.r[0] + (q[1] - E.z) * E.r[1], alo = (q[0] - E.x) * E.d[0] + (q[1] - E.z) * E.d[1];
        age = E.a;
        if (Math.abs(alo) < .05 && Math.abs(Math.abs(lat) - E.l.hw) < .05) { y = Y_ROAD; const t = E.crown * Math.sign(lat); nx = E.r[0] * t; nz = E.r[1] * t; }   // (the road's own edge: its height and crown)
      }
      A.curX = [age, 1, 1]; return A.v(q[0], y, q[1], nx, 1, nz, q[0] / 10, q[1] / 10);
    });
    for (const t of m.tris) A.up(ids[t[0]], ids[t[1]], ids[t[2]]);
    A.curX = [L.age, 0, 0];
    if (D) { const di = P.map(q => D.v(q[0], Y_DIRT - .002, q[1])); for (const t of m.tris) D.up(di[t[0]], di[t[1]], di[t[2]]); }
    curbRun(m.pLo.p, m.pLo.ends); curbRun(m.pHi.p, m.pHi.ends);
    for (const c of m.corners) curbRun(c.cv, c.ends);
    // shark's teeth across the way in, pointing at the drivers coming up to it, just ahead of where they wait
    const latOf = (l, q) => { const p = l.at(m.n.trim || 0); return (q[0] - p[0]) * -p[3] + (q[1] - p[1]) * p[2]; };
    for (const l of m.legs) {
      const e = l.e; if (e.oneway && (e.oneway === 1) === l.fromA) continue;   // (one way out of the ring: nobody comes in)
      const pl = 1 - .14 * aE(e); MK.cur = [pl, pl, pl];
      const sB = (m.n.trim || 0) - .85, p = l.at(sB), d = [p[2], p[3]], r = [-p[3], p[2]];
      const E = l.at(l.s0), onLeg = q => { const a = (q[0] - E[0]) * E[2] + (q[1] - E[1]) * E[3], b = (q[0] - E[0]) * -E[3] + (q[1] - E[1]) * E[2]; return a >= -.01 && a < 3 && Math.abs(b) <= l.hw; };   // (or on the road's own surface just past the mouth, where it bends)
      const ins = q => (inPoly(P, q[0], q[1]) || onLeg(q)) && m.legs.every(k => k === l || Math.abs(latOf(k, q)) > k.hw + .3);
      const at = (o, f = 0) => [p[0] + r[0] * o + d[0] * f, p[1] + r[1] * o + d[1] * f];
      let nT = 0;
      for (let o = e.oneway ? l.hw - .6 : -(m.split && m.split.L === l ? m.split.w + .15 : .15); o > -l.hw - 4; o -= .85) {
        const b1 = at(o), b2 = at(o - .55), ap = at(o - .275, .75);
        if (!(ins(b1) && ins(b2) && ins(ap) && ins(at(o - 1.1)) && ins(at(o - 1.1, .75)))) break;   // (and clear of the gutter)
        MK.up(MK.v(b1[0], Y_MARK, b1[1]), MK.v(b2[0], Y_MARK, b2[1]), MK.v(ap[0], Y_MARK, ap[1])); nT++;
      }
      if (opt.debug) (opt.debug.teeth || (opt.debug.teeth = [])).push([L.rid, m.n.id, e.id, nT, +(m.n.trim || 0).toFixed(2), +l.s0.toFixed(2)]);
    }
    // the splitter island: a yellow outline, square across at the ring, tapering to a point up the road, chevrons inside
    if (m.split) {
      const { L: l, sb, tip, w } = m.split, pl = 1 - .14 * aE(l.e), ln = tip - sb, full = sb + .6 * ln;
      const at = (s, o) => { const p = l.at(s); return [p[0] - p[3] * o, p[1] + p[2] * o]; }, wAt = s => s <= full ? w : w * (tip - s) / (tip - full);
      MY.cur = [pl, pl, pl];
      const N = Math.max(6, Math.ceil(ln / .8)), lf = [], rt = [];
      for (let i = 0; i <= N; i++) { const s = sb + ln * i / N; lf.push(at(s, -wAt(s))); rt.push(at(s, wAt(s))); }
      line(MY, lf, .13, Y_MARK); line(MY, rt, .13, Y_MARK); line(MY, [at(sb, -w - .065), at(sb, w + .065)], .13, Y_MARK);
      for (let s = sb + .7; s + .8 < full; s += 1.5) { line(MY, [at(s, -w + .2), at(s + .8, 0)], .22, Y_MARK); line(MY, [at(s + .8, 0), at(s, w - .2)], .22, Y_MARK); }
    }
  }
  // roundabout islands (a ring that couldn't be laid out with flared mouths)
  for (const [rid, C] of ringCenters) {
    if (!C || RL.has(rid)) continue;
    let rw = ONEWAY_W / 2, two = false; for (const e of net.edges.values()) if (e.ring === rid) { rw = hwOf(e); two = (e.nl || 1) > 1; break; }
    const R = net.ringR(rid) - rw - .05, pts = [];
    // ring markings drawn as whole circles (most of a ring is junction surface): edge line by the island, dashes between two lanes
    const circ = r => { const o = []; for (let k = 0; k <= 72; k++) { const a = k / 72 * Math.PI * 2; o.push([C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r]); } return o; };
    line(MK, circ(R + .45), .13, Y_MARK);
    if (two) dashes(MK, circ(net.ringR(rid) - .1), .13, 2.5, 3.5, Y_MARK, 0);
    for (let k = 0; k < 40; k++) { const a = k / 40 * Math.PI * 2; pts.push([C[0] + Math.cos(a) * R, C[1] + Math.sin(a) * R]); }
    IS.fan(C, pts, Y_WALK + .02);
    const outer = pts.map(p => [p[0], p[1]]), inner = pts.map(p => [C[0] + (p[0] - C[0]) * .9, C[1] + (p[1] - C[1]) * .9]);
    W.stripUV([...outer, outer[0]], [...inner, inner[0]], Y_WALK + .03);
    for (let k = 0; k < 40; k++) K.wall(pts[k], pts[(k + 1) % 40], Y_ROAD - .02, Y_WALK + .03);
    // landscaping: a ring of shrubs and a few limestone boulders on the island
    const ri = R * .9 - 1.2;
    if (ri > 2) {
      const n = Math.max(5, Math.round(ri * 1.2));
      for (let k = 0; k < n; k++) { const a = k / n * Math.PI * 2 + rid, d = ri * (.55 + .35 * ((k * 7) % 3) / 2); deco.push([C[0] + Math.cos(a) * d, C[1] + Math.sin(a) * d, k % 3 === 0 ? 1 : 0, .7 + ((k * 13) % 5) / 10]); }
      deco.push([C[0], C[1], 0, Math.min(2, ri * .35)]);
    }
  }
  const g = new THREE.Group();
  roadMats(M);
  if (deco.length) {
    const shrub = new THREE.IcosahedronGeometry(1, 1).scale(1, .65, 1).translate(0, .45, 0), rock = new THREE.IcosahedronGeometry(1, 0).scale(1, .55, .8).translate(0, .2, 0);
    for (const [kind, geo, mat] of [[0, shrub, M.islandShrub || (M.islandShrub = new THREE.MeshStandardMaterial({ color: 0x3c5a2a, roughness: .9 }))], [1, rock, M.boulder || (M.boulder = new THREE.MeshStandardMaterial({ color: 0xbdb3a0, roughness: .95 }))]]) {
      const L = deco.filter(q => q[2] === kind); if (!L.length) continue;
      const im = new THREE.InstancedMesh(geo, mat, L.length), d = new THREE.Object3D();
      L.forEach((q, i) => { d.position.set(q[0], Y_WALK, q[1]); d.rotation.set(0, i * 1.7, 0); d.scale.setScalar(q[3]); d.updateMatrix(); im.setMatrixAt(i, d.matrix); });
      im.castShadow = true; im.receiveShadow = true; g.add(im);
    }
  }
  // the meshes of one set of pieces: the town's roads, or a road being built (then each mesh's triangles sorted along the
  // road by at(), their keys kept in the order drawn, so the game shows a piece up to a point by its draw range)
  function emit(grp, k, at) {
    const layers = [];
    const put = (obj, keys, kind) => { grp.add(obj); if (at) layers.push({ obj, keys, kind }); return obj; };
    const mesh = (G, mat, kind, always = false, shadow = true) => {
      if (!G.p.length && !(always && !at)) return null;
      const geo = G.build(), m = new THREE.Mesh(geo, mat); m.receiveShadow = shadow;
      return put(m, at ? sortTris(geo, at) : null, kind);
    };
    const inst = (list, kind, make, xz = q => q) => {
      if (!list.length) return null;
      const L = list.map(q => { const p = xz(q); return [at ? at(p[0], p[1]) : 0, q]; }); if (at) L.sort((p, q) => p[0] - q[0]);
      return put(make(L.map(p => p[1])), at ? Float32Array.from(L, p => p[0]) : null, kind);
    };
    const plate = (L, w, dd, mat) => { const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(w, dd).rotateX(-Math.PI / 2), mat, L.length), dm = new THREE.Object3D();
      L.forEach((q, i) => { dm.position.set(q[0], Y_ROAD + .012, q[1]); dm.rotation.set(0, q[2], 0); dm.updateMatrix(); im.setMatrixAt(i, dm.matrix); }); im.receiveShadow = true; return im; };
    mesh(k.TX, M.roadWords, 'paint', false, false);
    const st = mesh(k.ST, M.concrete, 'grade'); if (st) st.castShadow = true;
    // marks where the ground is cut away (the ground skips those pixels), drawn before everything else
    const mk = mesh(k.MASK, M.cutMask, 'grade', false, false); if (mk) { mk.renderOrder = -10; mk.frustumCulled = false; }
    mesh(k.RA, M.ramp, 'walk');
    inst(k.joints, 'pave', L => {   // the joints: dark steel finger plates across the deck
      const jm = new THREE.InstancedMesh(M.jointGeo, M.jointMat, L.length), d = new THREE.Object3D();
      L.forEach((q, i) => { d.position.set(q[0], q[1], q[2]); d.rotation.set(0, q[3], 0); d.scale.set(1, 1, q[4]); d.updateMatrix(); jm.setMatrixAt(i, d.matrix); }); jm.receiveShadow = true; return jm; }, q => [q[0], q[2]]);
    mesh(k.A, M.asphalt, 'pave', true); mesh(k.W, M.walk, 'walk', true); mesh(k.K, M.curb, 'curb', true); mesh(k.MK, M.roadMark, 'paint', true); mesh(k.MY, M.roadMarkY, 'paint', true);
    if (!at) mesh(IS, M.island, '', true);
    mesh(k.PW, M.parkway, 'walk', true); mesh(k.SH, M.shoulder, 'pave'); mesh(k.GR, M.gravelEdge, 'pave'); mesh(k.TP, M.tactile, 'walk');
    mesh(k.GU, M.gutter, 'curb', true); mesh(k.CT, M.curbTop, 'curb', true);
    // the grates and covers: small textured plates just above the road
    inst(k.inlets, 'curb', L => plate(L, 1.05, .55, M.grateMat)); inst(k.holes, 'pave', L => plate(L, 1.3, 1.3, M.holeMat));
    if (at) mesh(k.D, M.dirt, 'dirt');
    else { const pm = mesh(new Geo(), M.dirt, '', true); pm.frustumCulled = false; }   // (nothing to draw: compiles the dirt's shader up front)
    return layers;
  }
  emit(g, { RA, A, W, K, MK, MY, GU, CT, TP, SH, GR, PW, ST, MASK, TX, inlets, holes, joints }, null);
  g.userData.reflectors = reflectors; g.userData.joints = joints; g.userData.lamps = lamps;
  g.userData.rings = { laid: [...RL.keys()], all: [...ringCenters.keys()].filter(k => ringCenters.get(k)), mouths: [...RL.values()].map(L => L.mouths.map(m => ({ n: m.n.id, legs: m.legs.map(l => l.e.id), lo: m.lo.f().rf, hi: m.hi.f().rf, split: !!m.split }))) };   // (tests: which roundabouts got flared mouths)
  // each road being built: its own group, its pieces' sorted keys by kind, its street lights and reflectors kept back
  const out = new Map();
  for (const [key, k] of sites) { const sg = new THREE.Group(); out.set(key, { group: sg, layers: emit(sg, k, k.at), lamps: k.lamps, reflectors: k.reflectors, joints: k.joints }); g.add(sg); }
  g.userData.sites = out;
  return g;
}
// a geometry's triangles put in order of at(their middle); returns the keys in that order
function sortTris(geo, at) {
  const P = geo.attributes.position.array, I = geo.index.array, n = I.length / 3, key = new Float32Array(n), ord = new Uint32Array(n);
  for (let t = 0; t < n; t++) { const a = I[3 * t] * 3, b = I[3 * t + 1] * 3, c = I[3 * t + 2] * 3; key[t] = at((P[a] + P[b] + P[c]) / 3, (P[a + 2] + P[b + 2] + P[c + 2]) / 3); ord[t] = t; }
  ord.sort((p, q) => key[p] - key[q]);
  const J = new I.constructor(I.length), ks = new Float32Array(n);
  for (let t = 0; t < n; t++) { const o = ord[t]; J[3 * t] = I[3 * o]; J[3 * t + 1] = I[3 * o + 1]; J[3 * t + 2] = I[3 * o + 2]; ks[t] = key[o]; }
  geo.setIndex(new THREE.BufferAttribute(J, 1)); return ks;
}
// the road materials made on first use (the same ones for finished roads and roads being built)
function roadMats(M) {
  if (M.roadWords) return;
  M.roadWords = (() => {
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256; const x = cv.getContext('2d'); x.fillStyle = '#e8e7e1'; x.strokeStyle = '#e8e7e1';
    // (each cell is stretched along the lane on the road, like real road lettering: drawn upright here, the top toward the junction)
    x.font = '800 76px Overpass, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('ONLY', 128, 68);
    x.font = '800 54px Overpass, sans-serif'; x.fillText('SCHOOL', 384, 68);
    x.save(); x.translate(128, 192); x.scale(1.6, .5); x.lineWidth = 8; x.lineCap = 'round'; x.lineJoin = 'round';   // a cyclist with two chevrons ahead
    for (const cx of [-26, 26]) { x.beginPath(); x.arc(cx, 40, 22, 0, 7); x.stroke(); }
    x.beginPath(); x.moveTo(-26, 40); x.lineTo(-6, 4); x.lineTo(26, 4); x.lineTo(26, 40); x.moveTo(-6, 4); x.lineTo(0, 40); x.moveTo(26, 4); x.lineTo(32, -10); x.moveTo(-12, -6); x.lineTo(2, -6); x.stroke();
    for (const cy of [-50, -80]) { x.beginPath(); x.moveTo(-34, cy + 22); x.lineTo(0, cy); x.lineTo(34, cy + 22); x.stroke(); }
    x.restore();
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return new THREE.MeshStandardMaterial({ map: t, transparent: true, alphaTest: .35, roughness: .65, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }); })();
  M.concrete = M.concrete || relief(M, concreteMaterial(), 'concrete', 1, 2, 1);
  M.cutMask = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilFail: THREE.ReplaceStencilOp });
  M.ramp = patchy(new THREE.MeshStandardMaterial({ map: M.slab.map, roughness: .9, color: 0xd9d5cc, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), .2, 4, '', M.detail ? WET_CONC : WET_CONC_LOW); relief(M, M.ramp, 'walk', .9, 10 / 1.5);
  M.jointGeo = new THREE.BoxGeometry(.32, .02, 1); M.jointMat = new THREE.MeshStandardMaterial({ color: 0x3a3b3d, roughness: .4, metalness: .7 });
  M.parkway = patchy(new THREE.MeshStandardMaterial({ map: M.tex.grass, color: 0xb2c48a, roughness: 1 }), .22, 5);
  M.shoulder = patchy(new THREE.MeshStandardMaterial({ map: M.asphalt.map, color: 0x8a8884, roughness: .95 }), .5, 6, '', M.detail ? WET_ROAD : WET_ROAD_LOW); relief(M, M.shoulder, 'asphalt', .9, .85);
  M.gravelEdge = patchy(new THREE.MeshStandardMaterial({ map: M.tex.gravel, color: 0xb8ae98, roughness: 1 }), .5, 3);
  M.tactile = (() => {   // truncated domes: a grid of little bumps on yellow
    const S = 64, cv2 = document.createElement('canvas'); cv2.width = cv2.height = S; const g2 = cv2.getContext('2d'); g2.fillStyle = '#d9a514'; g2.fillRect(0, 0, S, S);
    for (let y = 4; y < S; y += 8) for (let x = 4; x < S; x += 8) { g2.fillStyle = '#f0c232'; g2.beginPath(); g2.arc(x, y, 2.4, 0, 7); g2.fill(); g2.fillStyle = 'rgba(0,0,0,.25)'; g2.beginPath(); g2.arc(x + .8, y + .8, 2.4, 0, 7); g2.fill(); g2.fillStyle = '#f2c436'; g2.beginPath(); g2.arc(x - .3, y - .3, 2.1, 0, 7); g2.fill(); }
    const t = new THREE.CanvasTexture(cv2); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(5, 5); t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, roughness: .8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); })();
  M.gutter = patchy(new THREE.MeshStandardMaterial({ map: M.plainMap, color: 0xa39f96, roughness: .95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), .45, 4,
    // a soft shadow in the corner where the gutter meets the curb; fallen leaves and grit collect there (more in autumn)
    `{ float cv = clamp(vMapUv.y, 0., 1.); diffuseColor.rgb *= 1. - .38 * smoothstep(.35, 1., cv);
       vec2 lc = floor(vPw * 6.), lp = fract(vPw * 6.) - .5; float lh = ph1(lc + 1.7), dens = (.06 + uLeaf * .55) * smoothstep(.2, .95, cv) * (.35 + pn1(vPw / 5.));
       float far = 1. - smoothstep(.03, .09, length(fwidth(vPw)));   // (far off a leaf is under a pixel: they'd flicker as black dots along the curb)
       if (lh < dens * far && length(lp * vec2(1., 1.6)) < .36 + .1 * ph1(lc)) { float k = ph1(lc + 9.); diffuseColor.rgb = k < .4 ? vec3(.36, .22, .1) : k < .7 ? vec3(.55, .32, .08) : k < .88 ? vec3(.62, .5, .16) : vec3(.75, .74, .7); } }`,
    // (the rain runs off the road into the gutter: it stays wet longest there, with water standing along the curb)
    { dark: .62, pdark: .7, wetRough: .16, bias: '-.25 * clamp(vMapUv.y, 0., 1.)', pb: '.34 * smoothstep(.2, 1., clamp(vMapUv.y, 0., 1.)) - .04', ...(M.detail ? {} : { prough: .15 }) });
  relief(M, M.gutter, 'concrete', .9);
  M.curbTop = patchy(new THREE.MeshStandardMaterial({ map: M.plainMap, color: 0xe4e0d6, roughness: .85, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), .25, 3, '', { dark: .74, wetRough: .55, pb: '-1.' }); relief(M, M.curbTop, 'concrete', .9);
  // the grates and covers' faces
  const plateMat = draw => { const S = 64, cv = document.createElement('canvas'); cv.width = cv.height = S; draw(cv.getContext('2d'), S); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, roughness: .55, metalness: .5, transparent: true, alphaTest: .4, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }); };
  M.grateMat = plateMat((g2, S) => { g2.fillStyle = '#3d3b38'; g2.fillRect(0, 0, S, S); g2.fillStyle = '#121212'; for (let x = 6; x < S - 4; x += 7) g2.fillRect(x, 8, 3.5, S - 16); g2.strokeStyle = '#5a5751'; g2.lineWidth = 3; g2.strokeRect(2, 2, S - 4, S - 4); });
  M.holeMat = plateMat((g2, S) => { g2.clearRect(0, 0, S, S); g2.fillStyle = '#4a4742'; g2.beginPath(); g2.arc(S / 2, S / 2, S / 2 - 1, 0, 7); g2.fill(); g2.strokeStyle = '#2e2c29'; g2.lineWidth = 2; for (let r2 = 8; r2 < S / 2 - 3; r2 += 6) { g2.beginPath(); g2.arc(S / 2, S / 2, r2, 0, 7); g2.stroke(); } for (let a = 0; a < 8; a++) { g2.beginPath(); g2.moveTo(S / 2, S / 2); g2.lineTo(S / 2 + Math.cos(a * .785) * (S / 2 - 3), S / 2 + Math.sin(a * .785) * (S / 2 - 3)); g2.stroke(); } });
  // graded earth under a road being built: pale caliche and dirt, the grader's blade marks running along it, tyre tracks
  M.dirt = patchy(new THREE.MeshStandardMaterial({ map: M.tex.gravel, color: 0xcdb48e, roughness: 1 }), .4, 5,
    `{ float a = vMapUv.x * 4., c = vMapUv.y * 4.;
       diffuseColor.rgb *= .9 + .1 * sin(c * 5.3 + pn1(vec2(a * .05, c)) * 2.);
       float tr = 1. - smoothstep(.12, .3, abs(abs(c) - 1.1 - .3 * pn1(vec2(a * .02, 3.))));
       diffuseColor.rgb *= 1. - .14 * tr * (.5 + .5 * pn1(vPw * .9)); }`,
    { dark: .5, pdark: .6, wetRough: .1, pb: '.1' });
}
// cast concrete: bridges, retaining walls, barriers. Faint panel joints (the walls of Texas overpasses are built of
// 1.5 m precast panels), streaks and grime toward the bottom
function concreteMaterial() {
  // one tile = 3 m along x 1.5 m up: two square panels, each cast a slightly different shade, with dark joints between
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d');
  noiseFill(g, S, '#b3ada1', .12, 12000, 5);
  for (const [x, t] of [[0, .05], [128, -.04]]) { g.fillStyle = t > 0 ? `rgba(255,250,240,${t})` : `rgba(40,36,30,${-t})`; g.fillRect(x, 0, 128, S); }
  for (let i = 0; i < 60; i++) { const x = (i * 97) % S, w = 1 + (i % 4); const gr = g.createLinearGradient(0, 0, 0, S); gr.addColorStop(0, `rgba(60,54,46,${.03 + (i % 4) * .02})`); gr.addColorStop(1, 'rgba(60,54,46,0)'); g.fillStyle = gr; g.fillRect(x, 0, w, S); }   // rain streaks
  g.fillStyle = 'rgba(45,42,38,.55)'; g.fillRect(0, 0, S, 3); g.fillRect(0, 0, 3, S); g.fillRect(127, 0, 3, S);
  g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(0, 3, S, 1); g.fillRect(3, 0, 1, S); g.fillRect(130, 0, 1, S);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return new THREE.MeshStandardMaterial({ map: t, color: 0xffffff, vertexColors: true, roughness: .92, side: THREE.DoubleSide });
}
function stop(G, p0, p1, d) { G.flat([p0[0] + d[0] * .05, p0[1] + d[1] * .05], [p1[0] + d[0] * .05, p1[1] + d[1] * .05], [p1[0] + d[0] * .55, p1[1] + d[1] * .55], [p0[0] + d[0] * .55, p0[1] + d[1] * .55], Y_MARK); }
// lane arrow: mv bits 1 straight, 2 right, 4 left. Tip points along (dx, dz); right is (-dz, dx)
function turnArrow(G, x, z, dx, dz, mv) {
  const P = (f, s) => [x + dx * f - dz * s, z + dz * f + dx * s];
  const tri = (a, b, c) => { const i = G.v(a[0], Y_MARK, a[1]), j = G.v(b[0], Y_MARK, b[1]), k = G.v(c[0], Y_MARK, c[1]); G.up(i, j, k); };
  const top = mv & 1 ? .4 : -.9;
  G.flat(P(-3, -.13), P(-3, .13), P(top, .13), P(top, -.13), Y_MARK);
  if (mv & 1) tri(P(.4, -.5), P(.4, .5), P(1.6, 0));
  for (const [bit, sd] of [[2, 1], [4, -1]]) {
    if (!(mv & bit)) continue;
    const a = P(-1.15, 0), b = P(-.35, sd * .95);         // a short bend out to the side, then the head
    line(G, [a, b], .26, Y_MARK);
    const h = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(h[0], h[1]); h[0] /= L; h[1] /= L;
    const nx = -h[1], nz = h[0];
    tri([b[0] + nx * .45, b[1] + nz * .45], [b[0] - nx * .45, b[1] - nz * .45], [b[0] + h[0] * 1.05, b[1] + h[1] * 1.05]);
  }
}
function arrow(G, x, z, dx, dz) {
  const r = [-dz, dx], P = (f, s) => [x + dx * f + r[0] * s, z + dz * f + r[1] * s];
  G.flat(P(-2.6, -.13), P(-2.6, .13), P(.4, .13), P(.4, -.13), Y_MARK);
  const a = P(.4, -.55), b = P(.4, .55), c = P(1.7, 0); const i = G.v(a[0], Y_MARK, a[1]), j = G.v(b[0], Y_MARK, b[1]), k = G.v(c[0], Y_MARK, c[1]); G.up(i, j, k);
}

// ---------- buildings ----------
const STYLE = { office: 0, apt: 1, house: 2, shop: 3, big: 4 };
// Central Texas suburb: limestone, tan stucco and brick; cream and tan shopping centres.
// Each entry: [r, g, b, wall] with wall 0 stucco (tinted by the colour), 1 brick, 2 limestone (photo, lightly tinted)
const FACADE = {
  office: [[.8, .76, .66, 2], [.5, .56, .6, 0], [.86, .84, .78, 0], [.62, .6, .55, 0], [.92, .88, .8, 2]],
  apt: [[.84, .78, .64, 0], [.95, .9, .82, 1], [.9, .86, .76, 0], [1, .96, .9, 2], [.62, .52, .42, 0]],
  house: [[1, .97, .92, 2], [.82, .72, .56, 0], [.95, .9, .86, 1], [.82, .78, .78, 1], [.88, .82, .74, 2], [.9, .88, .82, 0], [.7, .68, .62, 0]],
  shop: [[.86, .8, .68, 0], [.98, .94, .88, 2], [.9, .88, .82, 0], [.72, .66, .58, 0], [1, .95, .9, 2]],
  big: [[.82, .78, .7, 0], [.74, .72, .68, 0], [.86, .84, .8, 0]],
};
const facadeOf = b => { const pal = FACADE[b.kind] || FACADE.shop; return pal[Math.floor(b.tone * pal.length) % pal.length]; };
function buildingMaterial(U, T, interior = false) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .85, metalness: 0 });
  m.onBeforeCompile = sh => {
    cloudUniforms(sh); sh.uniforms.uNight = U.uNight; sh.uniforms.uSun = U.uSun || { value: new THREE.Vector4(0, 1, 0, 0) }; sh.uniforms.tBrick = { value: T.brick }; sh.uniforms.tStone = { value: T.stone }; sh.uniforms.tStucco = { value: T.stucco }; sh.uniforms.tGravel = { value: T.gravel };
    if (T.relief) { sh.uniforms.tBrickD = { value: T.relief.brick }; sh.uniforms.tStoneD = { value: T.relief.stone }; }
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aInfo; attribute float aWall; attribute float aOpen; attribute vec4 aWing; varying vec4 vWing; varying vec3 vWp; varying vec3 vWn; varying vec4 vInfo; varying float vWall; varying float vOpen;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vec4 wpp = modelMatrix * instanceMatrix * vec4(transformed, 1.0); vWp = wpp.xyz; vWn = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal); vWing = aWing; vInfo = aInfo; vWall = aWall; vOpen = aOpen;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; uniform vec4 uSun; uniform sampler2D tBrick, tStone, tStucco, tGravel; varying vec4 vWing; varying vec3 vWp; varying vec3 vWn; varying vec4 vInfo; varying float vWall; varying float vOpen; float fWin; float fLit; float fRoof; vec3 fRoom; float fRev; vec3 fRevN;\n#ifdef RELIEF\nuniform sampler2D tBrickD, tStoneD; vec3 fBump; float fBumpR;\n' + DETAIL_AT + '#endif\nfloat h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\n' + PATCHY + CLOUD)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec3 n = normalize(vWn); float st = floor(vInfo.x + .5); float H = vInfo.y;
          vec4 vI = vec4(st, H, floor(vInfo.z * 1000. + .5) / 1000., floor(vInfo.w + .5));   // (interpolation noise would scramble the hashes)
          float wallK = floor(vWall + .5);
          bool old = vInfo.w > .5 && vInfo.w < 1.5 && st < 1.5;   // downtown: old brick and limestone fronts
          if (old) wallK = h21(vec2(floor(vInfo.z * 61.), 3.)) < .55 ? 1. : 2.;
          fRoof = step(.5, n.y);
          float u = dot(vWp.xz, vec2(-n.z, n.x)); float y = vWp.y;
          // the wall itself: photo brick or limestone, or stucco with a little texture
          vec2 wuv = vec2(u, y);
          vec3 wall;
          if (wallK < .5) wall = diffuseColor.rgb * (.72 + .3 * texture2D(tStucco, wuv / 3.2).r / .28);
          else if (wallK < 1.5) wall = texture2D(tBrick, wuv / 2.1).rgb * diffuseColor.rgb * 1.12;
          else wall = texture2D(tStone, wuv / 2.6).rgb * diffuseColor.rgb * 1.08;
          diffuseColor.rgb = wall;
          float fh = st < .5 ? 3.6 : (st > 1.5 && st < 2.5 ? 2.9 : 3.3);
          float ww = st < .5 ? 1.55 : (st > 1.5 ? 3.4 : 2.9);
          // y0: where the rows of windows start. A house's rows were set from .9 m up whatever the wall's height, so on a two-storey
          // house about 6.6 m tall the upper windows' heads (6.06 m) ran up past the wall's top less .9 m, where they were cut off,
          // and under the eave's soffit the window looked half hidden (round 66). Now a house's rows start low enough that the top
          // row's head sits .95 m under the eave (never above .9 m, so taller houses are as before).
          float y0 = st > 1.5 && st < 2.5 ? min(.9, H - .95 - ((H > 5.5 ? 2. : 1.) - .22) * fh) : .9;
          vec2 cell = vec2(u / ww, (y - y0) / fh); vec2 g = fract(cell); vec2 id = floor(cell);
          float fwU = fwidth(u);   // (metres per pixel along the wall)
          // a window's or its frame's edge, softened over about a pixel: a hard step() inside one triangle gets no help from the
          // multisampling, so the frames' edges were jagged stairs close up. cwA = how far cell moves across a pixel (taken from
          // cell, not g: g jumps back to 0 at each cell's edge); r = the box (x0, x1, y0, y1) in the cell
          vec2 cwA = fwidth(cell) * .5;
          #define BOXAA(r) (smoothstep(r.x - cwA.x, r.x + cwA.x, g.x) * (1. - smoothstep(r.y - cwA.x, r.y + cwA.x, g.x)) * smoothstep(r.z - cwA.y, r.z + cwA.y, g.y) * (1. - smoothstep(r.w - cwA.y, r.w + cwA.y, g.y)))
          // each window's opening in the wall (R: u0 to u1 along it, y0 to y1 up it) and how deep the glass sits back;
          // gl: what divides the glass (0 nothing, 1 an office ribbon's mullions, 2 a shopfront's frames and transom bar); ck: 1 a grid of windows, 2 old downtown's
          float win = 0., band = 0., trim = 0., dep = 0., gl = 0., ck = 0.; vec4 R = vec4(0.);
          if (st < .5 && vI.z < .35) { win = step(.05, g.x) * step(g.x, .95) * step(.14, g.y) * step(g.y, .93);          // glass office
                                       R = vec4((id.x + .05) * ww, (id.x + .95) * ww, y0 + (id.y + .14) * fh, y0 + (id.y + .93) * fh); dep = .07; ck = 1.; }
          else if (st < .5) { win = step(.38, g.y) * step(g.y, .84); R = vec4(u - 50., u + 50., y0 + (id.y + .38) * fh, y0 + (id.y + .84) * fh); dep = .12; gl = 1.; }   // ribbon windows
          else if (st < 1.5) { win = BOXAA(vec4(.25, .75, .3, .8));                                                     // apartments
                               trim = BOXAA(vec4(.2, .8, .24, .84)) - win;
                               R = vec4((id.x + .25) * ww, (id.x + .75) * ww, y0 + (id.y + .3) * fh, y0 + (id.y + .8) * fh); dep = .15; ck = 1.; }
          else if (st < 2.5) { float has = step(h21(id + vI.z * 13.), .62);                                          // a house: white-trimmed windows
                               // round 66: none under the garage wing's roof. The wing stands out past the house's side, so its roof
                               // (eaves at 2.9 m) runs along that side wall for several metres, and a window there sat half under it.
                               // vWing = the wing roof's centre and its depth along the front's normal (xy, zw; 6.9 m wide), or none. Round 67: the
                               // wing no longer stands out past the side, so only front windows round the wing are left out
                               if (dot(vWing.zw, vWing.zw) > 4.) { float hd = length(vWing.zw); vec2 nn = vWing.zw / hd;
                                 vec2 pc = vWp.xz + vec2(-n.z, n.x) * ((id.x + .5) * ww - u) - vWing.xy;   // (the window's middle)
                                 has *= 1. - step(abs(dot(pc, nn)), hd + .8) * step(abs(dot(pc, vec2(-nn.y, nn.x))), 4.25) * step(y0 + (id.y + .3) * fh, 4.5) * step(.7, abs(dot(n.xz, nn))); }
                               win = BOXAA(vec4(.3, .7, .3, .78)) * has;
                               trim = BOXAA(vec4(.26, .74, .25, .82)) * has - win;
                               R = vec4((id.x + .3) * ww, (id.x + .7) * ww, y0 + (id.y + .3) * fh, y0 + (id.y + .78) * fh); dep = .13; ck = 1.; }
          else if (st < 3.5) { float bay = fract(u / 6.);
                               win = step(.5, y) * step(y, 3.1) * step(.05, bay) * step(bay, .95);                  // shopfronts: glass between thin frames, a transom bar (at the glass)
                               trim = step(.05, bay) * step(bay, .95) * step(y, 3.2) * (1. - win) * step(.3, y) * .55;   // dark aluminium frames round it
                               band = step(3.6, y) * step(y, H - .4) * step(.08, fract(u / 12.)) * step(fract(u / 12.), .7);   // sign band
                               R = vec4((floor(u / 6.) + .05) * 6., (floor(u / 6.) + .95) * 6., .5, 3.1); dep = .2; gl = 2.; }
          else { win = step(.4, y) * step(y, 4.2) * step(.44, fract(u / 46.)) * step(fract(u / 46.), .56);                // a big store's entrance
                 R = vec4((floor(u / 46.) + .44) * 46., (floor(u / 46.) + .56) * 46., .4, 4.2); dep = .35; }
          if (vI.w > 1.5) { win = 0.; trim = 0.; band = 0.; }   // a garage wing, a chimney, a stair bulkhead, a strip centre's tower
          else if (vI.w > .5 && st < 1.5 && y < 4.2) { win = step(.6, y) * step(.04, fract(u / 4.5)) * step(fract(u / 4.5), .96) * step(y, 3.5); trim = 0.;   // town centre: shops downstairs
            R = vec4((floor(u / 4.5) + .04) * 4.5, (floor(u / 4.5) + .96) * 4.5, .6, 3.5); dep = .2; gl = 0.; ck = 0.; }
          else if (old) { vec2 c2 = vec2(u / 2.2, (y - 4.2) / 3.4), g2 = fract(c2); id = floor(c2); g = g2;   // upstairs: tall narrow windows, a stone lintel over each, a sill under
            win = step(.32, g2.x) * step(g2.x, .68) * step(.18, g2.y) * step(g2.y, .8); trim = step(.27, g2.x) * step(g2.x, .73) * (step(.8, g2.y) * step(g2.y, .9) + step(.12, g2.y) * step(g2.y, .18));
            R = vec4((id.x + .32) * 2.2, (id.x + .68) * 2.2, 4.2 + (id.y + .18) * 3.4, 4.2 + (id.y + .8) * 3.4); dep = .22; gl = 0.; ck = 2.; }
          win *= (1. - fRoof) * step(y, H - .9); band *= 1. - fRoof; trim = max(trim, 0.) * (1. - fRoof) * step(y, H - .7);
          // the glass sits back in the wall: looking in at an angle the view meets a jamb, the head or the sill first (parallax), else the glass
          // further along. Far off (a window a few pixels wide) the glass comes forward, so nothing shimmers; the shading below stays.
          vec3 V = normalize(vWp - cameraPosition), tg = vec3(-n.z, 0., n.x);
          float vx = dot(V, tg), vy = V.y, vz = max(.04, -dot(V, n));
          float open = win, rev = 0., hd = dep, gu = u, gy = y; vec3 revN = n;
          if (open > .5 && dep > 0.) {
            float sD = dep * (1. - smoothstep(.05, .16, fwU)) / vz;
            float sU = vx > 1e-4 ? (R.y - u) / vx : vx < -1e-4 ? (R.x - u) / vx : 1e9;
            float sY = vy > 1e-4 ? (R.w - y) / vy : vy < -1e-4 ? (R.z - y) / vy : 1e9;
            float sE = max(0., min(sU, sY));
            if (sE < sD) { rev = 1.; revN = sU < sY ? -sign(vx) * tg : vec3(0., -sign(vy), 0.); hd = sE * vz; gu = u + vx * sE; gy = y + vy * sE; }
            else { gu = u + vx * sD; gy = y + vy * sD; }
          }
          if (ck > 1.5) g = fract(vec2(gu / 2.2, (gy - 4.2) / 3.4)); else if (ck > .5) g = fract(vec2(gu / ww, (gy - y0) / fh));   // (the glass's own spot, for the room behind)
          float mull = gl > 1.5 ? 1. - step(.035, fract(gu / 1.5)) * step(fract(gu / 1.5), .965) * (1. - step(2.45, gy) * step(gy, 2.55)) : gl > .5 ? 1. - step(.03, fract(gu / 1.8)) : 0.;
          win = open * (1. - rev) * (1. - mull);
          float slab = (1. - fRoof) * step(st, .5) * (1. - step(.06, abs(fract((y - .9) / fh + .02) - .02)));
          fWin = win;
          // which windows are lit: shops by their opening hours (aOpen), homes and flats by how many of the family are home and awake
          float occ = clamp(vOpen, 0., 1.), shopFront = step(2.5, st) * step(st, 3.5) + step(.5, vI.w) * step(st, 1.5) * step(y, 4.2);
          fLit = win * (shopFront > .5 ? max(step(.5, occ), .35 * step(.85, h21(id + 3.))) : step(1. - occ * .85 - .05, h21(id + floor(vI.z * 97.))));
          // a room behind each window (interior mapping on the better quality settings): walls, floor, ceiling, furniture, blinds or curtains
          fRoom = vec3(.25, .22, .2);
          #ifdef INTERIOR
          if (win > .5) {
            bool shop = shopFront > .5;
            float cw = shop ? 6. : ww, chh = shop ? 3.4 : fh, D = shop ? 8. : st < .5 ? 5. : 3.8;
            float px = shop ? (fract(gu / 6.) - .5) * 6. : (g.x - .5) * cw, py = shop ? gy - .1 : g.y * chh;
            float vzI = max(.06, vz);
            float tB = D / vzI, tS = ((vx > 0. ? cw * .5 : -cw * .5) - px) / (abs(vx) < 1e-4 ? 1e-4 : vx), tF = ((vy > 0. ? chh - .2 : 0.) - py) / (abs(vy) < 1e-4 ? -1e-4 : vy);
            tS = tS < 0. ? 1e9 : tS; tF = tF < 0. ? 1e9 : tF;
            float t = min(tB, min(tS, tF)); vec3 hp = vec3(px + vx * t, py + vy * t, vzI * t);
            vec2 rid = shop ? vec2(floor(gu / 6.), 0.) : id; float rh = h21(rid * 3.1 + vI.z * 17.);
            vec3 wallc = mix(vec3(.78, .72, .62), mix(vec3(.62, .68, .72), vec3(.74, .7, .58), step(.75, rh)), step(.45, rh)) * (.82 + .18 * rh);
            vec3 rc;
            if (t == tB) { rc = wallc * .92;
              if (shop) rc = mix(rc, vec3(.45, .34, .25) * (.8 + .4 * h21(floor(hp.xy * vec2(2., 1.7)))), step(.25, fract(hp.y / .55)) * step(hp.y, 2.2));   // shelves of goods
              else { rc *= 1. - .4 * step(hp.y, .85) * step(abs(hp.x - (rh - .5) * cw * .3), cw * .28); rc = mix(rc, vec3(.3, .35, .4), step(abs(hp.x + cw * .2), .4) * step(abs(hp.y - 1.6), .3) * step(.5, rh)); }   // a sofa or desk, a picture
            } else if (t == tS) rc = wallc * .78;
            else rc = vy > 0. ? vec3(.9, .89, .86) : (st < 1.5 || shop ? vec3(.45, .44, .42) : vec3(.46, .32, .2));   // ceiling; tile or carpet; a wood floor at home
            rc *= .78 + .22 * smoothstep(D, 0., hp.z);
            float bh = h21(rid + vI.z * 5. + 2.);
            if (!shop && bh > .6) { float lvl = .35 + .6 * h21(rid + 9.); if (g.y > lvl) rc = vec3(.84, .8, .72) * (.82 + .18 * step(.45, fract(g.y * 24.))); }   // blinds part way down
            else if (!shop && bh > .32) { float cv = abs(g.x - .5); if (cv > .3 - .12 * h21(rid + 4.)) rc = mix(vec3(.62, .28, .22), mix(vec3(.28, .36, .5), vec3(.85, .82, .72), step(.5, h21(rid + 7.))), step(.4, h21(rid + 6.))) * (.82 + .18 * sin(g.x * 70.)); }   // curtains
            fRoom = rc;
          }
          #endif
          // glass reflects the sky; a hint of blinds and rooms behind it
          vec3 glass = st < .5 ? mix(vec3(.08, .12, .15), vec3(.13, .16, .15), step(.25, vI.z)) : vec3(.07, .08, .09) + vec3(.05, .045, .04) * step(.55, h21(id * 1.7 + vI.z));
          #ifdef INTERIOR
          glass = mix(glass, fRoom * .5, .7);   // (the room shows through the glass in daylight, a little dim)
          #endif
          // in the recess: less sky reaches the glass up under the head and by the jambs; the reveal is the wall turned in (a stone sill under a
          // house's or a flat's windows), darker deeper in; when the sun is on the wall, the head and jambs shade the glass and each other
          float rAO = open > .5 ? 1. - .32 * (1. - smoothstep(0., dep * 1.3, R.w - gy)) - .14 * (1. - smoothstep(0., dep, min(gu - R.x, R.y - gu))) : 1.;
          diffuseColor.rgb = mix(diffuseColor.rgb, glass * rAO, win);
          diffuseColor.rgb = mix(diffuseColor.rgb, (gl > 1.5 ? vec3(.16, .17, .18) : vec3(.3, .31, .32)) * rAO, open * (1. - rev) * mull);   // mullions and the transom
          if (rev > .5) diffuseColor.rgb = (revN.y > .5 && st > .5 && st < 2.5 ? vec3(.8, .78, .74) : wall * .92) * (1. - .3 * hd / max(dep, .01));
          if (open > .5 && uSun.w > 0.) { vec3 L = uSun.xyz; float lz = dot(L, n);
            if (lz > .02) { float s2 = hd / lz, qu = gu + dot(L, tg) * s2, qv = gy + L.y * s2;   // (back out toward the sun to the wall's face: still in the opening?)
              float sh = (qu < R.x || qu > R.y || qv < R.z || qv > R.w) ? 1. : 0.;
              if (rev > .5 && dot(revN, L) <= 0.) sh = 0.;   // (a face turned from the sun is dark anyway)
              diffuseColor.rgb *= 1. - .5 * sh * uSun.w; } }
          fRev = rev; fRevN = revN;
          #ifdef RELIEF
          // bricks and stones stand out from their mortar (bare wall only: not the glass, the trim, a sign panel or the roof)
          fBump = vec3(0.); fBumpR = -1.;
          { bool bk = wallK < 1.5; vec2 buv = wuv / (bk ? 2.1 : 2.6), bx = dFdx(buv), by = dFdy(buv);
            if (wallK > .5 && fRoof < .5 && open < .5 && trim < .5 && band < .5 && !(st > 2.5 && y < .45)) {
              vec4 bd = bk ? detailAt(tBrickD, buv, bx, by, ${DETAIL_ROUGH.brick.toFixed(2)}, 1.2) : detailAt(tStoneD, buv, bx, by, ${DETAIL_ROUGH.stone.toFixed(2)}, 1.2); fBump = tg * bd.x + vec3(0., bd.y, 0.); fBumpR = bd.w; } }
          #endif
          diffuseColor.rgb = mix(diffuseColor.rgb, st > 2.5 && st < 3.5 ? vec3(.16, .17, .18) : vec3(.86, .85, .82), trim * .9);
          float corn = (1. - fRoof) * step(st, 3.5) * step(.5, st) * step(H - .55, y) * step(st, 1.5) + (1. - fRoof) * step(2.5, st) * step(H - .5, y);   // a cornice line along the top
          diffuseColor.rgb *= 1. - corn * .28;
          float kick = (1. - fRoof) * step(y, .45) * step(2.5, st); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42, .4, .37), kick);   // a stone base under the shopfronts
          // weathering: rain streaks running down from under the windows and from the parapet, dirt splashed up along the base,
          // and stucco bleached a little on the sunny (south and west) walls
          if (fRoof < .5 && win < .5) {
            float sx = pn1(vec2(u * 3.1, 7.3)), sk = smoothstep(.55, .85, sx);
            float under = step(.0, g.y) * step(g.y, .32) * step(.3, g.x) * step(g.x, .7) * step(st, 2.5) * (1. - g.y / .32);
            float top = smoothstep(2.4, 0., H - y) * step(.4, H);
            diffuseColor.rgb *= 1. - .16 * sk * max(under, top) * (.6 + .4 * pn1(vec2(u * 9., y * .7)));
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.82, .76, .66), smoothstep(.7, 0., y) * .55 * (.7 + .3 * pn1(vec2(u * 2.3, 1.))));
            if (wallK < .5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(.33))) * 1.07, .22 * max(0., dot(n, normalize(vec3(-.45, 0., .9)))));
          }
          { float sh = h21(vec2(floor(u / 12.), vI.z * 7.)); vec3 sc = sh < .2 ? vec3(.45, .08, .06) : sh < .4 ? vec3(.08, .14, .3) : sh < .55 ? vec3(.1, .26, .16) : sh < .7 ? vec3(.33, .24, .16) : sh < .85 ? vec3(.88, .86, .8) : vec3(.12, .12, .12);
            diffuseColor.rgb = mix(diffuseColor.rgb, sc, band); }   // each tenant's sign panel
          diffuseColor.rgb *= 1. - slab * .25;
          // flat roofs: white membrane with seams on stores, gravel elsewhere (pitched roofs sit on top as their own mesh)
          // (Low, no relief maps: the ponding patches show as flat grey smudges on the white membrane from above, so they're fainter there)
          #ifdef RELIEF
          float rW = .16;
          #else
          float rW = .06;
          #endif
          vec3 roofC = st > 2.5 ? mix(vec3(.4, .41, .41), texture2D(tGravel, vWp.xz / 4.).rgb * .85, .45) * (.84 + .1 * texture2D(tStucco, vWp.xz / 5.).r / .28) * (1. - .14 * step(fract(vWp.x / 3.05), .03))
                                  * (1. - rW * smoothstep(.45, .75, texture2D(tStucco, vWp.xz / 31.).r / .28 * .5)) * .72   // (weathered: big darker patches, ponding)
                                : texture2D(tGravel, vWp.xz / 5.).rgb * 1.05;
          diffuseColor.rgb = mix(diffuseColor.rgb, roofC * (.9 + .2 * h21(floor(vWp.xz * .1))), fRoof);
          float ao = clamp(y / 2.2, .62, 1.); diffuseColor.rgb *= mix(1., ao, 1. - fRoof) * (1. - csh(vWp.xz) * .4);
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n#ifdef RELIEF\n if (fBumpR >= 0.) roughnessFactor = fBumpR;\n#endif\n roughnessFactor = mix(roughnessFactor, .08, fWin);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n if (fRev > .5) normal = normalize((viewMatrix * vec4(fRevN, 0.)).xyz);\n#ifdef RELIEF\n else normal = normalize(normal + mat3(viewMatrix) * fBump);\n#endif')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = mix(metalnessFactor, .2, fWin);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
 { float k = h21(floor(vWp.xz * .7) + floor(vWp.y / 3.3)); vec3 lc = mix(vec3(1., .72, .42), vec3(.8, .86, 1.), step(.75, k));
   // a television on in some living rooms: a cool flickering glow
   float tv = step(.8, h21(floor(vWp.xz * .7) + 17.)) * step(floor(vInfo.x + .5), 2.5) * step(vWp.y, 3.2); float fl = .55 + .25 * sin(uTime * 7.3 + k * 40.) + .2 * sin(uTime * 13.1 + k * 9.);
   lc = mix(lc, vec3(.45, .6, 1.1) * fl, tv);
   totalEmissiveRadiance += lc * fLit * uNight * (.28 + .35 * k) * (.55 + fRoom * 1.1); }`);
  };
  m.defines = interior ? { INTERIOR: '' } : {}; if (T.relief) m.defines.RELIEF = '';
  m.customProgramCacheKey = () => 'bld' + interior;
  return m;
}
// pitched roofs: photo shingles laid along each slope (world space, so any angle works)
function roofMaterial(T) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .85 });
  m.onBeforeCompile = sh => {
    cloudUniforms(sh); sh.uniforms.tShingle = { value: T.shingle }; if (T.relief) sh.uniforms.tShingleD = { value: T.relief.shingle };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTrim; attribute vec3 aTrimC; varying vec3 vRp; varying vec3 vRn; varying float vTrim; varying vec3 vTrimC;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
 vec4 rp = modelMatrix * instanceMatrix * vec4(transformed, 1.0); vRp = rp.xyz; vRn = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
 vTrim = aTrim; vTrimC = aTrimC;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tShingle; varying vec3 vRp; varying vec3 vRn; varying float vTrim; varying vec3 vTrimC;\n#ifdef RELIEF\nuniform sampler2D tShingleD; vec3 fBump; float fBumpR;\n' + DETAIL_AT + '#endif\n' + PATCHY + CLOUD)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec3 n = normalize(vRn); vec3 e = normalize(vec3(-n.z, 0., n.x) + vec3(1e-4, 0., 0.)); vec3 up = cross(n, e);
          vec2 ruv = vec2(dot(vRp, e), dot(vRp, up)) / 2.6;
          vec3 tc = vTrimC * (1. - .65 * step(1.5, vTrim));   // painted trim and gutters (each house its own colour); a gutter's open top is dark inside
          diffuseColor.rgb = mix(diffuseColor.rgb * texture2D(tShingle, ruv).rgb * 1.9, tc, step(.5, vTrim)) * (1. - csh(vRp.xz) * .45);
          #ifdef RELIEF
          { vec4 bd = detailAt(tShingleD, ruv, dFdx(ruv), dFdy(ruv), ${DETAIL_ROUGH.shingle.toFixed(2)}, 1.2); fBump = (e * bd.x + up * bd.y) * step(vTrim, .5); fBumpR = bd.w; }   // each course of shingles stands out over the one below
          #endif
        }`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n#ifdef RELIEF\n normal = normalize(normal + mat3(viewMatrix) * fBump);\n#endif')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n#ifdef RELIEF\n roughnessFactor = fBumpR;\n#endif\n roughnessFactor = mix(roughnessFactor, .55, step(.5, vTrim));');
  };
  if (T.relief) m.defines = { ...m.defines, RELIEF: '' };
  return m;
}
// Pitched roofs are closed solids: shingled slopes on a painted fascia board round the eaves and a boxed soffit under them
// (aTrim 1 = painted trim: the shader gives it a trim colour in place of the shingles).
const ROOF_FY = .085;   // the fascia board's height, as a share of the roof's height (about .15-.26 m)
function roofSolid(F) {   // F: triangles [a, b, c, trim], counter-clockwise seen from outside
  const P = [], T = [];
  for (const [a, b, c, t] of F) { P.push(...a, ...b, ...c); T.push(t, t, t); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aTrim', new THREE.Float32BufferAttribute(T, 1));
  g.computeVertexNormals(); return g;
}
const quadF = (F, a, b, c, d, t) => F.push([a, b, c, t], [a, c, d, t]);
// gable roof: base 1x1 at y=0, ridge the full length along x at y=1. Eaves along the long sides are boxed in
// (soffit strips, a pocket wall inside the building), the ends are the rake: a board the deck's thickness with the
// deck's underside behind it, so the gable wall (drawn with the walls, under the underside) shows set back under the rake.
// a box of 12 triangles (counter-clockwise seen from outside); top: the trim value for its top face
function boxF(F, x0, x1, y0, y1, z0, z1, t, top = t) {
  quadF(F, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], top); quadF(F, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], t);
  quadF(F, [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], t); quadF(F, [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1], t);
  quadF(F, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], t); quadF(F, [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], t);
}
const GUT = [.0075, .6, -.004];   // gutters on the fascia: how far out (share of the roof's size), how tall (share of the fascia), where the underside is (share of the roof's height)
// Each gutter reaches as far again in under the fascia (a box of its own, hidden there), and its underside hangs about a
// centimetre below the soffit (GUT[2]). Flush with it, as before, the gutter's underside, the soffit and the fascia board's
// bottom edge all lay in one plane, and where they tied in depth the fascia's lit face showed through as a row of bright dots
// under the eaves (a test with the gutters off had none; lifting the gutter a centimetre instead showed the fascia as a line)
// gable roof: base 1x1 at y=0, ridge the full length along x at y=1. Eaves along the long sides are boxed in
// (soffit strips, a pocket wall inside the building), the ends are the rake: a board the deck's thickness with the
// deck's underside behind it, so the gable wall (drawn with the walls, under the underside) shows set back under the rake.
function gableGeo(gutters = true) {
  const f = ROOF_FY, zi = .36, uz = (1 - f) * (1 - 2 * zi), F = [];
  const P = (s, y, z) => [s * .5, y, z];
  const Ea = s => P(s, f, -.5), Eb = s => P(s, f, .5), Ba = s => P(s, 0, -.5), Bb = s => P(s, 0, .5), Rt = s => P(s, 1, 0), Ru = s => P(s, 1 - f, 0);
  const Ia = s => P(s, 0, -zi), Ib = s => P(s, 0, zi), Ja = s => P(s, uz, -zi), Jb = s => P(s, uz, zi);
  quadF(F, Ea(-1), Rt(-1), Rt(1), Ea(1), 0); quadF(F, Eb(1), Rt(1), Rt(-1), Eb(-1), 0);           // the two slopes
  quadF(F, Ba(-1), Ea(-1), Ea(1), Ba(1), 1); quadF(F, Bb(1), Eb(1), Eb(-1), Bb(-1), 1);           // fascia boards
  quadF(F, Ba(-1), Ba(1), Ia(1), Ia(-1), 1); quadF(F, Ib(-1), Ib(1), Bb(1), Bb(-1), 1);           // soffit strips
  quadF(F, Ia(-1), Ia(1), Ja(1), Ja(-1), 1); quadF(F, Ib(1), Ib(-1), Jb(-1), Jb(1), 1);           // the soffit boxes' inner sides
  quadF(F, Ja(-1), Ja(1), Ru(1), Ru(-1), 1); quadF(F, Jb(1), Jb(-1), Ru(-1), Ru(1), 1);           // the deck's underside
  const end = [[Ea(1), Rt(1), Ru(1)], [Ea(1), Ru(1), Ja(1)], [Ea(1), Ja(1), Ba(1)], [Ba(1), Ja(1), Ia(1)],
    [Eb(1), Bb(1), Jb(1)], [Eb(1), Jb(1), Ru(1)], [Eb(1), Ru(1), Rt(1)], [Bb(1), Ib(1), Jb(1)]];    // the rake end (+x); the other end is its mirror
  const mir = v => [-v[0], v[1], v[2]];
  for (const [a, b, c] of end) F.push([a, b, c, 1], [mir(a), mir(c), mir(b), 1]);
  if (gutters) { const g = GUT[0], gh = GUT[1] * f, gb = GUT[2]; boxF(F, -.5, .5, gb, gh, -.5 - g, -.5 + g, 1, 2); boxF(F, -.5, .5, gb, gh, .5 - g, .5 + g, 1, 2); }   // along both eaves
  return roofSolid(F);
}
function roofGeo(gutters = true) {   // hip roof: base 1x1 at y=0, short ridge along x at y=1, sloping on all four sides from the fascia's top
  const k = .22, f = ROOF_FY, F = [];
  const B0 = [-.5, 0, -.5], B1 = [.5, 0, -.5], B2 = [.5, 0, .5], B3 = [-.5, 0, .5], E0 = [-.5, f, -.5], E1 = [.5, f, -.5], E2 = [.5, f, .5], E3 = [-.5, f, .5], R0 = [-k, 1, 0], R1 = [k, 1, 0];
  quadF(F, E0, R0, R1, E1, 0); quadF(F, E2, R1, R0, E3, 0);     // north and south slopes
  F.push([E3, R0, E0, 0], [E1, R1, E2, 0]);                    // west and east hips
  quadF(F, B0, E0, E1, B1, 1); quadF(F, B2, E2, E3, B3, 1); quadF(F, B1, E1, E2, B2, 1); quadF(F, B3, E3, E0, B0, 1);   // fascia boards
  quadF(F, B0, B1, B2, B3, 1);                                 // soffit: the underside of the overhang
  if (gutters) { const g = GUT[0], gh = GUT[1] * f, gb = GUT[2];            // gutters all the way round
    boxF(F, -.5 - g, .5 + g, gb, gh, -.5 - g, -.5 + g, 1, 2); boxF(F, -.5 - g, .5 + g, gb, gh, .5 - g, .5 + g, 1, 2); boxF(F, -.5 - g, -.5 + g, gb, gh, -.5, .5, 1, 2); boxF(F, .5 - g, .5 + g, gb, gh, -.5, .5, 1, 2); }
  return roofSolid(F);
}
// many small copies of one shape (scaled, standing upright) baked into a Geo with vertex colours (linear)
function bake(G, geo, x, y, z, sx, sy, sz, c) {
  const P = geo.attributes.position.array, N = geo.attributes.normal.array, k0 = G.p.length / 3;
  for (let k = 0; k < P.length; k += 3) {
    G.p.push(x + P[k] * sx, y + P[k + 1] * sy, z + P[k + 2] * sz);
    const nx = N[k] / sx, ny = N[k + 1] / sy, nz = N[k + 2] / sz, L = Math.hypot(nx, ny, nz) || 1; G.n.push(nx / L, ny / L, nz / L); G.uv.push(0, 0); G.c.push(c[0], c[1], c[2]);
  }
  for (const i of geo.index.array) G.i.push(k0 + i);
}
// ---------- trees ----------
// A crown is a cluster of round lobes (low-poly, with sphere normals so it shades softly); the leafy look comes from the shader.
function lobes(list, rnd, ctr = null) {
  const geos = [];
  // the crown's centre: normals lean toward "out from the whole crown" so it shades as one soft mass
  if (!ctr) { ctr = [0, 0, 0]; for (const l of list) for (let k = 0; k < 3; k++) ctr[k] += l[k] / list.length; }
  const jit = new Map();   // the same corner shared by neighbouring faces moves the same way (no cracks)
  for (const [x, y, z, r, sy = .8] of list) {
    const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position, nr = new Float32Array(p.count * 3), c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i), key = [vx, vy, vz].map(v => v.toFixed(3)).join();
      if (!jit.has(key)) jit.set(key, .82 + rnd() * .36);
      const j = jit.get(key), px = x + vx * r * j, py = y + vy * r * sy * j, pz = z + vz * r * j;
      p.setXYZ(i, px, py, pz);
      let ox = px - ctr[0], oy = (py - ctr[1]) * 1.3, oz = pz - ctr[2]; const ol = Math.hypot(ox, oy, oz) || 1;
      const nx = vx * .35 + ox / ol * .65, ny = vy * .35 + oy / ol * .65, nz = vz * .35 + oz / ol * .65, nl = Math.hypot(nx, ny, nz) || 1;
      nr.set([nx / nl, ny / nl, nz / nl], i * 3);
      const sh = .55 + .45 * Math.max(0, Math.min(1, (vy + 1) / 2 + (y - 2.5) * .08));   // darker underneath and inside
      c.set([sh, sh, sh], i * 3);
    }
    g.setAttribute('normal', new THREE.BufferAttribute(nr, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv');
    geos.push(g);
  }
  return mergeGeometries(geos);
}
// A leafy crown the way it really reads from above: dozens of small clusters of leaves (cards cut out of a painted leaf
// texture) spread through each lobe and facing outward, shaded as one soft mass (normals from the crown's centre),
// darker inside and underneath, around a dark core so you never see daylight straight through the middle.
const CORE_UV = [.93, .93];   // a solid patch of leaves in the texture's corner, for the core
function cards(list, rnd, per = 9, size = 1, ctr = null) {
  if (!ctr) { ctr = [0, 0, 0]; for (const l of list) for (let k = 0; k < 3; k++) ctr[k] += l[k] / list.length; }
  const P = [], N = [], C = [], UV = [], I = [];
  const add = (x, y, z, nx, ny, nz, sh, u, v) => { P.push(x, y, z); N.push(nx, ny, nz); C.push(sh, sh, sh); UV.push(u, v); return P.length / 3 - 1; };
  const nrm = (x, y, z) => { const ox = x - ctr[0], oy = (y - ctr[1]) * 1.25 + .4, oz = z - ctr[2], L = Math.hypot(ox, oy, oz) || 1; return [ox / L, oy / L, oz / L]; };
  const shade = (x, y, z, out) => .6 + .4 * Math.max(0, Math.min(1, out * .6 + (y - ctr[1]) * .14 + .45));
  for (const [x, y, z, r, sy = .8] of list) {
    const n = Math.max(3, Math.round(per * r * r / 2.2));
    for (let k = 0; k < n; k++) {
      // a spot in the lobe, mostly toward its surface
      let dx, dy, dz; do { dx = rnd() * 2 - 1; dy = rnd() * 2 - 1; dz = rnd() * 2 - 1; } while (dx * dx + dy * dy + dz * dz > 1);
      const f = .55 + .45 * Math.cbrt(rnd()), dl = Math.hypot(dx, dy, dz) || 1;
      const px = x + dx / dl * r * f, py = y + dy / dl * r * sy * f, pz = z + dz / dl * r * f;
      const no = nrm(px, py, pz);
      // the card faces out of the crown (give or take), a random turn about that
      let fx = no[0] + (rnd() - .5) * .9, fy = no[1] + (rnd() - .5) * .9 + .25, fz = no[2] + (rnd() - .5) * .9; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
      let ax = -fz, ay = 0, az = fx; if (Math.hypot(ax, az) < .2) { ax = 1; az = 0; } const al = Math.hypot(ax, ay, az); ax /= al; az /= al;
      const bx = fy * az - fz * ay, by = fz * ax - fx * az, bz = fx * ay - fy * ax;
      const t = rnd() * 6.28, ct = Math.cos(t), st = Math.sin(t), ux = ax * ct + bx * st, uy = ay * ct + by * st, uz = az * ct + bz * st, vx = -ax * st + bx * ct, vy = -ay * st + by * ct, vz = -az * st + bz * ct;
      const h = size * r * (.5 + rnd() * .3), out = f;
      const ids = [[-1, -1, 0, 0], [1, -1, .86, 0], [1, 1, .86, .86], [-1, 1, 0, .86]].map(([a, b, u, v]) => {
        const qx = px + (ux * a + vx * b) * h, qy = py + (uy * a + vy * b) * h, qz = pz + (uz * a + vz * b) * h, qn = nrm(qx, qy, qz);
        return add(qx, qy, qz, qn[0], qn[1], qn[2], shade(qx, qy, qz, out), u, v);
      });
      I.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); g.setIndex(I);
  // the core: the same lobes, smaller, solid and dark
  let core = lobes(list.map(([x, y, z, r, sy = .8]) => [x, y, z, r * .62, sy]), rnd, ctr); if (core.index) core = core.toNonIndexed();
  const cc = core.attributes.color; for (let i = 0; i < cc.count; i++) cc.setXYZ(i, cc.getX(i) * .55, cc.getY(i) * .55, cc.getZ(i) * .55);
  core.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(core.attributes.position.count).fill(CORE_UV).flat(), 2));
  return mergeGeometries([g.toNonIndexed(), core]);
}
// the leaf texture: clusters of small leaves (grey-green; each tree's own colour tints it), a solid patch in one corner for the cores
function leafTex() {
  const S = 512, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d');
  let sd = 3; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  // clumps of leaves, each lit from above (bright top, shaded underside), so a crown reads as lumps of foliage with gaps
  const C = S * .43, clumps = [];
  for (let i = 0; i < 26; i++) { const a = r() * 6.28, d = Math.sqrt(r()) * C * .72; clumps.push([C + Math.cos(a) * d, C + Math.sin(a) * d, 34 + r() * 30]); }
  clumps.sort((p, q) => p[1] - q[1]);
  for (const [cx, cy, cr] of clumps) for (let i = 0; i < 95; i++) {
    const a = r() * 6.28, d = Math.pow(r(), .6) * cr, x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * .85;
    const L = 10 + r() * 8, W = L * (.4 + r() * .2), ang = r() * 6.28, top = 1 - (y - cy + cr) / (2 * cr);
    const v = Math.min(1, .5 + top * .42 + r() * .2), warm = (r() - .5) * .1;
    g.save(); g.translate(x, y); g.rotate(ang);
    g.fillStyle = `rgb(${Math.round(255 * Math.min(1, v + warm))},${Math.round(255 * v)},${Math.round(255 * Math.min(1, v - warm * .6))})`;
    g.beginPath(); g.ellipse(0, 0, L / 2, W / 2, 0, 0, 6.29); g.fill();
    g.fillStyle = 'rgba(0,0,0,.14)'; g.beginPath(); g.ellipse(0, W * .18, L / 2, W / 3, 0, 0, 3.15); g.fill();
    g.restore();
  }
  // the solid corner patch for the cores
  const x0 = S * .88; g.fillStyle = 'rgb(120,120,112)'; g.fillRect(x0, x0, S - x0, S - x0);
  for (let i = 0; i < 300; i++) { const v = 90 + r() * 90; g.fillStyle = `rgb(${v},${v},${v * .92})`; g.fillRect(x0 + r() * (S - x0), x0 + r() * (S - x0), 4, 3); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function limbs(list) {   // trunk and branches: [x0,y0,z0, x1,y1,z1, r0, r1]
  const geos = [];
  for (const [x0, y0, z0, x1, y1, z1, r0, r1] of list) {
    const L = Math.hypot(x1 - x0, y1 - y0, z1 - z0), g = new THREE.CylinderGeometry(r1, r0, L, 5, 1, true).translate(0, L / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0).normalize());
    g.applyQuaternion(q).translate(x0, y0, z0); g.deleteAttribute('uv'); geos.push(g);
  }
  return mergeGeometries(geos);
}
// live oak: short thick trunk splitting into long low limbs, a wide spreading dome of a crown (about 9 m across at scale 1)
function oakGeo(seed, lite = false) {
  const r = rng(seed), L = [], B = [[0, 0, 0, 0, 1.6, 0, .32, .26]];
  const n = lite ? 4 : 7;
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.28 + r() * .5, d = 2.8 + r() * 1.2;
    L.push([Math.cos(a) * d, 3 + r() * .7, Math.sin(a) * d, 1.45 + r() * .45, .72]);
    if (i % 3 === 0) B.push([0, 1.5, 0, Math.cos(a) * d * .75, 2.8, Math.sin(a) * d * .75, .19, .09]);
  }
  for (let i = 0; i < (lite ? 1 : 3); i++) { const a = i / 3 * 6.28 + 1, d = lite ? 0 : 1.2 + r() * .5; L.push([Math.cos(a) * d, 4.0 + r() * .5, Math.sin(a) * d, (lite ? 2.6 : 1.7) + r() * .4, .72]); }
  return { crown: cards(L, r, lite ? 6 : 9, 1.05), wood: limbs(B) };
}
// Ashe juniper ("cedar"): dense, dark, often several stems, an irregular cone
function cedarGeo(seed, lite = false) {
  const r = rng(seed), L = [], B = [[0, 0, 0, 0, 1.2, 0, .16, .12]], k = lite ? 3 : 6;
  for (let i = 0; i < k; i++) { const t = i / (k - 1), a = r() * 6.28, o = (1 - t) * .6 + .15; L.push([Math.cos(a) * o, 1.2 + t * 3.4, Math.sin(a) * o, 1.15 - t * .65 + r() * .2, .95]); }
  return { crown: cards(L, r, lite ? 7 : 16, .8), wood: limbs(B) };   // (finer, denser foliage than the oaks)
}
// mesquite: two or three crooked dark stems leaning out from the base, an open, feathery, yellow-green crown
function mesquiteGeo(seed, lite = false) {
  const r = rng(seed), L = [], B = [], n = 2 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.28 + r(), lean = .5 + r() * .4, h = 1.9 + r() * .6, tx = Math.cos(a) * lean * 1.6, tz = Math.sin(a) * lean * 1.6;
    B.push([Math.cos(a) * .1, 0, Math.sin(a) * .1, tx, h, tz, .13, .08]);
    for (let k = 0; k < 2; k++) { const b = a + (k - .5) * 1.1, d = 1.4 + r() * 1.2; B.push([tx, h, tz, tx + Math.cos(b) * d, h + .9 + r() * .5, tz + Math.sin(b) * d, .07, .03]); L.push([tx + Math.cos(b) * d, h + 1.2 + r() * .4, tz + Math.sin(b) * d, 1 + r() * .35, .55]); }
  }
  L.push([0, 3.5, 0, 1.3, .5]);
  return { crown: cards(L, r, lite ? 4 : 6, .75), wood: limbs(B) };
}
// scrub brush: a low, wide tangle (shin oak, agarita, young cedar)
function scrubGeo(seed) {
  const r = rng(seed), L = [], B = [];
  for (let i = 0; i < 4; i++) { const a = i * 1.7 + r(), d = i ? .5 + r() * .4 : 0; L.push([Math.cos(a) * d, .45 + r() * .2, Math.sin(a) * d, .55 + r() * .25, .7]); B.push([0, 0, 0, Math.cos(a) * d, .4, Math.sin(a) * d, .04, .03]); }
  return { crown: cards(L, r, 14, .8), wood: limbs(B) };
}
function shrubGeo() { const r = rng(77); return cards([[0, .45, 0, .6, .8], [.4, .35, .1, .45, .8], [-.35, .38, -.1, .5, .8]], r, 40, .9); }
// leaves: clumpy light and shade (world space noise), a little sway in the wind
function leafMaterial(U, fine) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .85, vertexColors: true, map: leafTex(), alphaTest: .5, side: THREE.DoubleSide });
  // shadows: the leaf clusters' own shapes (dappled shade under a tree)
  m.userData.depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: m.map, alphaTest: .5, side: THREE.DoubleSide });
  m.onBeforeCompile = sh => {
    cloudUniforms(sh); sh.uniforms.uTime = U.uTime; sh.uniforms.uWind = U.uWind || { value: 0 };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind; varying vec3 vLp;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 ip = instanceMatrix[3].xz; float sw = max(0., position.y - 1.5) * .025 * (1. + uWind * 3.5) * (1. + uWind * .6 * sin(uTime * .35 + ip.x * .01));
          transformed.x += sin(uTime * 1.3 + ip.x * .05 + ip.y * .03) * sw; transformed.z += cos(uTime * 1.1 + ip.y * .05) * sw;
        #endif`)
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vLp = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vLp;
${PATCHY}
${CLOUD}
float lh(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float ln(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(lh(i), lh(i + vec3(1,0,0)), f.x), mix(lh(i + vec3(0,1,0)), lh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(lh(i + vec3(0,0,1)), lh(i + vec3(1,0,1)), f.x), mix(lh(i + vec3(0,1,1)), lh(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float lf = ln(vLp * 1.7) * .5 + ln(vLp * 4.3) * .5; ${fine ? 'lf = lf * .75 + ln(vLp * 9.1) * .25;' : ''}
        diffuseColor.rgb *= (.82 + .4 * lf) * (1. - csh(vLp.xz) * .45);`)
      // far away the texture's smaller mipmaps fade the leaf edges and whole cards would vanish: keep their coverage
      .replace('#include <alphatest_fragment>', `#ifdef USE_MAP
        // (from the smaller of the two directions: a card seen edge-on is squashed one way only and must not be filled in solid,
        // which drew dark streaks out of the crowns seen from above; edge-on cards fade out, the solid cores excepted)
        { vec2 tx = dFdx(vMapUv * 512.), ty = dFdy(vMapUv * 512.); float mip = max(0., .5 * log2(min(dot(tx, tx), dot(ty, ty)))); diffuseColor.a *= 1. + mip * .32;
          vec3 fn = normalize(cross(dFdx(vLp), dFdy(vLp))), vd = normalize(cameraPosition - vLp);
          if (vMapUv.x < .87 || vMapUv.y < .87) diffuseColor.a *= smoothstep(.1, .32, abs(dot(fn, vd))); }
        #endif
        #include <alphatest_fragment>`);
  };
  m.customProgramCacheKey = () => 'leaf' + fine;
  return m;
}

// a tree's shadow in one draw: crown and trunk merged (position + uv; the trunk is flagged solid so the leaf cut-out test
// passes it whole). The crown and trunk meshes then cast no shadow themselves, so the shadow passes draw half as many trees.
function treeShadowGeo(k) {
  if (k._sh) return k._sh;
  const P = [], T = [], F = [], I = []; let base = 0;
  for (const [g, solid] of [[k.crown, 0], [k.wood, 1]]) {
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) { P.push(p.getX(i), p.getY(i), p.getZ(i)); if (solid || !uv) T.push(...CORE_UV); else T.push(uv.getX(i), uv.getY(i)); F.push(solid); }
    if (g.index) for (let i = 0; i < g.index.count; i++) I.push(base + g.index.getX(i)); else for (let i = 0; i < p.count; i++) I.push(base + i);
    base += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); out.setAttribute('uv', new THREE.Float32BufferAttribute(T, 2)); out.setAttribute('aSolid', new THREE.Float32BufferAttribute(F, 1));
  out.setIndex(I); out.computeBoundingSphere();
  return k._sh = out;
}
function treeShadowMaterial(leaf) {
  if (leaf.userData.treeDepth) return leaf.userData.treeDepth;
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leaf.map, alphaTest: .5, side: THREE.DoubleSide });
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aSolid; varying float vSolid;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSolid = aSolid;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSolid;').replace('#include <alphatest_fragment>', 'diffuseColor.a = max(diffuseColor.a, vSolid);\n#include <alphatest_fragment>');
  };
  m.customProgramCacheKey = () => 'treeDepth';
  return leaf.userData.treeDepth = m;
}

// the stadium: an oval bowl (seats stepping up and out, a concrete back wall), a striped field with white lines, four light
// towers. Drawn into the parapet geometry (vertex colours); at(x, z) = the building's own frame -> world
function stadium(par, boxesC, b, at, ry) {
  const A = b.w / 2 - 1, Bz = b.d / 2 - 1, H = b.h, K = 48, rim = (k, f) => { const t = k / K * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), p = 2.6, r = 1 / Math.pow(Math.pow(Math.abs(c), p) + Math.pow(Math.abs(s), p), 1 / p); return at(c * r * A * f, s * r * Bz * f); };
  const IN = .62, ROWS = 6, conc = [.42, .41, .39], seatA = [.03, .09, .27], seatB = [.32, .03, .02], grass = [.07, .19, .035], grass2 = [.055, .15, .028], line = [.8, .8, .78];   // (linear colours)
  for (let k = 0; k < K; k++) {   // the stands: rows of seats, each a step up and out
    for (let r = 0; r < ROWS; r++) {
      const f0 = IN + (1 - IN) * r / ROWS, f1 = IN + (1 - IN) * (r + 1) / ROWS, y0 = 1.2 + (H - 2.2) * r / ROWS, y1 = 1.2 + (H - 2.2) * (r + 1) / ROWS;
      const a0 = rim(k, f0), a1 = rim(k + 1, f0), b0 = rim(k, f1), b1 = rim(k + 1, f1), col = (Math.floor(k / 4) + (r > 2 ? 1 : 0)) % 2 ? seatA : seatB;
      par.flat(a0, a1, b1, b0, y1, col);   // tread
      const i0 = par.v(a0[0], y0, a0[1], 0, 1, 0, 0, 0, conc), i1 = par.v(a1[0], y0, a1[1], 0, 1, 0, 0, 0, conc), i2 = par.v(a1[0], y1, a1[1], 0, 1, 0, 0, 0, conc), i3 = par.v(a0[0], y1, a0[1], 0, 1, 0, 0, 0, conc);
      par.i.push(i0, i1, i2, i0, i2, i3, i0, i2, i1, i0, i3, i2);   // riser (both faces)
    }
    const o0 = rim(k, 1), o1 = rim(k + 1, 1), w0 = rim(k, IN), w1 = rim(k + 1, IN);
    par.flat(o0, o1, rim(k + 1, 1.03), rim(k, 1.03), H, conc);   // the top of the back wall
    wallC(par, o0, o1, 0, H, conc); wallC(par, rim(k, 1.03), rim(k + 1, 1.03), 0, H, conc); wallC(par, w0, w1, 0, 1.2, conc);   // back wall (both faces), the low wall round the field
  }
  // the field: mown stripes, a white boundary and halfway line
  const fx = A * IN * .78, fz = Bz * IN * .74, P = (x, z) => at(x, z), N = 8;
  par.fan(at(0, 0), Array.from({ length: K }, (_, k) => rim(k, IN)).reverse(), .52);
  for (let j = 0; j < N; j++) { const x0 = -fx + 2 * fx * j / N, x1 = -fx + 2 * fx * (j + 1) / N; par.flat(P(x0, -fz), P(x1, -fz), P(x1, fz), P(x0, fz), .54, j % 2 ? grass : grass2); }
  const ln = (x0, z0, x1, z1) => par.flat(P(x0, z0), P(x1, z0), P(x1, z1), P(x0, z1), .56, line);
  ln(-fx, -fz, fx, -fz + .3); ln(-fx, fz - .3, fx, fz); ln(-fx, -fz, -fx + .3, fz); ln(fx - .3, -fz, fx, fz); ln(-.15, -fz, .15, fz);
  // light towers at the four corners, each with a bank of lamps on top
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const p = at(sx * A * .86, sz * Bz * .86), th = H + 14;
    boxesC.push([p[0], 0, p[1], .9, th, .9, ry, .5, .5, .5], [p[0], th, p[1], 4.2, 2.4, .7, ry + Math.atan2(sz, sx) + Math.PI / 2, .85, .86, .82]);
  }
}
// a town park (round 47): the building is only where it stands; drawn as a mown lawn with a path round it, a picnic
// pavilion in the middle, a playground on mulch, swings, picnic tables and benches (the trees were planted when it was built)
function parkKit(b, at, ry, boxesC, mulch, yard) {
  const hw = b.w / 2, hd = b.d / 2, h = k => ((b.id * 2654435761 + k * 40503) >>> 0) % 1000 / 1000, side = h(1) < .5 ? 1 : -1;
  // the pavilion: a slab, posts and a hip of metal roof; picnic tables under it
  const pw = Math.min(3.8, hd * .25), pd = Math.min(2.8, hw * .2), roof = [[.42, .14, .1], [.18, .3, .22], [.5, .46, .4]][Math.floor(h(2) * 3)];
  for (const [x, z] of [[-pd, -pw], [pd, -pw], [pd, pw], [-pd, pw]]) { const q = at(x * .9, z * .9); boxesC.push([q[0], 0, q[1], .22, 2.7, .22, ry, .9, .89, .86]); }
  { const q = at(0, 0); boxesC.push([q[0], 2.7, q[1], pd * 2 + .6, .16, pw * 2 + .6, ry, roof[0], roof[1], roof[2]], [q[0], 2.86, q[1], pd * 1.2, .3, pw * 1.5, ry, roof[0] * .9, roof[1] * .9, roof[2] * .9]); }
  for (const z of [-pw * .45, pw * .45]) { const q = at(0, z); yard.table.push([q[0], q[1], ry, 1]); }
  // the playground: a mulch pad, a play tower with a slide, a swing set
  const px = hw * .45, pz = side * hd * .55, mw = Math.min(6, hw * .28), md = Math.min(7, hd * .3);
  mulch.flat(at(px - mw, pz - md), at(px + mw, pz - md), at(px + mw, pz + md), at(px - mw, pz + md), .075);   // (above the park's lawn)
  { const t = at(px - mw * .3, pz), c = [[.85, .2, .12], [.15, .35, .75], [.1, .55, .3]][Math.floor(h(3) * 3)];
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const q = at(px - mw * .3 + x * .9, pz + z * .9); boxesC.push([q[0], 0, q[1], .14, 2.6, .14, ry, .85, .85, .82]); }
    boxesC.push([t[0], 1.3, t[1], 2, .12, 2, ry, .55, .42, .3], [t[0], 2.6, t[1], 2.3, .5, 2.3, ry, c[0], c[1], c[2]]);
    for (let k = 0; k < 4; k++) { const q = at(px - mw * .3 + 1.3 + k * .55, pz); boxesC.push([q[0], 1.05 - k * .3, q[1], .6, .08, .7, ry, .95, .75, .1]); } }
  { const q = at(px + mw * .55, pz - side * md * .45); yard.swing.push([q[0], q[1], ry, 1]); }
  // more picnic tables and a grill out on the grass, benches along the path
  { const q = at(-hw * .4, -side * hd * .55); yard.table.push([q[0], q[1], ry + .4, 1]); const g = at(-hw * .4 + 2, -side * hd * .55 + 2.2); yard.grill.push([g[0], g[1], ry, 1]); }
  const ix = hw - 5, iz = hd - 5;
  for (const [x, z, a] of [[-ix + 1.6, hd * .3, 0], [ix - 1.6, -hd * .2, Math.PI], [hw * .1, -iz + 1.6, Math.PI / 2], [-hw * .2, iz - 1.6, -Math.PI / 2]]) {
    const q = at(x, z); boxesC.push([q[0], .42, q[1], .45, .06, 1.7, ry + a, .42, .3, .2], [q[0], .1, q[1], .35, .32, 1.5, ry + a, .22, .22, .23]);
  }
}
// its lawn and paths (the lawn mesh and the concrete are built with the lots)
function parkGround(b, lawn, drive) {
  const c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0), at = (x, z) => [b.x + x * c - z * s, b.z + x * s + z * c], hw = b.w / 2, hd = b.d / 2;
  lawn.flat(at(-hw, -hd), at(hw, -hd), at(hw, hd), at(-hw, hd), .03, [1.04, 1.06, .95]);   // (watered and mown like the yards)
  const ix = hw - 5, iz = hd - 5, w = .9, R = (x0, z0, x1, z1) => drive.flat(at(x0, z0), at(x1, z0), at(x1, z1), at(x0, z1), .07);   // (clear of the lawn, which is drawn pulled forward)
  R(-ix - w, -iz - w, ix + w, -iz + w); R(-ix - w, iz - w, ix + w, iz + w); R(-ix - w, -iz + w, -ix + w, iz - w); R(ix - w, -iz + w, ix + w, iz - w);   // the loop
  R(-hw, -w, -ix - w, w);   // in from the sidewalk (the street is on the building's -x side)
  const pw = Math.min(3.8, hd * .25), pd = Math.min(2.8, hw * .2);
  R(-ix + w, -w, -pd - .3, w); R(-pd - .3, -pw - .3, pd + .3, pw + .3);   // to the pavilion, and its slab
}
function wallC(g, a, b, y0, y1, col) { const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = dz / L, nz = -dx / L; const i = g.v(a[0], y0, a[1], nx, 0, nz, 0, 0, col), j = g.v(b[0], y0, b[1], nx, 0, nz, 0, 0, col), k = g.v(b[0], y1, b[1], nx, 0, nz, 0, 0, col), l = g.v(a[0], y1, a[1], nx, 0, nz, 0, 0, col); g.i.push(i, k, j, i, l, k, i, j, k, i, k, l); }
export function buildCity(city, M, U, Q, carGeos, opt = {}) {
  const g = new THREE.Group(), B = opt.hide && opt.hide.size ? city.buildings.filter(b => !opt.hide.has(b)) : city.buildings, dummy = new THREE.Object3D(), col = new THREE.Color();   // (opt.hide: still going up: drawn as a building site)
  g.userData.blist = B;
  const boxesC = [], spires = [], porchLights = [], garages = [], eaves = [], bins = [], yards = [], lawns = [], hoops = [], yard = { grill: [], table: [], tramp: [], swing: [], shed: [], bed: [], line: [], gnome: [] };   // coloured boxes: odds and ends round the buildings and lots
  const T = M.tex;
  // each building's own frame: x axis (cos, sin), front = the side facing its street
  const frame = b => {
    const c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
    let fx = b.fx - b.x, fz = b.fz - b.z; const L = Math.hypot(fx, fz) || 1; fx /= L; fz /= L;
    const ax = fx * c + fz * s, az = -fx * s + fz * c;           // front in the building's own axes
    const alongX = Math.abs(ax) >= Math.abs(az), sg = alongX ? Math.sign(ax) || 1 : Math.sign(az) || 1;
    const nx = alongX ? [c * sg, s * sg] : [-s * sg, c * sg];     // outward normal of the front wall (world)
    const tx = [-nx[1], nx[0]];                                  // along the front wall
    const hf = alongX ? b.w / 2 : b.d / 2, hw = alongX ? b.d / 2 : b.w / 2;
    return { c, s, n: nx, t: tx, hf, hw, dist: L };
  };
  // buildings
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0);
  const NB = B.length + B.filter(b => b.kind === 'house').length * 3 + B.filter(b => b.kind !== 'house').length * 2;   // houses may get a garage wing and a chimney (two boxes); others a stair bulkhead or a tower
  const info = new Float32Array(NB * 4), wallA = new Float32Array(NB), wingA = new Float32Array(NB * 4);
  const bm = new THREE.InstancedMesh(box, M.building || (M.building = buildingMaterial(U, T, Q.shadows > 1)), Math.max(1, NB));
  bm.geometry = box.clone(); bm.geometry.setAttribute('aInfo', new THREE.InstancedBufferAttribute(info, 4)); bm.geometry.setAttribute('aWall', new THREE.InstancedBufferAttribute(wallA, 1)); bm.geometry.setAttribute('aWing', new THREE.InstancedBufferAttribute(wingA, 4));
  const openA = new THREE.InstancedBufferAttribute(new Float32Array(NB).fill(.5), 1); openA.setUsage(THREE.DynamicDrawUsage); bm.geometry.setAttribute('aOpen', openA); g.userData.openA = openA; g.userData.openOf = [];   // (who's in: updated by the game every few minutes)
  bm.castShadow = bm.receiveShadow = true;
  const houses = B.filter(b => b.roof);
  const nRm = Math.max(1, houses.length * 2 + B.filter(b => b.kind === 'shop').length * 2);   // (hip roofs: houses, garage wings, the towers on strip centres)
  const rm = new THREE.InstancedMesh(roofGeo(), M.roof || (M.roof = roofMaterial(T)), nRm), rTrim = new Float32Array(nRm * 3);
  rm.geometry.setAttribute('aTrimC', new THREE.InstancedBufferAttribute(rTrim, 3)); rm.userData.tileAttrs = true;   // (each roof's trim colour: map tiles copy it)
  let bi = B.length;   // next free building instance (garage wings)
  rm.castShadow = rm.receiveShadow = true;
  const bits = [], awn = [], signs = [], doors = [], shrubs = [], mulchBeds = [], mulch = new Geo(), par = new Geo(true), dishes = [], pipes = [], whirly = [];
  let ri = 0;
  const AWN = [[.24, .2, .17], [.12, .25, .2], [.36, .12, .1], [.12, .16, .26], [.55, .45, .3], [.2, .2, .2]];
  // some houses are two storeys (picked by their id: nothing saved changes)
  const tall = b => b.kind === 'house' && b.roof && ((b.id * 2654435761) >>> 0) % 100 < 26;
  const gable = b => b.kind === 'house' && b.roof && ((b.id * 40503 + 17) >>> 0) % 100 < 42;
  const gm = new THREE.InstancedMesh(gableGeo(), M.roof || (M.roof = roofMaterial(T)), Math.max(1, houses.length)), gTrim = new Float32Array(Math.max(1, houses.length) * 3); let gi = 0; gm.castShadow = gm.receiveShadow = true;
  gm.geometry.setAttribute('aTrimC', new THREE.InstancedBufferAttribute(gTrim, 3)); gm.userData.tileAttrs = true;
  B.forEach((b0, i) => {
    const b = tall(b0) ? { ...b0, h: b0.h + 2.7 } : b0;
    const ry = -(b.rot || 0), bc = Math.cos(b.rot || 0), bs = Math.sin(b.rot || 0);   // b.rot turns its own x axis to (cos, sin) on the ground
    const at = (ox, oz) => [b.x + ox * bc - oz * bs, b.z + ox * bs + oz * bc];
    dummy.position.set(b.x, 0, b.z); dummy.rotation.set(0, ry, 0); dummy.scale.set(b.w, b.h, b.d); dummy.updateMatrix(); bm.setMatrixAt(i, dummy.matrix);
    const c = facadeOf(b); col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace); bm.setColorAt(i, col); wallA[i] = c[3];
    const core = Math.hypot(b.x, b.z) < 175 && b.kind !== 'house';
    const civic = b.biz && (b.biz.t === 'church' || b.biz.t === 'library' || b.biz.t === 'post' || b.biz.t === 'school');
    info.set([b.biz && b.biz.t === 'church' ? 2 : civic ? 1 : STYLE[b.kind] ?? 3, b.h, b.tone, core && !civic ? 1 : 0], i * 4);   // (civic buildings: ordinary windows, no shopfront)
    const F = frame(b), hr = (k) => ((b.tone * 9301 + b.id * 49297 + k * 233) % 1000) / 1000;
    if (b.biz && b.biz.t === 'stadium') {   // a bowl of stands round a field instead of a box: the box is only its concrete footing
      dummy.position.set(b.x, 0, b.z); dummy.scale.set(b.w, .5, b.d); dummy.updateMatrix(); bm.setMatrixAt(i, dummy.matrix); info.set([3, .5, b.tone, 0], i * 4);
      stadium(par, boxesC, b, at, ry); return;
    }
    if (b.biz && b.biz.t === 'park') {   // a park: no building at all (the box tucked away underground)
      dummy.position.set(b.x, -2, b.z); dummy.scale.set(.01, .01, .01); dummy.updateMatrix(); bm.setMatrixAt(i, dummy.matrix); info.set([3, .01, b.tone, 0], i * 4);
      parkKit(b, at, ry, boxesC, mulch, yard); return;
    }
    if (b.roof) {
      // OH = how far the eaves stand out from the walls, RK = the rake (a gable roof's ends); the roof's own frame: ax along the ridge, ay across
      const along = b.w >= b.d, rh = 1.8 + b.tone * 1.3, RL = along ? b.w : b.d, RD = along ? b.d : b.w, OH = b.kind === 'house' ? .6 : .75, RK = .35, isG = gable(b);
      const ax = along ? [bc, bs] : [-bs, bc], ay = along ? [-bs, bc] : [bc, bs], HX = RL / 2 + (isG ? RK : OH), HZ = RD / 2 + OH, yawA = Math.atan2(-ax[1], ax[0]), yawR = ry + (along ? 0 : Math.PI / 2);
      const RP = (lx, lz) => [b.x + ax[0] * lx + ay[0] * lz, b.z + ax[1] * lx + ay[1] * lz];
      const roofY = (lx, lz) => { const ux = Math.abs(lx) / (2 * HX), uz = Math.abs(lz) / (2 * HZ), yu = isG ? 1 - 2 * uz : Math.min(1 - 2 * uz, (.5 - ux) / .28); return b.h + rh * (ROOF_FY + (1 - ROOF_FY) * Math.max(0, Math.min(1, yu))); };   // the roof's top at a spot
      const fn = ay[0] * F.n[0] + ay[1] * F.n[1], sb = Math.abs(fn) > .5 ? (fn > 0 ? -1 : 1) : hr(131) < .5 ? 1 : -1;   // which slope is at the back (away from the street)
      const tcS = [[.9, .9, .87], [.86, .82, .7], [.33, .26, .2], [.55, .55, .53]][hr(100) < .55 ? 0 : hr(100) < .75 ? 1 : hr(100) < .9 ? 2 : 3];   // painted trim and gutters: white, cream, dark brown or grey
      col.setRGB(tcS[0], tcS[1], tcS[2], THREE.SRGBColorSpace); const tcL = [col.r, col.g, col.b];
      dummy.position.set(b.x, b.h, b.z); dummy.rotation.set(0, yawR, 0); dummy.scale.set(2 * HX, rh, 2 * HZ); dummy.updateMatrix();
      if (isG) { gm.setMatrixAt(gi, dummy.matrix); gTrim.set(tcL, gi * 3); } else { rm.setMatrixAt(ri, dummy.matrix); rTrim.set(tcL, ri * 3); }
      if (isG) {   // the gable ends: wall up to the deck's underside (the rake stands out past them), a louvred attic vent on most
        const c0 = facadeOf(b), pc0 = [c0[0] * .97, c0[1] * .97, c0[2] * .97], L0 = RL / 2, D0 = RD / 2 + OH, yt = b.h + rh * (1 - ROOF_FY);
        for (const sd of [-1, 1]) { const e0 = RP(L0 * sd, -D0), e1 = RP(L0 * sd, D0), top = RP(L0 * sd, 0);
          const nx = ax[0] * sd, nz = ax[1] * sd, k0 = par.v(e0[0], b.h, e0[1], nx, 0, nz, 0, 0, pc0), k1 = par.v(e1[0], b.h, e1[1], nx, 0, nz, 0, 0, pc0), k2 = par.v(top[0], yt, top[1], nx, 0, nz, 0, 0, pc0); par.i.push(k0, k1, k2, k0, k2, k1);
          if (hr(97) < .65 && rh > 2) { const vy = b.h + rh * .32, vh = Math.min(.75, rh * .3), vw = vh * (hr(98) < .5 ? 1.3 : .8), vc = hr(99) < .6 ? tcS : [.3, .25, .2];
            boxesC.push([top[0] + nx * .03, vy, top[1] + nz * .03, vw, vh, .07, Math.atan2(-ay[1], ay[0]), ...vc], [top[0] + nx * .055, vy + .08, top[1] + nz * .055, vw - .16, vh - .16, .02, Math.atan2(-ay[1], ay[0]), .16, .15, .14]); } } }
      const rc = [[.34, .33, .32], [.44, .38, .32], [.55, .53, .5], [.4, .34, .28], [.6, .57, .52], [.36, .36, .38]][Math.floor(b.tone * 97) % 6]; col.setRGB(rc[0], rc[1], rc[2], THREE.SRGBColorSpace); if (isG) gm.setColorAt(gi++, col); else rm.setColorAt(ri++, col);   // composition shingles (a metal roof on some gables)
      if (isG && hr(92) < .3) gm.setColorAt(gi - 1, col.setRGB(.62, .64, .66, THREE.SRGBColorSpace));
      if (b.kind === 'house') { const ex = RL / 2 + (isG ? .03 : OH), ez = RD / 2 + OH;   // (lights along a gable end run along the wall's top)
        eaves.push({ bid: b.id, y: b.h - .05, pts: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => RP(ex * u, ez * v)), ridge: rh, isG }); }
      // where a house's garage wing stands (nothing hangs on the wall there)
      const wingG = b.kind === 'house' && F.hw > 6.2 && F.hf > 3.5 && hr(9) < .7, goG = Math.max(-F.hw + 2.6, Math.min(F.hw - 2.6, (b.tone < .5 ? -1 : 1) * Math.max(0, F.hw - 2.9)));
      const inWing = (x, z) => { if (!wingG) return false; const dx = x - b.x, dz = z - b.z, n2 = dx * F.n[0] + dz * F.n[1], t2 = dx * F.t[0] + dz * F.t[1]; return n2 > F.hf + 1.2 - Math.min(7, F.hf * 2 - .5) - .5 && n2 < F.hf + 1.8 && Math.abs(t2 - goG) < 3.7; };
      { // downspouts from the gutters: an elbow back under the eave, down the wall, out onto a concrete splash block (at the back, or the back corners when the long walls are the sides)
        const dc = hr(101) < .75 ? tcS : [c[0] * .9, c[1] * .9, c[2] * .9];
        const ends = Math.abs(fn) > .5 ? [[sb, RL > 13 ? [-1, 1] : [hr(102) < .5 ? -1 : 1]]] : [-1, 1].map(sz => [sz, [-Math.sign(ax[0] * F.n[0] + ax[1] * F.n[1]) || 1]]);
        for (const [sz, xs] of ends) for (const sx of xs) {
          const lx = sx * (RL / 2 - .3), P = d2 => RP(lx, sz * (RD / 2 + d2)), p0 = P(.06);
          if (inWing(p0[0], p0[1])) continue;
          const p1 = P(OH / 2), p2 = P(OH - .07), p3 = P(.26), p4 = P(.8);
          boxesC.push([p0[0], .14, p0[1], .08, b.h - .5, .07, yawA, ...dc], [p1[0], b.h - .36, p1[1], .08, .08, OH - .02, yawA, ...dc], [p2[0], b.h - .36, p2[1], .08, .36, .08, yawA, ...dc],
                      [p3[0], .1, p3[1], .08, .08, .44, yawA, ...dc], [p4[0], 0, p4[1], .3, .05, .6, yawA, .66, .65, .62]);
        } }
      if (b.kind === 'house' && hr(1) < .45) {   // a fireplace chimney: masonry up past the ridge, a concrete crown, clay flue pots or a black metal cap
        const ext = isG && hr(2) < .6, cm = c[3] > .5 || hr(103) < .5 ? c : [.66, .38, .29, 1];   // (on a gable end, outside the wall, or up through the roof; a stucco house: stucco or brick)
        const cw = 1.25 + hr(104) * .4, cd = .8 + hr(105) * .15, sx = hr(106) < .5 ? 1 : -1;
        const lx = ext ? sx * (RL / 2 + cd / 2) : sx * RL * (.12 + hr(107) * .16), lz = ext ? (hr(108) - .5) * RD * .3 : sb * (.5 + hr(108) * 1.1);
        const top = roofY(Math.max(0, Math.abs(lx) - 3), Math.max(0, Math.abs(lz) - 3)) + .55 + hr(109) * .4;   // (clear of the roof within 3 m)
        const put = (x, z, w, h, d, y0) => { dummy.position.set(x, y0, z); dummy.rotation.set(0, yawR, 0); dummy.scale.set(w, h, d); dummy.updateMatrix(); bm.setMatrixAt(bi, dummy.matrix); bm.setColorAt(bi, col.setRGB(cm[0], cm[1], cm[2], THREE.SRGBColorSpace)); wallA[bi] = cm[3]; info.set([2, y0 + h, b.tone, 2], bi * 4); bi++; };
        const cx = ext ? sx * (RL / 2 + (cd - .12) / 2) : lx, C = RP(cx, lz), wx = ext ? cd - .12 : cw, wz = ext ? cw : cd;   // the stack (sizes along the ridge, across it)
        if (ext) { const Pb = RP(lx, lz); put(Pb[0], Pb[1], cd, b.h * .62, cw + .5, 0); put(C[0], C[1], wx, top, wz, 0); }   // the firebox, wider, and the stack
        else put(C[0], C[1], wx, top - b.h + .05, wz, b.h - .05);
        boxesC.push([C[0], top, C[1], wx + .14, .09, wz + .14, yawA, .62, .61, .58]);
        if (hr(110) < .6) for (let k = 0, nf = hr(111) < .5 ? 1 : 2; k < nf; k++) { const o2 = nf > 1 ? (k - .5) * Math.min(.45, (ext ? wz : wx) * .4) : 0, Q2 = ext ? RP(cx, lz + o2) : RP(cx + o2, lz); boxesC.push([Q2[0], top + .09, Q2[1], .24, .28 + hr(112 + k) * .15, .24, yawA, .6, .34, .22]); }
        else boxesC.push([C[0], top + .09, C[1], Math.min(.62, wx), .04, Math.min(.62, wz), yawA, .14, .14, .14], [C[0], top + .13, C[1], Math.min(.5, wx - .1), .22, Math.min(.5, wz - .1), yawA, .08, .08, .08], [C[0], top + .35, C[1], Math.min(.7, wx + .08), .05, Math.min(.7, wz + .08), yawA, .14, .14, .14]);
      }
      { // on the back slope: plumbing vents, a furnace flue with its rain cap, and box vents, a whirlybird or two or a ridge vent near the top
        const onS = (lx, lz) => { const p = RP(lx, lz); return [p[0], roofY(lx, lz), p[1]]; }, many = Math.max(1, Math.round(RL / 13));
        const zl = [-ax[1], ax[0]], tilt = Math.atan2(rh * (1 - ROOF_FY), HZ) * Math.sign((ay[0] * zl[0] + ay[1] * zl[1]) * sb);   // (box vents lie on the slope)
        for (let k = 0, nv = (1 + Math.floor(hr(115) * 2.4)) * many; k < nv; k++) { const p = onS((hr(116 + k) - .5) * RL * .7, sb * HZ * (.32 + hr(121 + k) * .36)); pipes.push([p[0], p[1] - .12, p[2], .09, .46, .16, .16, .16]); }
        if (b.kind === 'house' && hr(124) < .55) { const p = onS((hr(125) - .5) * RL * .45, sb * HZ * (.22 + hr(126) * .22)), fh = .75 + hr(127) * .35; pipes.push([p[0], p[1] - .12, p[2], .15, fh + .12, .6, .6, .58], [p[0], p[1] + fh - .02, p[2], .34, .1, .7, .7, .68]); }
        const vk = hr(128);
        if (vk < .25 && b.kind === 'house') for (let k = 0, n2 = hr(129) < .5 ? 1 : 2; k < n2; k++) { const p = onS((k - (n2 - 1) / 2) * Math.min(3.5, RL * .28) + (hr(130) - .5), sb * HZ * .2); whirly.push([p[0], p[1] - .08, p[2]]); }   // wind turbines
        else if (vk < .78 || !isG) for (let k = 0, n2 = (2 + Math.floor(hr(129) * 3)) * many; k < n2; k++) { const p = onS((k - (n2 - 1) / 2) * Math.min(1.5, RL * .7 / n2), sb * HZ * .17); boxesC.push([p[0], p[1] - .04, p[2], .5, .2, .48, yawA, .2, .2, .21, tilt]); }   // box vents
        else { const p = RP(0, 0); boxesC.push([p[0], b.h + rh - .03, p[1], RL * .72, .09, .34, yawA, rc[0] * .8, rc[1] * .8, rc[2] * .8]); }   // a ridge vent along the top
        if (b.kind === 'house' && hr(6) < .3) { const p = onS((hr(7) < .5 ? 1 : -1) * RL * .32, sb * HZ * .58); dishes.push([p[0], p[1] - .06, p[2], Math.atan2(F.n[1], -F.n[0]) + 2.4, .8]); }   // a satellite dish
      }
      if (b.kind === 'house') {
        // garage door on the driveway side, front door on the other; a chimney on some
        const side = b.tone < .5 ? -1 : 1, o = side * Math.max(0, F.hw - 2.9), go = Math.max(-F.hw + 2.6, Math.min(F.hw - 2.6, o));
        // wider houses: a lower garage wing standing a little forward on the driveway side, with its own roof
        const wing = F.hw > 6.2 && F.hf > 3.5 && hr(9) < .7, wf = wing ? 1.2 : 0;
        if (wing) {
          // Round 67: the wing stood .3 m out past the house's side (and its roof .8 m), so its roof's eave ran along the side wall and
          // stopped in mid-air where the roof ends inside the house, its gutter sticking out past the end. Now the wing's outer side
          // stands 6 cm inside the house's side (no flicker between the two faces) and its roof ends there too, with its usual
          // half-metre overhang on the inner side only, so the side wall runs straight past it. The garage door doesn't move.
          const sd = Math.sign(go) || 1, gw = 6.4, gd = Math.min(7, F.hf * 2 - .5), gx = go - sd * .36, gz = F.hf + wf - gd / 2, gh = 2.9, rx = gx - sd * .25;
          const cxw = b.x + F.n[0] * gz + F.t[0] * gx, czw = b.z + F.n[1] * gz + F.t[1] * gx, yaw = Math.atan2(-F.n[1], F.n[0]);
          dummy.position.set(cxw, 0, czw); dummy.rotation.set(0, yaw, 0); dummy.scale.set(gd, gh, gw); dummy.updateMatrix(); bm.setMatrixAt(bi, dummy.matrix); bm.setColorAt(bi, col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)); wallA[bi] = c[3];
          info.set([2, gh, b.tone, 2], bi * 4); bi++;
          const rcx = b.x + F.n[0] * gz + F.t[0] * rx, rcz = b.z + F.n[1] * gz + F.t[1] * rx;
          wingA.set([rcx, rcz, F.n[0] * (gd + 1) / 2, F.n[1] * (gd + 1) / 2], i * 4);   // (its roof, for the house's windows)
          dummy.position.set(rcx, gh, rcz); dummy.rotation.set(0, yaw + Math.PI / 2, 0); dummy.scale.set(gw + .5, 1.6, gd + 1); dummy.updateMatrix(); rm.setMatrixAt(ri, dummy.matrix); rTrim.set(tcL, ri * 3); rm.setColorAt(ri++, col.setRGB(rc[0], rc[1], rc[2], THREE.SRGBColorSpace));
        }
        if (F.hw > 3.2) {   // the garage door (it rolls up when a car comes or goes: the game moves it), a dark garage behind it
          garages.push({ i: doors.length, bid: b.id, x: b.x + F.n[0] * (F.hf + wf + .04) + F.t[0] * go, z: b.z + F.n[1] * (F.hf + wf + .04) + F.t[1] * go, yaw: Math.atan2(-F.t[1], F.t[0]), w: 4.8, h: 2.25 });
          doors.push([b.x + F.n[0] * (F.hf + wf + .04) + F.t[0] * go, b.z + F.n[1] * (F.hf + wf + .04) + F.t[1] * go, 4.8, 2.25, Math.atan2(-F.t[1], F.t[0]), 0]);
          const gin = [b.x + F.n[0] * (F.hf + wf + .015) + F.t[0] * go, b.z + F.n[1] * (F.hf + wf + .015) + F.t[1] * go]; boxesC.push([gin[0], .02, gin[1], 4.7, 2.2, .02, Math.atan2(-F.t[1], F.t[0]), .06, .055, .05]);
          // beside the garage, now and then: a bass boat on its trailer, a camper, or an old project car under a tarp
          const kx = hr(96), sideP = (n2, t2) => [b.x + F.n[0] * n2 + F.t[0] * t2, b.z + F.n[1] * n2 + F.t[1] * t2], sy = Math.atan2(-F.n[1], F.n[0]), so = side * (F.hw + 1.9);
          if (b.lw > 0 && (b.lw / 2 - F.hw) > 3.2) {
            if (kx < .08) { const bp = sideP(F.hf - 3.5, so); boxesC.push([bp[0], .25, bp[1], 5.5, .12, 1.8, sy, .3, .3, .32], [bp[0], .55, bp[1], 5.2, .65, 2, sy, .85, .86, .88], [bp[0], 1.05, bp[1], 4.4, .3, 1.7, sy, .15, .3, .6]); }
            else if (kx < .13) { const bp = sideP(F.hf - 4.5, so); boxesC.push([bp[0], .35, bp[1], 8, 2.8, 2.4, sy, .92, .9, .84], [bp[0], 1.4, bp[1], 8.02, .35, 2.42, sy, .45, .3, .2]); }
            else if (kx < .16) { const bp = sideP(F.hf - 3, so); boxesC.push([bp[0], .2, bp[1], 4.6, 1.15, 1.85, sy, .2, .32, .55]); }
          }
        }
        const fo = -side * Math.min(F.hw - 1, Math.max(1.5, F.hw * .35));
        doors.push([b.x + F.n[0] * (F.hf + .04) + F.t[0] * fo, b.z + F.n[1] * (F.hf + .04) + F.t[1] * fo, 1.05, 2.15, Math.atan2(-F.t[1], F.t[0]), 1]);
        // a front porch on about half the houses: a slab and a step, a shed roof on white posts, a chair or a swing, a light by the door
        if (hr(93) < .55) { const pw = Math.min(F.hw - 1, 3.2 + hr(94) * 2.5), pd = 2.2, yawP = Math.atan2(-F.t[1], F.t[0]), Q2 = (n2, t2) => [b.x + F.n[0] * n2 + F.t[0] * t2, b.z + F.n[1] * n2 + F.t[1] * t2];
          const pc2 = Q2(F.hf + pd / 2, fo); boxesC.push([pc2[0], 0, pc2[1], pw * 2, .32, pd, yawP, .72, .71, .68]);
          const st = Q2(F.hf + pd + .3, fo); boxesC.push([st[0], 0, st[1], 1.4, .16, .6, yawP, .72, .71, .68]);
          const rf = Q2(F.hf + pd / 2 + .1, fo); boxesC.push([rf[0], 2.75, rf[1], pw * 2 + .4, .14, pd + .5, yawP, rc[0] * .9, rc[1] * .9, rc[2] * .9]);
          for (const t2 of [-pw + .25, pw - .25, ...(pw > 4 ? [0] : [])]) { const pp = Q2(F.hf + pd - .2, fo + t2); boxesC.push([pp[0], .32, pp[1], .18, 2.45, .18, yawP, .95, .95, .93]); }
          if (hr(95) < .5) { const ch = Q2(F.hf + .8, fo + pw * .55); boxesC.push([ch[0], .32, ch[1], .6, .5, .6, yawP, .42, .3, .2], [ch[0], .82, ch[1], .6, .55, .08, yawP, .42, .3, .2]); }
          else { const sw = Q2(F.hf + .6, fo - pw * .45); boxesC.push([sw[0], .75, sw[1], 1.6, .12, .5, yawP, .82, .8, .74], [sw[0], 1.75, sw[1], .03, 1, .03, yawP, .2, .2, .2]); }
        }
        { const lp = [b.x + F.n[0] * (F.hf + .1) + F.t[0] * (fo + .8), b.z + F.n[1] * (F.hf + .1) + F.t[1] * (fo + .8)]; porchLights.push([lp[0], 1.95, lp[1], Math.atan2(F.n[0], F.n[1]), b.id]); }
        // foundation shrubs along the front
        { const a0 = -F.hw + .6, a1 = F.hw - .6, gs0 = go - (wing ? 3.9 : 2.8), gs1 = go + (wing ? 3.9 : 2.8);   // a mulch bed, broken by the garage
          for (const [u0, u1] of F.hw > 3.2 ? [[a0, Math.min(a1, gs0)], [Math.max(a0, gs1), a1]] : [[a0, a1]]) if (u1 - u0 > 1.2) {
            const P = (t, u) => [b.x + F.n[0] * t + F.t[0] * u, b.z + F.n[1] * t + F.t[1] * u];
            mulchBeds.push([P(F.hf, u0), P(F.hf, u1), P(F.hf + 1.7, u1), P(F.hf + 1.7, u0)]);
          } }
        const nsh = 3 + Math.floor(hr(4) * 4);
        for (let k = 0; k < nsh; k++) { const a = -F.hw + 1 + (k + .5) / nsh * (F.hw * 2 - 2); if (Math.abs(a - go) < (wing ? 3.9 : 2.8) && F.hw > 3.2) continue; shrubs.push([b.x + F.n[0] * (F.hf + .9) + F.t[0] * a, b.z + F.n[1] * (F.hf + .9) + F.t[1] * a, .8 + hr(k + 5) * .5]); }
      }
    } else {
      // parapet round a flat roof, the wall colour, with a lighter coping on top; its top band stands proud of the wall as a cornice:
      // deeper and in two steps downtown, a thin metal coping on offices, a tall plain band on stores
      const pc = [c[0] * .92, c[1] * .92, c[2] * .92], pi = [.3 + c[0] * .25, .3 + c[1] * .25, .3 + c[2] * .25], th = .3;
      const ph = b.kind === 'house' ? 0 : b.kind === 'shop' || b.kind === 'big' ? 1 + hr(140) * .5 : b.kind === 'office' ? .7 + hr(140) * .45 : .8 + hr(140) * .4;
      const cc = b.kind === 'office' && !core ? [.66, .67, .68] : [.52, .51, .49];
      if (ph) {
        const cx = core ? .34 + hr(141) * .2 : b.kind === 'office' ? .12 : .18 + hr(141) * .14, cy = Math.min(b.h - .05, b.h + ph - (core ? .85 + hr(142) * .45 : b.kind === 'office' ? .4 : 1.1 + hr(142) * .4));   // (never above the wall's top: no gap under it)
        const ring = d2 => [at(-b.w / 2 - d2, -b.d / 2 - d2), at(b.w / 2 + d2, -b.d / 2 - d2), at(b.w / 2 + d2, b.d / 2 + d2), at(-b.w / 2 - d2, b.d / 2 + d2)];
        const outer = ring(cx), corners = ring(0), inner = ring(-th), step2 = ring(cx * .5);
        for (let k = 0; k < 4; k++) {
          const o0 = outer[k], o1 = outer[(k + 1) % 4], a0 = corners[k], a1 = corners[(k + 1) % 4], i0 = inner[k], i1 = inner[(k + 1) % 4];
          wallQ(par, o0, o1, cy, b.h + ph, pc, 1); wallQ(par, i0, i1, b.h, b.h + ph, pi, -1);
          flatBoth(par, a0, a1, o1, o0, cy, pc);      // underside of the cornice
          par.flat(o0, o1, i1, i0, b.h + ph, cc);
          if (core) { const s0 = step2[k], s1 = step2[(k + 1) % 4]; wallQ(par, s0, s1, cy - .32, cy, pc, 1); flatBoth(par, a0, a1, s1, s0, cy - .32, pc); }   // a second, smaller step under it
        }
      }
      if (core && ph && F.hw > 3) {   // downtown: an old-style false front, the street wall carried up above the roof, stepped up in the middle
        const ex = 1 + hr(80) * 1.8, P = u2 => [b.x + F.n[0] * (F.hf + .02) + F.t[0] * u2, b.z + F.n[1] * (F.hf + .02) + F.t[1] * u2], y0 = b.h + ph - .05, mid = F.hw * (.3 + hr(81) * .25);
        wallQ(par, P(-F.hw - .2), P(F.hw + .2), y0, y0 + ex * .45, pc, 1);
        wallQ(par, P(-mid), P(mid), y0 + ex * .45 - .01, y0 + ex, pc, 1);
        const Pb = (u2, d) => [b.x + F.n[0] * (F.hf - d) + F.t[0] * u2, b.z + F.n[1] * (F.hf - d) + F.t[1] * u2];
        par.flat(Pb(-F.hw - .25, -.12), Pb(F.hw + .25, -.12), Pb(F.hw + .25, .25), Pb(-F.hw - .25, .25), y0 + ex * .45, cc);
        par.flat(Pb(-mid - .1, -.12), Pb(mid + .1, -.12), Pb(mid + .1, .25), Pb(-mid - .1, .25), y0 + ex, cc);
        wallQ(par, Pb(-F.hw - .2, .25), Pb(F.hw + .2, .25), y0, y0 + ex * .45, pi, -1); wallQ(par, Pb(-mid, .25), Pb(mid, .25), y0 + ex * .45, y0 + ex, pi, -1);
      }
      if (b.kind === 'big') {   // out back: a concrete dock pad, dock doors, a trailer or two backed up, dumpsters
        const back = u2 => [b.x - F.n[0] * F.hf + F.t[0] * u2, b.z - F.n[1] * F.hf + F.t[1] * u2], yawB = Math.atan2(-F.t[1], F.t[0]);
        const free = (x, z, r) => { const h = opt.net && opt.net.nearestEdge(x, z, 30); if (h && h.d < halfW(h.e) + WALK_W + r) return false; return !B.some(o => o !== b && Math.abs(x - o.x) < o.w / 2 + o.d / 2 + r && Math.abs(z - o.z) < o.w / 2 + o.d / 2 + r && Math.hypot(x - o.x, z - o.z) < Math.hypot(o.w, o.d) / 2 + r); };
        const pc2 = back(0), pad = [pc2[0] - F.n[0] * 7, pc2[1] - F.n[1] * 7];
        if (F.hw > 10 && free(pad[0], pad[1], 8)) {
          boxesC.push([pad[0], 0, pad[1], 14, .06, F.hw * 1.6, yawB + Math.PI / 2, .62, .61, .58]);
          for (const u2 of [-7, 0, 7]) { const p = back(u2); doors.push([p[0] - F.n[0] * .04, p[1] - F.n[1] * .04, 3, 3.2, Math.atan2(F.t[1], -F.t[0]), 0]); }
          for (const u2 of hr(82) < .6 ? [-7, 7] : [0]) { const p = back(u2), tc = [p[0] - F.n[0] * 6.6, p[1] - F.n[1] * 6.6], cab = [p[0] - F.n[0] * 13.8, p[1] - F.n[1] * 13.8], yawT = Math.atan2(F.n[1], -F.n[0]);
            boxesC.push([tc[0], 1.05, tc[1], 12.2, 2.9, 2.6, yawT, .93, .93, .91], [tc[0], .3, tc[1], 11, .75, 2.2, yawT, .12, .12, .13]);
            if (hr(83 + u2) < .7) boxesC.push([cab[0], .5, cab[1], 2.6, 2.6, 2.5, yawT, ...[[.65, .1, .08], [.1, .2, .45], [.85, .85, .83], [.15, .15, .16]][Math.floor(hr(84 + u2) * 4)]], [cab[0], .2, cab[1], 3.2, .5, 2.2, yawT, .1, .1, .1]); }
          for (const u2 of [F.hw - 3, F.hw - 5.6]) { const p = back(u2); boxesC.push([p[0] - F.n[0] * 1.4, 0, p[1] - F.n[1] * 1.4, 1.9, 1.35, 1.5, yawB, .12, .32, .2]); }
        }
      }
      if (b.h > 4.5) {   // air-conditioning units, vents; skylights on big stores
        const area = b.w * b.d, n = Math.max(1, Math.min(12, Math.round(area / (b.kind === 'big' ? 700 : 260)))); let s = (b.tone * 1000 + b.id) % 233280 || 1;
        const r = () => (s = (s * 9301 + 49297) % 233280) / 233280;
        for (let k = 0; k < n; k++) { const w = 1.6 + r() * 1.6, d = 1.3 + r() * 1.1, ox = (r() - .5) * (b.w - w - 4), oz = (r() - .5) * (b.d - d - 4), p = at(ox, oz); bits.push([p[0], b.h, p[1], w, 1 + r() * .7, d, ry, .55 + r() * .25]);
          // its ductwork: a run of sheet-metal duct from the unit back across the roof into the building
          const dl = 2 + hr(20 + k) * 4, alongW = hr(30 + k) < .5, dx = alongW ? (ox > 0 ? -1 : 1) : 0, dz = alongW ? 0 : (oz > 0 ? -1 : 1);
          const q = at(ox + dx * (w / 2 + dl / 2), oz + dz * (d / 2 + dl / 2)); bits.push([q[0], b.h, q[1], alongW ? dl : .55, .5, alongW ? .55 : dl, ry, .72]); }
        // vent stacks and exhaust fans, and a satellite dish or two
        for (let k = 0; k < 2 + Math.floor(hr(40) * 4); k++) { const p = at((hr(41 + k) - .5) * (b.w - 3), (hr(51 + k) - .5) * (b.d - 3)); bits.push([p[0], b.h, p[1], .3, .6 + hr(61 + k) * .6, .3, ry, .45]); }
        if (hr(70) < .55) { const p = at((hr(71) - .5) * (b.w - 3), (hr(72) - .5) * (b.d - 3)); dishes.push([p[0], b.h, p[1], hr(73) * 6.28, 1 + hr(74) * .5]); }
        if (b.kind === 'big') for (let x = -b.w / 2 + 8; x < b.w / 2 - 6; x += 12) for (let z = -b.d / 2 + 8; z < b.d / 2 - 6; z += 14) { const p = at(x, z); bits.push([p[0], b.h, p[1], 2.4, .25, 2.4, ry, -1]); }
      }
      if (ph) {   // more on the roof: a stair bulkhead on taller buildings or a roof hatch, scuppers and downspouts down the back wall, a restaurant's kitchen fans
        const P = (n2, t2) => [b.x + F.n[0] * n2 + F.t[0] * t2, b.z + F.n[1] * n2 + F.t[1] * t2], yawT = Math.atan2(-F.t[1], F.t[0]);
        if (b.h > 9 && b.kind !== 'big' && F.hw > 5 && F.hf > 5) {   // the stair to the roof: a small box with a door
          const bt = (hr(143) < .5 ? -1 : 1) * (F.hw - 3.2), bn = -F.hf + 2.6, bp = P(bn, bt);
          dummy.position.set(bp[0], b.h, bp[1]); dummy.rotation.set(0, ry, 0); dummy.scale.set(3.4, 2.9, 3.4); dummy.updateMatrix(); bm.setMatrixAt(bi, dummy.matrix); bm.setColorAt(bi, col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)); wallA[bi] = c[3]; info.set([1, b.h + 2.9, b.tone, 2], bi * 4); bi++;
          boxesC.push([bp[0], b.h + 2.9, bp[1], 3.6, .1, 3.6, ry, .5, .5, .5]);
          const dp = P(bn + 1.72, bt); boxesC.push([dp[0], b.h, dp[1], 1, 2.1, .05, yawT, .34, .35, .37]);
        } else if (b.kind !== 'big' && F.hw > 3 && F.hf > 3) { const hp2 = P(-F.hf + 2, (hr(144) - .5) * F.hw); boxesC.push([hp2[0], b.h, hp2[1], .95, .32, .95, yawT, .52, .53, .52]); }
        if (!core) for (const sd of [-1, 1]) {   // a scupper through the parapet, its collector box, the downspout
          const t2 = sd * (F.hw - 1.2), cpt = P(-F.hf - .14, t2), dpt = P(-F.hf - .08, t2), dcol = [.42, .4, .37];
          boxesC.push([cpt[0], b.h - .55, cpt[1], .4, .45, .28, yawT, ...dcol], [dpt[0], .05, dpt[1], .13, b.h - .55, .13, yawT, ...dcol]);
        }
        if (b.biz && (b.biz.t === 'diner' || b.biz.t === 'cafe')) for (let k = 0, nk = 1 + (hr(145) < .5 ? 1 : 0); k < nk; k++) { const fp = P(-F.hf * .3 + k * 2.2, (hr(146 + k) - .5) * F.hw); whirly.push([fp[0], b.h - .05, fp[1], 2.1, 1.4]); }   // kitchen exhaust fans
        if (b.kind === 'shop' && !core && F.hw > 9) for (let k = 0, nT = F.hw > 16 ? 2 : 1; k < nT; k++) {   // a raised tower over a bay of the strip centre, capped with a little hip roof
          const tt = nT > 1 ? (k - .5) * F.hw * .95 : (hr(147) - .5) * F.hw * .6, tw = 6.2, td = 3.6, y0 = 3.45, y1 = b.h + ph + 1.5 + hr(148) * .9, tp = P(F.hf + .45 - td / 2, tt);
          dummy.position.set(tp[0], y0, tp[1]); dummy.rotation.set(0, Math.atan2(-F.t[1], F.t[0]), 0); dummy.scale.set(tw, y1 - y0, td); dummy.updateMatrix(); bm.setMatrixAt(bi, dummy.matrix); bm.setColorAt(bi, col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace)); wallA[bi] = c[3]; info.set([3, y1, b.tone, 2], bi * 4); bi++;
          const trc = [[.6, .33, .22], [.22, .32, .27], [.36, .36, .38]][Math.floor(hr(149) * 3)], ttc = [.88, .87, .84];
          dummy.position.set(tp[0], y1, tp[1]); dummy.scale.set(tw + 1, 1.7, td + 1); dummy.updateMatrix(); rm.setMatrixAt(ri, dummy.matrix); col.setRGB(ttc[0], ttc[1], ttc[2], THREE.SRGBColorSpace); rTrim.set([col.r, col.g, col.b], ri * 3); rm.setColorAt(ri++, col.setRGB(trc[0], trc[1], trc[2], THREE.SRGBColorSpace));
        }
      }
      // shopfront canopy along the street side of stores and town-centre buildings
      if ((b.kind === 'shop' || b.kind === 'big' || core) && F.hw > 4 && !(b.biz && b.biz.t === 'church')) {
        const dep = b.kind === 'big' ? 3.5 : 2.4, len = b.kind === 'big' ? Math.min(24, F.hw) : F.hw * 2 - 1.5, y = b.kind === 'big' ? 4.4 : 3.25;
        const a = AWN[Math.floor(b.tone * 53) % AWN.length];
        awn.push([b.x + F.n[0] * (F.hf + dep / 2), b.z + F.n[1] * (F.hf + dep / 2), len, dep, y, Math.atan2(-F.t[1], F.t[0]), a]);
        if (b.kind === 'big' && b.h > 7) { const SC = [[.7, .08, .06], [.06, .2, .5], [.85, .45, .05], [.1, .35, .2]][Math.floor(b.tone * 31) % 4]; signs.push([b.x + F.n[0] * (F.hf + .2), b.z + F.n[1] * (F.hf + .2), Math.min(16, F.hw), 2.2, b.h - 2.2, Math.atan2(-F.t[1], F.t[0]), SC]); }
      }
    }
  });
  bm.count = bi; rm.count = ri; gm.count = gi; if (gi) g.add(gm);
  if (bm.instanceColor) bm.instanceColor.needsUpdate = true; if (rm.instanceColor) rm.instanceColor.needsUpdate = true;
  g.add(bm); if (ri) g.add(rm);
  if (par.p.length) { const m = new THREE.Mesh(par.build(), M.parapet || (M.parapet = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .9 }))); m.castShadow = m.receiveShadow = true; g.add(m); }
  if (dishes.length) {   // satellite dishes: a grey dish on an arm, tilted up at the sky
    const dg = M.dishGeo || (M.dishGeo = mergeGeometries([paint(new THREE.SphereGeometry(.42, 12, 6, 0, Math.PI * 2, 0, .9).scale(1, .45, 1).rotateZ(-1.1).translate(0, .62, 0), [.86, .86, .84]), paint(new THREE.CylinderGeometry(.03, .03, .6, 5).translate(0, .3, 0), [.4, .4, .42]), paint(new THREE.CylinderGeometry(.02, .02, .5, 4).rotateZ(-.6).translate(.18, .78, 0), [.4, .4, .42])]));
    const dm = new THREE.InstancedMesh(dg, M.signal || (M.signal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .3 })), dishes.length);
    dishes.forEach((q, i) => { dummy.position.set(q[0], q[1], q[2]); dummy.rotation.set(0, q[3], 0); dummy.scale.setScalar(q[4]); dummy.updateMatrix(); dm.setMatrixAt(i, dummy.matrix); }); dummy.scale.set(1, 1, 1);
    dm.castShadow = Q.shadows > 1; g.add(dm);
  }
  if (bits.length) {
    const im = new THREE.InstancedMesh(box, M.bits || (M.bits = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .6, metalness: .3 })), bits.length);
    bits.forEach((q, i) => { dummy.position.set(q[0], q[1], q[2]); dummy.rotation.set(0, q[6] || 0, 0); dummy.scale.set(q[3], q[4], q[5]); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); im.setColorAt(i, q[7] < 0 ? col.setRGB(.55, .68, .75) : col.setRGB(q[7], q[7], q[7] * .97)); });
    im.castShadow = true; im.receiveShadow = true; g.add(im);
  }
  if (awn.length) {
    const am = new THREE.InstancedMesh(new THREE.BoxGeometry(1, .35, 1), M.awning || (M.awning = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .7 })), awn.length);
    awn.forEach((q, i) => { dummy.position.set(q[0], q[4], q[1]); dummy.rotation.set(0, q[5], 0); dummy.scale.set(q[2], 1, q[3]); dummy.updateMatrix(); am.setMatrixAt(i, dummy.matrix); am.setColorAt(i, col.setRGB(q[6][0], q[6][1], q[6][2], THREE.SRGBColorSpace)); });
    am.castShadow = true; am.receiveShadow = true; g.add(am);
  }
  if (signs.length) {
    const sm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, .3), M.storeSign || (M.storeSign = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .5, emissive: 0x000000 })), signs.length);
    signs.forEach((q, i) => { dummy.position.set(q[0], q[4], q[1]); dummy.rotation.set(0, q[5], 0); dummy.scale.set(q[2], q[3], 1); dummy.updateMatrix(); sm.setMatrixAt(i, dummy.matrix); sm.setColorAt(i, col.setRGB(q[6][0], q[6][1], q[6][2], THREE.SRGBColorSpace)); });
    sm.castShadow = true; g.add(sm);
  }
  if (doors.length) {
    const dm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, .08).translate(0, .5, 0), M.door || (M.door = doorMaterial()), doors.length);
    g.userData.garages = garages; g.userData.doorMesh = dm;
    doors.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, q[4], 0); dummy.scale.set(q[2], q[3], 1); dummy.updateMatrix(); dm.setMatrixAt(i, dummy.matrix); dm.setColorAt(i, q[5] ? col.setRGB(.25 + (i % 3) * .1, .16, .1, THREE.SRGBColorSpace) : col.setRGB(.93, .92, .88, THREE.SRGBColorSpace)); });
    dm.receiveShadow = true; g.add(dm);
  }
  // on the pitched roofs: round pipes (plumbing vents, flues and their rain caps) and whirlybird turbines, baked into one mesh (one draw for them all)
  if (!M.bits) M.bits = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .6, metalness: .3 });
  if (pipes.length || whirly.length) {
    const kit = new Geo(true), pg = M.pipeGeo || (M.pipeGeo = new THREE.CylinderGeometry(.5, .5, 1, 8).translate(0, .5, 0));
    const wg = M.whirlyGeo || (M.whirlyGeo = mergeGeometries([new THREE.CylinderGeometry(.13, .15, .2, 10).translate(0, .1, 0), new THREE.SphereGeometry(.2, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, .95, 1).translate(0, .2, 0), new THREE.CylinderGeometry(.2, .2, .12, 12, 1, true).translate(0, .26, 0)]));
    for (const q of pipes) { col.setRGB(q[5], q[6], q[7], THREE.SRGBColorSpace); bake(kit, pg, q[0], q[1], q[2], q[3], q[4], q[3], [col.r, col.g, col.b]); }
    col.setRGB(.74, .75, .76, THREE.SRGBColorSpace); for (const q of whirly) bake(kit, wg, q[0], q[1], q[2], q[3] || 1, q[4] || 1, q[3] || 1, [col.r, col.g, col.b]);   // (scaled up: a kitchen's exhaust fan)
    const km = new THREE.Mesh(kit.build(), M.kit || (M.kit = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, metalness: .35 })));
    km.castShadow = Q.shadows > 1; km.receiveShadow = true; g.add(km);
  }
  // lots: parking, parks, yards
  const fuel = [], bollards = [];
  const canopyLit = [], priceSigns = [], corrals = [], carts = [];
  const bizOfLot = l => { const b = B.find(x => x.id === l.bid); return b && b.biz && b.biz.t; }, bigLot = l => { const b = B.find(x => x.id === l.bid); return b && b.kind === 'big'; };
  const lotG = new Geo(), lines = new Geo(), parks = new Geo(), shore = new Geo(), pond = new Geo(), parked = [], lotLights = [], drive = new Geo(), stains = [], apron = new Geo(), joints = new Geo(), blue = new Geo(), islands = new Geo(), curbs = [], wheelStops = [], accSigns = [], stopSigns = [];
  const islandTrees = opt.more || (opt.more = []);
  // rectangles a back-yard fence must not cross: parking lots and buildings other than houses
  const solids = [...city.lots.filter(l => l.k === 'parking').map(l => [l.x, l.z, l.w / 2 + .3, l.d / 2 + .3, l.rot || 0]), ...B.filter(b => b.kind !== 'house').map(b => [b.x, b.z, b.w / 2 + .3, b.d / 2 + .3, b.rot || 0])];
  const inRect = ([x, z, hw, hd, r], px, pz) => { if (Math.abs(px - x) > hw + hd || Math.abs(pz - z) > hw + hd) return false; const c = Math.cos(r), s = Math.sin(r), dx = px - x, dz = pz - z; return Math.abs(dx * c + dz * s) < hw && Math.abs(-dx * s + dz * c) < hd; };
  for (const l of city.lots) {
    const x0 = l.x - l.w / 2, x1 = l.x + l.w / 2, z0 = l.z - l.d / 2, z1 = l.z + l.d / 2;
    if (l.k === 'parking') {
      // laid out in the lot's own frame (a lot in front of a building turns with it), then put in place
      const lr = l.rot || 0, W = FR(l).W, lay = LAYOUT(l), dyn = !!l.bid;   // (a business's lot: its cars come and go, drawn by the game)
      lotG.flat(W(x0, z0), W(x1, z0), W(x1, z1), W(x0, z1), .05);
      const pz0 = pumpZone(l); for (let x = x0 + 14; x < x1 - 8; x += 30) for (let z = z0 + 11.6; z < z1 - 6; z += 23.2) if (!pz0 || z < pz0[0] - 1) lotLights.push(W(x, z));   // (none through a gas station's canopy)
      if (dyn && l.w > 16) lotLights.push(W(x0 + 2, z0 + 1.5));
      let s = Math.floor(l.seed * 1e6) || 1; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
      const quad = (G, a, b2, c, d2, y) => G.flat(W(a[0], a[1]), W(b2[0], b2[1]), W(c[0], c[1]), W(d2[0], d2[1]), y);
      if (dyn) {   // the walkway along the shopfront: raised concrete with a curb on the parking side
        quad(apron, [x0, z0], [x1, z0], [x1, z0 + 2.6], [x0, z0 + 2.6], .15);
        curbs.push([W(x0, z0 + 2.62), W(x1, z0 + 2.62)]);
      }
      lay.rows.forEach((row, ri) => {
        const { z, flip } = row, head = flip ? z + 5 : z;   // the end of the stall the car noses into
        row.stalls.forEach((st, j) => {
          const xl = st.x - 1.3, nx = row.stalls[j + 1];
          quad(lines, [xl, z], [xl + .1, z], [xl + .1, z + 5], [xl, z + 5], .065);
          if (nx && nx.x - st.x > 6) quad(lines, [st.x + 1.2, z], [st.x + 1.3, z], [st.x + 1.3, z + 5], [st.x + 1.2, z + 5], .065);   // (the end of the stalls beside a drive-through lane)
          wheelStops.push([...W(st.x, head + (flip ? -.55 : .55)), -lr]);
          if (r() < .7) { const sp = W(st.x + (r() - .5) * .8, head + (flip ? -1.2 : 1.2) + (r() - .5) * .8); stains.push([sp[0], sp[1], .9 + r() * 1.1, r() * 6.3, .35 + r() * .45]); }   // drips where engines sit
          if (!dyn && r() < l.fill) { const p = W(st.x, st.z); parked.push([p[0], p[1], (flip ? -1 : 1) * Math.PI / 2 + (r() - .5) * .06 - lr, r()]); }
        });
        if (row.stalls.length) { const xr = row.stalls[row.stalls.length - 1].x + 1.3; quad(lines, [xr - .1, z], [xr, z], [xr, z + 5], [xr - .1, z + 5], .065); }
        // the accessible stall nearest the door: blue, with its sign
        if (row.access) {
          const ax = row.access.x, bx = row.access.ax; quad(blue, [ax - 1.2, z + .1], [ax + 1.2, z + .1], [ax + 1.2, z + 4.9], [ax - 1.2, z + 4.9], .062);
          const sp = W(ax, flip ? z + 5.4 : z - .35); accSigns.push([sp[0], sp[1], -lr]);
          // the access aisle beside it: white diagonal stripes, a line down each side
          for (const xx of [bx - 1.25, bx + 1.25]) quad(lines, [xx - .06, z], [xx + .06, z], [xx + .06, z + 5], [xx - .06, z + 5], .066);
          for (let zz = z + .5; zz < z + 4.6; zz += .9) { const p0 = [bx - 1.2, zz], p1 = [bx + 1.2, zz + .9]; const L2 = Math.hypot(2.4, .9), nx = -.9 / L2 * .07, nz = 2.4 / L2 * .07; quad(lines, [p0[0] - nx, p0[1] - nz], [p0[0] + nx, p0[1] + nz], [p1[0] + nx, Math.min(z + 5, p1[1] + nz)], [p1[0] - nx, Math.min(z + 5, p1[1] - nz)], .066); }
        }
        // planted islands at the ends of the rows, with a tree
        if (row.island) for (const xe of [row.ends[0] + 1.3, row.ends[1] - 1.3]) {
          quad(islands, [xe - 1.2, z + .2], [xe + 1.2, z + .2], [xe + 1.2, z + 4.8], [xe - 1.2, z + 4.8], .14);
          for (const [p0, p1] of [[[xe - 1.25, z + .15], [xe + 1.25, z + .15]], [[xe + 1.25, z + .15], [xe + 1.25, z + 4.85]], [[xe + 1.25, z + 4.85], [xe - 1.25, z + 4.85]], [[xe - 1.25, z + 4.85], [xe - 1.25, z + .15]]]) curbs.push([W(p0[0], p0[1]), W(p1[0], p1[1])]);
          const tp = W(xe, z + 2.5); if (islandTrees) islandTrees.push([+tp[0].toFixed(2), +tp[1].toFixed(2), .5 + r() * .15, r() * .69]);
        }
      });
      // a gas station's forecourt: pump islands under a canopy on columns, yellow posts guarding the island ends
      const pz = pumpZone(l);
      if (pz) {
        const cw = Math.min(30, l.w - 6), cx = l.x, zc = (pz[0] + pz[1]) / 2, cd = Math.min(13, pz[1] - pz[0] - .4), yaw = -lr;
        const box = (w, h, d, x, y, z, rgb) => { const p = W(x, z), g2 = paint(new THREE.BoxGeometry(w, h, d), rgb); g2.rotateY(yaw); g2.translate(p[0], y, p[1]); fuel.push(g2); };
        const n = Math.max(1, Math.floor(cw / 8.5)), band = FUEL_BAND[Math.floor((l.seed || 0) * 97) % FUEL_BAND.length];
        box(cw, .5, cd, cx, 5.55, zc, [.93, .93, .91]);                          // the canopy roof
        for (const sd of [-1, 1]) box(cw + .1, .75, .08, cx, 5.45, zc + sd * cd / 2, band);   // its coloured fascia front and back
        for (const sd of [-1, 1]) box(.08, .75, cd + .1, cx + sd * cw / 2, 5.45, zc, band);
        box(cw - .4, .02, cd - .4, cx, 5.09, zc, [.98, .98, .95]);                // the lit underside
        for (let k = 0; k < n; k++) {
          const ix = cx + (k - (n - 1) / 2) * (cw / n);
          box(1.3, .18, 5.6, ix, .14, zc, [.72, .71, .68]);                        // the raised island
          box(.45, 5, .45, ix, 2.6, zc, [.9, .9, .88]);                            // a column through it
          for (const dz of [-1.7, 1.7]) { box(.75, 1.75, .55, ix, 1.1, zc + dz, [.95, .95, .93]); box(.77, .32, .57, ix, 1.85, zc + dz, band); box(.5, .5, .04, ix + .4, 1.25, zc + dz, [.08, .09, .1]); }   // two pumps: body, coloured top, screen
          for (const dz of [-2.95, 2.95]) { const p = W(ix, zc + dz); bollards.push([p[0], p[1]]); }
          // now and then a car at the pump
          for (const sd of [-1, 1]) if (r() < .35) { const p = W(ix + sd * 2.2, zc + (r() - .5) * 1.5); parked.push([p[0], p[1], Math.PI / 2 - lr + (r() < .5 ? 0 : Math.PI), r()]); }
        }
      }
      if (pz) {   // the canopy lights at night, a price sign out by the road, an ice chest and an air pump by the shop
        const cw = Math.min(30, l.w - 6), zc = (pz[0] + pz[1]) / 2, cd = Math.min(13, pz[1] - pz[0] - .4), a = W(l.x - cw / 2 + .2, zc - cd / 2 + .2), b2 = W(l.x + cw / 2 - .2, zc - cd / 2 + .2), c2 = W(l.x + cw / 2 - .2, zc + cd / 2 - .2), d2 = W(l.x - cw / 2 + .2, zc + cd / 2 - .2);
        canopyLit.push([a, b2, c2, d2]);
        const ps = W(x1 - 2.2, z1 - 1.6); priceSigns.push([ps[0], ps[1], -lr]);
        const ice = W(x0 + 2.2, z0 + 1.3); boxesC.push([ice[0], .15, ice[1], 1.4, 1.9, .8, -lr, .92, .93, .94]); boxesC.push([ice[0], 1.25, ice[1], 1.1, .35, .82, -lr, .1, .35, .75]);
        const ap = W(x0 + 1.2, z1 - 3.2); boxesC.push([ap[0], 0, ap[1], .5, 1.3, .4, -lr, .75, .1, .08]); boxesC.push([ap[0], 1.3, ap[1], .2, .2, .2, -lr, .15, .15, .15]);
      }
      // shopping carts: in the lots of the groceries, markets and big stores, some in a cart corral, a few left out in the stalls
      if (dyn && l.bid) { const bz = bizOfLot(l); if (bz && ['grocery', 'market', 'hardware'].includes(bz) || bigLot(l)) {
        const hh = k => { let v = Math.imul((Math.floor(l.x * 10) | 0) ^ Math.imul(k + 1, 2654435761), 1274126177) ^ (Math.floor(l.z * 10) | 0); v = Math.imul(v ^ (v >>> 15), 2246822519); return ((v ^ (v >>> 13)) >>> 0) / 4294967296; };
        lay.rows.forEach((row, ri) => { if (!ri || row.stalls.length < 6) return; const st = row.stalls[Math.floor(row.stalls.length / 2)], cz = row.z + 2.5;
          const p = W(st.x, cz); corrals.push([p[0], p[1], -lr]); for (let k = 0; k < 4; k++) { const q = W(st.x - 1 + (k % 2) * .1, cz - 1.6 + k * .55); carts.push([q[0], q[1], -lr + Math.PI / 2]); } });
        for (let k = 0; k < 6; k++) { if (hh(k) > .55) continue; const row = lay.rows[Math.floor(hh(k + 10) * lay.rows.length)]; if (!row || !row.stalls.length) continue; const st = row.stalls[Math.floor(hh(k + 20) * row.stalls.length)];
          const q = W(st.x + (hh(k + 30) - .5) * 2, row.z + 1 + hh(k + 40) * 3); carts.push([q[0], q[1], hh(k + 50) * 6.3]); }
      } }
      // driveways: from the side of the lot facing the nearest street, across the sidewalk (concrete) and down a curb cut onto the road
      const ents = opt.net ? ENTRIES(l, opt.net) : [];
      for (const en of ents) {
        // a real entrance: the lot's asphalt flares out to the sidewalk between rounded curb ends, a concrete apron crosses
        // the sidewalk (joints scored across it), and a sloped lip takes it down into the gutter where the curb is cut
        const { P, n, t, L } = en, at = (s2, o) => [P[0] + n[0] * s2 + t[0] * o, P[1] + n[1] * s2 + t[1] * o];
        const sw = Math.max(.4, L - WALK_W), w = 3.3, mouth = w + 1.6;
        const strip = (G, s0, s1, w0, w1, y0, y1, segs = 1) => {
          for (let k = 0; k < segs; k++) {
            const a0 = s0 + (s1 - s0) * k / segs, a1 = s0 + (s1 - s0) * (k + 1) / segs, f0 = k / segs, f1 = (k + 1) / segs;
            const wa = w0 + (w1 - w0) * f0, wb = w0 + (w1 - w0) * f1, ya = y0 + (y1 - y0) * f0, yb = y0 + (y1 - y0) * f1;
            const p = at(a0, -wa), q = at(a0, wa), r2 = at(a1, wb), m = at(a1, -wb);
            const i = G.v(p[0], ya, p[1]), j = G.v(q[0], ya, q[1]), kk = G.v(r2[0], yb, r2[1]), mm = G.v(m[0], yb, m[1]); G.up(i, j, kk); G.up(i, kk, mm);
          }
        };
        // the mouth: asphalt, wide where it leaves the lot (rounded), narrowing to the driveway, rising to sidewalk height at the end
        const ease = k => { const f = k / 6; return mouth + (w - mouth) * (1 - Math.pow(1 - f, 2)); };
        for (let k = 0; k < 6; k++) { const s0 = sw * k / 6, s1 = sw * (k + 1) / 6, y0 = k < 4 ? .052 : .052 + (k - 4) / 2 * .12, y1 = k + 1 < 4 ? .052 : .052 + (k - 3) / 2 * .12; strip(lotG, s0, s1, ease(k), ease(k + 1), y0, y1); }
        // the apron across the sidewalk, and its lip down into the road (wider at the gutter)
        strip(apron, sw, sw + .5, w, w, .177, .177);
        strip(apron, sw + .5, L - .15, w, w + 1.4, .177, .177);          // the wings widen across the sidewalk to the curb
        strip(apron, L - .15, L + .6, w + 1.4, w + 1.4, .177, .034, 2);  // the cut curb: a short slope into the gutter
        // scored joints: along both sides, across at each end and down the middle of the apron
        const jl = (s0, s1, o0, o1, wd = .06) => { const dx = n[0] * (s1 - s0) + t[0] * (o1 - o0), dz = n[1] * (s1 - s0) + t[1] * (o1 - o0), Lj = Math.hypot(dx, dz) || 1, px = -dz / Lj * wd, pz = dx / Lj * wd, A = at(s0, o0), B2 = at(s1, o1); joints.flat([A[0] - px, A[1] - pz], [A[0] + px, A[1] + pz], [B2[0] + px, B2[1] + pz], [B2[0] - px, B2[1] - pz], .182); };
        jl(sw, sw, -w, w, .03); jl(sw + .5, sw + .5, -w, w, .02); jl(L - .15, L - .15, -w - 1.4, w + 1.4, .025); jl(sw + .5, L - .15, 0, 0, .02); jl(sw + .5, L - .15, -w * .5 - .7, -w * .5 - .7, .018); jl(sw + .5, L - .15, w * .5 + .7, w * .5 + .7, .018);
        // rounded curb ends turning into the mouth from the lot's front curb
        for (const sd of [-1, 1]) {
          const S0 = [0, sd * (mouth + 1.4)], C0 = [0, sd * mouth], S1 = [Math.min(sw, 1.6), sd * ease(Math.min(6, 6 * Math.min(sw, 1.6) / sw))];
          let prev = at(S0[0], S0[1]);
          for (let k = 1; k <= 5; k++) { const f = k / 5, u = 1 - f, s2 = u * u * S0[0] + 2 * u * f * C0[0] + f * f * S1[0], o = u * u * S0[1] + 2 * u * f * C0[1] + f * f * S1[1], p = at(s2, o); curbs.push([prev, p]); prev = p; }
        }
        // a stop bar across the mouth, and a stop sign on the right going out
        const sb = Math.max(.15, sw - .55), wb = ease(6 * sb / sw) - .3;
        lines.flat(at(sb - .22, -.1), at(sb - .22, wb), at(sb + .22, wb), at(sb + .22, -.1), .068);   // (the way out is the right-hand half)
        const ss = at(Math.max(.1, sw - .7), mouth + .9); stopSigns.push([ss[0], ss[1], Math.atan2(n[1], -n[0])]);
      }
      // a curb all round, open at the driveways; a planted strip with shrubs between the lot and the street
      const corners = [W(x0, z0), W(x1, z0), W(x1, z1), W(x0, z1)];
      for (let k = 0; k < 4; k++) {
        const A = corners[k], B = corners[(k + 1) % 4], len = Math.hypot(B[0] - A[0], B[1] - A[1]); if (len < .5) continue;
        const ux = (B[0] - A[0]) / len, uz = (B[1] - A[1]) / len; let cuts = [];
        for (const en of ents) { const pr = (en.P[0] - A[0]) * ux + (en.P[1] - A[1]) * uz, off = Math.abs((en.P[0] - A[0]) * -uz + (en.P[1] - A[1]) * ux); if (off < 1 && pr > -7 && pr < len + 7) cuts.push([pr - 6.3, pr + 6.3]); }   // (the rounded curb ends take it from there)
        cuts.sort((p, q) => p[0] - q[0]); let s0 = 0;
        const seg = (a2, b2) => { if (b2 - a2 > .3) curbs.push([[A[0] + ux * a2, A[1] + uz * a2], [A[0] + ux * b2, A[1] + uz * b2]]); };
        for (const [c0, c1] of cuts) { seg(s0, Math.max(s0, c0)); s0 = Math.max(s0, c1); } seg(s0, len);
        if (cuts.length) for (let s3 = 2; s3 < len - 1.5; s3 += 2.7) { if (cuts.some(([c0, c1]) => s3 > c0 - .6 && s3 < c1 + .6)) continue; const nx = uz, nz = -ux; shrubs.push([A[0] + ux * s3 + nx * .55, A[1] + uz * s3 + nz * .55, .45 + r() * .2]); }
      }
    } else {
      parks.flat([x0, z0], [x1, z0], [x1, z1], [x0, z1], .035);
      // a retention pond in some of the bigger parks
      const hh = Math.abs(Math.sin(l.x * 12.9898 + l.z * 78.233) * 43758.5453) % 1;
      if (l.w > 38 && l.d > 38 && hh < .6) {
        const rx = l.w * (.22 + hh * .2), rz = l.d * (.2 + hh * .25), sh = [], wt = [];
        for (let k = 0; k < 28; k++) { const a = k / 28 * Math.PI * 2, wob = 1 + .08 * Math.sin(a * 3 + hh * 20); sh.push([l.x + Math.cos(a) * (rx + 2.2) * wob, l.z + Math.sin(a) * (rz + 2.2) * wob]); wt.push([l.x + Math.cos(a) * rx * wob, l.z + Math.sin(a) * rz * wob]); }
        shore.fan([l.x, l.z], sh, .045); pond.fan([l.x, l.z], wt, .06);
      }
    }
  }
  if (shore.p.length) { const m = new THREE.Mesh(shore.build(), M.shore || (M.shore = patchy(new THREE.MeshStandardMaterial({ map: T.lawn, color: 0x8c8a62, roughness: 1 }), .4, 4))); m.receiveShadow = true; g.add(m); }
  if (pond.p.length) { const m = new THREE.Mesh(pond.build(), M.pond || (M.pond = new THREE.MeshStandardMaterial({ color: 0x2f4f4a, roughness: .04, metalness: .1 }))); m.receiveShadow = true; g.add(m); }
  if (lotG.p.length) { const m = new THREE.Mesh(lotG.build(), M.lot); m.receiveShadow = true; g.add(m); }
  // the stall paint: scuffed and worn where cars run over it
  if (lines.p.length) g.add(new THREE.Mesh(lines.build(), M.lotMark || (M.lotMark = patchy(new THREE.MeshStandardMaterial({ color: 0xe6e5df, roughness: .7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), .35, 2.5,
    '{ float n = pn1(vPw * 4.3) * .6 + pn1(vPw * 15.) * .4; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.3, .3, .31), smoothstep(.6, .66, n) * .85); diffuseColor.rgb *= .88 + .12 * pn1(vPw * .7); }'))));
  if (canopyLit.length) {   // a gas station canopy's lights: glow at night (the game sets the colour by the hour)
    const G2 = new Geo(); for (const [a, b2, c2, d2] of canopyLit) G2.flat(a, b2, c2, d2, 5.075);
    const m = new THREE.Mesh(G2.build(), M.canopyGlow || (M.canopyGlow = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, side: THREE.DoubleSide }))); g.add(m);
    g.userData.canopyPools = canopyLit.map(([a, , c2]) => [(a[0] + c2[0]) / 2, (a[1] + c2[1]) / 2]);
  }
  if (priceSigns.length && typeof document !== 'undefined') {   // the price sign: a tall pylon with a lit panel of prices (no brand)
    const pole = new THREE.InstancedMesh(M.priceGeo || (M.priceGeo = mergeGeometries([paint(new THREE.BoxGeometry(.35, 5, .35).translate(0, 2.5, 0), [.35, .36, .38]), paint(new THREE.BoxGeometry(2.4, 3.2, .4).translate(0, 6.4, 0), [.2, .2, .22])])), M.signal || (M.signal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .3 })), priceSigns.length);
    const face = new THREE.InstancedMesh(M.priceFace || (M.priceFace = mergeGeometries([new THREE.PlaneGeometry(2.2, 3).translate(0, 6.4, .21), new THREE.PlaneGeometry(2.2, 3).rotateY(Math.PI).translate(0, 6.4, -.21)])), M.priceMat || (M.priceMat = (() => {
      const c = document.createElement('canvas'); c.width = 176; c.height = 240; const x = c.getContext('2d'); x.fillStyle = '#f3f3ef'; x.fillRect(0, 0, 176, 240); x.fillStyle = '#b3241c'; x.fillRect(0, 0, 176, 52);
      x.fillStyle = '#fff'; x.font = '800 38px Overpass, sans-serif'; x.textAlign = 'center'; x.fillText('FUEL', 88, 40);
      [['REG', '3.09'], ['PLUS', '3.39'], ['DIESEL', '3.59']].forEach(([k, v], i) => { const y = 70 + i * 58; x.fillStyle = '#111'; x.fillRect(8, y, 160, 50); x.fillStyle = '#ffb020'; x.font = '800 30px Overpass, sans-serif'; x.textAlign = 'right'; x.fillText(v, 160, y + 36); x.fillStyle = '#ddd'; x.font = '700 14px Overpass, sans-serif'; x.textAlign = 'left'; x.fillText(k, 14, y + 32); });
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshStandardMaterial({ map: t, roughness: .5, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0 }); })()), priceSigns.length);
    priceSigns.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, q[2], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); pole.setMatrixAt(i, dummy.matrix); face.setMatrixAt(i, dummy.matrix); });
    pole.castShadow = true; g.add(pole, face);
  }
  if (corrals.length) {   // cart corrals: a steel rail frame the size of a stall
    const cg = M.corralGeo || (M.corralGeo = mergeGeometries([...[-1.15, 1.15].map(x => paint(new THREE.BoxGeometry(.06, .06, 4.6).translate(x, 1, 0), [.6, .62, .64])), ...[-1.15, 1.15].map(x => paint(new THREE.BoxGeometry(.06, .06, 4.6).translate(x, .45, 0), [.6, .62, .64])),
      ...[[-1.15, -2.3], [1.15, -2.3], [-1.15, 2.3], [1.15, 2.3], [-1.15, 0], [1.15, 0]].map(([x, z]) => paint(new THREE.BoxGeometry(.07, 1, .07).translate(x, .5, z), [.6, .62, .64])), paint(new THREE.BoxGeometry(2.36, .06, .06).translate(0, 1, -2.3), [.6, .62, .64]), paint(new THREE.BoxGeometry(2.2, .4, .04).translate(0, 1.3, -2.3), [.12, .3, .62])]));
    const cm = new THREE.InstancedMesh(cg, M.signal, corrals.length); corrals.forEach((q, i) => { dummy.position.set(q[0], .06, q[1]); dummy.rotation.set(0, q[2], 0); dummy.updateMatrix(); cm.setMatrixAt(i, dummy.matrix); }); g.add(cm);
  }
  if (carts.length) {   // shopping carts: a wire basket on a frame and four little wheels
    const kg = M.cartGeo || (M.cartGeo = mergeGeometries([paint(new THREE.BoxGeometry(.85, .45, .5).translate(0, .75, 0), [.7, .72, .74]), paint(new THREE.BoxGeometry(.06, .06, .5).translate(-.5, 1.05, 0), [.75, .12, .1]), paint(new THREE.BoxGeometry(.8, .04, .44).translate(0, .25, 0), [.55, .56, .58]),
      ...[[-.32, -.18], [-.32, .18], [.32, -.18], [.32, .18]].map(([x, z]) => paint(new THREE.CylinderGeometry(.05, .05, .04, 6).rotateX(Math.PI / 2).translate(x, .05, z), [.1, .1, .1]))]));
    const km = new THREE.InstancedMesh(kg, M.signal, carts.length); carts.forEach((q, i) => { dummy.position.set(q[0], .06, q[1]); dummy.rotation.set(0, q[2], 0); dummy.updateMatrix(); km.setMatrixAt(i, dummy.matrix); }); km.castShadow = Q.shadows > 1; g.add(km);
  }
  if (stains.length) {   // oil drips in the stalls: soft dark irregular spots
    if (!M.stainTex) { const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S; const g2 = cv.getContext('2d'); let s = 7; const rr = () => (s = (s * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 26; i++) { const x = S / 2 + (rr() - .5) * S * .45, y = S / 2 + (rr() - .5) * S * .3, rad = 6 + rr() * 22, gr = g2.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, 'rgba(0,0,0,.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g2.fillStyle = gr; g2.fillRect(0, 0, S, S); }
      M.stainTex = new THREE.CanvasTexture(cv); }
    const sm = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), M.stain || (M.stain = new THREE.MeshBasicMaterial({ color: 0x000000, map: M.stainTex, transparent: true, depthWrite: false, opacity: .55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })), stains.length);
    stains.forEach((q, i) => { dummy.position.set(q[0], .056, q[1]); dummy.rotation.set(0, q[3], 0); dummy.scale.set(q[2] * 1.4, 1, q[2]); dummy.updateMatrix(); sm.setMatrixAt(i, dummy.matrix); });
    sm.renderOrder = 1; g.add(sm); dummy.scale.set(1, 1, 1);
  }
  if (apron.p.length) { const m = new THREE.Mesh(apron.build(), M.apron || (M.apron = relief(M, patchy(new THREE.MeshStandardMaterial({ map: M.slab.map, color: 0xd9d4c8, roughness: .9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), .35, 3), 'walk', .9, 10 / 1.5))); m.receiveShadow = true; g.add(m); }
  if (joints.p.length) g.add(new THREE.Mesh(joints.build(), M.joint || (M.joint = new THREE.MeshStandardMaterial({ color: 0x8c8981, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))));
  if (blue.p.length) g.add(new THREE.Mesh(blue.build(), M.accPaint || (M.accPaint = new THREE.MeshStandardMaterial({ color: 0x1f4fa0, roughness: .7, polygonOffset: true, polygonOffsetFactor: -2 }))));
  if (islands.p.length) { const m = new THREE.Mesh(islands.build(), M.mulchIsl || (M.mulchIsl = patchy(new THREE.MeshStandardMaterial({ map: T.lawn, color: 0x7d8f52, roughness: 1 }), .4, 3))); m.receiveShadow = true; g.add(m); }
  if (curbs.length) {   // concrete curbs round the lots and islands
    const cm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, .16, .3).translate(0, .08, 0), M.curb, curbs.length);
    curbs.forEach(([a2, b2], i) => { const L = Math.hypot(b2[0] - a2[0], b2[1] - a2[1]); dummy.position.set((a2[0] + b2[0]) / 2, .03, (a2[1] + b2[1]) / 2); dummy.rotation.set(0, Math.atan2(-(b2[1] - a2[1]), b2[0] - a2[0]), 0); dummy.scale.set(L, 1, 1); dummy.updateMatrix(); cm.setMatrixAt(i, dummy.matrix); });
    cm.receiveShadow = true; cm.castShadow = Q.shadows > 1; g.add(cm); dummy.scale.set(1, 1, 1);
  }
  if (fuel.length) { const m = new THREE.Mesh(mergeGeometries(fuel), M.fuel || (M.fuel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, metalness: .1 }))); m.castShadow = true; m.receiveShadow = true; g.add(m); }
  if (bollards.length) {   // steel posts filled with concrete, painted yellow
    const bm = new THREE.InstancedMesh(new THREE.CylinderGeometry(.11, .11, 1, 8).translate(0, .5, 0), M.bollard || (M.bollard = new THREE.MeshStandardMaterial({ color: 0xd9b422, roughness: .5 })), bollards.length);
    bollards.forEach((q, i) => { dummy.position.set(q[0], .2, q[1]); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); bm.setMatrixAt(i, dummy.matrix); }); bm.castShadow = Q.shadows > 1; g.add(bm);
  }
  if (wheelStops.length) {   // concrete wheel stops at the head of each stall
    const wm = new THREE.InstancedMesh(new THREE.BoxGeometry(1.8, .13, .22).translate(0, .12, 0), M.curb, wheelStops.length);
    wheelStops.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, q[2], 0); dummy.updateMatrix(); wm.setMatrixAt(i, dummy.matrix); });
    wm.receiveShadow = true; g.add(wm);
  }
  for (const [list, geo, mat] of [[accSigns, M.accSignGeo || (M.accSignGeo = mergeGeometries([new THREE.CylinderGeometry(.04, .04, 2.2, 6).translate(0, 1.1, 0), new THREE.BoxGeometry(.04, .45, .32).translate(0, 2, 0)])), M.accSignMat || (M.accSignMat = new THREE.MeshStandardMaterial({ color: 0x2456b0, roughness: .5 }))],
                                  [stopSigns, M.stopGeo || (M.stopGeo = mergeGeometries([new THREE.CylinderGeometry(.04, .04, 2.1, 6).translate(0, 1.05, 0), new THREE.CylinderGeometry(.3, .3, .04, 8).rotateZ(Math.PI / 2).translate(0, 2.05, 0)])), M.stopMat || (M.stopMat = new THREE.MeshStandardMaterial({ color: 0xb3221a, roughness: .5 }))]]) {
    if (!list.length) continue; const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((q, i) => { dummy.position.set(q[0], .05, q[1]); dummy.rotation.set(0, q[2], 0); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); }); im.castShadow = Q.shadows > 1; g.add(im);
  }
  if (parks.p.length) { const m = new THREE.Mesh(parks.build(), M.park || (M.park = patchy(new THREE.MeshStandardMaterial({ map: T.lawn, color: 0x9cb46a, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 }), .35, 8, 'diffuseColor.rgb *= .94 + .1 * smoothstep(.45, .55, abs(fract(vPw.x / 6.) - .5) * 2.);'))); m.receiveShadow = true; g.add(m); }
  // houses: a lawn, a concrete driveway to the street, a wooden privacy fence round the back yard, sometimes a pool
  const lawn = new Geo(true), pool = new Geo(), deck = new Geo(), fence = [], boxes = [], postBoxes = [];
  for (const b of B) if (b.biz && b.biz.t === 'park') parkGround(b, lawn, drive);
  for (const m of mulchBeds) mulch.flat(m[0], m[1], m[2], m[3], .045);
  for (const b of B) {
    if (b.kind !== 'house') continue;
    let fxv = b.fx - b.x, fzv = b.fz - b.z; const L = Math.hypot(fxv, fzv); if (L < 4) continue; fxv /= L; fzv /= L;
    const px = -fzv, pz = fxv, c = Math.cos(b.rot || 0), sn = Math.sin(b.rot || 0);
    const hf = Math.abs(fxv * c + fzv * sn) * b.w / 2 + Math.abs(-fxv * sn + fzv * c) * b.d / 2;   // half size toward the street
    const hp = Math.abs(px * c + pz * sn) * b.w / 2 + Math.abs(-px * sn + pz * c) * b.d / 2;       // ... and across
    const edge = (b.e ? hwOf(b.e) : 3.5) + WALK_W; let len = L - hf - edge;
    const q = (t, s2, o = 0) => [b.x + fxv * t + px * (o + s2), b.z + fzv * t + pz * (o + s2)];
    if (len > 1.5) {
      const side = b.tone < .5 ? -1 : 1, o = side * Math.max(0, hp - 2.9), w = 2.6;
      // a house on a cul-de-sac: the driveway meets the turning circle's curb (not where the straight street would have ended)
      for (const bl of city.bulbs || []) { if (Math.hypot(bl.x - b.fx, bl.z - b.fz) > bl.R + 20) continue;
        for (let t = hf; t < hf + len + WALK_W + .5; t += .2) { const pp = q(t, 0, o); if (Math.hypot(pp[0] - bl.x, pp[1] - bl.z) < bl.R) { len = Math.max(1.6, t - WALK_W - hf); break; } } }
      drive.flat(q(hf, -w, o), q(hf, w, o), q(hf + len, w, o), q(hf + len, -w, o), .055);
      // on across the grass strip and the sidewalk to the street, with a cut curb (like the lots' driveways, smaller)
      { const tK = hf + len + WALK_W, prof = [[hf + len, .06, w], [hf + len + .3, .177, w], [tK - .15, .177, w + .7], [tK + .45, .034, w + .7]];
        for (let k = 0; k + 1 < prof.length; k++) { const [t0, y0, w0] = prof[k], [t1, y1, w1] = prof[k + 1], A2 = q(t0, -w0, o), B2 = q(t0, w0, o), C2 = q(t1, w1, o), D2 = q(t1, -w1, o);
          const i = apron.v(A2[0], y0, A2[1]), j = apron.v(B2[0], y0, B2[1]), kk = apron.v(C2[0], y1, C2[1]), mm = apron.v(D2[0], y1, D2[1]); apron.up(i, j, kk); apron.up(i, kk, mm); } }
      // (the family's cars on the driveway are the real ones now: parked and driven by life.park)
      { const bp = q(hf + len - .6, (w + .6) * side, o); bins.push({ bid: b.id, e: b.e ? b.e.id : 0, x: bp[0], z: bp[1], yaw: Math.atan2(-pz, px) }); }   // where the bins go out on trash day
      const mb = q(hf + len - .7, (w + .8) * -side, o);   // a mailbox by the street: brick, or a black box on a cedar post
      if (((b.id * 2654435761) >>> 0) % 100 < 45) postBoxes.push([mb[0], mb[1], Math.atan2(-pz, px)]); else boxes.push([mb[0], mb[1], .45, 1.15, .45, Math.atan2(-pz, px), 0]);
    }
    if (b.lw > 0) {   // fence: along the back lot line and down both sides to the house
      const rear = Math.max(4, Math.min(16, (b.ld || 30) - 7 - hf * 2)), bk = hf + rear, half = b.lw / 2;
      // the back yard's extent (for the family dog), and the front lawn (for the sprinklers)
      { const c1 = q(-(hf + bk) / 2, 0); yards.push({ bid: b.id, x: c1[0], z: c1[1], fx: fxv, fz: fzv, hd: (bk - hf) / 2 - .8, hw: half - .8 });
        if (len > 2.5) { const c2 = q(hf + len / 2, -(b.tone < .5 ? -1 : 1) * Math.max(0, hp - 2.9) * 0 - (b.tone < .5 ? -1 : 1) * half * .45); lawns.push({ bid: b.id, x: c2[0], z: c2[1], r: Math.min(len / 2, half * .45) }); } }
      // small things round the house: an AC unit on the side, the electric meter, a hose reel, a basketball hoop on some driveways, a kid's bike on the lawn
      { const yh = k => (((b.id + 3) * 2246822519 ^ k * 3266489917) >>> 0) % 1000 / 1000, ang = Math.atan2(-fzv, fxv), sd2 = b.tone < .5 ? 1 : -1;
        const ac = q(-hf * .4, sd2 * (hp + .55)); boxesC.push([ac[0], 0, ac[1], .85, .8, .85, ang, .78, .78, .76], [ac[0], .8, ac[1], .75, .04, .75, ang, .2, .2, .2]);
        { const mt = q(-hf * .05, sd2 * (hp + .07)), cd2 = q(-hf * .05, sd2 * (hp + .035)), hh = b.h + (tall(b) ? 2.7 : 0); boxesC.push([mt[0], 1.25, mt[1], .3, .42, .14, ang, .64, .66, .64], [cd2[0], 1.67, cd2[1], .05, hh - 1.75, .05, ang, .62, .63, .62]); }   // the electric meter, its conduit up to the eave
        const hr2 = q(hf + .2, -sd2 * (hp - .6)); boxesC.push([hr2[0], 0, hr2[1], .5, .55, .25, ang, .2, .45, .25]);
        if (yh(1) < .22 && len > 6) { const hp2 = q(hf + len - 1.2, (b.tone < .5 ? -1 : 1) * (Math.max(0, hp - 2.9) + 2.9)); hoops.push([hp2[0], hp2[1], ang + Math.PI]); }
        if (yh(2) < .18 && len > 3) { const bp = q(hf + len * .5, -(b.tone < .5 ? -1 : 1) * half * .5); boxesC.push([bp[0], .02, bp[1], 1.6, .5, .08, ang + yh(3) * 3, ...[[.8, .1, .1], [.1, .3, .8], [.9, .6, .1]][Math.floor(yh(4) * 3)]]); }
      }
      // the lawn: most watered and green, some going brown in the heat, a few dug up for a xeriscape front yard (gravel, agave, yucca)
      const lh = ((b.id * 2246822519) >>> 0) % 100, lc = lh < 62 ? [1, 1, 1] : lh < 86 ? [1.18, 1.06, .72] : [1.3, 1.12, .62];
      lawn.flat(q(-bk, -half), q(-bk, half), q(hf + Math.max(0, len), half), q(hf + Math.max(0, len), -half), .03, lc);
      if (lh >= 93 && len > 3) { mulch.flat(q(hf + .3, -half + .5), q(hf + .3, half - .5), q(hf + len - .4, half - .5), q(hf + len - .4, -half + .5), .046);
        for (let k = 0; k < 4; k++) { const p2 = q(hf + 1 + (k % 2) * (len - 2) * .6, (k - 1.5) * half * .45); yard.gnome.push([p2[0], p2[1], k * 1.3, 1]); } }
      // (a fence stops short of any road built across the yard since: it never runs over a sidewalk or into a bridge wall)
      // (...or across a parking lot or another building put up next door)
      const clearOf = (x, z) => { const h = opt.net && opt.net.nearestEdge(x, z, 30); if (h && h.d <= halfW(h.e) + WALK_W + .4) return false; return !solids.some(q => inRect(q, x, z)); };
      const seg = (t0, s0, t1, s1) => {
        const a = [b.x + fxv * -t0 + px * s0, b.z + fzv * -t0 + pz * s0], e2 = [b.x + fxv * -t1 + px * s1, b.z + fzv * -t1 + pz * s1], L = Math.hypot(e2[0] - a[0], e2[1] - a[1]), ang = Math.atan2(-(e2[1] - a[1]), e2[0] - a[0]);
        const n = Math.max(1, Math.ceil(L / 2.5)); let run = -1;
        const flush = k => { if (run < 0) return; const p0 = [a[0] + (e2[0] - a[0]) * run / n, a[1] + (e2[1] - a[1]) * run / n], p1 = [a[0] + (e2[0] - a[0]) * k / n, a[1] + (e2[1] - a[1]) * k / n]; fence.push([(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, L * (k - run) / n, ang]); run = -1; };
        for (let k = 0; k < n; k++) { const m = [a[0] + (e2[0] - a[0]) * (k + .5) / n, a[1] + (e2[1] - a[1]) * (k + .5) / n]; if (clearOf(m[0], m[1])) { if (run < 0) run = k; } else flush(k); }
        flush(n);
      };
      seg(bk, -half, bk, half); seg(0, -half, bk, -half); seg(0, half, bk, half);
      seg(0, -half, 0, -hp); seg(0, hp, 0, half);   // short runs from the house to the side lot lines
      // a pool in some back yards (it's Texas), with a concrete deck; a patio otherwise
      const h = ((b.id * 7919 + Math.floor(b.tone * 1000)) % 100) / 100;
      if (rear > 9 && h < .22) { const pw = Math.min(2.2, half - 3), t0 = hf + 2.2, t1 = Math.min(bk - 2, t0 + 6.5), so = (h < .11 ? 1 : -1) * Math.max(0, Math.min(2, half - pw - 3)); if (pw > 1.4 && t1 - t0 > 4) { deck.flat(q(-t0 + 1.2, -pw - 1.2, so), q(-t0 + 1.2, pw + 1.2, so), q(-t1 - 1, pw + 1.2, so), q(-t1 - 1, -pw - 1.2, so), .05); pool.flat(q(-t0, -pw, so), q(-t0, pw, so), q(-t1, pw, so), q(-t1, -pw, so), .065); } }
      else if (rear > 6) deck.flat(q(-hf, -Math.min(hp, 3.5)), q(-hf, Math.min(hp, 3.5)), q(-hf - 3.2, Math.min(hp, 3.5)), q(-hf - 3.2, -Math.min(hp, 3.5)), .05);
      // what's in the back yard: a grill and a patio table on the patio, a shed in a back corner, and now and then a trampoline,
      // a swing set, raised garden beds or a clothesline
      { const yh = k => (((b.id + 7) * 2654435761 ^ k * 40503) >>> 0) % 1000 / 1000, ang = Math.atan2(-fzv, fxv), pool2 = rear > 9 && h < .22;
        if (rear > 6) { const gp = q(-hf - 1.2, Math.min(hp, 3.5) - .6); yard.grill.push([gp[0], gp[1], ang, 1]); const tp = q(-hf - 1.7, -.6); yard.table.push([tp[0], tp[1], ang, 1]); }
        if (rear > 8 && half > 6 && yh(1) < .7) { const sp = q(-bk + 1.6, (yh(2) < .5 ? 1 : -1) * (half - 1.8)); yard.shed.push([sp[0], sp[1], ang, 1]); }
        if (rear > 11 && !pool2 && yh(3) < .3) { const t2 = q(-bk + 4.5, (yh(4) < .5 ? -1 : 1) * Math.max(0, half - 4.5)); yard.tramp.push([t2[0], t2[1], 0, 1]); }
        else if (rear > 10 && !pool2 && yh(3) < .5) { const t2 = q(-bk + 3.5, (yh(4) < .5 ? -1 : 1) * Math.max(0, half - 4)); yard.swing.push([t2[0], t2[1], ang, 1]); }
        if (rear > 9 && yh(5) < .35) for (let k = 0; k < 2; k++) { const t2 = q(-bk + 1.4, -1.5 + k * 3 - (yh(2) < .5 ? 3 : -3)); yard.bed.push([t2[0], t2[1], ang, 1]); }
        if (rear > 8 && yh(6) < .2) { const t2 = q(-(hf + bk) / 2 - 1, 0); yard.line.push([t2[0], t2[1], ang, 1]); } }
    }
  }
  // garden apartments: balconies with their clutter, an open stair at one end, carports over the first row of the lot, a fenced pool out back
  const wallPacks = [];
  for (const b of B) {
    if (b.kind !== 'apt' || !b.e) continue;
    const F = frame(b), hr = k => ((b.tone * 9301 + b.id * 49297 + k * 233) % 1000) / 1000, yawT = Math.atan2(-F.t[1], F.t[0]), floors = Math.max(1, Math.floor(b.h / 3.3 + .2));
    const P = (n2, t2) => [b.x + F.n[0] * n2 + F.t[0] * t2, b.z + F.n[1] * n2 + F.t[1] * t2];
    for (const sd of [1, -1]) for (let k = 1; k < floors; k++) for (let u2 = -F.hw + 1.45, j = 0; u2 < F.hw - 1; u2 += 2.9, j++) {
      if ((j + k) % 2) continue;
      const y = k * 3.3 + .55, o = sd * (F.hf + .65), c0 = P(o, u2), cr = P(sd * (F.hf + 1.25), u2);
      boxesC.push([c0[0], y, c0[1], 2.4, .15, 1.3, yawT, .7, .69, .66]);                         // the balcony slab
      boxesC.push([cr[0], y + .15, cr[1], 2.4, .9, .05, yawT, .16, .16, .17]);                    // its railing
      const h = hr(100 + k * 31 + j * 7 + (sd > 0 ? 0 : 500));
      if (h < .4) { const q = P(sd * (F.hf + .55), u2 - .6); boxesC.push([q[0], y + .15, q[1], .5, .45, .5, yawT, .85, .3, .2]); }   // a chair
      if (h > .3 && h < .7) { const q = P(sd * (F.hf + .5), u2 + .7); boxesC.push([q[0], y + .15, q[1], .35, .55, .35, yawT, .22, .42, .18]); }   // a pot plant
      if (h > .8) { const q = P(sd * (F.hf + .9), u2); boxesC.push([q[0], y + .15, q[1], 1.5, .7, .1, yawT, .1, .1, .12]); }   // a bike leaning on the rail
    }
    // the open stair at one end: landings at each floor, flights of steps between, on steel posts
    const se = hr(110) < .5 ? 1 : -1, sx = se * (F.hw + 1.5);
    for (let k = 1; k <= floors - 1; k++) { const q = P(F.hf - 1.6, sx); boxesC.push([q[0], k * 3.3 + .4, q[1], 3, .18, 2.6, yawT, .62, .61, .6]);
      for (let st = 0; st < 8; st++) { const q2 = P(F.hf - 1.6 - 1.3 + st * 0 , sx), y = (k - 1) * 3.3 + .4 + (st + 1) * 3.3 / 9, q3 = [q2[0] + F.n[0] * (-.2 + st * .32 - 1.2), q2[1] + F.n[1] * (-.2 + st * .32 - 1.2)];
        boxesC.push([q3[0], y, q3[1], 1.1, .08, .34, yawT, .55, .54, .52]); } }
    for (const [dn, dt] of [[0, -1.4], [0, 1.4], [-3, -1.4], [-3, 1.4]]) { const q = P(F.hf - .1 + dn, sx + dt); boxesC.push([q[0], 0, q[1], .12, (floors - 1) * 3.3 + 1.4, .12, yawT, .3, .3, .32]); }
    // carports over the first row of its parking lot
    const lot = city.lots.find(l => l.bid === b.id && l.k === 'parking');
    if (lot) { const lay = LAYOUT(lot), W = FR(lot).W, row = lay.rows[0], lr = lot.rot || 0;
      if (row && row.stalls.length > 2) { const xa = row.stalls[0].x - 1.3, xb = row.stalls[row.stalls.length - 1].x + 1.3, zc = row.z + 2.5, c = W((xa + xb) / 2, zc);
        boxesC.push([c[0], 2.5, c[1], xb - xa, .14, 5.6, -lr, .42, .4, .38]);
        for (let x = xa; x <= xb + .01; x += Math.max(3, (xb - xa) / Math.ceil((xb - xa) / 6))) { const pp = W(x, row.flip ? row.z + .3 : row.z + 4.7); boxesC.push([pp[0], 0, pp[1], .14, 2.5, .14, -lr, .3, .3, .32]); } } }
    // a pool behind, with a concrete deck and an iron fence round it, if there's room
    const pc = P(-(F.hf + 8), 0), free = !B.some(o => o !== b && Math.hypot(o.x - pc[0], o.z - pc[1]) < Math.hypot(o.w, o.d) / 2 + 8) && !(opt.net && (h2 => h2 && h2.d < halfW(h2.e) + WALK_W + 8)(opt.net.nearestEdge(pc[0], pc[1], 30)));
    if (free && F.hw > 8) {
      const R = (n2, t2) => P(-(F.hf + 8) + n2, t2);
      deck.flat(R(-5, -8), R(-5, 8), R(5, 8), R(5, -8), .05); pool.flat(R(-2.5, -5), R(-2.5, 5), R(2.5, 5), R(2.5, -5), .07);
      for (const [a2, b2] of [[[-5, -8], [-5, 8]], [[-5, 8], [5, 8]], [[5, 8], [5, -8]], [[5, -8], [-5, -8]]]) { const A2 = R(...a2), B2 = R(...b2), L2 = Math.hypot(B2[0] - A2[0], B2[1] - A2[1]), c = [(A2[0] + B2[0]) / 2, (A2[1] + B2[1]) / 2], yw = Math.atan2(-(B2[1] - A2[1]), B2[0] - A2[0]);
        boxesC.push([c[0], 1.15, c[1], L2, .05, .05, yw, .08, .08, .09], [c[0], .1, c[1], L2, .05, .05, yw, .08, .08, .09]);
        for (let f = 0; f <= 1.001; f += 1 / Math.round(L2 / 1.2)) boxesC.push([A2[0] + (B2[0] - A2[0]) * f, 0, A2[1] + (B2[1] - A2[1]) * f, .04, 1.2, .04, yw, .08, .08, .09]); }
    }
  }
  // schools: a flagpole out front, a playground behind (swings, a slide, a climbing frame on mulch), a yellow bus by the door
  // churches: a steeple over the front door; libraries and post offices: a flagpole
  const flags = [];
  for (const b of B) {
    if (!b.biz || !['school', 'church', 'library', 'post'].includes(b.biz.t)) continue;
    const F = frame(b), P = (n2, t2) => [b.x + F.n[0] * n2 + F.t[0] * t2, b.z + F.n[1] * n2 + F.t[1] * t2], yawT = Math.atan2(-F.t[1], F.t[0]);
    if (b.biz.t !== 'church') { const fp = P(F.hf + 6, F.hw * .55); flags.push([fp[0], fp[1], yawT]); }
    if (b.biz.t === 'church') {
      const tw = P(F.hf - 2, 0); boxesC.push([tw[0], 0, tw[1], 3.4, b.h + 4.5, 3.4, yawT, ...facadeOf(b).slice(0, 3)]);
      spires.push([tw[0], b.h + 4.5, tw[1], yawT]);
    }
    if (b.biz.t === 'school') {
      const pg = P(-(F.hf + 12), 0), ok = !(opt.net && (h2 => h2 && h2.d < halfW(h2.e) + WALK_W + 12)(opt.net.nearestEdge(pg[0], pg[1], 30)));
      if (ok) {
        const R = (n2, t2) => P(-(F.hf + 12) + n2, t2);
        mulch.flat(R(-8, -12), R(-8, 12), R(8, 12), R(8, -12), .045);
        for (const t2 of [-8, -4]) { const c = R(0, t2); boxesC.push([c[0], 2.5, c[1], .12, .12, 3.4, yawT + Math.PI / 2, .75, .15, .1]);   // swing frame top bar
          for (const [dn, dt] of [[-1.3, -1.6], [1.3, -1.6], [-1.3, 1.6], [1.3, 1.6]]) { const q2 = R(dn * .5, t2 + dt); boxesC.push([q2[0], 0, q2[1], .1, 2.55, .1, yawT, .75, .15, .1]); }
          for (const dt of [-.8, .8]) { const q2 = R(0, t2 + dt); boxesC.push([q2[0], .5, q2[1], .5, .06, .25, yawT, .1, .1, .1], [q2[0], .56, q2[1], .03, 1.95, .03, yawT, .5, .5, .5]); } }
        { const c = R(0, 4); boxesC.push([c[0], 0, c[1], 2, 2, 2, yawT, .15, .35, .7], [c[0], 2, c[1], 2.2, .15, 2.2, yawT, .95, .75, .1]); const sl = R(2.4, 4); boxesC.push([sl[0], .9, sl[1], .9, .08, 3.6, yawT + .0, .9, .2, .15]); }
        { const c = R(0, 9); for (let k = 0; k < 4; k++) for (let j = 0; j < 3; j++) { const q2 = R(-1.5 + k, 8 + j); boxesC.push([q2[0], 0, q2[1], .06, 1.6, .06, yawT, .2, .5, .25]); } boxesC.push([c[0], 1.6, c[1], 3.2, .06, 2.2, yawT, .2, .5, .25]); }
      }
      const bus = P(F.hf + 4.5, -F.hw * .3); boxesC.push([bus[0], .45, bus[1], 11, 2.6, 2.5, yawT, .95, .65, .05], [bus[0], .15, bus[1], 10, .4, 2.2, yawT, .08, .08, .08], [bus[0], 2.1, bus[1], 10.6, .6, 2.52, yawT, .12, .14, .16]);
      const mq = P(F.hf + 9, -F.hw * .75); boxesC.push([mq[0], 0, mq[1], .3, 1.2, .3, yawT, .4, .4, .42], [mq[0], 1.2, mq[1], 2.8, 1.2, .35, yawT, .92, .9, .84]);   // the marquee by the road
    }
  }
  if (flags.length) {
    const fg = M.flagGeo || (M.flagGeo = mergeGeometries([paint(new THREE.CylinderGeometry(.05, .08, 9, 6).translate(0, 4.5, 0), [.82, .82, .84]), paint(new THREE.SphereGeometry(.1, 6, 4).translate(0, 9.05, 0), [.85, .7, .2]),
      paint(new THREE.BoxGeometry(1.6, .95, .02).translate(.85, 8.3, 0), [.7, .1, .12]), paint(new THREE.BoxGeometry(.62, .52, .025).translate(.36, 8.52, 0), [.12, .2, .45])]));
    const fm = new THREE.InstancedMesh(fg, M.signal || (M.signal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .3 })), flags.length);
    flags.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, q[2] + .6, 0); dummy.updateMatrix(); fm.setMatrixAt(i, dummy.matrix); }); fm.castShadow = true; g.add(fm);
  }
  if (spires.length) {
    const sm = new THREE.InstancedMesh(M.spireGeo || (M.spireGeo = mergeGeometries([paint(new THREE.ConeGeometry(2.3, 7, 4).rotateY(Math.PI / 4).translate(0, 3.5, 0), [.92, .92, .9]), paint(new THREE.BoxGeometry(.12, 1.6, .12).translate(0, 7.6, 0), [.85, .75, .3]), paint(new THREE.BoxGeometry(.8, .12, .12).translate(0, 7.9, 0), [.85, .75, .3])])), M.signal, spires.length);
    spires.forEach((q, i) => { dummy.position.set(q[0], q[1], q[2]); dummy.rotation.set(0, q[3], 0); dummy.updateMatrix(); sm.setMatrixAt(i, dummy.matrix); }); sm.castShadow = true; g.add(sm);
  }
  // security lights high on the side and back walls of shops, offices, big stores and flats (they glow at night)
  for (const b of B) {
    if (b.kind === 'house' || b.h < 3.5) continue;
    const F = frame(b), hr = k => ((b.tone * 9301 + b.id * 49297 + k * 233) % 1000) / 1000;
    for (const [n2, t2, nx, nz] of [[-F.hf - .12, 0, -F.n[0], -F.n[1]], [0, F.hw + .12, F.t[0], F.t[1]], [0, -F.hw - .12, -F.t[0], -F.t[1]]]) {
      if (hr(120 + Math.round(t2)) < .3) continue;
      const x = b.x + F.n[0] * n2 + F.t[0] * t2, z = b.z + F.n[1] * n2 + F.t[1] * t2; wallPacks.push([x, Math.min(b.h - .6, 3.6), z, Math.atan2(nx, nz)]);
    }
  }
  g.userData.wallPacks = wallPacks;
  if (wallPacks.length) {
    const wm = new THREE.InstancedMesh(M.packGeo || (M.packGeo = new THREE.BoxGeometry(.4, .3, .25).translate(0, 0, .12)), M.packMat || (M.packMat = new THREE.MeshBasicMaterial({ color: 0x555048, toneMapped: false })), wallPacks.length);
    wallPacks.forEach((q, i) => { dummy.position.set(q[0], q[1], q[2]); dummy.rotation.set(0, q[3], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); wm.setMatrixAt(i, dummy.matrix); }); g.add(wm);
  }
  // back-yard things
  const YG = M.yardGeos || (M.yardGeos = {
    grill: mergeGeometries([paint(new THREE.CylinderGeometry(.32, .3, .35, 10).rotateZ(Math.PI / 2).scale(1, 1, .8).translate(0, .95, 0), [.08, .08, .09]), ...[-.25, .25].map(x => paint(new THREE.BoxGeometry(.04, .8, .04).translate(x, .4, 0), [.2, .2, .2])), paint(new THREE.BoxGeometry(.4, .03, .4).translate(.55, .85, 0), [.4, .4, .42])]),
    table: mergeGeometries([paint(new THREE.CylinderGeometry(.55, .55, .04, 12).translate(0, .74, 0), [.9, .9, .88]), paint(new THREE.CylinderGeometry(.04, .04, .74, 6).translate(0, .37, 0), [.2, .2, .2]), paint(new THREE.CylinderGeometry(.02, .02, 2.2, 5).translate(0, 1.1, 0), [.85, .85, .85]), paint(new THREE.ConeGeometry(1.25, .4, 8, 1, true).translate(0, 2.2, 0), [.12, .35, .55]),
      ...[0, 1, 2, 3].map(k => paint(new THREE.BoxGeometry(.45, .05, .45).translate(Math.cos(k * 1.57) * .85, .45, Math.sin(k * 1.57) * .85), [.85, .85, .82]))]),
    tramp: mergeGeometries([paint(new THREE.CylinderGeometry(1.8, 1.8, .06, 20).translate(0, .9, 0), [.07, .07, .08]), paint(new THREE.TorusGeometry(1.85, .07, 4, 24).rotateX(Math.PI / 2).translate(0, .9, 0), [.15, .4, .7]), ...[0, 1, 2, 3, 4, 5].map(k => paint(new THREE.BoxGeometry(.05, .9, .05).translate(Math.cos(k * 1.05) * 1.8, .45, Math.sin(k * 1.05) * 1.8), [.5, .5, .52]))]),
    swing: mergeGeometries([paint(new THREE.CylinderGeometry(.05, .05, 3.2, 6).rotateZ(Math.PI / 2).translate(0, 2.2, 0), [.25, .45, .3]), ...[[-1.5, -.7], [-1.5, .7], [1.5, -.7], [1.5, .7]].map(([x, z]) => paint(new THREE.CylinderGeometry(.04, .04, 2.35, 5).rotateX(z * .35).translate(x, 1.1, z * .2), [.25, .45, .3])),
      ...[-.6, .6].map(x => paint(new THREE.BoxGeometry(.45, .04, .2).translate(x, .5, 0), [.75, .15, .12])), ...[-.82, -.38, .38, .82].map(x => paint(new THREE.BoxGeometry(.02, 1.7, .02).translate(x, 1.35, 0), [.3, .3, .3]))]),
    shed: mergeGeometries([paint(new THREE.BoxGeometry(2.4, 2, 1.8).translate(0, 1, 0), [.72, .62, .48]), paint(new THREE.BoxGeometry(2.6, .1, 2.1).rotateX(.18).translate(0, 2.15, 0), [.32, .32, .34]), paint(new THREE.BoxGeometry(1, 1.7, .04).translate(0, .85, .91), [.55, .47, .36])]),
    bed: mergeGeometries([paint(new THREE.BoxGeometry(2.4, .35, 1).translate(0, .17, 0), [.5, .38, .26]), paint(new THREE.BoxGeometry(2.3, .04, .9).translate(0, .35, 0), [.2, .14, .1]), ...[0, 1, 2, 3, 4].map(k => paint(new THREE.SphereGeometry(.22, 6, 4).translate(-.9 + k * .45, .45, 0), [.22, .45, .18]))]),
    line: mergeGeometries([...[-2, 2].map(x => paint(new THREE.BoxGeometry(.06, 1.9, .06).translate(x, .95, 0), [.55, .55, .55])), paint(new THREE.BoxGeometry(4, .01, .01).translate(0, 1.85, 0), [.8, .8, .8]),
      ...[[-1.3, [.85, .2, .2]], [-.5, [.95, .95, .95]], [.3, [.2, .35, .7]], [1.2, [.95, .85, .3]]].map(([x, c]) => paint(new THREE.BoxGeometry(.55, .6, .01).translate(x, 1.55, 0), c))]),
    gnome: mergeGeometries([paint(new THREE.SphereGeometry(.4, 6, 4).scale(1, .5, 1).translate(0, .1, 0), [.78, .74, .66]), ...[0, 1, 2].map(k => paint(new THREE.ConeGeometry(.04, .5, 3).rotateZ((k - 1) * .5).translate((k - 1) * .12, .45, 0), [.45, .55, .5]))]),
  });
  for (const [k, list] of Object.entries(yard)) {
    if (!list.length) continue; const ym = new THREE.InstancedMesh(YG[k], M.signal || (M.signal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .3 })), list.length);
    list.forEach((q, i) => { dummy.position.set(q[0], .03, q[1]); dummy.rotation.set(0, q[2], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); ym.setMatrixAt(i, dummy.matrix); }); ym.castShadow = Q.shadows > 1; ym.receiveShadow = true; g.add(ym);
  }
  g.userData.porchLights = porchLights; g.userData.eaves = eaves; g.userData.bins = bins; g.userData.yards = yards; g.userData.lawns = lawns;
  if (hoops.length) {   // basketball hoops: a pole at the end of the driveway, a white backboard and an orange rim facing the garage
    const hg = M.hoopGeo || (M.hoopGeo = mergeGeometries([paint(new THREE.CylinderGeometry(.06, .07, 3.3, 6).translate(0, 1.65, 0), [.15, .15, .16]), paint(new THREE.BoxGeometry(.9, .07, .07).translate(.45, 3.2, 0), [.15, .15, .16]),
      paint(new THREE.BoxGeometry(.05, .9, 1.4).translate(.92, 3.2, 0), [.95, .95, .95]), paint(new THREE.TorusGeometry(.23, .02, 4, 12).rotateX(Math.PI / 2).translate(1.2, 2.95, 0), [.95, .35, .05])]));
    const hm = new THREE.InstancedMesh(hg, M.signal || (M.signal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .3 })), hoops.length);
    hoops.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, q[2], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); hm.setMatrixAt(i, dummy.matrix); }); hm.castShadow = Q.shadows > 1; g.add(hm);
  }
  if (boxesC.length) {   // odds and ends: dock pads, trailers and their cabs, dumpsters, an ice chest and an air pump
    const xm = new THREE.InstancedMesh(box, M.oddsMat || (M.oddsMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .65, metalness: .15 })), boxesC.length);
    boxesC.forEach((q, i) => { dummy.position.set(q[0], q[1], q[2]); dummy.rotation.set(q[10] || 0, q[6], 0, 'YXZ'); dummy.scale.set(q[3], q[4], q[5]); dummy.updateMatrix(); xm.setMatrixAt(i, dummy.matrix); xm.setColorAt(i, col.setRGB(q[7], q[8], q[9], THREE.SRGBColorSpace)); });   // (q[10]: tipped back on a roof's slope)
    dummy.rotation.set(0, 0, 0, 'XYZ'); dummy.scale.set(1, 1, 1); xm.castShadow = true; xm.receiveShadow = true; g.add(xm);
  }
  if (parked.length) {   // in parking lots and on driveways: a mix of sedans, SUVs, pickups, hatchbacks and vans (by where it stands)
    const looks = Object.keys(carGeos), by = {};
    for (const p of parked) {
      const h = ((Math.sin(p[0] * 12.9898 + p[1] * 78.233) * 43758.5453) % 1 + 1) % 1;
      let lk = 'car'; if (looks.length > 1) lk = h < .38 ? 'car' : h < .6 ? 'suv' : h < .77 ? 'pickup' : h < .92 ? 'hatch' : 'van';
      if (!carGeos[lk]) lk = 'car'; (by[lk] || (by[lk] = [])).push(p);
    }
    for (const [lk, ps] of Object.entries(by)) {
      const pm = new THREE.InstancedMesh(carGeos[lk], M.car, ps.length); pm.castShadow = Q.shadows > 1; pm.receiveShadow = true; pm.userData.parked = true;
      ps.forEach((p, i) => { dummy.position.set(p[0], 0, p[1]); dummy.rotation.set(0, p[2], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); pm.setMatrixAt(i, dummy.matrix); pm.setColorAt(i, carColor(p[3], col)); });
      g.add(pm);
    }
  }
  if (mulch.p.length) { const m = new THREE.Mesh(mulch.build(), M.mulch || (M.mulch = patchy(new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 }), .5, 1.5))); m.receiveShadow = true; g.add(m); }
  if (lawn.p.length) { const m = new THREE.Mesh(lawn.build(), M.lawn || (M.lawn = patchy(new THREE.MeshStandardMaterial({ map: T.grass, color: 0xb6c88e, vertexColors: true, roughness: 1 }), .22, 7))); m.receiveShadow = true; g.add(m); }
  if (drive.p.length) { const m = new THREE.Mesh(drive.build(), M.slab); m.receiveShadow = true; g.add(m); }
  if (deck.p.length) { const m = new THREE.Mesh(deck.build(), M.slab); m.receiveShadow = true; g.add(m); }
  if (boxes.length) {
    const xm = new THREE.InstancedMesh(box, M.mailbox || (M.mailbox = new THREE.MeshStandardMaterial({ color: 0x8a5a44, roughness: .9 })), boxes.length);
    boxes.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, q[5], 0); dummy.scale.set(q[2], q[3], q[4]); dummy.updateMatrix(); xm.setMatrixAt(i, dummy.matrix); });
    xm.castShadow = Q.shadows > 1; xm.receiveShadow = true; g.add(xm);
  }
  if (postBoxes.length) {
    const pg = M.postBoxGeo || (M.postBoxGeo = mergeGeometries([paint(new THREE.BoxGeometry(.1, 1.05, .1).translate(0, .52, 0), [.42, .36, .28]), paint(new THREE.BoxGeometry(.22, .05, .5).translate(0, 1.06, 0), [.42, .36, .28]),
      paint(new THREE.CylinderGeometry(.11, .11, .48, 10, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateY(Math.PI / 2).translate(0, 1.13, 0).rotateY(Math.PI / 2), [.08, .08, .09]), paint(new THREE.BoxGeometry(.22, .11, .48).translate(0, 1.14, 0), [.08, .08, .09]), paint(new THREE.BoxGeometry(.02, .14, .05).translate(.12, 1.25, .15), [.8, .12, .1])]));
    const pm = new THREE.InstancedMesh(pg, M.signal || (M.signal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .3 })), postBoxes.length);
    postBoxes.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, q[2], 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); pm.setMatrixAt(i, dummy.matrix); });
    pm.castShadow = Q.shadows > 1; g.add(pm);
  }
  if (lotLights.length) {   // tall lights over the parking lots (they glow at night with the street lights)
    const pole = new THREE.CylinderGeometry(.09, .12, 9, 5).translate(0, 4.5, 0), head = new THREE.BoxGeometry(.9, .2, .5).translate(0, 9, 0);
    const lm = new THREE.InstancedMesh(mergeGeometries([pole.toNonIndexed(), head.toNonIndexed()]), M.pole, lotLights.length);
    lotLights.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); lm.setMatrixAt(i, dummy.matrix); });
    lm.castShadow = Q.shadows > 1; g.add(lm);
  }
  g.userData.lotLights = lotLights;
  if (pool.p.length) { const m = new THREE.Mesh(pool.build(), M.pool || (M.pool = new THREE.MeshStandardMaterial({ color: 0x1b7f98, roughness: .06, metalness: .05, emissive: 0x031c24 }))); m.receiveShadow = true; g.add(m); }
  if (fence.length) {
    const fm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1.8, .12).translate(0, .9, 0), M.fence || (M.fence = fenceMaterial()), fence.length);
    fence.forEach((f, i) => { dummy.position.set(f[0], 0, f[1]); dummy.rotation.set(0, f[3], 0); dummy.scale.set(f[2], 1, 1); dummy.updateMatrix(); fm.setMatrixAt(i, dummy.matrix); });
    fm.castShadow = Q.shadows > 1; fm.receiveShadow = true; g.add(fm);
  }
  // trees (plus woods on land the city hasn't reached yet) and shrubs
  const leaf = M.leaf || (M.leaf = leafMaterial(U, Q.treeDetail > 1)), wood = M.trunk || (M.trunk = new THREE.MeshStandardMaterial({ color: 0x4a3d31, roughness: .95 }));
  let ownTrees = opt.more && opt.more.length ? city.trees.concat(opt.more) : city.trees;
  if (opt.treeOK) ownTrees = ownTrees.filter(opt.treeOK);   // (none standing in a road, a turning circle, a driveway or against a wall)
  for (const [Tr, shadow] of [[ownTrees, true], [opt.wild || [], Q.shadows > 1]]) if (Tr.length) {
    // the woods round the town are mostly seen from afar: simpler crowns there
    const own = Tr === ownTrees, kinds = own ? (M.treeGeos || (M.treeGeos = TREES && TREES.oakA && TREES.oakB && TREES.oakC && TREES.cedarA && TREES.cedarB ? [TREES.oakA, TREES.oakB, TREES.oakC, TREES.cedarA, TREES.cedarB] : [oakGeo(11), oakGeo(23), oakGeo(37), cedarGeo(5), cedarGeo(9)])) : (M.treeLite || (M.treeLite = [oakGeo(11, true), oakGeo(23, true), oakGeo(37, true), cedarGeo(5, true), cedarGeo(9, true), mesquiteGeo(3, true), mesquiteGeo(17, true), scrubGeo(4), scrubGeo(12)]));
    // out in the woods some of the oaks are mesquites (picked by where they stand), and the countryside adds its own mesquites ('m') and scrub ('s')
    const mesq = t => t[4] === 'm' || (!own && !t[4] && t[3] < .7 && ((Math.imul(Math.round(t[0] * 3), 73856093) ^ Math.imul(Math.round(t[1] * 3), 19349663)) >>> 0) % 100 < 28);
    const pick = t => t[4] === 's' ? 7 + (Math.floor(t[3] * 97) % 2) : mesq(t) ? 5 + (Math.floor(t[3] * 97) % 2) : t[3] < .7 ? Math.floor(t[3] * 4.29) % 3 : 3 + (Math.floor(t[3] * 97) % 2);
    const cnt = kinds.map(() => 0); for (const t of Tr) cnt[pick(t)]++;
    const cm = kinds.map((k, v) => new THREE.InstancedMesh(k.crown, leaf, Math.max(1, cnt[v]))), wm = kinds.map((k, v) => new THREE.InstancedMesh(k.wood, wood, Math.max(1, cnt[v])));
    const used = kinds.map(() => 0);
    for (const t of Tr) {
      const v = pick(t), s = t[2], k = (t[3] * 7.13) % 1, i = used[v]++;
      const sc = v < 3 || v === 5 || v === 6 ? [s * .88, s * .9 + .1, s * .88] : v > 6 ? [s, s * .8, s] : [s * .9, s * 1.05, s * .9];
      dummy.position.set(t[0], t[5] || 0, t[1]); dummy.rotation.set(0, t[3] * 6.28 * 7, 0); dummy.scale.set(...sc); dummy.updateMatrix();   // (t[5]: ground height, for trees on the hills)
      cm[v].setMatrixAt(i, dummy.matrix); wm[v].setMatrixAt(i, dummy.matrix);
      const mo = opt.month ?? 3, bare = mo === 11 || mo <= 1, turning = mo === 9 || mo === 10, spring = mo === 2;
      if ((v === 5 || v === 6) && bare) { cm[v].setColorAt(i, col.setRGB(.24, .2, .16, THREE.SRGBColorSpace)); dummy.scale.set(sc[0] * .3, sc[1] * .3, sc[2] * .3); dummy.updateMatrix(); cm[v].setMatrixAt(i, dummy.matrix); continue; }   // mesquite: bare in winter (a few twigs)
      if (v === 5 || v === 6) col.setRGB(turning ? .55 + k * .08 : spring ? .48 : .4 + k * .07, turning ? .45 + k * .06 : spring ? .58 : .45 + k * .06, turning ? .14 : .2 + k * .03, THREE.SRGBColorSpace);   // mesquite: light yellow-green (fresh in spring, yellowing in the autumn)
      else if (v > 6 && turning && k < .4) col.setRGB(.5 + k * .3, .26 + k * .1, .12, THREE.SRGBColorSpace);   // some of the scrub (sumac, shin oak) turns red in the autumn
      else if (v < 3 && spring && k > .6) col.setRGB(.42 + k * .06, .42 + k * .05, .18, THREE.SRGBColorSpace);   // live oaks drop their old leaves in early spring: a few look yellowish
      else if (v > 6) col.setRGB(.27 + k * .07, .32 + k * .06, .19 + k * .04, THREE.SRGBColorSpace);    // scrub: dusty sage
      else if (v < 3) col.setRGB(.29 + k * .08, .37 + k * .07, .15 + k * .04, THREE.SRGBColorSpace);   // live oak: olive green
      else col.setRGB(.18 + k * .05, .25 + k * .05, .17 + k * .03, THREE.SRGBColorSpace);         // cedar: dark blue-green
      cm[v].setColorAt(i, col);
    }
    if (own) { const lite = M.treeLite || (M.treeLite = [oakGeo(11, true), oakGeo(23, true), oakGeo(37, true), cedarGeo(5, true), cedarGeo(9, true), mesquiteGeo(3, true), mesquiteGeo(17, true), scrubGeo(4), scrubGeo(12)]);
      g.userData.treeLOD = cm.map((m, v) => ({ m, full: kinds[v].crown, lite: lite[v].crown })).concat(wm.map((m, v) => ({ m, full: kinds[v].wood, lite: lite[v].wood }))); }   // (zoomed far out: simpler crowns and trunks)
    for (let v = 0; v < kinds.length; v++) { if (!cnt[v]) continue; cm[v].count = wm[v].count = cnt[v]; cm[v].castShadow = shadow; cm[v].receiveShadow = true; cm[v].customDepthMaterial = leaf.userData.depth; wm[v].castShadow = shadow && Q.shadows > 1; g.add(cm[v], wm[v]);
      // crown and trunk both cast (high setting) and stand the same way (not a winter mesquite's shrunken crown): one shadow
      // draw for both, drawn only in the shadow passes (game.js shows the `shadowOnly` meshes just for those)
      const a = cm[v].instanceMatrix.array, b = wm[v].instanceMatrix.array; let same = wm[v].castShadow;
      for (let i = 0; same && i < cnt[v] * 16; i++) if (a[i] !== b[i]) same = false;
      if (!same) continue;
      const sp = new THREE.InstancedMesh(treeShadowGeo(kinds[v]), leaf, cnt[v]); sp.instanceMatrix.array.set(a.subarray(0, cnt[v] * 16));
      sp.castShadow = true; sp.customDepthMaterial = treeShadowMaterial(leaf); sp.visible = false; sp.raycast = () => {}; sp.userData.src = [cm[v], wm[v]];
      cm[v].castShadow = wm[v].castShadow = false; g.add(sp); (g.userData.shadowOnly || (g.userData.shadowOnly = [])).push(sp);
      if (own) g.userData.treeLOD.push({ m: sp, full: sp.geometry, lite: treeShadowGeo(M.treeLite[v]) });
    }
  }
  if (shrubs.length) {
    const sm = new THREE.InstancedMesh(M.shrubGeo || (M.shrubGeo = shrubGeo()), leaf, shrubs.length);
    shrubs.forEach((q, i) => { dummy.position.set(q[0], 0, q[1]); dummy.rotation.set(0, i * 2.4, 0); dummy.scale.set(q[2], q[2], q[2]); dummy.updateMatrix(); sm.setMatrixAt(i, dummy.matrix); sm.setColorAt(i, col.setRGB(.17 + (i % 4) * .03, .27 + (i % 3) * .03, .13, THREE.SRGBColorSpace)); });
    sm.castShadow = Q.shadows > 1; sm.receiveShadow = true; sm.customDepthMaterial = leaf.userData.depth; g.add(sm);
  }
  return g;
}
// a flat quad seen from above and below
function flatBoth(G, a, b, c, d, y, col) {
  const ids = [a, b, c, d].map(p => G.v(p[0], y, p[1], 0, -1, 0, 0, 0, col));
  G.i.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3], ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]);
}
// a wall quad between two ground points, coloured, facing one side (sg = 1 or -1)
function wallQ(G, a, b, y0, y1, col, sg) {
  const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = sg * -dz / L, nz = sg * dx / L;
  const i = G.v(a[0], y0, a[1], nx, 0, nz, 0, 0, col), j = G.v(b[0], y0, b[1], nx, 0, nz, 0, 0, col), k = G.v(b[0], y1, b[1], nx, 0, nz, 0, 0, col), l = G.v(a[0], y1, a[1], nx, 0, nz, 0, 0, col);
  G.i.push(i, j, k, i, k, l, i, k, j, i, l, k);
}
// garage doors (panels) and front doors
function doorMaterial() {
  const t = canvasTex(64, (g, S) => { g.fillStyle = '#fff'; g.fillRect(0, 0, S, S); g.fillStyle = 'rgba(0,0,0,.22)'; for (let i = 1; i < 4; i++) g.fillRect(0, i * S / 4 - 1, S, 2); g.fillStyle = 'rgba(0,0,0,.1)'; for (let i = 1; i < 8; i++) g.fillRect(i * S / 8, 0, 1, S); g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(0, 0, S, 2); g.fillRect(0, 0, 2, S); g.fillRect(S - 2, 0, 2, S); }, false);
  return new THREE.MeshStandardMaterial({ map: t, roughness: .6 });
}
// cedar privacy fence: vertical pickets, weathered
function fenceMaterial() {
  const t = canvasTex(128, (g, S) => { g.fillStyle = '#8a7258'; g.fillRect(0, 0, S, S); for (let i = 0; i < 16; i++) { const v = 110 + ((i * 37) % 40); g.fillStyle = `rgb(${v + 20},${v},${v - 25})`; g.fillRect(i * 8 + 1, 0, 6, S); } g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, S * .12, S, 3); g.fillRect(0, S * .85, S, 3); });
  t.repeat.set(.35, 1);
  const m = new THREE.MeshStandardMaterial({ map: t, roughness: .95 });
  m.onBeforeCompile = sh => {   // pickets in world space along the fence (it's stretched per run)
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFu;').replace('#include <uv_vertex>', '#include <uv_vertex>\n vec4 fw = modelMatrix * instanceMatrix * vec4(position, 1.); vFu = vec2(fw.x + fw.z, position.y / 1.8);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vFu;').replace('#include <map_fragment>', 'vec4 sampledDiffuseColor = texture2D(map, vec2(vFu.x * .5, vFu.y)); diffuseColor *= sampledDiffuseColor;');
  };
  return m;
}

// ---------- vehicles ----------
// Bodies are side profiles extruded across the width with rounded edges; glass is a slightly larger cabin profile.
// Vertex colours: white body (tinted per car), dark trim and glass. aLight: 1 head, 2 tail, 3 left blinker, 4 right blinker.
const PAINT = [[.92, .92, .9], [.06, .06, .07], [.62, .63, .65], [.35, .36, .38], [.92, .92, .9], [.06, .06, .07], [.62, .63, .65], [.1, .16, .32], [.55, .06, .06], [.16, .2, .26], [.8, .78, .7], [.2, .28, .22], [.74, .48, .12], [.4, .1, .12]];
export function carColor(r, col) { const n = PAINT.length, c = PAINT[((Math.floor(r * n) % n) + n) % n]; return col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace); }   // (any number in, never out of range)
const RAW = 7;   // aLight 7: the part keeps its own colour (not tinted with the car's paint): chrome, a truck's white box
const GLASS = [.04, .05, .06], BODY = [1, 1, 1], DARK = [.07, .07, .075], HEAD = [1, 1, .95], TAIL = [.5, .05, .04], AMBER = [.9, .45, .05], CHROME = [.55, .56, .58];
const FUEL_BAND = [[.75, .1, .08], [.08, .25, .55], [.1, .45, .2], [.9, .55, .05]];   // gas station canopy colours (no real brands)
function paint(g, rgb, light = 0) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const n = g.attributes.position.count, c = new Float32Array(n * 3), l = new Float32Array(n);
  for (let i = 0; i < n; i++) { c.set(rgb, i * 3); l[i] = light; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('aLight', new THREE.BufferAttribute(l, 1)); g.setAttribute('aRM', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  g.clearGroups(); return g;
}
function part(geos, w, h, d, x, y, z, rgb, light = 0) { geos.push(paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), rgb, light)); }
// cars aren't boxes: seen from above the nose and tail round off, and the cabin narrows towards the roof.
// WARP (set while a car is built) bends every body and glass part that way
let WARP = null;
function carWarp(L, belt, roof) {
  const h = L / 2;
  return (x, y, z) => {
    const t = Math.min(1, Math.abs(x) / h), e = Math.max(0, (t - .7) / .3);
    let k = Math.sqrt(Math.max(0, 1 - e * e * .42));                           // round the corners in plan
    k *= 1 - .13 * Math.max(0, Math.min(1, (y - belt) / Math.max(.2, roof - belt)));   // tumblehome
    k *= 1 - .035 * Math.max(0, Math.min(1, (belt - y) / belt * 2.2));          // tuck in at the sills
    return z * k;
  };
}
// round off a profile's corners (Chaikin): a smoother silhouette
function smoothP(pts, n = 2) {
  for (let it = 0; it < n; it++) { const o = []; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; o.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); } pts = o; }
  return pts;
}
// extrude a side profile [[x, y], ...] (x forward) to width W, rounded edges
function slab(pts, W, rgb, bevel = .08) {
  const sh = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(.05, W - 2 * bevel), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * .7, bevelSegments: WARP ? 3 : 1, curveSegments: 1 });
  g.translate(0, 0, -(W - 2 * bevel) / 2);
  if (WARP) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, WARP(p.getX(i), p.getY(i), p.getZ(i))); }
  g.computeVertexNormals();
  return paint(g, rgb);
}
// glass that sits proud of a body (vans, trucks): the window outline grown a little, a touch wider than the body
function glass(pts, W, top) {
  let cx = 0, cy = 0; for (const p of pts) { cx += p[0]; cy += p[1]; } cx /= pts.length; cy /= pts.length;
  return slab(pts.map(p => [cx + (p[0] - cx) * 1.035, Math.min(top, cy + (p[1] - cy) * 1.035)]), W + .04, GLASS, .07);
}
// a car's cabin: all-round glass, narrower than the body (tumblehome), with a body-coloured roof panel
function cabin(gs, pts, W, roofY) {
  gs.push(slab(pts, W - .2, GLASS, .07));
  const xs = pts.filter(p => p[1] >= roofY - .05).map(p => p[0]), x0 = Math.min(...xs), x1 = Math.max(...xs);
  gs.push(slab([[x1 + .03, roofY - .04], [x1 - .02, roofY + .04], [x0 + .02, roofY + .04], [x0 - .03, roofY - .04]], W - .22, BODY, .06));
}
// wheels: each one carries its hub centre (aWh: x, y, z, 1 = rear / 2 = front, steers) so the shader can spin it as the
// car rolls and turn the front ones with the steering. The hub's spokes alternate chrome and dark so the spin shows.
const wh = (g, x, y, z, front) => { const n = g.attributes.position.count, a = new Float32Array(n * 4); for (let i = 0; i < n; i++) a.set([x, y, z, front ? 2 : 1], i * 4); g.setAttribute('aWh', new THREE.BufferAttribute(a, 4)); return g; };
function wheels(geos, xs, w, r = .34) {
  const tire = new THREE.CylinderGeometry(r, r, .24, 14, 1, true).rotateX(Math.PI / 2), hub = new THREE.CircleGeometry(r * .62, 10);
  xs.forEach((x, k) => { for (const s of [-1, 1]) {
    geos.push(wh(paint(tire.clone().translate(x, r, s * (w / 2 - .16)), DARK), x, r, s * (w / 2 - .16), k === 0));
    const hb = paint(hub.clone().rotateY(s < 0 ? Math.PI : 0).translate(x, r, s * (w / 2 - .04)), CHROME), c = hb.attributes.color;
    for (let t = 0; t < c.count / 3; t++) if (t % 2) for (let v = 0; v < 3; v++) c.setXYZ(t * 3 + v, .12, .12, .13);
    geos.push(wh(hb, x, r, s * (w / 2 - .04), k === 0));
  } });
}
function lamps(geos, L, W, yh, yt, rear = -L / 2, front = L / 2) {
  for (const s of [-1, 1]) {
    part(geos, .08, .14, .36, front, yh, s * (W / 2 - .3), HEAD, 1);
    part(geos, .08, .16, .3, rear, yt, s * (W / 2 - .26), TAIL, 2);
    part(geos, .09, .1, .12, front - .02, yh, s * (W / 2 - .06), AMBER, s < 0 ? 3 : 4);    // blinkers: left side is -z
    part(geos, .09, .1, .1, rear + .01, yt + .13, s * (W / 2 - .08), AMBER, s < 0 ? 3 : 4);
  }
}
function mirrors(geos, x, y, W) { for (const s of [-1, 1]) part(geos, .12, .12, .2, x, y, s * (W / 2 + .07), BODY); }
// trucks, vans and buses: tall black mirror heads on arms standing out from the cab doors
function bigMirrors(geos, x, y, W) {
  for (const s of [-1, 1]) {
    part(geos, .05, .05, .42, x, y + .32, s * (W / 2 + .16), DARK); part(geos, .05, .05, .42, x, y - .2, s * (W / 2 + .16), DARK);
    part(geos, .1, .62, .2, x - .04, y + .06, s * (W / 2 + .4), DARK);
    part(geos, .02, .52, .15, x - .1, y + .06, s * (W / 2 + .4), [.45, .5, .55], RAW);
  }
}
export function vehicleGeos() {
  const make = fn => { const geos = []; fn(geos); for (const g of geos) if (!g.attributes.aWh) g.setAttribute('aWh', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 4), 4)); const g = mergeGeometries(geos); g.computeBoundingSphere(); return g; };
  return {
    car: make(gs => {   // sedan
      const L = 4.6, W = 1.82, h = L / 2; WARP = carWarp(L, .95, 1.42);
      gs.push(slab(smoothP([[-h, .34], [h - .08, .34], [h, .5], [h - .05, .74], [h - .9, .86], [1.05, .98], [-1.35, 1.0], [-h + .1, .94], [-h, .7]], 1), W, BODY, .12));
      cabin(gs, smoothP([[1.12, .95], [.32, 1.41], [-.78, 1.41], [-1.42, .97]], 1), W, 1.4); WARP = null;
      part(gs, .16, .2, W * .96, h - .03, .45, 0, DARK); part(gs, .16, .2, W * .96, -h + .03, .45, 0, DARK);
      lamps(gs, L, W, .7, .82); mirrors(gs, .9, 1.05, W - .1); wheels(gs, [1.38, -1.4], W);
    }),
    hatch: make(gs => {
      const L = 4.2, W = 1.78, h = L / 2; WARP = carWarp(L, .95, 1.43);
      gs.push(slab(smoothP([[-h, .34], [h - .08, .34], [h, .5], [h - .05, .74], [h - .75, .86], [.9, .98], [-h + .1, 1.0], [-h, .7]], 1), W, BODY, .12));
      cabin(gs, smoothP([[.97, .95], [.2, 1.44], [-1.55, 1.43], [-h + .12, .97]], 1), W, 1.42); WARP = null;
      part(gs, .16, .2, W * .96, h - .03, .45, 0, DARK); part(gs, .16, .2, W * .96, -h + .03, .45, 0, DARK);
      lamps(gs, L, W, .7, .92); mirrors(gs, .75, 1.05, W - .1); wheels(gs, [1.28, -1.3], W, .32);
    }),
    suv: make(gs => {
      const L = 4.85, W = 1.96, h = L / 2; WARP = carWarp(L, 1.15, 1.74);
      gs.push(slab(smoothP([[-h, .42], [h - .1, .42], [h, .6], [h - .04, .95], [h - .85, 1.08], [1.1, 1.18], [-h, 1.2], [-h, .7]], 1), W, BODY, .13));
      cabin(gs, smoothP([[1.16, 1.15], [.55, 1.73], [-h + .2, 1.73], [-h + .06, 1.17]], 1), W, 1.72); WARP = null;
      part(gs, .18, .26, W * .97, h - .04, .55, 0, DARK); part(gs, .18, .26, W * .97, -h + .04, .55, 0, DARK);
      part(gs, L * .55, .05, W * .7, -.3, 1.77, 0, DARK);   // roof rails
      lamps(gs, L, W, .92, 1.05); mirrors(gs, .95, 1.25, W - .1); wheels(gs, [1.45, -1.5], W, .39);
    }),
    pickup: make(gs => {   // full-size pickup: cab and an open bed
      const L = 5.3, W = 2.0, h = L / 2; WARP = carWarp(L, 1.22, 1.85);
      gs.push(slab(smoothP([[-.55, .45], [h - .1, .45], [h, .65], [h - .02, 1.12], [h - 1.0, 1.2], [1.05, 1.25], [-.55, 1.25]], 1), W, BODY, .12));
      cabin(gs, smoothP([[1.1, 1.22], [.55, 1.85], [-.45, 1.85], [-.55, 1.22]], 1), W, 1.84); WARP = null;
      gs.push(slab([[-h, .5], [-.55, .5], [-.55, 1.18], [-h, 1.18]], W, BODY, .05));
      part(gs, h - .65, .04, W - .24, -(h + .55) / 2 - .02, 1.19, 0, [.12, .12, .12]);   // bed floor seen from above
      part(gs, .2, .32, W * .97, h - .05, .62, 0, CHROME, RAW); part(gs, .2, .26, W * .97, -h + .05, .58, 0, DARK);
      lamps(gs, L, W, 1.0, 1.0); mirrors(gs, .9, 1.35, W - .1); wheels(gs, [1.7, -1.75], W, .41);
    }),
    van: make(gs => {   // delivery van
      const L = 5.6, W = 2.05, h = L / 2;
      gs.push(slab([[-h, .42], [h - .1, .42], [h, .6], [h - .05, 1.05], [h - .55, 1.2], [h - 1.05, 2.0], [h - 1.3, 2.45], [-h, 2.45], [-h, .6]], W, BODY));
      gs.push(glass([[h - .55, 1.2], [h - 1.05, 1.98], [h - 1.55, 1.98], [h - 1.55, 1.2]], W - .1, 1.97));
      part(gs, .18, .26, W * .97, h - .04, .55, 0, DARK); part(gs, .18, .26, W * .97, -h + .04, .55, 0, DARK);
      lamps(gs, L, W, .95, 1.1); bigMirrors(gs, h - 1.15, 1.55, W - .1); wheels(gs, [1.75, -1.85], W, .37);
    }),
    truck: make(gs => {   // box truck: a painted cab, a white aluminium box (a stripe in the cab's colour), big mirrors
      const L = 8.5, W = 2.4, h = L / 2, BX = [.93, .93, .91], AL = [.74, .75, .77], SEAM = [.8, .8, .78], bx0 = -h + .05, bx1 = h - 2.3, bl = bx1 - bx0, bc = (bx0 + bx1) / 2;
      // the cab
      gs.push(slab(smoothP([[h - 2.15, .75], [h - .08, .75], [h, .95], [h - .02, 1.55], [h - .3, 1.78], [h - .62, 1.9], [h - .9, 2.78], [h - 1.05, 2.86], [h - 2.15, 2.86]], 1), W - .1, BODY, .1));
      gs.push(glass([[h - .62, 1.95], [h - .9, 2.74], [h - 1.55, 2.74], [h - 1.55, 1.95]], W - .2, 2.73));
      gs.push(slab([[h - 2.15, 2.84], [h - 1.25, 2.84], [h - 1.95, 3.5], [h - 2.15, 3.5]], W - .35, BODY, .05));   // roof fairing up to the box
      part(gs, .05, .5, 1.35, h + .005, 1.3, 0, DARK);                                       // grille
      for (let y = 1.12; y < 1.5; y += .1) part(gs, .06, .025, 1.3, h + .01, y, 0, CHROME, RAW);
      part(gs, .24, .3, W, h + .02, .8, 0, CHROME, RAW);                                       // bumper
      for (const z of [-.5, 0, .5]) part(gs, .1, .07, .14, h - 1.0, 2.9, z, AMBER);           // cab roof markers
      for (const sd of [-1, 1]) {
        part(gs, .5, .07, .3, h - 1.35, .62, sd * (W / 2 - .1), DARK);                       // step
        part(gs, .95, .48, .42, h - 2.05, .78, sd * (W / 2 - .3), sd > 0 ? CHROME : DARK, sd > 0 ? RAW : 0);   // fuel tank / battery box
      }
      part(gs, .13, 1.3, .13, h - 2.22, 3.05, W / 2 - .25, CHROME, RAW);                       // exhaust stack behind the cab
      bigMirrors(gs, h - .7, 2.15, W);
      // the box
      part(gs, bl, 2.55, W, bc, 2.33, 0, BX, RAW);
      part(gs, bl - .1, .02, W - .12, bc, 3.615, 0, [.86, .87, .88], RAW);                     // roof panel
      part(gs, bl + .02, .1, W + .03, bc, 3.56, 0, AL, RAW); part(gs, bl + .02, .16, W + .03, bc, 1.1, 0, AL, RAW);   // top and bottom rails
      for (const x of [bx0, bx1]) for (const sd of [-1, 1]) part(gs, .09, 2.55, .09, x, 2.33, sd * W / 2, AL, RAW);   // corner posts
      for (let x = bx0 + 1.2; x < bx1 - .3; x += 1.2) part(gs, .04, 2.3, W + .012, x, 2.33, 0, SEAM, RAW);           // panel seams
      part(gs, bl - .4, .32, W + .02, bc, 1.6, 0, BODY);                                       // the stripe (the cab's colour)
      part(gs, .03, 2.25, W - .3, bx0 - .015, 2.28, 0, [.82, .82, .8], RAW);                   // roll-up door
      for (let y = 1.3; y < 3.4; y += .28) part(gs, .035, .03, W - .3, bx0 - .02, y, 0, [.62, .62, .62], RAW);
      part(gs, .04, .08, .5, bx0 - .03, 1.5, 0, DARK);                                         // door handle
      // underneath: frame, rear bumper bar, mud flaps
      part(gs, L - .5, .26, 1.0, 0, .78, 0, DARK);
      part(gs, .14, .16, W - .2, bx0 + .05, .62, 0, DARK);
      for (const sd of [-1, 1]) part(gs, .04, .55, .5, -3.95, .5, sd * (W / 2 - .35), DARK);
      lamps(gs, L, W, .98, 1.15, bx0 - .03); wheels(gs, [3.0, -2.2, -3.4], W, .5);
    }),
    police: make(gs => {   // a police utility vehicle: black and white, light bar on the roof, push bar
      const L = 4.95, W = 2.0, h = L / 2, K = [.04, .045, .05], Wt = [.95, .95, .95]; WARP = carWarp(L, 1.15, 1.74);
      gs.push(slab(smoothP([[-h, .42], [h - .1, .42], [h, .6], [h - .04, .95], [h - .85, 1.08], [1.1, 1.18], [-h, 1.2], [-h, .7]], 1), W, K, .13));
      gs.push(slab([[-1.3, .62], [1.0, .62], [1.0, 1.12], [-1.3, 1.12]], W + .03, Wt, .02));   // white doors
      cabin(gs, smoothP([[1.16, 1.15], [.55, 1.73], [-h + .2, 1.73], [-h + .06, 1.17]], 1), W, 1.72); WARP = null;
      part(gs, 2.2, .05, W - .26, -.4, 1.765, 0, Wt);                                // white roof
      part(gs, .3, .14, W * .75, -.05, 1.84, 0, [.12, .12, .14]);                    // light bar
      for (const sd of [-1, 1]) part(gs, .26, .12, W * .34, -.05, 1.86, sd * W * .2, sd < 0 ? [1, .1, .08] : [.15, .3, 1], sd < 0 ? 5 : 6);
      part(gs, .2, .44, W * .7, h + .08, .72, 0, K);                                  // push bar
      part(gs, .18, .26, W * .97, -h + .04, .55, 0, K);
      lamps(gs, L, W, .92, 1.05); mirrors(gs, .95, 1.25, W - .1); wheels(gs, [1.45, -1.5], W, .39);
    }),
    ems: make(gs => {   // ambulance: cab and a white box with a red band and lights on the corners
      const L = 6.4, W = 2.2, h = L / 2, Rd = [.75, .06, .05], Wt = [.96, .96, .95];
      gs.push(slab([[h - 2.0, .5], [h - .1, .5], [h, .7], [h - .05, 1.2], [h - .5, 1.35], [h - .9, 2.1], [h - 2.0, 2.1]], W - .1, Wt));
      gs.push(glass([[h - .5, 1.35], [h - .9, 2.0], [h - 1.5, 2.0], [h - 1.5, 1.35]], W - .2, 1.99));
      part(gs, 4.3, 2.35, W, -h + 2.15, 1.75, 0, Wt);
      part(gs, 4.32, .32, W + .02, -h + 2.15, 1.45, 0, Rd);
      for (const sd of [-1, 1]) { part(gs, .22, .16, .3, h - 2.0, 2.96, sd * (W / 2 - .2), sd < 0 ? [1, .1, .08] : [1, .1, .08], 5); part(gs, .22, .16, .3, -h + .1, 2.96, sd * (W / 2 - .2), [1, .1, .08], 6); }
      part(gs, L, .3, W * .85, 0, .55, 0, DARK);
      lamps(gs, L, W, .95, 1.2); bigMirrors(gs, h - .95, 1.65, W - .1); wheels(gs, [h - 1.0, -h + 1.3], W, .42);
    }),
    fire: make(gs => {   // fire engine: red, chrome, a ladder on top
      const L = 10, W = 2.5, h = L / 2, Rd = [.62, .04, .03], Ch = [.7, .7, .72];
      gs.push(slab([[h - 2.4, .7], [h - .05, .7], [h, .95], [h - .05, 2.0], [h - .3, 2.9], [h - 2.4, 2.9]], W, Rd, .1));
      gs.push(glass([[h - .1, 1.95], [h - .3, 2.75], [h - 1.0, 2.75], [h - 1.0, 1.95]], W - .1, 2.74));
      part(gs, L - 2.5, 2.3, W, -1.2, 1.85, 0, Rd);
      part(gs, L - 2.6, .1, W + .04, -1.2, 1.3, 0, Ch); part(gs, L - 2.6, .1, W + .04, -1.2, 2.4, 0, Ch);
      for (const sd of [-1, 1]) part(gs, L - 1.0, .1, .08, -.6, 3.25, sd * .42, Ch);                       // ladder rails
      for (let x = -h + .7; x < h - 1.2; x += .7) part(gs, .06, .06, .84, x, 3.25, 0, Ch);                 // rungs
      part(gs, .3, .16, W * .8, h - 1.4, 3.0, 0, [.12, .12, .14]);
      for (const sd of [-1, 1]) part(gs, .26, .14, W * .32, h - 1.4, 3.06, sd * W * .2, [1, .1, .08], sd < 0 ? 5 : 6);
      part(gs, .25, .4, W * .9, h + .05, .9, 0, Ch);
      lamps(gs, L, W, 1.1, 1.1); bigMirrors(gs, h - .55, 2.2, W); wheels(gs, [h - 1.6, -h + 2.6, -h + 1.4], W, .52);
    }),
    bike: make(gs => {   // a cyclist: a bicycle (the frame takes the paint colour) and a rider in a helmet, leaning forward
      const D = [.1, .1, .11], SK = [.72, .52, .4], SH = [.2, .3, .5];
      wheels(gs, [.52, -.52], .12, .33);
      part(gs, 1.0, .05, .05, 0, .62, 0, BODY); part(gs, .05, .5, .05, -.18, .55, 0, BODY); part(gs, .05, .55, .05, .42, .6, 0, BODY); part(gs, .05, .05, .5, .45, .9, 0, D); part(gs, .22, .05, .12, -.22, .82, 0, D);
      part(gs, .3, .55, .34, -.12, 1.18, 0, SH); part(gs, .16, .5, .14, -.18, .6, .12, [.15, .15, .2]); part(gs, .16, .5, .14, -.18, .6, -.12, [.15, .15, .2]);
      part(gs, .42, .09, .09, .18, 1.25, .17, SH); part(gs, .42, .09, .09, .18, 1.25, -.17, SH); part(gs, .18, .2, .18, 0, 1.55, 0, SK); part(gs, .26, .12, .24, -.01, 1.66, 0, [.85, .2, .1]);
    }),
    semi: make(gs => {   // a semi tractor (its origin is the fifth wheel's kingpin; the cab ahead of it): a long hood, a sleeper, chrome stacks
      const W = 2.5, Bd = BODY, Ch = [.72, .72, .74];
      gs.push(slab([[.2, .7], [3.9, .7], [4.05, 1.0], [4.0, 1.9], [3.0, 2.05], [2.6, 3.05], [.9, 3.25], [.3, 3.25], [.2, 1.1]], W - .1, Bd, .1));
      gs.push(glass([[2.95, 2.1], [2.6, 2.95], [1.9, 2.95], [1.9, 2.1]], W - .2, 2.94));
      part(gs, 4.6, .35, 1.1, 1.7, .55, 0, DARK);                                              // chassis rails
      part(gs, 1.4, .12, 2.2, -.1, 1.15, 0, [.2, .2, .22]);                                   // the fifth wheel plate
      for (const sd of [-1, 1]) { part(gs, .14, 1.9, .14, .85, 2.9, sd * 1.05, Ch, RAW); part(gs, 1.1, .5, .55, 2.6, .9, sd * 1.08, Ch, RAW); }   // exhaust stacks, fuel tanks
      part(gs, .25, .5, W * .9, 4.05, .85, 0, Ch, RAW);                                        // grille and bumper
      lamps(gs, 8.1, W, 1.0, 1.0, -.2, 4.05); bigMirrors(gs, 2.85, 2.3, W); wheels(gs, [3.4, -.1, -1.5], W, .52);
    }),
    trailer: make(gs => {   // a 53 ft box trailer (origin at its kingpin, the trailer behind it along -x)
      const L = 14.6, W = 2.55;
      part(gs, L, 2.75, W, -L / 2 + .9, 2.65, 0, [.94, .94, .93]);
      part(gs, L, .2, W * .9, -L / 2 + .9, 1.2, 0, DARK);
      for (const sd of [-1, 1]) part(gs, L - 1, .08, .02, -L / 2 + .9, 1.45, sd * (W / 2 + .01), [.85, .2, .1]);   // reflective tape
      part(gs, .12, .9, .12, -1.5, .7, 1, [.4, .4, .42]); part(gs, .12, .9, .12, -1.5, .7, -1, [.4, .4, .42]);   // landing gear
      lamps(gs, 2 * (L - .9), W, 1.0, 1.2, -L + .9, 99); wheels(gs, [-L + 2.6, -L + 3.9], W, .5);
    }),
    bus: make(gs => {   // yellow school bus with a hood
      const L = 12, W = 2.5, h = L / 2;
      gs.push(slab([[-h, .55], [h - .05, .55], [h, .8], [h - .05, 1.35], [h - 1.3, 1.45], [h - 1.45, 2.95], [-h, 2.95], [-h, .6]], W, BODY, .1));
      part(gs, L - 1.6, .7, W + .04, -.75, 2.05, 0, GLASS);                 // window band
      part(gs, .1, .9, W * .85, h - 1.42, 2.1, 0, GLASS);                    // windscreen
      part(gs, L - 1.4, .12, W + .05, -.65, 1.55, 0, DARK); part(gs, L - 1.4, .12, W + .05, -.65, 1.25, 0, DARK);   // black rub rails
      part(gs, L - 1.5, .06, W * .8, -.7, 2.97, 0, [.95, .95, .92]);         // white roof
      lamps(gs, L, W, 1.0, 1.4); bigMirrors(gs, h - .3, 1.9, W); wheels(gs, [h - 2.0, -h + 3.0], W, .52);
    }),
  };
}
// ---------- vehicles modelled in Blender (tools/blender/vehicles.py -> assets/models/vehicles.glb) ----------
// The GLB holds objects named "<look>|<part>" (full detail) and "<look>@1|<part>" (fewer triangles, for cars further off).
// A part's material name says what it is: paint (tinted with the car's colour), L1..L6 lamps (head, tail, left/right blinker,
// red/blue emergency), rev (reversing lamp), anything else keeps its own colour, roughness and metal (aRM).
// Wheels are parts named wheelF.. / wheelR..: each keeps its hub centre (aWh) so the shader can spin and steer it.
const WHITE_TOP = [.68, .6];   // a white body's top: its colour (share of the model's white) and roughness
const LAMP = { L1: 1, L2: 2, L3: 3, L4: 4, L5: 5, L6: 6, rev: 8 };
// read a GLB: calls each(look, part, prims) for every node named "<look>|<part>"; prims = [{ nm: material name, pb: its
// colour/roughness/metal, g: the geometry (position, normal, index) already moved into place }]
export function readGLB(buf, each) {
  const dv = new DataView(buf), td = new TextDecoder();
  if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('not a GLB');
  let o = 12, json = null, bin = null;
  while (o < buf.byteLength) {
    const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
    if (type === 0x4E4F534A) json = JSON.parse(td.decode(new Uint8Array(buf, o + 8, len))); else if (type === 0x004E4942) bin = o + 8;
    o += 8 + len;
  }
  // an accessor as plain numbers (16/8-bit packed values, KHR_mesh_quantization, are turned back into floats)
  const acc = i => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView], k = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array, 5122: Int16Array, 5120: Int8Array }[a.componentType];
    const sz = T.BYTES_PER_ELEMENT, stride = v.byteStride || k * sz, o0 = bin + (v.byteOffset || 0) + (a.byteOffset || 0);
    const out = new (T === Uint16Array || T === Uint32Array || T === Uint8Array ? Uint32Array : Float32Array)(a.count * k);
    const sc = !a.normalized ? 1 : T === Int16Array ? 1 / 32767 : T === Int8Array ? 1 / 127 : T === Uint16Array ? 1 / 65535 : T === Uint8Array ? 1 / 255 : 1;
    const get = { 1: (o) => T === Int8Array ? dv.getInt8(o) : dv.getUint8(o), 2: (o) => T === Int16Array ? dv.getInt16(o, true) : dv.getUint16(o, true), 4: (o) => T === Float32Array ? dv.getFloat32(o, true) : dv.getUint32(o, true) }[sz];
    for (let e = 0; e < a.count; e++) for (let c = 0; c < k; c++) { const x = get(o0 + e * stride + c * sz) * sc; out[e * k + c] = a.normalized ? Math.max(-1, x) : x; }
    return out;
  };
  const visit = (ni, parent) => {
    const nd = json.nodes[ni], m = new THREE.Matrix4();
    if (nd.matrix) m.fromArray(nd.matrix); else m.compose(new THREE.Vector3(...(nd.translation || [0, 0, 0])), new THREE.Quaternion(...(nd.rotation || [0, 0, 0, 1])), new THREE.Vector3(...(nd.scale || [1, 1, 1])));
    if (parent) m.premultiply(parent);
    if (nd.mesh !== undefined && nd.name && nd.name.includes('|')) {
      const [look, part] = nd.name.split('|'), prims = [];
      for (const pr of json.meshes[nd.mesh].primitives) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(acc(pr.attributes.POSITION), 3)); g.setAttribute('normal', new THREE.BufferAttribute(acc(pr.attributes.NORMAL), 3));
        if (pr.indices !== undefined) g.setIndex(new THREE.BufferAttribute(acc(pr.indices), 1));
        if (pr.attributes.TEXCOORD_0 !== undefined) g.setAttribute('uv', new THREE.BufferAttribute(acc(pr.attributes.TEXCOORD_0), 2));
        if (pr.attributes.COLOR_0 !== undefined) { const a = acc(pr.attributes.COLOR_0), k = json.accessors[pr.attributes.COLOR_0].type === 'VEC4' ? 4 : 3, n = a.length / k, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set([a[i * k], a[i * k + 1], a[i * k + 2]], i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
        g.applyMatrix4(m);   // (normals too, by the inverse transpose, normalised)
        const mt = (json.materials || [])[pr.material] || {};
        prims.push({ nm: (mt.name || '').replace(/\.\d+$/, ''), pb: mt.pbrMetallicRoughness || {}, g });
      }
      each(look, part, prims);
    }
    for (const c of nd.children || []) visit(c, m);
  };
  for (const ni of json.scenes[json.scene || 0].nodes) visit(ni, null);
}
const joinParts = parts => { const out = {}; for (const [look, gs] of Object.entries(parts)) { const g = mergeGeometries(gs); g.computeBoundingSphere(); out[look] = g; } return out; };
// Wipers: the blades modelled on each car's cowl (material 'trim', across the foot of the windscreen) are found here and
// given their pivot and the slope of the glass (aWh = pivot, 10 + rake; 20 + rake on the back window), so the shader can
// sweep them across the glass (aWheel.z = where the wipers are in their cycle, from game.js). The model's own blades sit
// at WIPE[look] (x, height, slope of the windscreen in radians up from flat, as measured off the model's glass);
// hatchbacks, SUVs and police cars also get a wiper on the back window (WIPE_R: pivot x, height, slope, blade length:
// short enough to stay on the glass standing straight up).
const WIPE = { car: [1.08, .99, .6], hatch: [.95, .99, .65], suv: [1.15, 1.2, .72], police: [1.15, 1.2, .79], pickup: [1.14, 1.28, .95], van: [2.12, 1.35, 1.04] };
const WIPE_R = { hatch: [-2.015, 1.146, .9, .35], suv: [-2.345, 1.33, 1.08, .43], police: [-2.395, 1.32, 1.08, .43] };
function tagWipers(look, g) {
  const w = WIPE[look], P = g.attributes.position, wa = g.attributes.aWh; if (!w || !P || !wa) return null;
  const sides = [[], []], piv = [];
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    if (Math.abs(x - w[0]) < .045 && y > w[1] - .02 && y < w[1] + .04 && Math.abs(z) < .8) sides[z < .025 ? 0 : 1].push(i); }
  for (const L of sides) {
    if (L.length < 4) continue;
    let z0 = 1e9, cx = 0, cy = 0; for (const i of L) { z0 = Math.min(z0, P.getZ(i)); cx += P.getX(i); cy += P.getY(i); }
    cx /= L.length; cy /= L.length; piv.push([cx, cy, z0 + .03]);
    for (const i of L) wa.setXYZW(i, cx, cy, z0 + .03, 10 + w[2]);   // (pivot at the driver's end of each blade)
  }
  return piv.length === 2 ? piv : null;
}
function rearWiper(look, like) {
  const w = WIPE_R[look]; if (!w) return null;
  const [x, y, r, L] = w, gs = [new THREE.BoxGeometry(.024, .022, L).translate(0, 0, L / 2 + .02), new THREE.BoxGeometry(.045, .04, .06)];   // blade (resting along the bottom of the glass), the pivot cap
  const g = mergeGeometries(gs.map(b => b.toNonIndexed())).rotateZ(r).translate(x, y, 0);   // (lying on the glass)
  const n = g.attributes.position.count, c = new Float32Array(n * 3).fill(.022), l = new Float32Array(n).fill(7), rm = new Float32Array(n * 2), wa = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { rm.set([.55, 0], i * 2); wa.set([x, y, 0, 20 + r], i * 4); }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('aLight', new THREE.BufferAttribute(l, 1)); g.setAttribute('aRM', new THREE.BufferAttribute(rm, 2)); g.setAttribute('aWh', new THREE.BufferAttribute(wa, 4));
  for (const k of Object.keys(g.attributes)) if (!like.attributes[k]) g.deleteAttribute(k);
  for (const k of Object.keys(like.attributes)) if (!g.attributes[k]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * like.attributes[k].itemSize), like.attributes[k].itemSize));
  return like.index ? g.setIndex([...Array(n).keys()]) : g;
}
// Rain on the glass: every window beads up in the rain (the shader finds which window a bit of glass is in from its
// slope), and where a wiper has just been it's clear. The glass carries its wipers: aWh = the left front pivot (x, height,
// z), w = 40 + the gap to the right pivot in 2 cm steps + the windscreen's slope / 2 (500: none); its colour = the back
// wiper's pivot x, height, and its blade length in cm + the back window's slope / 10 (the glass's own colour is set in
// the shader).
function wetGlass(look, g, piv) {
  const wa = g.attributes.aWh, c = g.attributes.color, F = WIPE[look], R = WIPE_R[look];
  for (let i = 0; i < wa.count; i++) {
    if (piv && F) wa.setXYZW(i, piv[0][0], piv[0][1], piv[0][2], 40 + Math.round((piv[1][2] - piv[0][2]) / .02) + F[2] / 2); else wa.setXYZW(i, 0, 0, 0, 500);
    if (R) c.setXYZ(i, R[0], R[1], Math.round(R[3] * 100) + R[2] / 10); else c.setXYZ(i, 0, 0, 0);
  }
}
export function glbVehicles(buf) {
  const parts = {}, piv = {}, glass = {};
  readGLB(buf, (look, part, prims) => {
    // wheels (parts named wheelF.. / wheelR..) carry their hub centre so the shader can spin them; F = steers
    let hub = null;
    if (/^wheel[FR]/.test(part)) { const b = new THREE.Box3(); for (const { g } of prims) { g.computeBoundingBox(); b.union(g.boundingBox); } hub = b.getCenter(new THREE.Vector3()); }
    for (const { nm, pb, g } of prims) {
      const bc = pb.baseColorFactor || [1, 1, 1, 1], n = g.attributes.position.count, c = new Float32Array(n * 3), l = new Float32Array(n), rm = new Float32Array(n * 2), wa = new Float32Array(n * 4);
      const paintIt = nm === 'paint', lk = paintIt ? 0 : LAMP[nm] || 7, rough = paintIt ? 0 : Math.max(.02, pb.roughnessFactor ?? 1), metal = nm === 'glass' ? -1 : pb.metallicFactor ?? 1;   // (metal -1 = glass, for the rain on it)
      const N = g.attributes.normal;
      for (let i = 0; i < n; i++) {
        if (paintIt) c.set([1, 1, 1], i * 3); else c.set([bc[0], bc[1], bc[2]], i * 3); l[i] = lk; rm[i * 2] = rough; rm[i * 2 + 1] = metal;
        // the roof of a white body (the school bus's roof, a box truck's or an ambulance's top) is weathered: the model's
        // white (.86, a fresh side panel) on a flat top square to the midday sun came out as a blank white block from above
        if (nm === 'white' && N && N.getY(i) > .6) { c.set([bc[0] * WHITE_TOP[0], bc[1] * WHITE_TOP[0], bc[2] * WHITE_TOP[0]], i * 3); rm[i * 2] = WHITE_TOP[1]; }
        if (hub) wa.set([hub.x, hub.y, hub.z, part[5] === 'F' ? 2 : 1], i * 4);
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('aLight', new THREE.BufferAttribute(l, 1)); g.setAttribute('aRM', new THREE.BufferAttribute(rm, 2)); g.setAttribute('aWh', new THREE.BufferAttribute(wa, 4));
      if (nm === 'trim' && !look.includes('@')) { const p = tagWipers(look, g); if (p) piv[look] = p; }
      if (nm === 'glass' && !look.includes('@')) (glass[look] || (glass[look] = [])).push(g);
      (parts[look] || (parts[look] = [])).push(g);
    }
  });
  for (const [look, gs] of Object.entries(glass)) for (const g of gs) wetGlass(look, g, piv[look]);
  for (const look of Object.keys(WIPE_R)) if (parts[look]) { const g = rearWiper(look, parts[look][0]); if (g) parts[look].push(g); }
  return joinParts(parts);
}
// people modelled in Blender (tools/blender/people.py -> assets/models/people.glb): "walker" and "seated"; parts legL/legR/armL/armR
// swing (aPart 1-4, as in personGeo), materials are the colour slots (aKind: shirt 0, skin 1, pants 2, hair 3, shoes 4)
const KIND = { shirt: 0, skin: 1, pants: 2, hair: 3, shoes: 4 }, SWING = { legL: 1, legR: 2, armL: 3, armR: 4 };
let PEOPLE = null;
export function glbPeople(buf) {
  const parts = {};
  readGLB(buf, (look, part, prims) => {
    const sw = look === 'walker' ? SWING[part.slice(0, 4)] || 0 : 0;
    for (const { nm, g } of prims) {
      const n = g.attributes.position.count;
      g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(sw), 1)); g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(n).fill(KIND[nm] ?? 0), 1));
      (parts[look] || (parts[look] = [])).push(g);
    }
  });
  return PEOPLE = joinParts(parts);
}
// street furniture modelled in Blender (tools/blender/props.py -> assets/models/props.glb): one model per prop, coloured
// per vertex from its parts' materials
export function glbProps(buf) {
  const parts = {};
  readGLB(buf, (look, part, prims) => {
    for (const { pb, g } of prims) {
      const bc = pb.baseColorFactor || [1, 1, 1, 1], n = g.attributes.position.count, c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.set([bc[0], bc[1], bc[2]], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3)); (parts[look] || (parts[look] = [])).push(g);
    }
  });
  return joinParts(parts);
}
// trees grown in Blender (tools/blender/trees.py -> assets/models/trees.glb): live oaks oakA-C, Ashe junipers cedarA-B, each a
// crown (leaf cards: uv into the leaf texture, shade in the vertex colour) and the wood (trunk and limbs)
let TREES = null;
export function glbTrees(buf) {
  const parts = {};
  readGLB(buf, (look, part, prims) => { for (const { g } of prims) (parts[look] || (parts[look] = {}))[part] = g; });
  const out = {};
  for (const [k, p] of Object.entries(parts)) if (p.crown && p.wood && p.crown.attributes.uv && p.crown.attributes.color) {
    for (const g of [p.crown, p.wood]) g.computeBoundingSphere();
    const uv = p.crown.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));   // (glTF counts v from the top; the leaf texture from the bottom)
    out[k] = { crown: p.crown, wood: p.wood };
  }
  return TREES = out;
}
// swap an instanced mesh's model, keeping its per-instance attributes
export function swapGeo(m, g) {
  const ng = g.clone(), old = m.geometry;
  for (const [k, a] of Object.entries(old.attributes)) if (a.isInstancedBufferAttribute) ng.setAttribute(k, a);
  m.geometry = ng; old.dispose();
}
// swap a fleet's models for the Blender ones (keeping the per-car attributes)
export function refit(fleet, geos) {
  for (const [k, m] of Object.entries(fleet)) {
    const g = geos[k]; if (!g) continue;
    const ng = g.clone(), old = m.geometry;
    for (const a of ['aBrake', 'aWheel']) if (old.attributes[a]) ng.setAttribute(a, old.attributes[a]);
    m.geometry = ng; old.dispose();
  }
}
export function vehicleMaterial(U, fine = true) {
  const m = fine ? new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: .32, metalness: .35, clearcoat: .9, clearcoatRoughness: .12 }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .3, metalness: .4 });
  m.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.uNight; sh.uniforms.uTime = U.uTime; sh.uniforms.uRainA = U.uRainA || { value: 0 };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aLight; attribute float aBrake; attribute vec2 aRM; varying float vLight; varying float vBrake; varying vec3 vOp; varying vec2 vRM;\n#ifdef WHEELS\nattribute vec4 aWh; attribute vec3 aWheel; varying vec4 vGl; varying float vWp;\n#endif')
      .replace('#include <color_vertex>', `#include <color_vertex>
        #if defined(USE_INSTANCING_COLOR) && defined(USE_COLOR)
        if (aLight > .5) vColor.xyz = color.xyz;
        #endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLight = aLight; vBrake = aBrake; vOp = position; vRM = aRM;
        #ifdef WHEELS
        vGl = aWh; vWp = aWheel.z;
        if (aWh.w > 9.5 && aWh.w < 29.5) {   // a wiper blade: swept across the glass about its pivot (the windscreen's, or the back window's, slope)
          float rear = step(19.5, aWh.w), rk = aWh.w - 10. - 10. * rear, cr = cos(rk), sr = sin(rk);
          vec3 u = vec3(mix(-cr, cr, rear), sr, 0.), nn = vec3(mix(sr, -sr, rear), cr, 0.);   // up the glass; out of it
          #ifdef USE_INSTANCING
          vec4 wq = modelMatrix * instanceMatrix * vec4(aWh.xyz, 1.);
          #else
          vec4 wq = modelMatrix * vec4(aWh.xyz, 1.);
          #endif
          float wk = max(1.9, distance(wq.xyz, cameraPosition) * .06);   // (a little chunkier than life, and never under about two pixels wide: they read from the chase camera)
          vec3 p = transformed - aWh.xyz; float a = p.z, cu = dot(p, u) * wk, cn = dot(p, nn) * 1.5;
          // aWheel.z = the share of each cycle spent sweeping (x 100, whole part) + how far through the cycle; 0 = off
          float f = floor(aWheel.z) * .01, us = f > 0. ? fract(aWheel.z) / f : 2.;
          float th = (us < 1. ? .81 - .81 * cos(us * 6.2832) : 0.) * (1. + .65 * rear), c = cos(th), s = sin(th);
          transformed = aWh.xyz + vec3(0., 0., a * c - cu * s) + u * (a * s + cu * c) + nn * (cn + .014 * step(.01, th));
        } else
        if (aWh.w > .5 && aWh.w < 2.5) {   // a wheel: spin it about its axle as the car rolls; the front ones also turn with the steering
          vec3 p = transformed - aWh.xyz; float a = -aWheel.x, cs = cos(a), sn = sin(a);
          p.xy = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
          if (aWh.w > 1.5) { float st = aWheel.y, c2 = cos(st), s2 = sin(st); p.xz = vec2(p.x * c2 + p.z * s2, -p.x * s2 + p.z * c2); }
          transformed = aWh.xyz + p;
        }
        #endif`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uNight; uniform float uTime; uniform float uRainA; varying float vLight; varying float vBrake; varying vec3 vOp; varying vec2 vRM;
      #ifdef WHEELS
      varying vec4 vGl; varying float vWp;
      // how long ago (in sweeps, about a second each) a wiper last went over the glass at d from its pivot: blade length L,
      // sweeping from along the bottom of the glass (+z) up toward u, as far as th; tc = time into its cycle of C; 1e3 = never
      float wipeT(vec3 d, vec3 u, float L, float th, float tc, float C) {
        float a = d.z, b = dot(d, u); if (a * a + b * b > L * L || b < -.04) return 1e3;
        float phi = atan(max(b, 0.), a); if (phi > th) return 1e3;
        float t1 = acos(clamp(1. - 2. * phi / th, -1., 1.)) / 6.2832, t2 = 1. - t1;   // (up, and back down)
        return tc >= t2 ? tc - t2 : tc >= t1 ? tc - t1 : tc + C - t2;
      }
      #endif`)
      // (models from Blender carry their own roughness and metal per part; the paint keeps the material's, with the clear coat)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (vRM.x > 0.) roughnessFactor = vRM.x;
        #ifdef WHEELS
        vec3 gdx = dFdx(vOp), gdy = dFdy(vOp);   // (worked out for every pixel: derivatives inside a branch aren't to be trusted)
        if (vRM.y < -.5) {   // glass (its colour carries the back wiper: the glass itself is this dark tint)
          diffuseColor.rgb = vec3(.012, .015, .02);
          if (uRainA > 0.) {   // in the rain: beaded with drops that catch the light, clear where a wiper has just been
            vec3 fn = normalize(cross(gdx, gdy));   // (this window's slope, from the glass itself)
            float bead = 1., f = floor(vWp) * .01;
            if (f > 0.) {
              float C = 1. / f, tc = fract(vWp) * C, tw = 1e3;
              if (fn.x > .3 && fn.y > .1 && vGl.w > 39.5 && vGl.w < 499.5) {   // the windscreen: two blades side by side
                float q = vGl.w - 40., rk = fract(q) * 2.; vec3 u = vec3(-cos(rk), sin(rk), 0.), d = vOp - vGl.xyz;
                tw = min(wipeT(d, u, .68, 1.62, tc, C), wipeT(d - vec3(0., 0., floor(q) * .02), u, .68, 1.62, tc, C));
              } else if (fn.x < -.3 && fn.y > .05 && vColor.r < -.5) {   // the back window
                float rb = fract(vColor.b) * 10.; vec3 u = vec3(cos(rb), sin(rb), 0.);
                tw = wipeT(vOp - vec3(vColor.rg, 0.), u, floor(vColor.b) * .01 + .03, 2.67, tc, C);
              }
              bead = clamp(tw / (2.8 - 1.8 * uRainA), 0., 1.);   // (beads back over a second or two, sooner in a downpour)
            }
            // the drops: two sizes, each anywhere in its cell and its own size (no rows)
            float dp = 0.;
            for (int k = 0; k < 2; k++) { float sc = k == 0 ? 41. : 23.; vec3 cq = vOp * sc + float(k) * 3.7, ci = floor(cq); float hh = fract(sin(dot(ci, vec3(12.99, 78.23, 37.71))) * 43758.5);
              float r = .1 + .17 * fract(hh * 91.7); dp = max(dp, smoothstep(r, r * .45, length(fract(cq) - .5 - (fract(hh * vec3(7.1, 13.7, 3.3)) - .5) * (.9 - 2. * r))) * step(k == 0 ? .35 : .72, hh)); }
            dp = mix(dp, .3, smoothstep(.012, .04, length(abs(gdx) + abs(gdy))));   // (far off: an even sheen, no glitter)
            float dr = clamp(bead * min(1., uRainA * 1.6) * (.55 + .9 * dp), 0., 1.);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.1, .11, .125), dr); roughnessFactor = mix(roughnessFactor, .45, dr);
          }
        }
        #endif`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nif (vRM.x > 0.) metalnessFactor = max(vRM.y, 0.);')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nif (vRM.x > 0.) material.clearcoat = 0.;\n#endif')
      // the paint: road dirt and dust splashed up the lower body and sills, a little more on the lighter colours to the eye
      .replace('#include <color_fragment>', `#include <color_fragment>
        { float body = step(vLight, .5) * step(.2, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)));
          float n = fract(sin(dot(floor(vOp.xz * 9.), vec2(12.99, 78.23))) * 43758.5);
          float low = smoothstep(.75, .38, vOp.y) * body;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42, .36, .29), low * (.32 + .18 * n));
          // round 67: a white body's sides (a van's box, a box truck's) came out in daylight as a flat blank white block. A white
          // panel is a little greyer low down (road film below about 2.3 m) and has faint soft streaks running down it from the
          // roof's edge, so its faces read as painted panels. (wb: only near-white body parts; the lamps and glass are left alone)
          float wb = body * smoothstep(.62, .78, min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)));
          float sk = .5 + .5 * sin(vOp.x * 4.3 + vOp.z * 4.3 + 2.1 * sin(vOp.x * 1.3 - vOp.z * 1.1));
          diffuseColor.rgb *= 1. - wb * (.1 * (1. - smoothstep(.7, 2.3, vOp.y)) + .05 * sk * sk * smoothstep(.9, 2., vOp.y)); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float lk = floor(vLight + .5), fl = floor(vBrake + .5), aRMon = step(.001, vRM.x);
        float hl = step(63.5, fl); fl -= 64. * hl; float rv = step(31.5, fl); fl -= 32. * rv;   // headlights on; reversing
        float lt = step(7.5, fl); fl -= 8. * lt;
        float bk = mod(fl, 2.), sg = floor(fl / 2. + .01);
        float hd = 1. - step(.5, abs(lk - 1.)), tl = 1. - step(.5, abs(lk - 2.));
        float haz = 1. - step(.5, abs(sg - 3.));
        float bl = (1. - step(.5, abs(lk - 3.))) * max(1. - step(.5, abs(sg - 1.)), haz) + (1. - step(.5, abs(lk - 4.))) * max(1. - step(.5, abs(sg - 2.)), haz);
        float on = step(.5, fract(uTime * 1.4)), fa = step(.5, fract(uTime * 2.7 + floor(uTime * 1.35) * .5));
        float b5 = 1. - step(.5, abs(lk - 5.)), b6 = 1. - step(.5, abs(lk - 6.)), rl = 1. - step(.5, abs(lk - 8.));
        totalEmissiveRadiance += vec3(1., .93, .78) * hd * (hl * 3. + .12) + vec3(1., .04, .02) * tl * (hl * 1.2 + bk * 2.5 + .05) + vec3(1., .95, .9) * (tl * (1. - aRMon) + rl) * rv * 2.2 + vec3(1., .5, .05) * bl * on * 3.
          + (vec3(1., .06, .03) * b5 * fa + vec3(.12, .3, 1.) * b6 * (1. - fa)) * lt * 9. + (b5 + b6) * .08;`);
  };
  return m;
}
// far-off vehicles (a few pixels on screen): the same size and paint as a plain body, a dark glasshouse on the cars, and
// small head and tail lamps, about a tenth of the triangles of the full models
export function farVehicleGeos(geos) {
  const out = {};
  const box = (x0, x1, y0, y1, z0, z1, rgb, light) => {
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); g.deleteAttribute('uv');
    const n = g.attributes.position.count, c = new Float32Array(n * 3), l = new Float32Array(n).fill(light);
    for (let i = 0; i < n; i++) c.set(rgb, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('aLight', new THREE.BufferAttribute(l, 1)); g.setAttribute('aWh', new THREE.BufferAttribute(new Float32Array(n * 4), 4)); g.setAttribute('aRM', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    return g;
  };
  for (const [k, geo] of Object.entries(geos)) {
    geo.computeBoundingBox(); const b = geo.boundingBox, L = b.max.x - b.min.x, H = b.max.y, x0 = b.min.x, x1 = b.max.x, z0 = b.min.z * .97, z1 = b.max.z * .97;
    const car = ['car', 'hatch', 'suv', 'pickup', 'police'].includes(k), top = car ? .3 + (H - .3) * .55 : H, W = [1, 1, 1], G = [.07, .08, .09], D = [.1, .1, .1];
    const parts = [box(x0, x1, .3, top, z0, z1, W, 0), box(x0 + L * .18, x1 - L * .16, .15, .32, z0 * .9, z1 * .9, D, 7)];   // body, and the dark underside / wheels
    if (car) parts.push(box(x0 + L * .24, x1 - L * .3, top, H, z0 * .86, z1 * .86, G, 7));   // the glasshouse
    if (k !== 'trailer') for (const sd of [-1, 1]) { const zz = sd * (z1 - .35); parts.push(box(x1 - .04, x1 + .02, top - .45, top - .25, zz - .18, zz + .18, [1, 1, .9], 1)); }
    for (const sd of [-1, 1]) { const zz = sd * (z1 - .3); parts.push(box(x0 - .02, x0 + .04, top - .45, top - .25, zz - .16, zz + .16, [.6, .05, .04], 2)); }
    const g = mergeGeometries(parts); g.computeBoundingSphere(); out[k] = g;
  }
  return out;
}
// one instanced mesh per vehicle look; aBrake is per instance (brake lights + 2 * blinker: 1 left, 2 right)
export function makeFleet(geos, mat, max) {
  const out = {};
  mat.defines = { ...(mat.defines || {}), WHEELS: '' }; mat.customProgramCacheKey = () => 'fleet-wheels';
  for (const k of Object.keys(geos)) {
    const geo = geos[k].clone(), brake = new THREE.InstancedBufferAttribute(new Float32Array(max), 1); brake.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aBrake', brake);
    const whl = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3); whl.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aWheel', whl);   // (roll, steer, wipers)
    const m = new THREE.InstancedMesh(geo, mat, max); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.count = 0; m.castShadow = true; m.receiveShadow = false; m.frustumCulled = false;
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    out[k] = m;
  }
  return out;
}
// geometry for the parked cars shares the material, needs aBrake too
// parked cars (there are many): a plainer sedan
export function staticCarGeo() {
  const gs = [], L = 4.6, W = 1.82, h = L / 2;
  gs.push(slab([[-h, .34], [h - .08, .34], [h, .5], [h - .05, .74], [h - .9, .86], [1.05, .98], [-1.35, 1.0], [-h + .1, .94], [-h, .7]], W, BODY, 0));
  gs.push(slab([[1.05, .96], [.32, 1.4], [-.78, 1.4], [-1.35, .98]], W - .2, GLASS, 0));
  part(gs, .5, .04, W - .25, -.25, 1.41, 0, BODY);
  const tire = new THREE.CylinderGeometry(.34, .34, .22, 6, 1, true).rotateX(Math.PI / 2);
  for (const x of [1.38, -1.4]) for (const sd of [-1, 1]) gs.push(paint(tire.clone().translate(x, .34, sd * (W / 2 - .16)), DARK));
  const g = mergeGeometries(gs); g.computeBoundingSphere();
  g.setAttribute('aBrake', new THREE.InstancedBufferAttribute(new Float32Array(20000), 1)); return g;
}

// people: torso, head and hair, legs and arms that swing as they walk (in the shader).
// aPart: 0 still, 1/2 left/right leg, 3/4 left/right arm. aKind: 0 shirt (per-person colour), 1 skin, 2 trousers, 3 hair, 4 shoes
export function personGeo(boxes = false) {
  if (PEOPLE && PEOPLE.walker && !boxes) return PEOPLE.walker.clone();
  const geos = [];
  const add = (g, part, kind) => {
    g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const n = g.attributes.position.count;
    g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1)); g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(n).fill(kind), 1));
    geos.push(g);
  };
  for (const [sd, part] of [[-1, 1], [1, 2]]) {
    add(new THREE.BoxGeometry(.15, .8, .15).translate(0, .5, sd * .09), part, 2);          // leg
    add(new THREE.BoxGeometry(.24, .1, .13).translate(.04, .05, sd * .09), part, 4);       // shoe
  }
  add(new THREE.BoxGeometry(.24, .58, .38).translate(0, 1.18, 0), 0, 0);                    // torso
  add(new THREE.BoxGeometry(.22, .1, .36).translate(0, .93, 0), 0, 2);                      // hips
  for (const [sd, part] of [[-1, 3], [1, 4]]) {
    add(new THREE.BoxGeometry(.11, .3, .11).translate(0, 1.3, sd * .25), part, 0);          // sleeve
    add(new THREE.BoxGeometry(.09, .32, .09).translate(0, .99, sd * .25), part, 1);         // forearm
  }
  add(new THREE.BoxGeometry(.08, .1, .08).translate(0, 1.5, 0), 0, 1);                      // neck
  add(new THREE.SphereGeometry(.115, 7, 5).scale(1, 1.15, .95).translate(0, 1.64, 0), 0, 1); // head
  add(new THREE.SphereGeometry(.122, 7, 3, 0, Math.PI * 2, 0, Math.PI * .5).scale(1.02, 1.1, 1).translate(-.01, 1.66, 0), 0, 3);   // hair
  return mergeGeometries(geos);
}
// someone sitting down (on a bench or at a bus stop): the same parts and colours as a walker, legs bent, arms resting;
// the origin is the seat under them
export function seatedGeo() {
  if (PEOPLE && PEOPLE.seated) return PEOPLE.seated.clone();
  const geos = [];
  const add = (g, part, kind) => {
    g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const n = g.attributes.position.count;
    g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1)); g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(n).fill(kind), 1));
    geos.push(g);
  };
  for (const sd of [-1, 1]) {
    add(new THREE.BoxGeometry(.44, .15, .15).translate(.18, .07, sd * .1), 0, 2);       // thigh
    add(new THREE.BoxGeometry(.15, .44, .15).translate(.36, -.2, sd * .1), 0, 2);      // shin
    add(new THREE.BoxGeometry(.24, .1, .13).translate(.42, -.4, sd * .1), 0, 4);       // shoe
    add(new THREE.BoxGeometry(.11, .3, .11).translate(-.02, .56, sd * .25), 0, 0);     // sleeve
    add(new THREE.BoxGeometry(.3, .09, .09).translate(.12, .38, sd * .2), 0, 1);       // forearm on the lap
  }
  add(new THREE.BoxGeometry(.24, .58, .38).translate(-.04, .43, 0), 0, 0);                    // torso
  add(new THREE.BoxGeometry(.22, .1, .36).translate(-.02, .08, 0), 0, 2);                     // hips
  add(new THREE.BoxGeometry(.08, .1, .08).translate(-.02, .75, 0), 0, 1);                     // neck
  add(new THREE.SphereGeometry(.115, 7, 5).scale(1, 1.15, .95).translate(-.01, .89, 0), 0, 1); // head
  add(new THREE.SphereGeometry(.122, 7, 3, 0, Math.PI * 2, 0, Math.PI * .5).scale(1.02, 1.1, 1).translate(-.02, .91, 0), 0, 3);
  return mergeGeometries(geos);
}
export function personMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: .85 });
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
attribute float aPart; attribute float aKind; attribute vec3 aLook; attribute float aWalk;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { float pp = floor(aPart + .5);
          if (pp > .5) {
            float arm = step(2.5, pp), sd = mod(pp, 2.) > .5 ? 1. : -1.;
            float piv = arm > .5 ? 1.44 : .92, ang = aWalk * (arm > .5 ? -.45 : .4) * sd;   // (legs: a stride of about .7 m, as far as they walk in half a step cycle)
            float cs = cos(ang), sn = sin(ang), yy = transformed.y - piv;
            transformed.xy = vec2(transformed.x * cs - yy * sn, transformed.x * sn + yy * cs + piv);
          } }`)
      .replace('#include <color_vertex>', `#include <color_vertex>
        { float k = floor(aKind + .5);
          vec3 skin = mix(mix(vec3(.93, .74, .6), vec3(.72, .5, .36), smoothstep(0., .5, aLook.x)), vec3(.36, .23, .15), smoothstep(.5, 1., aLook.x));
          float pi = floor(aLook.y * 5.);
          vec3 pants = pi < 1. ? vec3(.1, .15, .28) : pi < 2. ? vec3(.47, .42, .31) : pi < 3. ? vec3(.06, .06, .07) : pi < 4. ? vec3(.28, .29, .31) : vec3(.18, .22, .36);
          float hi = floor(aLook.z * 4.);
          vec3 hair = hi < 1. ? vec3(.05, .04, .035) : hi < 2. ? vec3(.22, .13, .07) : hi < 3. ? vec3(.62, .48, .3) : vec3(.55, .54, .52);
          vec3 pc = k < 1.5 ? skin : k < 2.5 ? pants : k < 3.5 ? hair : vec3(.08, .07, .07);
          #ifdef USE_INSTANCING_COLOR
          vColor = k < .5 ? instanceColor : pc;
          #endif
        }`);
  };
  return m;
}

export function lampGeo() {   // street light: pole + arm + head
  const pole = new THREE.CylinderGeometry(.08, .12, 7.5, 6).translate(0, 3.75, 0), arm = new THREE.BoxGeometry(.08, .08, 1.8).translate(0, 7.4, .9), head = new THREE.BoxGeometry(.32, .14, .7).translate(0, 7.3, 1.7);
  return mergeGeometries([pole.toNonIndexed(), arm.toNonIndexed(), head.toNonIndexed()]);
}
// Traffic lights Texas style: a pole at the kerb with a mast arm over the road and one signal head over each lane
// (black with a yellow-edged backplate); stop signs on the other approaches of plain junctions.
// Returns the static meshes and the lamp positions [{n, L, x, y, z, k}] (k 0 red, 1 yellow, 2 green).
export function buildSignals(net, M) {
  const gs = [], lamps = [], stops = [];
  const P = (g, rgb) => gs.push(paint(g, rgb));
  const POLE = [.36, .37, .38], HEAD = [.05, .05, .05], YEL = [.85, .7, .1];
  for (const n of net.nodes.values()) {
    if (!n.ins || n.ring || n.edges.size < 3) continue;
    const apps = new Map(); for (const L of n.ins) { const k = L.edge.id + ':' + L.dir; if (!apps.has(k)) apps.set(k, []); apps.get(k).push(L); }
    for (const ls of apps.values()) {
      const kerb = ls.find(l => !l.li && !l.pk) || ls[0], e = kerb.edge, hw = halfW(e);
      const p = along(kerb.pts, kerb.cum, kerb.len), h = [p[2], p[3]], r = [-h[1], h[0]], th = Math.atan2(-h[1], h[0]);
      const off = hw - laneOff(e, 0) + .9;
      const px = p[0] + r[0] * off + h[0] * .4, pz = p[1] + r[1] * off + h[1] * .4;
      if (!n.sig) { if (net.stopAt(n, e)) stops.push([p[0] + r[0] * (off - .2) - h[0] * .6, p[1] + r[1] * (off - .2) - h[1] * .6, th]); continue; }
      // one head over each lane of this approach
      const ds = ls.map(l => { const q = along(l.pts, l.cum, l.len); return [(px - q[0]) * r[0] + (pz - q[1]) * r[1], l]; });
      const reach = Math.max(2.5, ...ds.map(d => d[0])) + .6;
      P(new THREE.CylinderGeometry(.13, .17, 6.4, 7).translate(px, 3.2, pz), POLE);
      const arm = new THREE.CylinderGeometry(.07, .1, reach, 6).rotateZ(Math.PI / 2).translate(-reach / 2, 0, 0).rotateY(Math.atan2(-r[1], r[0])).translate(px, 6.1, pz);
      P(arm, POLE);
      for (const [d, l] of ds) {
        const hx = px - r[0] * d, hz = pz - r[1] * d, y = 5.35;
        const mk = (w, ht, dp, f, rgb) => P(new THREE.BoxGeometry(dp, ht, w).rotateY(th).translate(hx + h[0] * f, y, hz + h[1] * f), rgb);
        mk(.42, 1.18, .3, 0, HEAD); mk(.8, 1.52, .03, .17, YEL); mk(.7, 1.42, .03, .15, HEAD);
        P(new THREE.CylinderGeometry(.03, .03, .55, 4).translate(hx, 6.0, hz), POLE);
        [y + .37, y, y - .37].forEach((ly, k) => lamps.push({ n, L: l, x: hx - h[0] * .17, y: ly, z: hz - h[1] * .17, k }));
      }
    }
  }
  const g = new THREE.Group();
  if (gs.length) { const m = new THREE.Mesh(mergeGeometries(gs), M.signal || (M.signal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .3 }))); m.castShadow = true; g.add(m); }
  if (stops.length) {
    const sg = [];
    sg.push(paint(new THREE.CylinderGeometry(.035, .035, 2.4, 5).translate(0, 1.2, 0), POLE));
    sg.push(paint(new THREE.CylinderGeometry(.4, .4, .025, 8).rotateZ(Math.PI / 2).rotateX(Math.PI / 8).translate(-.05, 2.35, 0), [.95, .95, .95]));
    sg.push(paint(new THREE.CylinderGeometry(.36, .36, .03, 8).rotateZ(Math.PI / 2).rotateX(Math.PI / 8).translate(-.07, 2.35, 0), [.7, .04, .04]));
    const sm = new THREE.InstancedMesh(mergeGeometries(sg), M.signal || (M.signal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .3 })), stops.length);
    const d = new THREE.Object3D(); stops.forEach((q, i) => { d.position.set(q[0], 0, q[1]); d.rotation.set(0, q[2], 0); d.updateMatrix(); sm.setMatrixAt(i, d.matrix); });
    sm.castShadow = true; g.add(sm);
  }
  return { group: g, lamps };
}
export function signalGeo() {  // pole + mast arm + housing
  const pole = new THREE.CylinderGeometry(.1, .13, 5.6, 6).translate(0, 2.8, 0), arm = new THREE.BoxGeometry(.1, .1, 3.2).translate(0, 5.4, -1.6), box = new THREE.BoxGeometry(.36, 1.05, .34).translate(0, 4.85, -2.9);
  return mergeGeometries([pole.toNonIndexed(), arm.toNonIndexed(), box.toNonIndexed()]);
}
// headlight light on the road ahead of a car at night (a soft cone, drawn flat on the ground)
export function beamMaterial() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 32; const g = c.getContext('2d'), im = g.createImageData(64, 32);
  for (let x = 0; x < 64; x++) for (let y = 0; y < 32; y++) {
    const u = x / 63, v = (y - 15.5) / 16, w = .25 + u * .75, k = Math.pow(1 - u, 1.3) * Math.min(1, u * 6) * Math.exp(-(v * v) / (w * w * .35));
    const i = (y * 64 + x) * 4; im.data[i] = 255; im.data[i + 1] = 226; im.data[i + 2] = 170; im.data[i + 3] = Math.round(k * 255);
  }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4 });
}
