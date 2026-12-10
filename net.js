// Road network + traffic simulation. No drawing here (tests run it in Node).
// Coordinates are metres: x = east, z = south (seen from above, north is up).
// Traffic drives on the right. A lane's right side is (-dz, dx) of its heading.

export const LANE_W = 3.5;          // one lane
export const ROAD_W = 7;            // two-way carriageway
export const ONEWAY_W = 5.2;        // one-way carriageway (one wide lane)
export const WALK_W = 3;            // sidewalk each side
export const SNAP = 9;              // clicks this close to a node/road join it
export const RING_R = 15;           // roundabout centre-line radius
const LIMIT = 13.9;                 // 50 km/h
const ACC = 1.6, DEC = 2.6, S0 = 2.2, HEAD = 1.15;  // IDM car following
const GIVE_UP = 120;
const JAM_S = 60, JAM_K = 6;          // the gridlock sign: drivers still for longer than this, and how much each share of them counts                // seconds stuck before a driver gives up
const STOP_V = 3;                   // speed at a stop sign's line (a careful rolling stop)
const CREEP = 2;
// road work (round 56): a lane coned off costs a route this much more (so drivers keep out of it, but one who has no other way
// still gets there, moving over after the cones); a closed lane's cones start this far from its start and stop this far from its end
const CL_COST = 40, CL_A = 15, CL_B = 25;
const clSpan = (l, a, b) => l.len - a - b >= 12 ? [a, l.len - b] : null;
const SIREN_R = 130, SIREN_OPP = 90;   // how far ahead drivers pull over for a siren (its way / coming the other way)                    // metres a driver edges forward from a give-way line to see past something in the way
// how long a driver takes to notice the car in front (or the light) moving off: a queue pulls away in a ripple.
// A driver who has waited a long time (car.imp, 0-1) is quicker off the mark
const reactT = (car, wx = 0) => (.35 + ((car.id * .7548) % 1) * .4) * (1 - .6 * (car.imp || 0)) * (car.reckless ? .6 : 1) * (1 + .45 * wx);   // (slower off the mark in the rain)
// how much the weather holds drivers back, 0 (dry) to 1 (a downpour in a thunderstorm): from the game's rain, wet roads and storms
export const wxOf = (rain = 0, wet = 0, storm = false) => Math.min(1, Math.max(wet * .55, rain * .85) + (storm && rain > .2 ? .3 * rain : 0));
export const MAX_LANES = 3;         // lanes each way
export const PED_WALK = 7, PED_CLEAR = 10;   // seconds of WALK, then of flashing DON'T WALK (counting down) at a signal
export const MAP_EDGE = 1600;       // no roads further out (the hills round the town)
// what the Lanes tool steps through: [lanes each way, turn lanes]
export const LANE_STEPS = [[1, 0], [1, 1], [2, 0], [2, 1], [3, 1]];

// ---- over- and underpasses: a road with lv = 1 climbs over what it crosses, lv = -1 dips under it ----
// It leaves each end at street level (FLAT metres of level road by the junction), climbs at GRADE with smooth
// vertical curves (VCURVE long) at the top and bottom of each ramp, and holds its height over the middle.
export const H_OVER = 6.6;          // deck surface over the street (5.2 m under the beams, US minimum is about 5)
export const H_UNDER = -6.2;        // road surface in a cutting (5 m clear under the street deck above)
export const GRADE = .08;           // steepest climb (8 %: steep for a highway, normal for a town ramp)
export const VCURVE = 16, FLAT = 16;
export const CLEARANCE = 5.6;       // height difference two crossing roads need (deck and headroom)
export const lvH = lv => lv > 0 ? H_OVER : lv < 0 ? H_UNDER : 0;
export const rampLen = lv => Math.abs(lvH(lv)) / GRADE + VCURVE;   // horizontal length of one ramp
// height of the road surface s metres along a road of length len
export function profileH(lv, len, s) {
  if (!lv) return 0;
  const H = Math.abs(lvH(lv)), u = Math.min(s, len - s) - FLAT; if (u <= 0) return 0;
  const g = GRADE, V = VCURVE, Lr = H / g + V;
  const h = u < V ? g * u * u / (2 * V) : u < Lr - V ? g * V / 2 + g * (u - V) : u < Lr ? H - g * (Lr - u) ** 2 / (2 * V) : H;
  return Math.sign(lv) * h;
}
export const edgeH = (e, s) => e && e.lv ? profileH(e.lv, e.len, s) : 0;
// where two roads cross without a junction: is one far enough above the other all the way across?
// hA/hB: height along each road, sA/sB: where they cross, dA/dB: unit headings, wA/wB: half widths (with sidewalks)
export function clears(hA, sA, dA, wA, hB, sB, dB, wB) {
  const sin = Math.abs(dA[0] * dB[1] - dA[1] * dB[0]); if (sin < .26) return false;   // too shallow an angle to bridge
  const fa = (wB + 1.5) / sin, fb = (wA + 1.5) / sin;
  let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
  for (let k = -1; k <= 1; k += .25) { const a = hA(sA + k * fa), b = hB(sB + k * fb); a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
  return a0 - b1 >= CLEARANCE || b0 - a1 >= CLEARANCE;
}

// half the width of a road's carriageway (kerb to kerb / 2)
export function halfW(e) {
  const nl = e.ring ? Math.min(2, e.nl || 1) : (e.nl || 1), tl = e.ring ? 0 : (e.tl || 0);
  if (e.oneway || e.ring) return nl === 1 && !tl ? ONEWAY_W / 2 : (nl * LANE_W + (tl ? LANE_W : 0) + .6) / 2;
  return nl * LANE_W + (tl ? LANE_W / 2 : 0);
}
// how far right of the centreline lane i sits, facing the way it drives (0 = kerb lane, nl = turn lane)
export function laneOff(e, i) {
  const nl = e.ring ? Math.min(2, e.nl || 1) : (e.nl || 1), tl = e.ring ? 0 : (e.tl || 0);
  if (e.ring && nl === 1) return 0;
  if (e.oneway) return nl === 1 && !tl ? 0 : halfW(e) - .3 - (i + .5) * LANE_W;
  if (i >= nl) return 0;              // the turn lane sits in the middle
  return (tl ? LANE_W / 2 : 0) + (nl - 1 - i + .5) * LANE_W;
}

// a cul-de-sac's turning circle at dead end n (edge e): centre, radius, and how far from n the road meets it
export const BULB_R = 9.5;
export function bulbAt(n, e) {
  const fromA = e.a === n.id, q = along(e.pts, e.cum, fromA ? 0 : e.len), d = fromA ? [q[2], q[3]] : [-q[2], -q[3]], hw = halfW(e), k = BULB_R - 4;   // (d: from the end back along the road)
  return { x: n.x + d[0] * k, z: n.z + d[1] * k, R: BULB_R, t: k + Math.sqrt(BULB_R * BULB_R - hw * hw), d };
}
// how far right a car moves to pull in by the curb (about 30 cm off it), from the middle of its lane
// a vehicle pulled aside that a driver behind may go past: anything pulled over, but drivers stopped for a siren only by the siren
const passable = (o, car) => o.aside && (car.siren || !(o.yieldT > 0));
// a siren threading past drivers pulled over in its lane: only once it's far enough to the side of them (else it slows behind)
const sidePast = (o, car) => !car.siren || !(o.yieldT > 0) || Math.abs((o.lat || 0) - (car.lat || 0)) >= (o.w + car.w) / 2 + .5 || o.s - o.len - car.s > 15;
// a unit eases out to its threading line only once it's out of a junction and straight (a U-turn: once its tail is round)
const thrIn = car => { const p = car.prev; if (!p || !p.conn) return 1; return Math.max(0, Math.min(1, (car.s - car.len * (p.in.edge === p.out.edge ? 1.2 : .4)) / 10)); };
// how far over a driver pulling in to the kerb for a siren goes (wheels into the gutter)
const kerbIn = (l, o) => Math.max(1, kerbLat(l, o.w) + .7);
export const kerbLat = (l, w = 1.85) => l && l.edge && !l.conn ? Math.max(.2, halfW(l.edge) - Math.abs(l.off || 0) - w / 2 - .3) : .5;

// speed humps on some quiet house streets (picked by where the street is): one at a third and two thirds of the way
export const SCHOOL_V = 8.9;   // 20 mph
export const HUMP_H = .08, HUMP_L = 3.6, HUMP_V = 3.6;
const hashN = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function humpsOf(e) {
  if (e.kind !== 'street' || (e.nl || 1) !== 1 || e.tl || e.oneway || e.ring || e.lv || !(e.len > 55)) return [];
  if (hashN(Math.round(e.cx / 7), Math.round(e.cz / 7)) > .35) return [];
  return e.len > 200 ? [e.len * .28, e.len * .5, e.len * .72] : e.len > 120 ? [e.len * .35, e.len * .65] : [e.len * .5];
}
const isLeftLane = L => !!L.pk || ((L.mv & 4) && !(L.mv & 1));   // a lane only for turning left
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// ---------- small geometry helpers ----------
const qpt = (a, c, b, t) => { const u = 1 - t; return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]; };
const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function segX(p1, p2, p3, p4) {     // segment intersection -> [t, u] or null
  const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
  const u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null;
}
function cumOf(pts) { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i - 1], pts[i])); return c; }
// point + heading at arc length s along a polyline
export function along(pts, cum, s) {
  const n = pts.length; if (n < 2) return [pts[0][0], pts[0][1], 1, 0];
  s = Math.max(0, Math.min(cum[n - 1], s));
  let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const L = cum[hi] - cum[lo] || 1, t = (s - cum[lo]) / L, a = pts[lo], b = pts[hi];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / L, (b[1] - a[1]) / L];
}
// cut a polyline between arc lengths s0..s1
function cut(pts, cum, s0, s1) {
  const out = [along(pts, cum, s0).slice(0, 2)];
  for (let i = 0; i < pts.length; i++) if (cum[i] > s0 + .05 && cum[i] < s1 - .05) out.push(pts[i]);
  out.push(along(pts, cum, s1).slice(0, 2));
  return out;
}
// offset a polyline to the right by o metres
function offset(pts, o) {
  if (!o) return pts.map(p => [p[0], p[1]]);
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    out.push([pts[i][0] - dz * o, pts[i][1] + dx * o]);
  }
  return out;
}
export function closestOnPoly(pts, cum, x, z) {   // -> {d, s, i}
  let best = { d: 1e9, s: 0, i: 0 };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
    let t = ((x - a[0]) * dx + (z - a[1]) * dz) / L2; t = Math.max(0, Math.min(1, t));
    const px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { d, s: cum[i - 1] + (cum[i] - cum[i - 1]) * t, i: i - 1, t };
  }
  return best;
}

// tiny binary heap for routing
class Heap {
  constructor() { this.a = []; }
  push(k, v) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
  get size() { return this.a.length; }
}

export const TYPES = [            // vehicle kinds: length, width, top speed factor, share
  { k: 'car', len: 4.5, w: 1.85, share: .74 },
  { k: 'suv', len: 4.9, w: 2.0, share: .14 },
  { k: 'van', len: 5.6, w: 2.05, share: .07 },
  { k: 'truck', len: 8.5, w: 2.4, share: .03, slow: .85, acc: .7 },
  { k: 'bus', len: 12, w: 2.5, share: .02, slow: .8, acc: .65 },
];
export const BIKE = { k: 'bike', len: 1.9, w: .7, share: 0, slow: .42, acc: .6 };   // a cyclist: keeps to the right of the lane, traffic passes
export const SEMI = { k: 'semi', len: 16.5, w: 2.55, share: 0, slow: .82, acc: .5 };   // a tractor and a 53 ft trailer (through traffic only)
export const SVC_TYPES = { police: { k: 'police', len: 4.9, w: 1.9 }, ems: { k: 'ems', len: 6.4, w: 2.2, acc: .85 }, fire: { k: 'fire', len: 10, w: 2.5, acc: .7 } };

export class Net {
  constructor() {
    this.nodes = new Map(); this.edges = new Map();
    this.nid = 1; this.eid = 1; this.rid = 1;
    this.lanes = new Map();       // key -> lane (links and connectors)
    this.links = [];              // lanes that are roads (not junction connectors)
    this.cars = []; this.carId = 1; this.blocks = new Set();
    this.ver = 0;                 // bumps on any geometry change (drawing rebuilds)
    this.stats = { arrived: 0, gaveUp: 0, spawned: 0, tripSec: 0, stranded: 0, ema: 0, yields: 0, yelps: 0 };
    this.time = 0;
    this.laneCap = MAX_LANES; this.turnCap = 1;   // the widest the Lanes tool may make a road (the game lowers these until the milestone ladder unlocks them)
    this.closed = new Map();      // lanes coned off for road work: lane key -> { a, b } (closeLane)
  }

  // ---------------- topology ----------------
  addNode(x, z) { const n = { id: this.nid++, x, z, sig: null, ring: 0, edges: new Set() }; this.nodes.set(n.id, n); return n; }
  edgeGeom(e) {
    const A = this.nodes.get(e.a), B = this.nodes.get(e.b), a = [A.x, A.z], b = [B.x, B.z], c = [e.cx, e.cz];
    const approx = dist(a, c) + dist(c, b), M = Math.max(2, Math.ceil(approx / 2.5));
    const pts = []; for (let i = 0; i <= M; i++) pts.push(qpt(a, c, b, i / M));
    e.pts = pts; e.cum = cumOf(pts); e.len = e.cum[e.cum.length - 1];
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); } e.bb = [x0, x1, z0, z1];
  }
  addEdge(a, b, cx, cz, o = {}) {
    if (a === b) return null;
    for (const id of this.nodes.get(a).edges) { const f = this.edges.get(id); if ((f.a === a && f.b === b) || (f.a === b && f.b === a)) return null; }
    const A = this.nodes.get(a), B = this.nodes.get(b);
    if (cx == null) { cx = (A.x + B.x) / 2; cz = (A.z + B.z) / 2; }
    const e = { id: this.eid++, a, b, cx, cz, oneway: o.oneway || 0, ring: o.ring || 0, kind: o.kind || 'street', nl: o.nl || 1, tl: o.tl || 0, lv: o.lv || 0, lanes: [],
      born: o.born ?? this.day ?? -99, wid: o.wid ?? null, oldHw: o.oldHw || 0, bld: o.bld || 0 };   // (born / wid: the game day it was laid / last widened: the asphalt ages; bld: still being built)
    this.edgeGeom(e); if (e.len < 4) return null;
    this.edges.set(e.id, e); A.edges.add(e.id); B.edges.add(e.id);
    return e;
  }
  delEdge(id) {
    const e = this.edges.get(id); if (!e) return;
    this.edges.delete(id);
    for (const nid of [e.a, e.b]) { const n = this.nodes.get(nid); if (!n) continue; n.edges.delete(id); if (!n.edges.size) this.nodes.delete(nid); else if (n.edges.size < 3) n.sig = null; }
  }
  // split an edge at curve parameter t -> the new node
  splitEdge(e, t, at) {
    const A = this.nodes.get(e.a), B = this.nodes.get(e.b), a = [A.x, A.z], c = [e.cx, e.cz], b = [B.x, B.z];
    const q0 = lerp2(a, c, t), q1 = lerp2(c, b, t), m = at || lerp2(q0, q1, t);
    const n = this.addNode(m[0], m[1]); const o = { oneway: e.oneway, ring: e.ring, kind: e.kind, nl: e.nl, tl: e.tl, lv: e.lv, born: e.born, wid: e.wid, oldHw: e.oldHw, bld: e.bld };
    this.delEdge(e.id);
    if (!this.nodes.has(A.id)) this.nodes.set(A.id, A);
    if (!this.nodes.has(B.id)) this.nodes.set(B.id, B);
    this.addEdge(A.id, n.id, q0[0], q0[1], o); this.addEdge(n.id, B.id, q1[0], q1[1], o);
    return n;
  }
  // param t on edge's curve for arc length s (via samples)
  tAt(e, s) { const M = e.pts.length - 1; let i = 1; while (i < M && e.cum[i] < s) i++; const f = (s - e.cum[i - 1]) / ((e.cum[i] - e.cum[i - 1]) || 1); return (i - 1 + f) / M; }
  nearestNode(x, z, r = SNAP) { let best = null, bd = r; for (const n of this.nodes.values()) { const d = Math.hypot(n.x - x, n.z - z); if (d < bd) { bd = d; best = n; } } return best; }
  nearestEdge(x, z, r = SNAP) {
    let best = null, bd = r;
    for (const e of this.edges.values()) { const b = e.bb; if (x < b[0] - bd || x > b[1] + bd || z < b[2] - bd || z > b[3] + bd) continue; const c = closestOnPoly(e.pts, e.cum, x, z); if (c.d < bd) { bd = c.d; best = { e, s: c.s, d: c.d }; } }
    return best;
  }
  // do these edges cross any road they don't share a junction with?
  crossesOthers(list) {
    for (const e of list) {
      if (!this.edges.has(e.id)) continue;
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const p of e.pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
      for (const f of this.edges.values()) {
        if (f === e || f.a === e.a || f.a === e.b || f.b === e.a || f.b === e.b) continue;
        const [fx0, fx1, fz0, fz1] = f.bb;
        if (fx0 > x1 || x0 > fx1 || fz0 > z1 || z0 > fz1) continue;
        for (let i = 1; i < e.pts.length; i++) for (let j = 1; j < f.pts.length; j++) {
          const x = segX(e.pts[i - 1], e.pts[i], f.pts[j - 1], f.pts[j]); if (!(x && x[0] > .01 && x[0] < .99 && x[1] > .01 && x[1] < .99)) continue;
          if ((e.lv || f.lv) && this.sepAt(e, e.cum[i - 1] + (e.cum[i] - e.cum[i - 1]) * x[0], f, f.cum[j - 1] + (f.cum[j] - f.cum[j - 1]) * x[1])) continue;   // one goes over the other
          return true;
        }
      }
    }
    return false;
  }
  // two existing roads crossing at sE on e and sF on f: is it a clean over/underpass?
  sepAt(e, sE, f, sF) {
    const a = along(e.pts, e.cum, sE), b = along(f.pts, f.cum, sF);
    return clears(s => edgeH(e, s), sE, [a[2], a[3]], halfW(e) + WALK_W, s => edgeH(f, s), sF, [b[2], b[3]], halfW(f) + WALK_W);
  }
  // put the network back as it was (cars keep their places where their lanes still exist)
  restore(snap) { const cars = this.cars; this.load(snap); this.cars = cars; this.built = -1; }
  // a click point -> node (existing, on a road, or new)
  snapNode(x, z, make = true, r = SNAP) {
    const q = this.probe(x, z, r);
    if (!make) return q.n || (q.e ? { x: q.p[0], z: q.p[1], virt: true } : null);
    return this.realize(q);
  }
  // what a point would join: an existing node, a spot on a road, or open ground
  // A spot this close to a road joins it: closer than that, the two roads' sidewalks would overlap with no way through
  probe(x, z, r = SNAP) {
    const n = this.nearestNode(x, z, r);
    let h = this.nearestEdge(x, z, Math.max(r, 24));
    if (h && h.d > Math.max(r, halfW(h.e) + 2 * WALK_W + ROAD_W / 2 + 1.5)) h = null;
    if (n && (!h || Math.hypot(n.x - x, n.z - z) <= h.d + 7)) return { n };
    if (h) {
      const A = this.nodes.get(h.e.a), B = this.nodes.get(h.e.b);
      if (h.e.ring) return { n: Math.hypot(A.x - x, A.z - z) < Math.hypot(B.x - x, B.z - z) ? A : B };
      if (h.s < 9) return { n: A };
      if (h.s > h.e.len - 9) return { n: B };
      if (h.e.lv) return n ? { n } : { p: [x, z] };   // (no junctions on an over/underpass: only at its ends)
      const p = along(h.e.pts, h.e.cum, h.s); return { e: h.e, s: h.s, p: [p[0], p[1]] };
    }
    return { p: [x, z] };
  }
  realize(q) {
    if (q.n) return this.nodes.has(q.n.id) ? q.n : this.addNode(q.n.x, q.n.z);
    if (q.e) {
      const e = this.edges.has(q.e.id) ? q.e : (this.nearestEdge(q.p[0], q.p[1], 3) || {}).e;
      if (e && !e.ring) { const c = closestOnPoly(e.pts, e.cum, q.p[0], q.p[1]); if (c.s > 3 && c.s < e.len - 3) return this.splitEdge(e, this.tAt(e, c.s), q.p); }
      const n = this.nearestNode(q.p[0], q.p[1], 6); if (n) return n;
    }
    return this.addNode(q.p[0], q.p[1]);
  }
  // plan a road without changing anything: endpoints, curve, crossings, or a reason it can't be built
  // lv: 0 a street (crossings become junctions), 1 an overpass, -1 an underpass (crossings are bridged; junctions only at the ends)
  planRoad(p0, p1, c = null, r = SNAP, lv = 0) {
    let qa = this.probe(p0[0], p0[1], r), qb = this.probe(p1[0], p1[1], r);
    const P = q => q.n ? [q.n.x, q.n.z] : q.p;
    if (qa.n && qb.n && qa.n === qb.n) { if (dist(p0, p1) > 14) qb = { p: p1 }; else return { reason: 'Too short' }; }
    if (qa.e && qb.e && qa.e === qb.e) return { reason: 'There\'s already a road there' };
    let a = P(qa), b = P(qb);
    if (dist(a, b) < 8) return { reason: 'Too short' };
    if (qa.n && qb.n) for (const id of qa.n.edges) { const f = this.edges.get(id); if (f.a === qb.n.id || f.b === qb.n.id) return { reason: 'There\'s already a road there' }; }
    let cc = c || lerp2(a, b, .5);
    const curve = () => { const M = Math.max(4, Math.ceil((dist(a, cc) + dist(cc, b)) / 2.5)), pts = []; for (let i = 0; i <= M; i++) pts.push(qpt(a, cc, b, i / M)); return pts; };
    let pts = curve();
    // crossings; a free end just past a road snaps back onto it
    const hitsOf = pts => {
      const out = [], M = pts.length - 1, pc = cumOf(pts);
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
      for (const e of this.edges.values()) if (!(e.bb[0] > x1 || e.bb[1] < x0 || e.bb[2] > z1 || e.bb[3] < z0)) for (let i = 1; i < pts.length; i++) for (let j = 1; j < e.pts.length; j++) {
        const x = segX(pts[i - 1], pts[i], e.pts[j - 1], e.pts[j]); if (!x) continue;
        const dl = dist(pts[i - 1], pts[i]) || 1, df = dist(e.pts[j - 1], e.pts[j]) || 1;
        out.push({ t: (i - 1 + x[0]) / M, e, s: e.cum[j - 1] + (e.cum[j] - e.cum[j - 1]) * x[1], pt: lerp2(pts[i - 1], pts[i], x[0]),
          sa: pc[i - 1] + (pc[i] - pc[i - 1]) * x[0], L: pc[M], da: [(pts[i][0] - pts[i - 1][0]) / dl, (pts[i][1] - pts[i - 1][1]) / dl], df: [(e.pts[j][0] - e.pts[j - 1][0]) / df, (e.pts[j][1] - e.pts[j - 1][1]) / df] });
      }
      out.sort((p, q) => p.t - q.t);
      return out.filter((h, i) => !out.slice(0, i).some(g => g.e === h.e && dist(g.pt, h.pt) < .5));   // a crossing right on a sample point counts once
    };
    let hits = hitsOf(pts);
    const high = h => h.e.lv && Math.abs(edgeH(h.e, h.s)) > .05;   // that road is up on its bridge or down in its cutting there
    const endFix = (q, near) => { if (q.n || q.e) return q; const h = near(); if (!h) return q; return h.e.ring ? q : (h.s < 9 ? { n: this.nodes.get(h.e.a) } : h.s > h.e.len - 9 ? { n: this.nodes.get(h.e.b) } : { e: h.e, s: h.s, p: h.pt }); };
    const nqb = endFix(qb, () => [...hits].reverse().find(h => !high(h) && dist(h.pt, b) < 10 && dist(h.pt, a) > 10));
    const nqa = endFix(qa, () => hits.find(h => !high(h) && dist(h.pt, a) < 10 && dist(h.pt, b) > 10));
    if (nqa !== qa || nqb !== qb) {
      qa = nqa; qb = nqb; const a2 = P(qa), b2 = P(qb);
      if (!c) cc = lerp2(a2, b2, .5); a = a2; b = b2;
      if (dist(a, b) < 8) return { reason: 'Too short' };
      pts = curve(); hits = hitsOf(pts);
    }
    // every crossing becomes a junction: an end of the crossed road if one is close, else a new one on it
    const ends = new Set([qa.n, qb.n].filter(Boolean)), endEdges = new Set([qa.e, qb.e].filter(Boolean));
    const stops = []; let bridged = 0;
    for (const h of hits) {
      if (endEdges.has(h.e)) continue;
      if ((qa.n && (h.e.a === qa.n.id || h.e.b === qa.n.id) && dist(h.pt, a) < 12) || (qb.n && (h.e.a === qb.n.id || h.e.b === qb.n.id) && dist(h.pt, b) < 12)) continue;
      if (lv || h.e.lv) {   // an over/underpass: one road must clear the other all the way across
        const ok = clears(s => profileH(lv, h.L, s), h.sa, h.da, ROAD_W / 2 + WALK_W, s => edgeH(h.e, s), h.s, h.df, halfW(h.e) + WALK_W);
        if (ok) { bridged++; continue; }
        const nearEnd = h.e.lv && !lv && (h.s < 9 || h.s > h.e.len - 9);   // the level end of an overpass: an ordinary junction there
        if (!nearEnd) {
          if (lv && Math.abs(profileH(lv, h.L, h.sa)) < CLEARANCE) return { reason: 'Needs a longer run-up', bad: h.pt };
          return { reason: lv ? 'Too close to another bridge' : 'Too close to the ramp', bad: h.pt };
        }
      }
      const EA = this.nodes.get(h.e.a), EB = this.nodes.get(h.e.b);
      let st = null;
      for (const N of [EA, EB]) if (Math.hypot(N.x - h.pt[0], N.z - h.pt[1]) < 9 && (!st || Math.hypot(N.x - h.pt[0], N.z - h.pt[1]) < Math.hypot(st.n.x - h.pt[0], st.n.z - h.pt[1]))) st = { t: h.t, n: N };
      if (!st) st = { t: h.t, e: h.e, s: h.s, pt: h.pt };
      if (h.e.ring) { st.ring = h.e.ring; if (st.e) { const c = this.ringCenter(h.e.ring), R = this.ringR(h.e.ring), ang = Math.atan2(h.pt[1] - c[1], h.pt[0] - c[0]); st.pt = [c[0] + Math.cos(ang) * R, c[1] + Math.sin(ang) * R]; } }
      if (st.n && (ends.has(st.n) || stops.some(x => x.n === st.n))) continue;
      stops.push(st);
    }
    const ringOf = q => q.ring || (q.n && q.n.ring) || 0;
    // pieces must be long enough to drive (gaps here are what made roads glitch before)
    const list = [{ t: 0, pt: a, ring: ringOf(qa) }, ...stops.map(x => ({ ...x, pt: x.n ? [x.n.x, x.n.z] : x.pt })), { t: 1, pt: b, ring: ringOf(qb) }];
    for (let k = 1; k < list.length; k++) {
      if (list[k].ring && list[k].ring === list[k - 1].ring) continue;   // through a roundabout: no road across the island
      if (dist(list[k].pt, list[k - 1].pt) < 5) return { reason: 'Too close to another road' };
    }
    for (const q of pts) if (Math.max(Math.abs(q[0]), Math.abs(q[1])) > MAP_EDGE) return { reason: 'Too far out of town' };   // the hills start out there
    if (lv && !bridged) return { reason: lv > 0 ? 'Draw it over a road' : 'Draw it under a road' };
    if (lv) {   // a bridge can't run along on top of (or under) another road
      const run = new Map(), pc = cumOf(pts);
      for (let i = 1; i < pts.length; i++) {
        const q = pts[i]; if (dist(q, a) < 15 || dist(q, b) < 15) continue;
        for (const e of this.edges.values()) { const bb = e.bb, w = halfW(e) + ROAD_W / 2 + 1; if (q[0] < bb[0] - w || q[0] > bb[1] + w || q[1] < bb[2] - w || q[1] > bb[3] + w) continue;
          if (closestOnPoly(e.pts, e.cum, q[0], q[1]).d < w) { const r = (run.get(e) || 0) + pc[i] - pc[i - 1]; run.set(e, r); if (r > 60) return { reason: 'Too close to another road' }; } }
      }
    }
    return { qa, qb, a, b, cc, stops, pts, lv };
  }
  // build a road from p0 to p1 (optional bend control c). Crossings become junctions.
  // Returns the new edges (array); if nothing was built, the array has .reason
  addRoad(p0, p1, c = null, o = {}, r = SNAP) {
    const plan = this.planRoad(p0, p1, c, r, o.lv || 0), made = [];
    if (plan.reason) { made.reason = plan.reason; return made; }
    const snap = this.serialize(), eid0 = this.eid;
    const A = this.realize(plan.qa), B = this.realize(plan.qb);
    if (A === B) { this.restore(snap); made.reason = 'Too short'; return made; }   // (realize may have split a road: undo it, else cars kept driving on lanes of a road that was gone)
    const a = [A.x, A.z], b = [B.x, B.z], cc = c ? plan.cc : lerp2(a, b, .5);
    const stops = [{ t: 0, n: A }];
    for (const st of plan.stops) {
      let n = st.n && this.nodes.has(st.n.id) ? st.n : null;
      if (!n) {
        const near = this.nearestEdge(st.pt[0], st.pt[1], 3);
        if (!near) continue;
        n = near.s < 2 ? this.nodes.get(near.e.a) : near.s > near.e.len - 2 ? this.nodes.get(near.e.b) : this.splitEdge(near.e, this.tAt(near.e, near.s), st.pt);
        if (st.ring && !n.ring) { n.ring = st.ring; const any = [...this.nodes.values()].find(m => m.ring === st.ring && m.rc); if (any) n.rc = any.rc; }
      }
      if (n === A || n === B || stops.some(x => x.n === n)) continue;
      stops.push({ t: st.t, n });
    }
    stops.push({ t: 1, n: B });
    let p0c = a, pc = cc, p1c = b, tPrev = 0;
    for (let k = 1; k < stops.length; k++) {
      const t = k === stops.length - 1 ? 1 : (stops[k].t - tPrev) / (1 - tPrev);
      const q0 = lerp2(p0c, pc, t), q1 = lerp2(pc, p1c, t), m = lerp2(q0, q1, t);
      const n0 = stops[k - 1].n, n1 = stops[k].n;
      if (!(n0.ring && n0.ring === n1.ring)) { const e = this.addEdge(n0.id, n1.id, q0[0], q0[1], o) || this.addEdge(n0.id, n1.id, null, null, o); if (e) made.push(e); }
      p0c = m; pc = q1; tPrev = stops[k].t;
    }
    for (const n of [A, B]) if (!n.edges.size) this.nodes.delete(n.id);
    if (!made.length) made.reason = 'There\'s already a road there';
    // the new road and every road it split must not cross anything without a junction
    else if (this.crossesOthers([...this.edges.values()].filter(e => e.id >= eid0))) { this.restore(snap); const out = []; out.reason = 'Too close to another road'; return out; }
    made.end = [B.x, B.z];
    this.ver++;
    return made;
  }
  removeEdge(id) { const e = this.edges.get(id); if (!e) return false; if (e.ring) return this.removeRoundabout(e.ring); this.delEdge(id); this.ver++; return true; }
  toggleSignal(nid) {
    const n = this.nodes.get(nid); if (!n || n.ring || n.edges.size < 3) return null;
    n.sig = n.sig ? null : { phase: 0, t: 0, st: 'g' }; this.ver++; return !!n.sig;
  }
  cycleOneWay(eid) {
    const e = this.edges.get(eid); if (!e || e.ring) return null;
    e.oneway = e.oneway === 0 ? 1 : e.oneway === 1 ? -1 : 0; this.ver++; return e.oneway;
  }
  // this road plus the pieces joined end to end with it (through bends, not through junctions)
  roadChain(e) {
    const out = [e], seen = new Set([e.id]);
    for (const start of [e.a, e.b]) {
      let nid = start, cur = e;
      for (;;) {
        const n = this.nodes.get(nid); if (!n || n.ring || n.edges.size !== 2) break;
        const id = [...n.edges].find(i => i !== cur.id); if (seen.has(id)) break;
        const f = this.edges.get(id); if (!f || f.ring) break;
        seen.add(id); out.push(f); cur = f; nid = f.a === nid ? f.b : f.a;
      }
    }
    return out;
  }
  // Lanes tool: 1 lane -> 1 + turn lanes -> 2 -> 2 + turn lanes -> 3 + turn lanes -> 1
  // maxHW: how wide (half width) the road may get before it would reach a building (the city works that out); steps that
  // don't fit are skipped, so the road goes back to one lane instead of knocking anything down. .capped = something was skipped
  nextLanes(e, maxHW = Infinity) {
    const chain = this.roadChain(e), cur = halfW(e), wOf = st => Math.max(...chain.map(f => halfW({ ...f, nl: st[0], tl: st[1] })));
    const i = LANE_STEPS.findIndex(s => s[0] === (e.nl || 1) && s[1] === (e.tl || 0));
    let capped = false;
    for (let k = 1; k <= LANE_STEPS.length; k++) {
      const st = LANE_STEPS[(i + k) % LANE_STEPS.length], w = wOf(st);
      if (!this.laneOK(st)) continue;   // (not unlocked yet)
      if (w <= cur + 1e-6 || w <= maxHW) { const out = st.slice(); out.capped = capped; out.max = this.maxStep(e, maxHW); return out; }
      capped = true;
    }
    return LANE_STEPS[0];
  }
  // the widest step that fits
  maxStep(e, maxHW = Infinity) {
    const chain = this.roadChain(e); let best = LANE_STEPS[0];
    for (const st of LANE_STEPS) if (this.laneOK(st) && Math.max(...chain.map(f => halfW({ ...f, nl: st[0], tl: st[1] }))) <= Math.max(maxHW, halfW(e) + 1e-6)) best = st;
    return best;
  }
  laneOK(st) { return st[0] <= this.laneCap && st[1] <= this.turnCap; }
  // ---------------- a highway interchange (a diamond) at a crossroads ----------------
  // The bigger road goes up over the other on a bridge; four one-way ramps, one in each corner, join it to the other road at
  // two junctions with lights, one each side of the bridge. Returns those two junction nodes, or a reason it can't be built
  // (then nothing has changed). dry: only check (the network is put back as it was).
  interchange(nid, dry = false) {
    const N = this.nodes.get(nid); if (!N || N.ring || N.edges.size !== 4) return 'Tap a crossroads';
    const legs = [...N.edges].map(id => { const e = this.edges.get(id); return { e, h: this.endHeading(e, nid, false) }; });
    if (legs.some(l => l.e.ring || l.e.lv)) return 'Not next to a bridge or roundabout';
    if (legs.some(l => l.e.oneway)) return 'Not on one-way roads';
    // the two roads: legs paired with the one most nearly opposite
    const dot = (a, b) => a.h[0] * b.h[0] + a.h[1] * b.h[1];
    let best = null; for (let j = 1; j < 4; j++) { const o = [1, 2, 3].filter(k => k !== j); const s = dot(legs[0], legs[j]) + dot(legs[o[0]], legs[o[1]]); if (!best || s < best.s) best = { s, p: [[legs[0], legs[j]], [legs[o[0]], legs[o[1]]]] }; }
    if (dot(...best.p[0]) > -.82 || dot(...best.p[1]) > -.82) return 'The roads must go straight across';
    const rank = r => r.reduce((a, l) => a + (l.e.kind === 'avenue' ? 10 : 0) + (l.e.nl || 1) * 2 + (l.e.tl || 0), 0);
    const pairs = rank(best.p[0]) >= rank(best.p[1]) ? best.p : [best.p[1], best.p[0]];
    // the free length along a leg (through bends, up to the next junction): the point at arc d, or null
    const walk = (leg, d) => {
      let nid0 = nid, e = leg.e, acc = 0;
      for (;;) {
        if (acc + e.len > d + 4) { const near = e.a === nid0, s = near ? d - acc : e.len - (d - acc); return { e, s, near }; }
        acc += e.len; const far = e.a === nid0 ? e.b : e.a, n = this.nodes.get(far);
        if (!n || n.ring || n.edges.size !== 2) return null;
        const id = [...n.edges].find(i => i !== e.id), f = this.edges.get(id); if (!f || f.ring || f.lv || f.oneway) return null;
        nid0 = far; e = f;
      }
    };
    let why = 'Needs longer roads here';
    for (const [A, B] of [pairs, [pairs[1], pairs[0]]]) {
      const hwA = halfW(A[0].e), hwB = Math.max(halfW(B[0].e), halfW(B[1].e));
      const D = Math.round(100 + hwB + WALK_W + 8), E = Math.round(hwA + 40);   // bridge half length (to clear the other road), ramp junctions out from the middle
      const at = [walk(A[0], D), walk(A[1], D), walk(B[0], E), walk(B[1], E)];
      if (at.some(x => !x)) continue;
      const snap = this.serialize(), eid0 = this.eid;
      const r = this.diamond(N, A, B, at, D, E, eid0);
      if (typeof r === 'string' || dry) { this.restore(snap); this.eid = Math.max(this.eid, eid0); if (typeof r === 'string') { why = r; continue; } return true; }
      this.ver++; return r;
    }
    return why;
  }
  diamond(N, A, B, at, D, E, eid0) {
    const o = { kind: A[0].e.kind, nl: A[0].e.nl || 1, tl: A[0].e.tl || 0 };
    const splitAt = x => x.s < 3 ? this.nodes.get(x.e.a) : x.s > x.e.len - 3 ? this.nodes.get(x.e.b) : this.splitEdge(x.e, this.tAt(x.e, x.s));
    const [P1, P2, Q1, Q2] = at.map(splitAt);
    // take out the old road between the ramps and the middle
    for (const P of [P1, P2]) {
      let cur = N.id, guard = 0;
      while (cur !== P.id && guard++ < 50) {
        const n = this.nodes.get(cur), id = [...n.edges].find(i => { const f = this.edges.get(i); const far = f.a === cur ? f.b : f.a; return this.towards(far, P, cur); });
        if (id == null) return 'Needs longer roads here';
        const f = this.edges.get(id), far = f.a === cur ? f.b : f.a; this.delEdge(id); cur = far;
      }
    }
    if (!this.nodes.has(N.id)) return 'Needs longer roads here';
    const p1 = [P1.x, P1.z], p2 = [P2.x, P2.z], m = [N.x, N.z];
    const br = this.addRoad(p1, p2, [2 * m[0] - (p1[0] + p2[0]) / 2, 2 * m[1] - (p1[1] + p2[1]) / 2], { ...o, lv: 1 }, 3);
    if (br.reason) return br.reason; if (br.length !== 1) return 'Roads in the way';
    // which junction is on the right of traffic heading from P1 to P2 (right of (dx, dz) is (-dz, dx))
    const ux = p2[0] - p1[0], uz = p2[1] - p1[1], right = q => (q.x - N.x) * -uz + (q.z - N.z) * ux > 0;
    const [Qr, Ql] = right(Q1) ? [Q1, Q2] : [Q2, Q1];
    const T30 = Math.tan(Math.PI / 6);
    const ramp = (P, Q, off) => {   // off: leaving the big road at P (else joining it)
      const dx = P.x - N.x, dz = P.z - N.z, L = Math.hypot(dx, dz) || 1, k = Math.max(10, L - E / T30), c = [Q.x + dx / L * k, Q.z + dz / L * k];
      const a = off ? [P.x, P.z] : [Q.x, Q.z], b = off ? [Q.x, Q.z] : [P.x, P.z];
      const plan = this.planRoad(a, b, c, 3); if (plan.reason) return plan.reason;
      if (plan.stops.length || !plan.qa.n || !plan.qb.n) return 'Roads in the way';
      const made = this.addRoad(a, b, c, { oneway: 1, kind: 'street' }, 3); return made.reason || (made.length === 1 ? null : 'Roads in the way');
    };
    for (const [P, Q, off] of [[P1, Qr, true], [P2, Qr, false], [P2, Ql, true], [P1, Ql, false]]) { const bad = ramp(P, Q, off); if (bad) return bad; }
    for (const Q of [Qr, Ql]) if (Q.edges.size >= 3 && !Q.sig) Q.sig = { phase: 0, t: 0, st: 'g' };
    if (this.crossesOthers([...this.edges.values()].filter(e => e.id >= eid0))) return 'Roads in the way';
    return [Qr.id, Ql.id];
  }
  // is node id one step closer to P than node from (walking a road through its bends)?
  towards(id, P, from) { const a = this.nodes.get(id), b = this.nodes.get(from); return a && b && Math.hypot(a.x - P.x, a.z - P.z) < Math.hypot(b.x - P.x, b.z - P.z) - .5; }
  cycleLanes(eid, maxHW = Infinity) {
    const e = this.edges.get(eid); if (!e || e.ring) return null;
    const [nl, tl] = this.nextLanes(e, maxHW), chain = this.roadChain(e);
    for (const f of chain) { const w0 = halfW(f); f.nl = nl; f.tl = tl; const w1 = halfW(f); if (w1 > w0 + .1) { if (!(f.wid != null && f.oldHw)) f.oldHw = w0; f.wid = this.day ?? 0; } else if (w1 < w0 - .1) { f.wid = null; f.oldHw = 0; } }   // (new asphalt on the widened part)
    // a roundabout at either end gets a second lane when a wide road now comes in
    for (const f of chain) for (const nid of [f.a, f.b]) {
      const n = this.nodes.get(nid); if (!n || !n.ring) continue;
      const spokes = []; for (const m of this.nodes.values()) if (m.ring === n.ring) for (const id of m.edges) { const g = this.edges.get(id); if (!g.ring) spokes.push(g); }
      const L = this.ringLanes(spokes); for (const g of this.edges.values()) if (g.ring === n.ring) g.nl = L;
    }
    // where wide roads cross (or one ends at another) at a plain junction, put up traffic lights (one at a time doesn't work there)
    let lights = 0;
    if (nl >= 2) for (const f of chain) for (const nid of [f.a, f.b]) {
      const n = this.nodes.get(nid); if (!n || n.ring || n.sig || n.edges.size < 3) continue;
      let wide = 0; for (const id of n.edges) if ((this.edges.get(id).nl || 1) >= 2) wide++;
      if (wide >= 3) { n.sig = { phase: 0, t: 0, st: 'g' }; lights++; }
    }
    this.ver++; return { nl, tl, lights };
  }
  // how big a roundabout fits at node n (0 if none)
  // how big a roundabout should be for these roads: room round the ring for every road's full width (wide roads: bigger)
  ringWant(edges) { let w = 0; for (const e of edges) w += 2 * halfW(e) + 14; return Math.min(32, Math.max(RING_R, w / (2 * Math.PI) + 2)); }
  ringLanes(edges) { return edges.some(e => (e.nl || 1) > 1) ? 2 : 1; }   // two lanes round the ring when wide roads come in
  ringFit(n, Rwant = this.ringWant([...n.edges].map(id => this.edges.get(id)))) {
    let R = Rwant; for (const id of n.edges) R = Math.min(R, this.edges.get(id).len - 7);
    for (const e of this.edges.values()) {   // other roads nearby must stay outside the ring
      if (e.a === n.id || e.b === n.id) continue;
      const c = closestOnPoly(e.pts, e.cum, n.x, n.z); if (c.d < R + 9) R = Math.min(R, c.d - 9);
    }
    return R >= 8 ? R : 0;
  }
  // turn a junction, bend or road end into a roundabout. Returns ring id or a reason string.
  makeRoundabout(nid, Rwant) {
    const n = this.nodes.get(nid); if (!n) return 'Tap a road or junction';
    if (n.ring) return 'Already a roundabout';
    if (!n.edges.size) return 'Tap a road or junction';
    const spokeEdges = [...n.edges].map(id => this.edges.get(id)), ringNl = this.ringLanes(spokeEdges);
    if (Rwant == null) Rwant = this.ringWant(spokeEdges);
    const R = this.ringFit(n, Rwant); if (!R) return 'Not enough room here';
    const snap = this.serialize(), eid0 = this.eid;
    const spokes = [];
    for (const id of n.edges) {
      const e = this.edges.get(id), fromA = e.a === n.id, s = fromA ? R : e.len - R;
      const p = along(e.pts, e.cum, s); spokes.push({ e, fromA, s, ang: Math.atan2(p[1] - n.z, p[0] - n.x) });
    }
    spokes.sort((p, q) => p.ang - q.ang);
    // roads leaving at nearly the same angle share one entrance
    const groups = [];
    for (const sp of spokes) { const g = groups[groups.length - 1]; if (g && sp.ang - g.at(-1).ang < .5) g.push(sp); else groups.push([sp]); }
    if (groups.length > 1) { const f = groups[0], l = groups.at(-1); if (f[0].ang + Math.PI * 2 - l.at(-1).ang < .5) { for (const sp of f) l.push({ ...sp, ang: sp.ang + Math.PI * 2 }); groups.shift(); } }
    const rid = this.rid++, ringNodes = [];
    for (const g of groups) {
      let node = null, sx = 0, sz = 0;
      for (const sp of g) {
        sx += Math.cos(sp.ang); sz += Math.sin(sp.ang);
        const m = this.splitEdge(sp.e, this.tAt(sp.e, sp.s));
        for (const id of [...m.edges]) { const f = this.edges.get(id); if (f.a === n.id || f.b === n.id) this.delEdge(id); }
        if (!this.nodes.has(n.id)) this.nodes.set(n.id, n);
        if (!node) { node = m; continue; }
        for (const id of [...m.edges]) {   // hook this road onto the shared entrance
          const f = this.edges.get(id), o = { oneway: f.oneway, kind: f.kind, nl: f.nl, tl: f.tl, lv: f.lv };
          if (f.a === m.id) this.addEdge(node.id, f.b, f.cx, f.cz, o); else this.addEdge(f.a, node.id, f.cx, f.cz, o);
          this.delEdge(id);
        }
        this.nodes.delete(m.id);
      }
      const ang = Math.atan2(sz, sx);
      node.x = n.x + Math.cos(ang) * R; node.z = n.z + Math.sin(ang) * R; node.ring = rid; node.sig = null;
      for (const id of node.edges) this.edgeGeom(this.edges.get(id));
      ringNodes.push({ n: node, ang });
    }
    this.nodes.delete(n.id);
    ringNodes.sort((p, q) => p.ang - q.ang);
    // fill big gaps so arcs stay round
    const all = [];
    for (let i = 0; i < ringNodes.length; i++) {
      const a0 = ringNodes[i].ang, a1 = i + 1 < ringNodes.length ? ringNodes[i + 1].ang : ringNodes[0].ang + Math.PI * 2;
      all.push(ringNodes[i]);
      const k = Math.floor((a1 - a0) / 1.75);
      for (let j = 1; j <= k; j++) { const ang = a0 + (a1 - a0) * j / (k + 1); const f = this.addNode(n.x + Math.cos(ang) * R, n.z + Math.sin(ang) * R); f.ring = rid; all.push({ n: f, ang }); }
    }
    for (const r of all) r.n.rc = [n.x, n.z, R];
    // one-way arcs going the way of decreasing angle (island on the driver's left)
    for (let i = 0; i < all.length; i++) {
      const from = all[(i + 1) % all.length], to = all[i];
      let a0 = from.ang, a1 = to.ang; while (a0 <= a1) a0 += Math.PI * 2;
      const mid = (a0 + a1) / 2, k = R / Math.cos((a0 - a1) / 2);
      this.addEdge(from.n.id, to.n.id, n.x + Math.cos(mid) * k, n.z + Math.sin(mid) * k, { oneway: 1, ring: rid, nl: ringNl });
    }
    if (this.crossesOthers([...this.edges.values()].filter(e => e.id >= eid0))) { this.restore(snap); return 'Not enough room here'; }
    this.ver++;
    return rid;
  }
  // a roundabout on a plain stretch of road: split it there first
  roundaboutOnRoad(e, s) {
    if (e.lv) return 'Not on a bridge';
    const R = Math.min(this.ringWant([e, e]), s - 7, e.len - s - 7);
    if (R < 8) return 'Too close to a junction';
    const p = along(e.pts, e.cum, s);
    for (const f of this.edges.values()) if (f !== e && closestOnPoly(f.pts, f.cum, p[0], p[1]).d < 17) return 'Not enough room here';
    const snap = this.serialize(), n = this.splitEdge(e, this.tAt(e, s), [p[0], p[1]]);
    const r = this.makeRoundabout(n.id, R); if (typeof r !== 'number') this.restore(snap); return r;
  }
  ringCenter(rid) { let x = 0, z = 0, k = 0; for (const n of this.nodes.values()) if (n.ring === rid) { if (n.rc) return [n.rc[0], n.rc[1]]; x += n.x; z += n.z; k++; } return k ? [x / k, z / k] : null; }
  ringR(rid) { for (const n of this.nodes.values()) if (n.ring === rid && n.rc) return n.rc[2]; return RING_R; }
  removeRoundabout(rid) {
    const c = this.ringCenter(rid); if (!c) return false;
    const ring = [...this.nodes.values()].filter(n => n.ring === rid);
    for (const e of [...this.edges.values()]) if (e.ring === rid) this.delEdge(e.id);
    const center = this.addNode(c[0], c[1]);
    for (const m of ring) {
      if (!this.nodes.has(m.id)) continue;
      // reconnect each spoke straight to the centre
      for (const id of [...m.edges]) {
        const f = this.edges.get(id), far = f.a === m.id ? f.b : f.a, toward = f.a === m.id;
        const F = this.nodes.get(far); this.delEdge(id); if (!this.nodes.has(far)) this.nodes.set(far, F);
        const o = { oneway: f.oneway, kind: f.kind, nl: f.nl, tl: f.tl, lv: f.lv };
        if (toward) this.addEdge(center.id, far, (center.x + F.x) / 2, (center.z + F.z) / 2, o);
        else this.addEdge(far, center.id, (center.x + F.x) / 2, (center.z + F.z) / 2, o);
      }
      this.nodes.delete(m.id);
    }
    if (!center.edges.size) this.nodes.delete(center.id);
    this.ver++; return true;
  }
  serialize() {
    return { nodes: [...this.nodes.values()].map(n => [n.id, +n.x.toFixed(2), +n.z.toFixed(2), n.sig ? 1 : 0, n.ring, n.rc || 0]),
      edges: [...this.edges.values()].map(e => [e.id, e.a, e.b, +e.cx.toFixed(2), +e.cz.toFixed(2), e.oneway, e.ring, e.kind, e.nl || 1, e.tl || 0, e.lv || 0, +(e.born ?? -99).toFixed(2), e.wid == null ? null : +e.wid.toFixed(2), +(e.oldHw || 0).toFixed(2)]), nid: this.nid, eid: this.eid, rid: this.rid };
  }
  load(d) {
    this.nodes.clear(); this.edges.clear(); this.cars = []; this.blocks = new Set(); this.nShut = 0;
    for (const [id, x, z, sig, ring, rc] of d.nodes) this.nodes.set(id, { id, x, z, sig: sig ? { phase: 0, t: 0, st: 'g' } : null, ring, rc: rc || null, edges: new Set() });
    for (const [id, a, b, cx, cz, oneway, ring, kind, nl, tl, lv, born, wid, oldHw] of d.edges) {
      if (!this.nodes.has(a) || !this.nodes.has(b)) continue;
      const e = { id, a, b, cx, cz, oneway, ring, kind, nl: nl || 1, tl: tl || 0, lv: lv || 0, lanes: [], born: born ?? -99, wid: wid ?? null, oldHw: oldHw || 0 }; this.edgeGeom(e); this.edges.set(id, e);
      this.nodes.get(a).edges.add(id); this.nodes.get(b).edges.add(id);
    }
    for (const n of [...this.nodes.values()]) if (!n.edges.size) this.nodes.delete(n.id);
    this.nid = d.nid; this.eid = d.eid; this.rid = d.rid; this.ver++;
  }

  // ---------------- lanes ----------------
  trimOf(n) {
    let hw = 0, hmin = 1e9; for (const id of n.edges) { const w = halfW(this.edges.get(id)); hw = Math.max(hw, w); hmin = Math.min(hmin, w); }
    const H = Math.max(ROAD_W / 2, hw), xw = H - ROAD_W / 2;   // wider roads need bigger junctions
    if (n.ring) return 5.5 + xw * .6;
    const deg = n.edges.size; if (deg <= 1) return deg === 1 && n.bulb ? n.bulb.t : 0;   // (a cul-de-sac's turning circle: the lanes stop where it starts)
    const angs = [];
    for (const id of n.edges) { const e = this.edges.get(id); const p = e.a === n.id ? e.pts[1] : e.pts[e.pts.length - 2]; angs.push(Math.atan2(p[1] - n.z, p[0] - n.x)); }
    angs.sort((a, b) => a - b); let mn = 7;
    for (let i = 0; i < angs.length; i++) { const d = (i + 1 < angs.length ? angs[i + 1] : angs[0] + Math.PI * 2) - angs[i]; mn = Math.min(mn, d); }
    if (deg === 2) {
      const bend = mn > 2.6 ? 1 : Math.min(9 + xw, (H + .5) / Math.tan(Math.min(mn, 3.1) / 2) + 1.5);
      const dw = hw - hmin; return dw > 1 ? Math.max(bend, 5 + dw * 1.6) : bend;   // room for the road to widen or narrow
    }
    return Math.max(7.5 + xw, Math.min(22 + xw * 2, (H + 1.7) / Math.tan(Math.min(mn, 3.1) / 2) + 3));
  }
  // unit heading of travel on edge e at node nid: arriving (into) or leaving
  endHeading(e, nid, into) {
    const P = e.pts, M = P.length - 1;
    const [p, q] = into ? (e.b === nid ? [P[M - 1], P[M]] : [P[1], P[0]]) : (e.a === nid ? [P[0], P[1]] : [P[M], P[M - 1]]);
    const dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L];
  }
  // arc position s on lane A -> the same spot on a lane B beside it
  mapS(A, s, B) { const F = A.Fa + (s / A.len) * (A.Fb - A.Fa); return (F - B.Fa) / ((B.Fb - B.Fa) || 1e-6) * B.len; }
  // one connector lane through node n from lane L to lane O
  connect(n, L, O, old) {
    const key = L.key + '>' + O.key; if (this.lanes.has(key)) return;
    const p0 = L.pts[L.pts.length - 1], p1 = O.pts[0];
    const h0 = along(L.pts, L.cum, L.len); const h1 = along(O.pts, O.cum, 0);
    const cr = h0[2] * h1[3] - h0[3] * h1[2], dt = h0[2] * h1[2] + h0[3] * h1[3];
    let ctl = lerp2(p0, p1, .5);
    if (Math.abs(cr) > .08) {
      const x = segLine(p0, [h0[2], h0[3]], p1, [h1[2], h1[3]]);
      if (x && x[0] > 0 && x[0] < 40 && x[1] < 0) ctl = [p0[0] + h0[2] * x[0], p0[1] + h0[3] * x[0]];
    } else if (dt < 0) {       // U-turn at a dead end: swing out wide
      ctl = [ (p0[0] + p1[0]) / 2 + h0[2] * 7, (p0[1] + p1[1]) / 2 + h0[3] * 7 ];
    }
    const M = Math.max(3, Math.ceil((dist(p0, ctl) + dist(ctl, p1)) / 1.5)); let pts = []; for (let i = 0; i <= M; i++) pts.push(qpt(p0, ctl, p1, i / M));
    if (Math.abs(cr) <= .08 && dt < 0) {   // U-turn: round a loop as wide as the road allows (a car can't turn on the spot)
      const h = [h0[2], h0[3]], rt = [-h[1], h[0]], m = lerp2(p0, p1, .5), bb = n.bulb && n.edges.size === 1 ? n.bulb : null;
      const R = bb ? bb.R - 2.7 : Math.max(dist(p0, p1) / 2 + .2, 2.6), c = bb ? [bb.x, bb.z] : [m[0] + h[0] * 2.4, m[1] + h[1] * 2.4];   // (round a cul-de-sac's turning circle, keeping right)
      const P = (a, b) => [c[0] + rt[0] * a + h[0] * b, c[1] + rt[1] * a + h[1] * b];
      pts = [p0]; bez(p0, h, P(R, 0), h, pts); bez(P(R, 0), h, P(0, R), [-rt[0], -rt[1]], pts); bez(P(0, R), [-rt[0], -rt[1]], P(-R, 0), [-h[0], -h[1]], pts); bez(P(-R, 0), [-h[0], -h[1]], p1, [-h[0], -h[1]], pts);
    }
    const cum = cumOf(pts), len = cum[cum.length - 1];
    const ang = Math.atan2(cr, dt), turn = Math.abs(ang) < .5 ? 0 : ang > 0 ? 1 : 2;  // 0 straight, 1 right, 2 left
    const chord = dist(p0, p1), R = Math.abs(ang) > .1 ? chord / (2 * Math.sin(Math.abs(ang) / 2)) : 1e3;
    const c = { key, conn: true, in: L, out: O, node: n, pts, cum, len: Math.max(.5, len), cars: [], turn, ang,
      vmax: Math.abs(cr) <= .08 && dt < 0 ? (n.bulb && n.edges.size === 1 ? 4.2 : 2.2) : Math.min(LIMIT, Math.max(3.2, Math.sqrt(2.6 * R))), conflicts: [], busy: 0, next: [O], spd: LIMIT, prio: L.prio };   // (a U-turn at a dead end: slowly, on full lock)
    const o = old.get(c.key); if (o) c.spd = o.spd;
    this.lanes.set(c.key, c); n.conns.push(c); L.next.push(c);
  }
  // rebuild every lane + connector; cars keep their place where their lane survives
  rebuild() {
    const old = this.lanes; this.lanes = new Map(); this.links = [];
    const trims = new Map(); for (const n of this.nodes.values()) { n.trim = this.trimOf(n); trims.set(n.id, n.trim); n.ins = []; n.outs = []; n.conns = []; n.deg = n.edges.size; }
    // where turn lanes open: a road with turn lanes, at a junction where its drivers can turn left
    for (const e of this.edges.values()) {
      e.humps = humpsOf(e);
      e.pk = [0, 0];
      if (!e.tl || e.ring) continue;
      for (const end of [0, 1]) {
        const n = this.nodes.get(end ? e.b : e.a), dirIn = end ? 1 : -1;
        if (n.ring || n.edges.size < 3 || (e.oneway && e.oneway !== dirIn)) continue;
        const hin = this.endHeading(e, n.id, true); let left = false;
        for (const id of n.edges) {
          if (id === e.id) continue;
          const f = this.edges.get(id), dOut = f.a === n.id ? 1 : -1; if (f.oneway && f.oneway !== dOut) continue;
          const ho = this.endHeading(f, n.id, false);
          if (Math.atan2(hin[0] * ho[1] - hin[1] * ho[0], hin[0] * ho[0] + hin[1] * ho[1]) < -.5) left = true;
        }
        if (!left) continue;
        const room = e.len - this.nodes.get(e.a).trim - this.nodes.get(e.b).trim, P = Math.min(36, room * .45);
        if (P >= 10) e.pk[end] = P;
      }
    }
    for (const e of this.edges.values()) {
      e.lanes = [];
      const nl = e.ring ? Math.min(2, e.nl || 1) : Math.max(1, Math.min(MAX_LANES, e.nl || 1));
      for (const dir of [1, -1]) {
        if (e.oneway && e.oneway !== dir) continue;
        const from = this.nodes.get(dir > 0 ? e.a : e.b), to = this.nodes.get(dir > 0 ? e.b : e.a);
        const base = dir > 0 ? e.pts : [...e.pts].reverse();
        const P = e.pk[dir > 0 ? 1 : 0], grp = [];
        for (let i = 0; i <= nl; i++) {
          const pk = i === nl; if (pk && !P) break;
          const lo = laneOff(e, i), off = offset(base, lo), cum = cumOf(off), L = cum[cum.length - 1];
          let t0 = from.trim, t1 = to.trim; if (t0 + t1 > L - 3) { const k = (L - 3) / (t0 + t1); t0 *= k; t1 *= k; }
          const s0 = pk ? Math.max(t0, L - t1 - P) : t0;
          const pts = cut(off, cum, s0, L - t1);
          const key = e.id + (dir > 0 ? 'f' : 'b') + (pk ? 'p' : i ? i : '');
          const lane = { key, edge: e, dir, from, to, pts, cum: cumOf(pts), conn: false, cars: [], vmax: e.ring ? 8.5 : LIMIT, prio: !!e.ring, t0, k: 1, next: [], spd: LIMIT, inc: 0,
            li: i, pk, off: lo, Fa: s0 / L, Fb: (L - t1) / L, chg: [], mv: 0, cl: null };
          lane.len = lane.cum[lane.cum.length - 1];
          { const z = this.closed.get(key); if (z) lane.cl = clSpan(lane, z.a, z.b); }   // (coned off for road work)
          lane.k = lane.len / Math.max(1, L - t0 - t1);
          lane.humpS = e.humps.map(hs => { const F = dir > 0 ? hs / e.len : 1 - hs / e.len; return (F - lane.Fa) / Math.max(1e-6, lane.Fb - lane.Fa) * lane.len; }).filter(x => x > 2 && x < lane.len - 2);
          const o = old.get(lane.key); if (o) lane.spd = o.spd;
          this.lanes.set(lane.key, lane); this.links.push(lane); e.lanes.push(lane); grp.push(lane);
          if (!pk) from.outs.push(lane);
          to.ins.push(lane);
        }
        // a driver may move to the lane beside them; into the turn lane only from the lane next to it
        for (const l of grp) l.chg = l.pk ? [] : grp.filter(o => o.pk ? l.li === nl - 1 : Math.abs(o.li - l.li) === 1);
      }
    }
    // connectors through each node: which lane may go where (like the arrows painted on the road)
    const rampy = e => e.oneway && !e.ring && [e.a, e.b].some(id => { const m = this.nodes.get(id); return m && [...m.edges].some(i => { const f = this.edges.get(i); return f && f.lv; }); });
    for (const n of this.nodes.values()) {
      const apps = new Map(), exits = new Map(), grpOf = (m, l) => { const k = l.edge.id + ':' + l.dir; if (!m.has(k)) m.set(k, { edge: l.edge, main: [], pk: null }); return m.get(k); };
      for (const L of n.ins) { const a = grpOf(apps, L); if (L.pk) a.pk = L; else a.main[L.li] = L; }
      for (const O of n.outs) grpOf(exits, O).main[O.li] = O;
      for (const ap of apps.values()) {
        const L0 = ap.main[0], h0 = along(L0.pts, L0.cum, L0.len), mvs = [];
        for (const ex of exits.values()) {
          const uturn = ex.edge === ap.edge; if (uturn && n.deg > 1) continue;
          const O0 = ex.main[0], h1 = along(O0.pts, O0.cum, 0);
          let ang = Math.atan2(h0[2] * h1[3] - h0[3] * h1[2], h0[2] * h1[2] + h0[3] * h1[3]);
          if (Math.abs(ang) > 1.9 && (rampy(ap.edge) || rampy(ex.edge))) continue;   // (an interchange ramp: no hairpin turns on or off it)
          const u = uturn || Math.abs(ang) > 2.7; if (u) ang = -Math.PI;
          const t = ap.edge.ring && ex.edge.ring ? 0 : u ? 3 : Math.abs(ang) < .5 ? 0 : ang > 0 ? 1 : 2;     // straight, right, left, U-turn (round the ring = straight on)
          mvs.push({ ex, ang, t, w: t === 0 ? 3 : 1 });
        }
        if (!mvs.length) continue;
        mvs.sort((p, q) => q.ang - p.ang);        // rightmost turn first, like the lanes (kerb lane first)
        const k = ap.main.length;
        let main = mvs, pkM = [];
        if (ap.pk) { pkM = mvs.filter(m => m.t >= 2); main = mvs.filter(m => m.t < 2); if (!main.length) main = mvs; }
        // share the movements out over the lanes: kerb lane turns right, middle lane goes straight, inner lane turns left
        const W = main.reduce((a, m) => a + m.w, 0); let c = 0;
        if (ap.edge.ring) { for (const m of mvs) m.S = ap.main.slice(); }   // on a two-lane ring both lanes may carry on or leave (inner lane to the exit's inner lane)
        else for (const m of main) { m.S = []; for (let i = 0; i < k; i++) { const lo = Math.max(c, i * W / k), hi = Math.min(c + m.w, (i + 1) * W / k); if (hi - lo > 1e-6) m.S.push(ap.main[i]); } c += m.w; }
        if (ap.pk) for (const m of pkM) { if (main !== mvs) m.S = []; m.S.push(ap.pk); }
        for (const m of mvs) {
          const S = m.S, s = S.length, O = m.ex.main, o = O.length, bit = [1, 2, 4, 8][m.t];
          for (const L of S) L.mv |= bit;
          for (let q = 0; q < s; q++) {
            if (m.t >= 2) this.connect(n, S[s - 1 - q], O[Math.max(0, o - 1 - q)], old);      // left: inside lane to inside lane
            else if (m.t === 1 || s >= o) this.connect(n, S[q], O[Math.min(q, o - 1)], old);  // right / straight, from the kerb
            else { this.connect(n, S[q], O[q], old); if (q === s - 1) for (let j = s; j < o; j++) this.connect(n, S[q], O[j], old); }  // road widens: spread out
          }
        }
      }
      // conflicts: different approaches whose paths cross or merge
      const cs = n.conns;
      for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
        const a = cs[i], b = cs[j]; if (a.in === b.in) continue;
        let hit = a.out === b.out;
        if (!hit) outer: for (let p = 1; p < a.pts.length; p++) for (let q = 1; q < b.pts.length; q++) if (segX(a.pts[p - 1], a.pts[p], b.pts[q - 1], b.pts[q])) { hit = true; break outer; }
        if (hit) { a.conflicts.push(b); b.conflicts.push(a); if (a.out === b.out && a.in.edge === b.in.edge && a.in.dir === b.in.dir) a.zip = b.zip = true; }
      }
      // signal groups: approaches split by axis
      if (n.sig) {
        const ins = n.ins.map(L => { const h = along(L.pts, L.cum, L.len); return { L, a: Math.atan2(h[3], h[2]) }; });
        const groups = [];
        for (const it of ins) {
          let g = groups.find(g => { let d = Math.abs(((it.a - g.a) % Math.PI + Math.PI) % Math.PI); d = Math.min(d, Math.PI - d); return d < .5; });
          if (!g) { g = { a: it.a, ls: [] }; groups.push(g); }
          g.ls.push(it.L); it.L.sg = groups.indexOf(g);
        }
        n.sig.groups = groups.length; if (n.sig.phase >= groups.length) n.sig.phase = 0;
        n.sig.yT = [...n.edges].some(id => { const f = this.edges.get(id); return f && (f.kind === 'avenue' || (f.nl || 1) > 1); }) ? 4 : 3;   // yellow: 4 s on the main roads, 3 s on streets
      }
    }
    // move cars onto the new lanes
    const keep = [];
    for (const car of this.cars) {
      let lane = this.lanes.get(car.lane.key);
      if (!lane && car.lane.conn) { lane = this.lanes.get(car.lane.out.key); if (lane) car.s = 0; }
      if (!lane && !car.lane.conn) { lane = this.lanes.get(car.lane.edge.id + (car.lane.dir > 0 ? 'f' : 'b')); if (lane) car.s = lane.len * Math.max(0, Math.min(1, ((car.lane.Fa + car.s / car.lane.len * (car.lane.Fb - car.lane.Fa)) - lane.Fa) / ((lane.Fb - lane.Fa) || 1))); }   // its lane went: the kerb lane
      if (!lane) continue;
      car.prev = car.prev && this.lanes.get(car.prev.key) || null; car.side = car.side && this.lanes.get(car.side.key) || null;
      car.lane = lane; car.s = Math.min(car.s, lane.len); car.granted = lane.conn ? lane : null; car.oldRoute = car.route; car.oldRi = car.ri; car.route = null; lane.cars.push(car);
      const d = this.lanes.get(car.destKey); if (!d) continue;
      car.dest = d; car.destS = Math.min(car.destS, d.len - .5);
      keep.push(car);
    }
    this.cars = keep;
    for (const car of this.cars) {    // keep a route whose lanes all survived; re-plan the rest
      const r = car.oldRoute ? car.oldRoute.slice(car.oldRi).map(l => this.lanes.get(l.key)) : null;
      if (r && r.length && r[0] === car.lane && r.every(Boolean) && r.at(-1) === car.dest) { car.route = r; car.ri = 0; }
      else this.reroute(car);
      car.oldRoute = null;
    }
    this.cars = this.cars.filter(c => c.route);
    for (const l of this.lanes.values()) { l.cars = l.cars.filter(c => c.route && !c.blk); if (l.conn) l.busy = l.cars.length; }
    for (const b of this.blocks) { const l = this.lanes.get(b.key); if (l) { b.lane = l; b.s = Math.min(b.s, l.len); l.cars.push(b); } else this.blocks.delete(b); }   // (stand-ins in the lot keep their place in the road)
    this.built = this.ver;
  }

  // ---------------- routing ----------------
  cost(l) {
    let c = l.len / Math.max(1.2, Math.min(l.spd, l.vmax, this.calm && l.edge && this.calm.has(l.edge.id) ? SCHOOL_V : 99)) + (l.cl ? CL_COST : 0);
    if (l.conn) { const n = l.node; c += n.sig ? (n.flash ? 9 : 7) : n.deg > 2 ? (l.prio ? .5 : 2.5) : 0; if (l.turn === 2) c += 2; }
    return c;
  }
  // extra time for moving over to lane B (busier lane: costs more)
  chgCost(l, B) { return 2 + (B.cars.length - l.cars.length) * .8; }
  // lanes from `start` (car at s) to dest lane; returns array of lanes or null. noChg: stay in this lane for now
  route(start, s, dest, destS, noChg = false) {
    if (start === dest && destS > s + 3) return [start];
    const best = new Map(), prev = new Map(), h = new Heap();
    const c0 = (start.len - s) / Math.max(1.2, start.spd) + (start.cl && s < start.cl[1] ? CL_COST : 0);   // (in a lane coned off ahead: move over first)
    // a road closed (events.js: road work, a parade): no way through, only in to an address on it or out from one.
    // A road still being built (bld) is closed to everyone: only a car somehow already on it drives off it
    const sE = start.conn ? start.out.edge : start.edge, dE = dest.conn ? dest.out.edge : dest.edge;
    const shut = this.nShut ? l => { const e = l.conn ? l.out.edge : l.edge; return !!(e && e !== sE && ((e.shut && e !== dE) || e.bld)); } : null;
    const put = (nx, c, from) => { if (c < (best.get(nx) ?? 1e18) && !(shut && shut(nx))) { best.set(nx, c); prev.set(nx, from); h.push(c, nx); } };
    for (const nx of start.next) put(nx, c0 + this.cost(nx), start);
    if (!noChg && start.chg) for (const B of start.chg) {      // move over first
      const sb = this.mapS(start, s, B); if (sb > B.len - 8) continue;
      if (B === dest) { if (destS > sb + 6) put(B, this.chgCost(start, B) + (destS - Math.max(0, sb)) / Math.max(1.2, B.spd), start); continue; }
      put(B, this.chgCost(start, B) + (B.len - Math.max(0, sb)) / Math.max(1.2, B.spd), start);
    }
    let guard = 0;
    while (h.size && guard++ < 40000) {
      const [c, l] = h.pop(); if (c > (best.get(l) ?? 1e18)) continue;
      if (l === dest) { const path = [l]; let p = prev.get(l); while (p) { path.push(p); if (p === start) break; p = prev.get(p); } return path.reverse(); }
      for (const nx of l.next) put(nx, c + (nx === dest ? destS / Math.max(1.2, nx.spd) : this.cost(nx)), l);
      if (l.chg && l !== start) for (const B of l.chg) {
        if (B === dest && destS < 8) continue;
        put(B, c + Math.max(.3, this.chgCost(l, B) + (B === dest ? destS / Math.max(1.2, B.spd) : this.cost(B)) - this.cost(l)), l);
      }
    }
    return null;
  }
  reroute(car, noChg = false) {
    let r = this.route(car.lane, car.s, car.dest, car.destS, noChg);
    if (!r && car.dest.edge) { // try the other side of the street
      const other = car.dest.edge.lanes.find(l => l !== car.dest && !l.li && !l.pk);
      if (other) { const s2 = Math.max(1, Math.min(other.len - 1, other.len - car.destS)); r = this.route(car.lane, car.s, other, s2, noChg); if (r) { car.dest = other; car.destKey = other.key; car.destS = s2; } }
    }
    if (r) { car.route = r; car.ri = 0; }
    else if (!car.route) car.route = null;
    return !!r;
  }
  // close roads to through traffic (on = true) or open them again (events.js): drivers whose way goes through a closed
  // road find another (a car already on it drives on out)
  shutRoads(ids, on) {
    for (const id of ids) { const e = this.edges.get(id); if (e) e.shut = !!on; }
    this.countShut();
    if (on) this.detour();
  }
  countShut() { this.nShut = 0; for (const e of this.edges.values()) if (e.shut || e.bld) this.nShut++; }
  // road work (round 56, game.js shows it): roads still being built (bld = the work's number, 0 = open). Nobody drives on
  // them and no trip starts or ends on them until they open
  works(ids, bld) {
    let n = 0; for (const id of ids) { const e = this.edges.get(id); if (e && (e.bld || 0) !== (bld || 0)) { e.bld = bld || 0; n++; } }
    if (!n) return;
    this.countShut(); if (bld) this.detour();
  }
  // a lane coned off for road work (a widened road's new lane, while the crew finishes it): cones from a metres after its start
  // to b metres before its end. Drivers don't move into it there; one who came into it from a junction stops short of the cones
  // and moves over; routes keep out of it (CL_COST). l.cl = [from, to] along the lane
  closeLane(key, a = CL_A, b = CL_B) {
    this.closed.set(key, { a, b }); const l = this.lanes.get(key); if (l && !l.conn) l.cl = clSpan(l, a, b);
    for (const car of this.cars) if (car.route && !car.hide && !car.blk && car.route.slice(car.ri + 1).some(r => r.key === key)) this.reroute(car);
  }
  openLanes(keys) { for (const k of keys) { this.closed.delete(k); const l = this.lanes.get(k); if (l) l.cl = null; } }
  detour() {
    for (const car of this.cars) {
      if (car.hide || car.blk || !car.route || !car.dest) continue;
      const r = car.route, me = car.lane.conn ? car.lane.out.edge : car.lane.edge, dE = car.dest.edge;
      for (let i = car.ri + 1; i < r.length; i++) { const l = r[i], e = l.conn ? l.out.edge : l.edge; if (e && e !== me && ((e.shut && e !== dE) || e.bld)) { this.reroute(car); break; } }
    }
  }
  // where a stretch of an edge (arc length a..b along the road) lies along lane l
  laneSpan(l, a, b) {
    const e = l.edge, m = x => { const F = l.dir > 0 ? x / e.len : 1 - x / e.len; return (F - l.Fa) / Math.max(1e-6, l.Fb - l.Fa) * l.len; };
    const p = m(a), q = m(b); return p < q ? [p, q] : [q, p];
  }
  // a new end for a trip on the way: the kerb lane by (x, z) on edge e (the quickest way there from here)
  retarget(car, at) {
    if (!at || !at.e || !this.edges.has(at.e.id)) return false;
    let best = null;
    for (const b of this.spotOn(at.e, at.x, at.z)) {
      if (b.lane === car.lane && b.s < car.s + 6) continue;
      const r = this.route(car.lane, car.s, b.lane, b.s); if (!r) continue;
      let c = 0; for (let i = 1; i < r.length; i++) c += this.cost(r[i]);
      if (!best || c < best.c) best = { b, r, c };
    }
    if (!best) return false;
    car.route = best.r; car.ri = 0; car.dest = best.b.lane; car.destKey = best.b.lane.key; car.destS = best.b.s; car.lotIn = false; car.lotSig = 0;
    return true;
  }
  // lane + s for a spot on an edge (x,z near the road)
  spotOn(e, x, z) {
    const c = closestOnPoly(e.pts, e.cum, x, z), out = [];
    for (const l of e.lanes) {
      if (l.li || l.pk) continue;         // trips start and end in the kerb lane
      const arc = l.dir > 0 ? c.s : e.len - c.s;
      const s = (arc - (l.dir > 0 ? l.from.trim : l.from.trim)) * l.k;
      out.push({ lane: l, s: Math.max(1.5, Math.min(l.len - 1.5, s)) });
    }
    return out;
  }
  // a parking lot's driveway (`at.lot`: its kerb point K): for each direction the lane nearest the lot, so cars turn
  // straight in (or out) from the right lane. A trip ends a little before the driveway (room to turn in) and starts a little past it
  lotSpots(at, dest) {
    const e = at.e, K = at.lot, out = [];
    if (!e || !e.lanes || !K) return out;
    const near = new Map();
    for (const l of e.lanes) {
      if (l.pk) continue;
      const c = closestOnPoly(l.pts, l.cum, K[0], K[1]), b = near.get(l.dir);
      if (!b || c.d < b.d) near.set(l.dir, { l, d: c.d, s: c.s });
    }
    const dmin = Math.min(...[...near.values()].map(b => b.d));
    // a driveway close to a junction: right turns only (no turning left across the queue for the junction)
    const ck = closestOnPoly(e.pts, e.cum, K[0], K[1]), A = this.nodes.get(e.a), B = this.nodes.get(e.b);
    const nearJ = (A && A.edges.size > 2 && ck.s < this.trimOf(A) + 45) || (B && B.edges.size > 2 && ck.s > e.len - this.trimOf(B) - 45);
    for (const { l, d, s } of near.values()) {
      const far = d > dmin + 1;   // across the road (a left turn in or out over the other lanes)
      if (far && (nearJ || (at.near && !dest)) && near.size > 1) continue;   // (backing out of a house's driveway: into the near lane)
      const pre = dest ? (far ? 6 : 5) : 6.5, q = along(l.pts, l.cum, s), right = (K[0] - q[0]) * -q[3] + (K[1] - q[1]) * q[2] > 0;
      out.push({ lane: l, s: Math.max(1.5, Math.min(l.len - 1.5, dest ? s - pre : s + pre)), sig: right ? 2 : 1 });
    }
    return out;
  }
  // a stand-in holding a place in a lane (a car turning in or out of a lot): traffic stops behind it like behind a car
  block(lane, s, len = 4.6) {
    const b = { blk: true, hold: true, keep: true, aside: false, v: 0, id: -1, route: [], key: lane.key, lane, s, len, x: 0, z: 0 };
    lane.cars.push(b); this.blocks.add(b); return b;
  }
  unblock(b) { if (!b) return; const l = b.lane, i = l.cars.indexOf(b); if (i >= 0) l.cars.splice(i, 1); this.blocks.delete(b); }
  // try to start a trip. from/to: {e, x, z}. Returns car or a failure string.
  spawn(from, to, kindRoll = Math.random(), colorRoll = Math.random(), force = null) {
    if (this.built !== this.ver) this.rebuild();
    if ((from.e && from.e.bld) || (to.e && to.e.bld)) return 'busy';   // (a road still being built: wait till it opens)
    let acc = 0, ty = TYPES[0]; for (const t of TYPES) { acc += t.share; if (kindRoll < acc) { ty = t; break; } }
    if (force) ty = SVC_TYPES[force];
    else if (kindRoll === -1) ty = BIKE;
    else if (ty.k === 'truck' && from.exit && to.exit && colorRoll < .7) ty = SEMI;   // through traffic on the highway: most of the trucks are semis
    const A = (from.lot ? this.lotSpots(from, false) : this.spotOn(from.e, from.x, from.z)).filter(a => {   // (room to start: nobody in the lane close by, nor a truck or a unit going round the turning circle at a dead end just ahead)
      if (a.lane.cars.some(o => Math.abs(o.s - a.s) < ty.len + 6)) return false;
      if (a.lane.to.edges.size !== 1 || a.lane.len - a.s > 20) return true;   // (only by a dead end: someone may be turning round there)
      const p = along(a.lane.pts, a.lane.cum, a.s - ty.len / 2), cs = [...a.lane.next, ...a.lane.from.conns.filter(c => c.out === a.lane)];
      const near = o => (o.len > 6 || o.siren) && Math.hypot(o.x - p[0], o.z - p[1]) < (ty.len + o.len) / 2 + 12;   // (a long one: its tail swings wide)
      return !cs.some(c => c.cars.some(near) || c.out.cars.some(o => o.s < o.len + 15 && near(o)) || c.in.cars.some(o => c.in.len - o.s < 15 && near(o)));
    }), B = to.lot ? this.lotSpots(to, true) : this.spotOn(to.e, to.x, to.z);
    if (!A.length) return 'busy';
    if (!B.length) return 'stranded';
    let best = null;
    for (const a of A) for (const b of B) {
      const r = this.route(a.lane, a.s, b.lane, b.s); if (!r) continue;
      let c = 0; for (let i = 1; i < r.length; i++) c += this.cost(r[i]);
      if (!best || c < best.c) best = { a, b, r, c };
    }
    if (!best) return 'stranded';
    // drivers differ: some keep a little under the limit, some a little over (from the colour roll, no extra random draw)
    const temper = .92 + ((colorRoll * 7919) % 1) * .16;
    const car = { id: this.carId++, lane: best.a.lane, s: best.a.s, v: 0, len: ty.len, w: ty.w, type: ty.k, slow: (ty.slow || 1) * temper, acc: ty.acc || 1,
      dest: best.b.lane, destKey: best.b.lane.key, destS: best.b.s, route: best.r, ri: 0, granted: null, wait: 0, stuck: 0, born: this.time,
      color: colorRoll, arrT: 0, x: 0, z: 0, hx: 1, hz: 0, rerouteT: 0, brake: 0, sig: 1, lat: from.lot ? 0 : kerbLat(best.a.lane, ty.w), latV: 0, latT: 0, prev: null, side: null,   // pulls out from the kerb
      lotIn: !!to.lot, lotOut: !!from.lot, lotSig: best.b.sig || 0, cyclist: ty.k === 'bike', aside: ty.k === 'bike' };   // (to or from a parking lot: the lot's own driving takes over at the driveway)
    best.a.lane.cars.push(car); this.cars.push(car); this.stats.spawned++;
    return car;
  }

  // ---------------- junction rules ----------------
  // does a road have a stop sign where it meets this junction? Every road at a plain junction, except
  // an avenue or wide road where it crosses smaller streets (those streets stop, the main road doesn't)
  stopAt(n, e) {
    if (n.ring || n.edges.size < 3) return false;
    if (n.sig) return !!n.flash;   // (a broken light flashing red: an all-way stop, like a stop sign on every road)
    const major = f => f.kind === 'avenue' || (f.nl || 1) >= 2;
    if (!major(e)) return true;
    for (const id of n.edges) { const f = this.edges.get(id); if (f && !major(f)) return false; }   // (a junction left over from an undone edit may list a road that's gone)
    return true;
  }
  room(car, conn) {
    const out = conn.out; let tail = out.len;
    for (const o of out.cars) if (!passable(o, car)) tail = Math.min(tail, o.s - o.len);
    const need = Math.min(car.len + 1.5, out.len * .6) + out.inc;
    return tail >= need;
  }
  // the walk signal for people crossing the road whose approaches are signal group g: 'walk' | 'flash' (with seconds left) | 'dont'
  pedPhase(n, g) {
    const s = n.sig; if (!s || s.phase === g || s.st !== 'g') return { st: 'dont', left: 0 };
    if (s.t < PED_WALK) return { st: 'walk', left: 0 };
    return { st: 'flash', left: Math.max(0, Math.ceil((s.end ?? 32) - s.t)) };
  }
  leftWaiting(n, g) { return n.ins.some(L => L.sg === g && isLeftLane(L) && L.cars.some(c => L.len - c.s < 30)); }
  sigState(n, L) {          // 'g' | 'y' | 'r' for approach lane L ('f': the light is broken, flashing red)
    const s = n.sig; if (!s) return 'g';
    if (n.flash) return 'f';
    if (L.sg !== s.phase) return 'r';
    if (s.st === 'l') return isLeftLane(L) ? 'g' : 'r';   // the protected left arrow: only the left-turn lanes go
    return s.st === 'g' ? 'g' : s.st === 'y' ? 'y' : 'r';
  }
  // can't see the road you're pulling out on to? Only where crossing traffic doesn't stop for you (a roundabout, or the
  // main road past your stop sign): a vehicle waiting at the line in the lane beside you, a car stopped at the side of
  // the crossing road by the corner, or a sharp corner where that traffic comes up from over your shoulder
  blindAt(car, conn) {
    const n = conn.node, L = conn.in;
    if ((n.sig && !n.flash) || L.prio || car.cyclist || car.siren || car.flee || !conn.conflicts.length) return false;
    const cross = conn.cross || (conn.cross = conn.conflicts.filter(c => c.in.edge !== L.edge && (c.in.prio || !this.stopAt(n, c.in.edge))));
    if (!cross.length) return false;
    if (conn.sharp === undefined) { const a = along(L.pts, L.cum, L.len); conn.sharp = cross.some(c => { const b = along(c.in.pts, c.in.cum, c.in.len); return a[2] * b[2] + a[3] * b[3] > .5; }); }
    if (conn.sharp) return true;
    for (const o of n.ins) if (o !== L && o.edge === L.edge && o.dir === L.dir) for (const c of o.cars) if (o.len - c.s < 4 && c.v < 1 && !c.cyclist && !c.blk) return true;
    for (const c of cross) for (const x of c.in.cars) if ((x.aside || x.hold) && !x.cyclist && c.in.len - x.s < 25) return true;
    return false;
  }
  canEnter(car, conn, distLeft) {
    const n = conn.node, imp = car.imp || 0, lit = n.sig && !n.flash;   // (lit: lights that work; a broken one flashing red is an all-way stop)
    if (!this.room(car, conn)) { car.why = 'room'; return false; }
    if (car.siren || car.flee) {   // lights and sirens (or running from them): through, but an ambulance or fire truck slows right down crossing against a red
      // (and waits a moment for anyone already out in the junction across its way, or just let go into it, to clear it)
      if (car.siren && conn.conflicts.some(c => c.cars.some(x => x.hold))) { car.why = 'wreck'; return false; }
      // (turning round at a dead end: only with the turning circle to itself, and the first stretch out of it clear, so its long body swinging round can't catch anyone)
      // (anyone there pulled over for it drives on instead; after 10 s it goes round anyway)
      if (car.siren && conn.in.edge === conn.out.edge && (car.turnW || 0) < 10) {
        const by = [...conn.cars.filter(x => x !== car), ...conn.out.cars.filter(x => x.s < x.len + 8)];
        if (by.length) { for (const x of by) if (!x.siren) x.noYield = this.time; car.turnW = (car.turnW || 0) + (this.dt || .1); car.why = 'turning'; return false; }
      }
      car.turnW = 0;   // (something stuck across its way: it waits, and finds another way if it's there long)
      if (car.siren && (car.sirW || 0) < 5 && (conn.conflicts.some(c => c.busy > 0 || c.out.cars.some(x => x.prev === c && x.s < x.len + 1))
        || n.ins.some(L => L !== conn.in && L.edge === conn.in.edge && L.dir === conn.in.dir && L.next.some(c => c.cars.some(x => x.s < x.len + 4))))) { car.sirW = (car.sirW || 0) + (this.dt || .1); car.why = 'clear'; return false; }   // (or pulling away beside it, out of a turn lane)
      if (car.siren && (car.jamW || 0) < 20) {   // (anyone out in the junction across its way: it waits for them to clear; one stuck there behind drivers pulled over for it beyond: they move on)
        let jam = false;
        for (const c of conn.conflicts) for (const x of c.cars) if (!x.siren && !x.hide) { jam = true; if (x.v < 1) for (const y of c.out.cars) if (y.s < 45 && y.yieldT > 0) y.noYield = this.time; }   // (out there across its way, moving or stuck)
        if (jam) { car.jamW = (car.jamW || 0) + (this.dt || .1); car.why = 'jam'; return false; }
      }
      car.sirW = 0; car.jamW = 0;
      if (car.siren && lit && this.sigState(n, conn.in) !== 'g' && car.v > 6 && distLeft < 25) { car.slowFor = this.time; }
      if (car.siren && lit && this.sigState(n, conn.in) === 'r') car.yelpFor = conn;   // (against the light: a blip of yelp as it goes across)
      return true;
    }
    if (car.reckless && lit && this.sigState(n, conn.in) !== 'g' && car.runRoll === undefined) car.runRoll = Math.random();
    if (car.reckless && lit && this.sigState(n, conn.in) !== 'g' && car.runRoll < .35) { car.ranRed = this.time; return true; }
    // the view is blocked: pull up a little short of the line (car.hb = how far short), then edge forward to see before going
    const blind = this.blindAt(car, conn);
    if (!blind) car.hb = 0; else if (car.creepOn !== conn) car.hb = CREEP;
    // a stop sign means stop: everyone (bar the odd hurried driver, who rolls it) comes to a halt at the line for a moment first
    if (!conn.in.prio && !car.cyclist && this.stopAt(n, conn.in.edge) && car.stopDone !== conn) {
      const rolls = car.reckless || ((car.id * 2654435761) >>> 0) % 100 < 12;
      if (distLeft < 2.6 + (car.hb || 0) && car.v < (rolls ? 1.8 : .3)) { if (car.stopAt0 == null) car.stopAt0 = this.time; if (this.time - car.stopAt0 >= (rolls ? 0 : .9 * (1 - .5 * imp))) { car.stopDone = conn; car.stopAt0 = null; } }
      else car.stopAt0 = null;
      if (car.stopDone !== conn) { car.why = 'stopsign'; return false; }
    }
    if (blind) {   // (stopped: edge forward from wherever it pulled up)
      if (car.creepOn !== conn && distLeft < 2.6 + CREEP && car.v < .3) { car.creepOn = conn; car.creep = Math.max(0, CREEP - Math.max(0, distLeft - 2.5)); }
      if (car.creepOn === conn) car.creep = Math.min(CREEP, car.creep + (this.dt || .1) * (.8 + .6 * imp));
      car.hb = CREEP - (car.creepOn === conn ? car.creep : 0);
      if (car.hb > .05) { car.why = 'creep'; return false; }
    }
    if (n.deg <= 2 && !n.ring && !conn.conflicts.length) return true;   // (two lanes merging into one still take turns)
    if (conn.out.prio && !conn.in.prio) {    // entering a roundabout: never fill the ring
      const r = this.ringOcc.get(conn.out.edge.ring);
      if (r && r.occ + car.len + 6 > r.cap * .55) { car.why = 'ringfull'; return false; }
    }
    if (lit) {
      const st = this.sigState(n, conn.in);
      if (st === 'r') { car.why = 'red'; return false; }
      // the first car at the line takes a moment to notice the green and get going
      if (car.v < .5 && distLeft < 6 && this.time - (n.sig.gStart ?? -99) < (.6 + ((car.id * .618) % 1) * .9) * (1 - .6 * imp) * (1 + .45 * (this.wx || 0))) { car.why = 'react'; return false; }
      if (st === 'y' && distLeft > car.v * car.v / (2 * (3.5 + imp)) + 1) { car.why = 'red'; return false; }
    }
    for (const c of conn.conflicts) if (c.busy > 0) { car.why = 'busy'; return false; }
    // yield to approaching traffic that has priority
    for (const c of conn.conflicts) {
      const L = c.in; if (L === conn.in) continue;
      // lanes of one road merging into one (the road narrows): a zipper, one car from each lane in turn
      if (conn.zip && c.out === conn.out && L.edge === conn.in.edge && L.dir === conn.in.dir) {
        const f = L.cars.length ? L.cars.reduce((m, o) => o.s > m.s ? o : m) : null;
        if (!f || f.granted || f.blk || (f.route && f.route[f.ri + 1]) !== c) continue;
        if (conn.out.zipFrom === conn.in && L.len - f.s < 12 + f.v * 2 && this.room(f, c)) { car.why = 'zip'; return false; }
        continue;
      }
      let theyFirst;
      if (lit) theyFirst = this.sigState(n, L) !== 'r' && c.turn < conn.turn;
      else if (L.prio !== conn.in.prio) theyFirst = L.prio;
      else theyFirst = null;   // same rank: first come first served
      const f = L.cars.length ? L.cars.reduce((m, o) => o.s > m.s ? o : m) : null;
      if (!f || f.granted) continue;
      const nxt = f.route && f.route[f.ri + 1]; if (nxt !== c) continue;
      const d = L.len - f.s;
      if (theyFirst === true) { if (d < (6 + f.v * 3.2) * (1 - .3 * imp) * (1 + .3 * (this.wx || 0))) { car.why = 'yieldprio'; return false; } }   // (a driver who has waited a long time takes a smaller gap)
      else if (theyFirst === null) { if (f.arrT && (!car.arrT || f.arrT < car.arrT - .01 || (Math.abs(f.arrT - car.arrT) < .01 && f.id < car.id)) && (this.room(f, c) || (L.pk && this.time - f.arrT > 12))) { car.why = 'fcfs'; return false; } }   // a long wait in a turn lane gets let through
    }
    return true;
  }

  // ---------------- a siren coming ----------------
  // Drivers ahead of a unit running lights and siren, going its way and coming the other way, pull to the kerb and stop,
  // one after another as it reaches them: the nearest first, so a wave runs out ahead of it. The lanes to its left move
  // left instead, so a queue at a red light shuffles apart and the unit threads down the gap between (car.thr = its own
  // sideways offset); drivers about to come out of the junctions it's heading for stay where they are.
  // car.ySide = how far over a pulled-over driver goes (+ right, - left); car.ywAt = when they start (heard it).
  sirenYield() {
    for (const u of this.cars) {
      if (!u.siren || u.hold || u.hide) continue;
      let d0 = -u.s, k = u.ri, legs = 0, U = null, near = false, onc = false, pass = false, uTurn = false, lim = -9, limMove = -9;
      if (!u.lane.conn && u.lane.len - u.s < 60 && !u.lane.edge.oneway) {   // (cars turning out of the junction ahead into the other side of its road: coming towards it)
        for (const IL of u.lane.to.ins) for (const c of IL.next) if (c.out.edge === u.lane.edge && c.out.dir !== u.lane.dir && (c.busy > 0 || c.cars.length))
          limMove = Math.max(limMove, -c.out.off + (u.w + 1.9) / 2 + .3 - u.lane.off);
      }
      { const L0 = u.lane.conn ? null : u.lane, c = L0 && u.route[u.ri + 1]; uTurn = !!(c && c.conn && c.in.edge === c.out.edge && L0.len - u.s < 60); }   // (a U-turn just ahead)
      const isU = c => c && c.conn && c.in.edge === c.out.edge, fromU = isU(u.lane) || (isU(u.prev) && u.s < u.len + 25);   // (going round one, or just out of it)
      while (k < u.route.length && d0 < SIREN_R && legs < 3) {
        const L = u.route[k++], P = u.route[k - 2];
        if (L.conn) { if (d0 + L.len > -2 && d0 < 90) this.yieldJunction(u, L, Math.max(0, d0)); d0 += L.len; continue; }
        if (k - 1 > u.ri && P && !P.conn && P.edge === L.edge) continue;   // (a lane change on its way: the same stretch of road)
        legs++; if (!U) U = L;
        for (const S of L.edge.lanes) {
          const same = S.dir === L.dir;
          for (const o of S.cars) {
            if (o === u) continue;
            const a = d0 + (same ? this.mapS(S, o.s, L) : oppS(S, o.s, L));
            if (L === U && !same && a > -10 && a < 35 && !(o.yieldT > 0 && o.lat > .7)) onc = true;   // (someone coming the other way, not yet over at their kerb)
            // (ahead, or close behind it (no slipping past it into a turn lane), or coming the other way until its whole length is past,
            // or anywhere right beside it: a long unit's tail swinging round a U-turn)
            const by = Math.min(Math.hypot(o.x - u.x, o.z - u.z), Math.hypot(o.x - u.rx, o.z - u.rz)) < (u.len + o.len) / 2 + 3;
            if (!by && (a < (same ? -25 - o.v * 1.5 : -u.len - o.len - 6) || a > (same ? SIREN_R : SIREN_OPP))) continue;
            if (uTurn && S === u.lane && (L !== u.lane || a > 0)) {   // (in front of it at a dead end it's turning round at: they go round first, it follows)
              if (o.yieldT > 0) { o.yieldT = Math.min(o.yieldT, .3); o.noYield = this.time; }   // (already pulled over there: off they go, not alongside it round the circle)
              continue;
            }
            if (same && L !== u.lane && o.s - o.len < 12 && !(o.yieldT > 0)) continue;   // (just out of the junction in front of it: drives on clear first)
            let side;
            if (!same) side = S.li === 0 && !S.pk ? kerbIn(S, o) : 1.2;   // coming the other way: to their own kerb
            else if (S.pk || S.off < L.off - .1) side = L.edge.oneway && S.li === (L.edge.nl || 1) - 1 && !S.pk ? -kerbIn(S, o) : -1.2;   // left of the unit: left
            else side = S.li === 0 ? kerbIn(S, o) : 1.2;   // its own lane and the ones to its right: right, the kerb lane right in to the kerb
            this.yieldTo(o, a, side, same);
            if (L === U && o.yieldT > 0 && a < 70) { near = true; if (same && a < 25) pass = true; }
            // (how far left it can go: clear of everyone on its left beside it or just ahead, the turn lane and oncoming included)
            if (L === U && (same ? S.off < U.off - .1 && a > -u.len - 3 - (o.v > 1 ? 15 : 0) && a < 40 : a > -u.len - o.len - 4 && a < 60)) {   // (on its left: a car still coming up from behind counts too)
              const l = (same ? S.off + (o.lat || 0) : -(S.off + (o.lat || 0))) + (u.w + o.w) / 2 + .3 - U.off;
              if (!same && o.v > 1) limMove = Math.max(limMove, l); else lim = Math.max(lim, l);   // (someone still driving towards it: it gets back over, whatever)
            }
          }
        }
        d0 += L.len;
      }
      // threading through: down the line between its lane and the one to its left, or out towards the middle of the road
      // (once out alongside someone, it doesn't swing back in on them; held up by someone coming the other way: back in to its own side)
      const keep = near && U === u.thrU && !(u.oncT > 3) ? u.thr || 0 : 0;
      u.thr = 0; u.thrU = U; u.passing = pass;
      if (near && U) {
        let left = null, right = null;
        for (const S of U.edge.lanes) if (S.dir === U.dir && !S.pk) { if (S.off < U.off - .1 && (!left || S.off > left.off)) left = S; if (S.off > U.off + .1 && (!right || S.off < right.off)) right = S; }
        if (uTurn && U === u.lane || fromU) continue;   // (lines up in its own lane to go round, and stays in it till it's well clear of the turning circle)
        if (U.pk && right) { u.thr = Math.max(keep, (right.off - U.off) / 2); continue; }   // (in a turn lane: down the line on its right, the turn lane's queue moving left)
        // (out over the centre line only once the traffic coming the other way has pulled over)
        u.thr = left ? -(U.off - left.off) / 2 : !U.edge.oneway ? -Math.min(1.9, onc ? Math.max(0, U.off - u.w / 2 - .15) : U.off) : -Math.max(.3, kerbLat(U, u.w));
        if (keep < 0) u.thr = Math.min(u.thr, keep);
        u.thr = Math.max(u.thr, Math.min(0, lim));
        u.thr = Math.max(u.thr, Math.min(0, limMove));
      }
    }
  }
  // the junction a siren is heading for: drivers coming up to it on the other roads hold back (from as far out as they'd be let in)
  yieldJunction(u, conn, dist) {
    const L0 = conn.in;
    for (const IL of conn.node.ins) {
      if (IL.edge === L0.edge && IL.dir === L0.dir) continue;
      for (const o of IL.cars) { const d = IL.len - o.s; if (d < 75) this.yieldTo(o, dist + d, IL.li === 0 && !IL.pk ? kerbIn(IL, o) : 1.2); }
    }
  }
  yieldTo(o, a, side, away = true) {
    if (o.siren || o.flee || o.keep || o.hold || o.hide || o.blk || o.cyclist || o.lane.conn || o.granted) return;
    if (this.time - (o.noYield ?? -99) < 15) { if (o.yieldT > .3) o.yieldT = .3; return; }   // (it was holding the unit up: it drives on clear instead)
    if (!(o.yieldT > 0) && o.side && Math.abs(o.lat || 0) > .4) return;   // (half way into the next lane: finishes moving over first)
    if (away && o.prev && o.prev.conn && o.s - o.len < 12) {   // just out of a junction (or round a U-turn) going its way: drives on clear and straightens up first
      const h = along(o.lane.pts, o.lane.cum, Math.max(0, o.s - o.len * .5));
      if (o.v > 2 || o.hx * h[2] + o.hz * h[3] < .97) return;
    }
    o.ywSeen = this.time; o.ySide = side;
    if (o.yieldT > 0 || this.time - (o.ywLast ?? -99) < 4) { if (!(o.yieldT > 0)) this.stats.yields++; o.yieldT = Math.max(o.yieldT || 0, 2.5); o.ywAt = null; o.ywLast = this.time; return; }   // (just stopped pulling over: straight back to it)
    o.yHard = !away && a < 40;   // (coming straight at it: stops now, and hard)
    if (o.ywAt == null) o.ywAt = this.time + (a < 5 || o.yHard ? 0 : .3 + a / 50 + ((o.id * .618) % 1) * .7);   // (a moment to notice, later further off; right beside it: at once)
  }

  // ---------------- simulation step ----------------
  step(dt) {
    if (this.built !== this.ver) this.rebuild();
    this.time += dt; this.dt = dt;
    const wx = this.wx = wxOf(this.rain, this.wet, this.storm);   // rain and storms: slower, further apart, braking earlier, slower off the mark
    // signals (actuated: a green with nobody waiting ends early)
    for (const n of this.nodes.values()) {
      const s = n.sig; if (!s || !s.groups) continue;
      s.t += dt;
      if (s.st === 'g') {
        const waitingHere = n.ins.some(L => L.sg === s.phase && L.cars.some(c => L.len - c.s < 40));
        const waitingElse = n.ins.some(L => L.sg !== s.phase && L.cars.some(c => L.len - c.s < 30));
        // (someone on foot pressed the button: the green lasts the walk and the flashing clearance, so they get across)
        const pedHold = s.call != null && this.time - s.call < 40 && s.callPh !== s.phase ? PED_WALK + PED_CLEAR : 0;
        s.end = !waitingHere && waitingElse ? Math.max(7, pedHold) : 32;
        if (s.t > s.end) { s.st = 'y'; s.t = 0; s.call = null; }
      } else if (s.st === 'y' && s.t > (s.yT || 3)) { s.st = 'a'; s.t = 0; }   // (yellow: longer on the faster roads)
      else if (s.st === 'a' && s.t > 1.5) {   // after the all-red: the next direction, with a protected left arrow first if anyone's waiting to turn left
        s.phase = (s.phase + 1) % s.groups; s.t = 0; s.gStart = this.time; s.st = this.leftWaiting(n, s.phase) ? 'l' : 'g';
      } else if (s.st === 'l' && (s.t > 9 || (s.t > 3.5 && !this.leftWaiting(n, s.phase)))) { s.st = 'g'; s.t = 0; }
    }
    for (const l of this.lanes.values()) { if (l.cars.length > 1) l.cars.sort((a, b) => b.s - a.s); l.inc = 0; l.mq = null; l.vis = null; }
    // a car still easing over after a lane change is mostly in its old lane: the cars there keep behind it too
    for (const car of this.cars) if (car.side && !car.side.conn && Math.abs(car.lat || 0) > (car.siren ? .2 : 1.2)) (car.side.vis || (car.side.vis = [])).push(car);   // (a unit, often slow and angled, until it's right over)
    // drivers who need to move over; once they have waited a moment, the car behind lets them in
    for (const car of this.cars) {
      const B = car.route[car.ri + 1]; car.chgTo = B && !B.conn && !car.lane.conn ? B : null;
      if (car.chgTo && car.chgWait > 1.2) (B.mq || (B.mq = [])).push({ s: this.mapS(car.lane, car.s, B), len: car.len, id: car.id });
    }
    // how full each roundabout is
    this.ringOcc = new Map();
    for (const l of this.lanes.values()) {
      const rid = l.conn ? (l.in.edge.ring && l.out.edge.ring ? l.in.edge.ring : (l.out.edge.ring && !l.in.edge.ring ? l.out.edge.ring : 0)) : l.edge.ring;
      if (!rid) continue;
      let r = this.ringOcc.get(rid); if (!r) { r = { occ: 0, cap: 0 }; this.ringOcc.set(rid, r); }
      if (!l.conn || l.in.edge.ring) r.cap += l.len;
      for (const c of l.cars) r.occ += c.len + 2;
    }
    for (const car of this.cars) if (car.granted && !car.lane.conn && car.granted.out.prio && !car.lane.prio) { const r = this.ringOcc.get(car.granted.out.edge.ring); if (r) r.occ += car.len + 2; }
    for (const car of this.cars) if (car.granted && !car.lane.conn) car.granted.out.inc += car.len + 2;
    for (const l of this.lanes.values()) if (l.conn) for (const c of l.cars) l.out.inc += c.len + 2;

    // a siren coming: pull over (a wave of drivers, nearest first) and let it by
    this.sirenYield();
    const done = [];
    this.lotQ = [];   // where drivers wait on the street to turn in to a lot (cars in the lot let them in first)
    const PB = this.rail && this.rail.length ? (this.peds || []).concat(this.rail) : this.peds;   // people out in the road (and a train at a railroad crossing)
    for (const car of this.cars) {
      if (car.hold) {   // stopped where it is: a wreck, a car pulled over, a unit on scene
        car.v = Math.max(0, car.v - 12 * dt); car.s = Math.min(car.lane.len, car.s + car.v * dt); car.brake = 1; car.stuck = 0; car.chgTo = null;
        continue;
      }
      if (car.ywAt != null && this.time >= car.ywAt) { if (this.time - car.ywSeen < .6) { car.yieldT = 2.5; car.ywLast = this.time; this.stats.yields++; } car.ywAt = null; }   // (heard it: pulls over now)
      if (car.cyclist) car.aside = true;   // (cars go past a cyclist)
      else if (car.yieldT > 0) { car.yieldT -= dt; car.aside = car.yieldT > 0; } else if (car.aside && !car.hold) car.aside = false;
      let lane = car.lane, mustBy = 1e4;
      const B = car.chgTo;
      if (B !== car.sigFor) { car.sigFor = B; car.sigT = 0; } else if (B) car.sigT += dt;   // (the blinker goes on first, then it moves over)
      if (B && !(car.yieldT > 0) && !(car.siren && car.side && Math.abs(car.lat || 0) > 1)) {   // (a unit: one lane at a time, right over before the next)   // moving over to the lane beside: when there's a gap, else slow down and wait near the end (not while pulled over for a siren)
        const sb = this.mapS(lane, car.s, B);
        // (a lane coned off: only in past the cones, or to stop short of them at an address before them)
        const coned = B.cl && sb - car.len < B.cl[1] + 1 && !(B === car.dest && car.destS < B.cl[0] - 2 && sb < car.destS);
        if ((car.sigT > .9 * (1 - .5 * (car.imp || 0)) || car.v < 1.5 || B.len - sb < 25) && sb >= (B.pk ? .5 : car.len + 1) && sb < B.len - 1 && !coned && this.gapOK(car, B, sb)) {
          lane.cars.splice(lane.cars.indexOf(car), 1);
          let j = 0; while (j < B.cars.length && B.cars[j].s > sb) j++; B.cars.splice(j, 0, car);
          const beh = B.cars[j + 1]; if (beh && !beh.blk && sb - beh.s < 30 && car.chgWait > 1.2) beh.zipT = this.time;   // (it let us in: it lets nobody else in for a moment)
          car.lat = (car.lat || 0) + lane.off - B.off; car.side = lane; car.prev = null; car.lane = lane = B; car.s = sb; car.ri++; car.chgTo = null; car.chgWait = 0;
        } else {
          mustBy = Math.min(lane.len, this.mapS(B, B.len, lane)) - 1.5;
          if (B === car.dest) mustBy = Math.min(mustBy, this.mapS(B, car.destS, lane) - 2);
          if (lane.cl && car.s < lane.cl[0]) mustBy = Math.min(mustBy, lane.cl[0] - 1.5);   // (out of a coned-off lane before the cones)
          if (mustBy - car.s < 30 && car.v < 5) car.chgWait = (car.chgWait || 0) + dt;
        }
      }
      const idx = lane.cars.indexOf(car);
      let gap = 1e4, lv = 0, ahead = lane.len - car.s, v0 = lane.vmax * car.slow * (car.siren || car.flee || car.chase ? 1.45 : car.reckless ? 1.22 : 1);
      if (car.aside && !car.cyclist) v0 = Math.min(v0, 2.5);
      if (car.slowFor && this.time - car.slowFor < 4) v0 = Math.min(v0, 5.5);   // (lights and siren through a red: carefully)
      if (car.passing) v0 = Math.min(v0, 12);   // (threading past drivers pulled over: steadily)
      if (this.schoolOn && lane.edge && this.schoolEdges && this.schoolEdges.has(lane.edge.id)) v0 = Math.min(v0, SCHOOL_V);   // school zone: 20 mph while the lights flash
      if (this.calm && lane.edge && this.calm.has(lane.edge.id)) v0 = Math.min(v0, SCHOOL_V);   // a 20 mph street (a challenge's slow Main St)
      // something on the road (events.js: cattle out on the highway): everyone through at a crawl (e.crawl = {s, r, v} along the edge)
      if (!lane.conn && lane.edge.crawl) { const cw = lane.edge.crawl, [z0, z1] = this.laneSpan(lane, cw.s - cw.r, cw.s + cw.r); if (car.s - car.len < z1) v0 = Math.min(v0, Math.sqrt(cw.v * cw.v + 2 * 1.4 * Math.max(0, z0 - car.s))); }
      if (lane.humpS && lane.humpS.length) for (const hs of lane.humpS) { const d = hs - car.s; if (d > -2 && d < 40) v0 = Math.min(v0, Math.sqrt(HUMP_V * HUMP_V + 2 * 1.6 * Math.max(0, d - 2))); }   // slow for the speed hump
      // (a siren about to turn round at a dead end doesn't go past anyone in front of it: they go round first, it follows)
      const uAhead = car.siren && !lane.conn && lane.len - car.s < 60 && (c => !!(c && c.conn && c.in.edge === c.out.edge))(car.route[car.ri + 1]);
      let li = idx - 1; while (li >= 0 && !uAhead && passable(lane.cars[li], car) && sidePast(lane.cars[li], car) && !car.aside && !(lane.cars[li].cyclist && (lane.conn || kerbLat(lane, car.w) < 1.4))) li--;   // a car pulled over to the side: drive on past it (a cyclist on a narrow street: wait behind)
      let lo = null;   // the vehicle we're following, if any
      if (li >= 0) { const L = lane.cars[li]; gap = L.s - L.len - car.s; lv = L.v; car.gw = 'leader'; car.ldr = lo = L; } else { car.gw = 'free'; car.ldr = null; }
      // a siren unit going past a pulled-over car ahead: its tail may reach back nearer than that car's (keep behind it too)
      if (!car.siren) for (let j = idx - 1; j >= 0 && j >= idx - 4; j--) { const o = lane.cars[j]; if (o.siren) { const g = o.s - o.len - car.s; if (g < gap) { gap = Math.max(0, g); lv = o.v; car.gw = 'leader'; lo = o; } } }
      if (lane.vis && !car.aside) for (const o of lane.vis) {
        if (o === car) continue;
        const g = this.mapS(o.lane, o.s, lane) - o.len - car.s; if (g > -1 && g < gap) { gap = Math.max(0, g); lv = o.v; car.gw = 'vis'; lo = o; }
      }
      // threading down between the lanes (or just driving down its own): anyone in the way in the lanes beside too, a car angled across half into a turn lane included
      if (car.siren && !lane.conn) for (const S of lane.edge.lanes) {
        if (S === lane) continue;
        if (S.dir !== lane.dir) {   // (out over the centre line: wait for anyone coming the other way who hasn't pulled over yet)
          if (!car.thr) continue;
          for (const o of S.cars) {
            const g = oppS(S, o.s, lane) - car.s - 3; if (g < -o.len - car.len - 3 || g >= gap) continue;   // (already alongside it, over the line: stop where it is)
            if (Math.abs(-(S.off + (o.lat || 0)) - lane.off - (car.lat || 0)) < (o.w + car.w) / 2 + .4) { gap = Math.max(0, g); lv = 0; car.gw = 'oncoming'; lo = o; }
          }
          continue;
        }
        for (const o of S.cars) {
          const g = this.mapS(S, o.s, lane) - o.len - car.s; if (g < -1 || g >= gap) continue;
          const skew = Math.abs((o.hx || 0) * (car.hz || 0) - (o.hz || 0) * (car.hx || 0)) * o.len / 2;
          if (Math.abs(S.off + (o.lat || 0) - lane.off - (car.lat || 0)) < (o.w + car.w) / 2 + .5 + skew) { gap = Math.max(0, g); lv = o.v; car.gw = 'thread'; lo = o; }
        }
      }
      if (lane.mq && !(car.zipT && this.time - car.zipT < 10)) for (const q of lane.mq) {   // let a waiting driver in from the next lane (one, like a zipper: after that the car behind lets the next one in)
        if (q.id === car.id) continue;
        const g = q.s - q.len - car.s; if (g > .5 && g < 30 && g < gap) { gap = g; lv = 0; car.gw = 'let'; }
      }
      // a bus calls at each bus stop on its way: it pulls up at the shelter, waits with its doors open, then goes on
      if (car.type === 'bus' && this.busStops && !lane.conn) {
        const st = this.busStops.get(lane.key);
        if (st) for (const sb of st) {
          if (car.served && car.served.has(lane.key + sb)) continue;
          const d = sb - car.s;
          if (d > -1.5 && d < 60) {
            if (Math.abs(d) < 1.5 && car.v < .8) { car.dwell = (car.dwell ?? 9) - dt; car.brake = 1; if (car.dwell <= 0) { (car.served || (car.served = new Set())).add(lane.key + sb); car.dwell = undefined; } else { gap = Math.min(gap, .05); lv = 0; } }
            else v0 = Math.min(v0, Math.sqrt(2 * 1.6 * Math.max(0, d)));
            break;
          }
        }
      }
      // someone on foot out in the road in front: stop for them (sirens too, just later)
      if (PB && PB.length) {
        const fx = car.x + car.hx * car.len / 2, fz = car.z + car.hz * car.len / 2, look = 6 + car.v * car.v / 3;
        for (const p of PB) {
          if (p.hx !== undefined && car.hx * p.hx + car.hz * p.hz < .3) continue;
          const dx = p.x - fx, dz = p.z - fz; if (Math.abs(dx) > look + 2 || Math.abs(dz) > look + 2) continue;
          const ahead = dx * car.hx + dz * car.hz, side = Math.abs(dx * car.hz - dz * car.hx);
          if (ahead > -.6 && ahead < look && side < car.w / 2 + .9) { const g = Math.max(0, ahead - 1.6); if (g < gap) { gap = g; lv = 0; car.gw = 'ped'; } }
        }
      }
      // a lane coned off for road work: stop short of the cones (and move over: a new way round, now and then)
      if (lane.cl && !lane.conn && car.s < lane.cl[0] + .5 && !(lane === car.dest && car.destS < lane.cl[0])) {
        const g = lane.cl[0] - 1.5 - car.s; if (g < gap) { gap = Math.max(0, g); lv = 0; car.gw = 'cones'; }
        if (!car.chgTo && !car.siren && this.time - (car.clR ?? -9) > 2) { car.clR = this.time; this.reroute(car); }
      }
      // destination: stop at it
      if (car.chgTo) {
        const g = mustBy - car.s; if (g < gap) { gap = Math.max(0, g); lv = 0; car.gw = 'merge'; }
        if (g < 45) v0 = Math.min(v0, 7);
      } else if (lane === car.dest) { const d = car.destS - car.s; if (d < gap) { gap = d + 3; lv = 0; car.gw = 'dest'; } }
      // turning in to a parking lot while a car there is pulling out across the way in: wait back from the driveway
      if (car.lotIn && lane === car.dest && this.lotWait && car.destS - car.s < 40 && car.destS - car.s > 9.5) {
        const d = car.destS - car.s, q = along(lane.pts, lane.cum, car.destS), g = d - 9;   // (back from the driveway)
        if (this.lotWait(car, q[0], q[1])) { this.lotQ.push(q); if (g < gap) { gap = g; lv = 0; car.gw = 'lot'; } }
      }
      else if (idx === 0 || ahead < 80) {
        // look ahead along the route
        let d = ahead, k = car.ri + 1, prevConnOk = true, steps = 0, lead = idx === 0 || (car.siren && li < 0);   // (a siren: past the cars pulled over in front, it's first at the line)
        while (d < 90 && steps++ < 5) {
          const nx = car.route[k]; if (!nx) break;
          if (nx.conn && car.route[k - 1] === lane && !lane.conn) {
            // the junction ahead of us
            if (car.granted !== nx) {
              if (lead) {
                if (d < 8 && !car.arrT) car.arrT = this.time;
                if (d < car.v * car.v / (2 * DEC) + 18 && !(car.yieldT > 0) && this.canEnter(car, nx, d)) { car.granted = nx; nx.busy++; car.arrT = 0; car.creepOn = null; car.hb = 0; if (nx.zip) nx.out.zipFrom = nx.in; }
              }
              if (car.granted !== nx) {
                // (a long vehicle going round the turning circle at a dead end: wait back from the line, clear of its tail swinging round)
                const hb = Math.max(car.hb || 0, nx.in.edge === nx.out.edge && !car.siren && (nx.cars.some(o => o.len > 6) || nx.out.cars.some(o => o.prev === nx && o.len > 6 && o.s < o.len + 12)) ? 7 : 0);
                if (d - .3 - hb < gap) { gap = d - .3 - hb; lv = 0; car.gw = 'line'; } prevConnOk = false; break; }
            } else if (car.yelpFor === nx && d < 22) { car.yelpFor = null; car.yelp = (car.yelp || 0) + 1; this.stats.yelps++; }   // (sound.js plays it)
          } else if (nx.conn && k > car.ri + 1) {  // a later junction: don't plan through it, just slow for it
            if (d < gap) { gap = d + 4; lv = Math.min(lv, nx.vmax); car.gw = 'later'; }
            break;
          }
          // turn speed
          // a stop sign (a plain junction of 3 or more roads): slow right down at the line before going on
          const vIn = (nx.conn && k === car.ri + 1 && !nx.in.prio && this.stopAt(nx.node, nx.in.edge) ? Math.min(nx.vmax, STOP_V) : nx.vmax) * (1 - .18 * wx);   // (round a corner slower on a wet road)
          v0 = Math.min(v0, Math.sqrt(vIn * vIn + 2 * 1.8 * (1 - .35 * wx) * Math.max(0, d - 2)));   // (and start braking for it sooner)
          if (lead || k > car.ri + 1) {
            let tail = null; for (const o of nx.cars) if ((!passable(o, car) || (car.siren && o.yieldT > 0 && o.s - o.len < 12)) && (!tail || o.s < tail.s)) tail = o;   // (a unit can't thread round one just past the junction)
            if (tail) { const g = d + tail.s - tail.len; if (g < gap) { gap = g; lv = tail.v; car.gw = 'tail'; car.gwId = tail.id; lo = tail; } break; }
          }
          if (nx === car.dest) { const g = d + car.destS; if (g < gap) { gap = g + 3; lv = 0; car.gw = 'dest2'; } break; }
          if (!nx.conn && nx.edge.crawl) { const cw = nx.edge.crawl, z0 = this.laneSpan(nx, cw.s - cw.r, cw.s + cw.r)[0]; v0 = Math.min(v0, Math.sqrt(cw.v * cw.v + 2 * 1.4 * Math.max(0, d + z0))); }   // (slow down for it in time)
          d += nx.len; k++;
        }
        void prevConnOk;
      }
      // let go of the junction if we can't actually drive into it (the road beyond filled up)
      if (car.granted && car.granted !== lane && !lane.conn && gap < ahead + 3 && car.v < 1) {
        car.holdT = (car.holdT || 0) + dt;
        if (car.holdT > 2) { car.granted.busy = Math.max(0, car.granted.busy - 1); car.granted = null; car.holdT = 0; car.arrT = this.time - 5; }
      } else car.holdT = 0;
      // IDM
      if (wx > 0) v0 *= 1 - .2 * wx;   // rain: lower top speeds, a longer gap to the car ahead, gentler and earlier braking
      const dec = DEC * (1 - .3 * wx);
      // (a driver held up a long time follows a little closer and pulls away a little harder)
      const imp = car.imp || 0, v = car.v, dv = v - lv, ss = (car.reckless ? S0 * .6 : S0 * (1 - .2 * imp)) + Math.max(0, v * HEAD * (car.reckless ? .5 : 1 - .15 * imp) * (1 + .55 * wx) + v * dv / (2 * Math.sqrt(ACC * dec)));
      const A = ACC * (car.acc || 1) * (1 + .25 * imp);   // trucks and buses pull away more slowly
      let a = A * (1 - Math.pow(v / Math.max(.5, v0), 4)) - A * (ss / Math.max(.1, gap)) ** 2;
      // up a ramp: gravity holds the car back (a heavy truck or bus more: it has less power for its weight); down one it runs on a little
      if (lane.edge && lane.edge.lv && !lane.conn) { const gr = (this.laneH(lane, car.s + 2) - this.laneH(lane, car.s - 2)) / 4; a -= gr * 9.8 * (gr > 0 ? (car.acc ? .55 / car.acc : .4) : .25); }
      a = Math.max(-9, Math.min(A, a));
      if (car.yieldT > 0 && !car.cyclist) a = Math.min(a, -Math.min(car.yHard ? 6 : 3.5, 1 + car.v * (car.yHard ? .6 : .3)));   // pulled over for a siren: brake gently to a stop and stay there
      // standing in a queue: move off a moment after the car in front does, so the queue pulls away in a ripple
      if (car.v < .2) car.still = (car.still || 0) + dt; else if (car.v > 2) { car.still = 0; car.goAt = null; }
      if (lo && car.still > 1) { if (lo.v > .6) { if (car.goAt == null) car.goAt = this.time + reactT(car, wx); } else if (lo.v < .1 && car.goAt != null && this.time >= car.goAt) car.goAt = null; }
      if (car.goAt != null && this.time < car.goAt && !car.siren && !car.flee) a = Math.min(a, 0);
      // a unit held up a while by someone pulled over for it (who is waiting for it to go by): they drive on instead
      if (car.siren) { if (car.v < .3 && car.gw === 'oncoming') car.oncT = (car.oncT || 0) + dt; else if (car.v > 1) car.oncT = 0; }
      // (a siren stuck behind someone stopped for it, or behind a queue held up by someone stopped for it further on: they all drive on clear)
      if (car.siren) {
        if (car.v < .3 && lo && !lo.siren && car.gw !== 'oncoming' && !(lo.lane.edge === lane.edge && lo.lane.dir !== lane.dir)) {
          car.blkT = (car.blkT || 0) + dt;
          if (car.blkT > 4) {   // (not one right alongside it: that one stays over till it's gone by)
            for (const o of lo.lane.cars) if ((o === lo || (o.s > lo.s && o.s - lo.s < 45 && o.yieldT > 0)) && (o.lane === lane ? o.s - o.len > car.s + .5 : Math.hypot(o.x - car.x, o.z - car.z) > (o.len + car.len) / 2 + 2)) o.noYield = this.time;
            car.blkT = 0;
          }
        } else car.blkT = 0;
      }
      car.brake = a < -1 || (car.v < .3 && a < .2) ? 1 : 0;
      car.v = Math.max(0, v + a * dt);
      let mv = car.v * dt;
      if (gap < 1e4) mv = Math.min(mv, Math.max(0, gap - .2));
      car.s += mv;
      // lane changes along the route
      while (car.s > car.lane.len) {
        const nx = car.route[car.ri + 1];
        if (!nx) { car.s = car.lane.len; break; }
        if (nx.conn && car.granted !== nx) { car.s = car.lane.len; car.v = 0; break; }
        if (!nx.conn && !car.lane.conn) { car.s = car.lane.len; car.v = 0; break; }   // still needs to move over
        const was = car.lane;
        car.s -= was.len; was.cars.splice(was.cars.indexOf(car), 1);
        if (was.conn) was.busy = Math.max(0, was.busy - 1);
        car.ri++; car.lane = nx; nx.cars.push(car); car.prev = was; car.side = null;
        if (!nx.conn) { car.granted = null; car.hb = 0; car.creepOn = null; }
      }
      if (car.lotIn && car.kerbAt && car.lane === car.dest && car.destS - car.s < 70 && !car.lotChk && this.lotFull) { car.lotChk = true; if (this.lotFull(car)) this.retarget(car, car.kerbAt); }   // the lot filled up: the kerb out front instead
      if (car.lane === car.dest && car.s >= car.destS - .5 && (car.lotIn || car.keep || car.v < 1.2 || car.s >= car.destS + 2.5)) { if (car.keep) { car.v = 0; car.there = true; } else done.push(car); } else car.there = false;   // (pulls up and stops first: a lot's driveway takes over on the move)
      // waiting
      if (car.v < .6) { car.stuck += dt; } else if (car.v > 2.5) car.stuck = 0;
      if (car.v < 3) car.wait += dt;
      // a driver held up a long time gets a little pushier: smaller gaps, quicker starts (eases off again on the open road)
      if (car.v < .6 && car.stuck > 6) car.imp = Math.min(1, (car.imp || 0) + dt / 90);
      else if (car.v > 6 && car.imp) car.imp = Math.max(0, car.imp - dt / 120);
      // a car stuck at a junction tries another way now and then
      car.rerouteT += dt;
      if (car.stuck > 12 && car.rerouteT > 10 && !car.lane.conn && !car.granted) { car.rerouteT = 0; this.reroute(car, car.chgWait > 6); car.chgWait = 0; }
      if (car.stuck > GIVE_UP && !car.keep && !car.flee) { car.gave = true; done.push(car); }
      // lane speed estimate for routing (slow EMA)
      car.lane.spd += (car.v - car.lane.spd) * Math.min(1, dt * .08);
    }
    for (const car of done) this.remove(car);
    // empty lanes drift back to free flow
    for (const l of this.lanes.values()) if (!l.cars.length) l.spd += (l.vmax - l.spd) * Math.min(1, dt * .05);
    // world positions for drawing. The front wheels follow the lane (plus any sideways offset: changing lanes, pulling
    // out from or in to the kerb, pulling over); the rear wheels are pulled along behind them like a real car's, so the
    // body turns smoothly through every bend, lane change and hand-over and never slides sideways or snaps round
    for (const car of this.cars) {
      // pulling in at the end of a trip (not into a lot: the lot's driving takes over at the driveway)
      if (car.lane === car.dest && car.destS - car.s < 14 && !car.lane.conn && !car.keep && !car.lotIn) car.latT = kerbLat(car.lane, car.w);
      let want = car.cyclist ? (car.lane.conn ? .4 : Math.max(0, kerbLat(car.lane, 1.6) - .2)) : car.aside ? (car.lane.conn ? .6 : car.yieldT > 0 && car.ySide != null ? car.ySide : 2.1)
        : car.siren ? (car.lane.conn ? 0 : (car.thr || 0) * thrIn(car)) : (car.latT || 0);   // (pulled over for a siren: ySide; the unit itself threads down the gap: thr)
      // a long truck or bus swings out the other way before a tight turn (and through the first half of it), so its back wheels clear the corner
      if (car.len > 7 && !car.aside && !car.latT && !car.chgTo && !car.thr) {
        const nx = car.lane.conn ? car.lane : car.route[car.ri + 1], sw = nx && nx.conn && nx.turn ? (nx.turn === 1 ? -1.1 : .6) : 0;
        if (sw) { if (!car.lane.conn && car.lane.len - car.s < 18) want = sw * (1 - (car.lane.len - car.s) / 18); else if (car.lane.conn && car.s < car.lane.len * .55) want = sw * (1 - car.s / (car.lane.len * .55)); }
      }
      const lat0 = car.lat || 0, shuf = car.yieldT > 0 && car.v < 3;
      if (car.lat || want || car.latV) {   // eases across (no faster than the car could steer at its speed; a queue shuffling aside for a siren edges over standing)
        const w = 1.7, cap = shuf ? Math.max(.6, .15 + .3 * car.v) : car.siren ? (car.lane.conn ? 1.2 : .3 + .12 * car.v) : .15 + .3 * car.v;   // (a unit threading through: no swerving; into a junction: straight back on its line)
        car.latV = Math.max(-cap, Math.min(cap, (car.latV || 0) + (w * w * (want - car.lat) - 2 * w * (car.latV || 0)) * dt));
        car.lat += car.latV * dt;
        if (Math.abs(car.lat - want) < .01 && Math.abs(car.latV) < .03) { car.lat = want; car.latV = 0; }
      }
      const wb = car.len * .6, g = this.posAt(car, car.s - car.len * .2), lat = car.lat || 0;
      const gx = g[0] - g[3] * lat, gz = g[1] + g[2] * lat;
      if (car.rx === undefined || Math.hypot(car.rx - gx, car.rz - gz) > wb * 2.5) { car.rx = gx - g[2] * wb; car.rz = gz - g[3] * wb; }   // (new, or moved by an edit)
      else if (shuf) {   // (shuffling over standing: the back comes across too, and it squares up in the lane, so it angles only a little)
        if (car.lat !== lat0) { const k = .9 * (1 - car.v / 3), dl = (car.lat - lat0) * k; car.rx -= g[3] * dl; car.rz += g[2] * dl; }
        const f = Math.min(1, dt * .8); car.rx += (gx - g[2] * wb - car.rx) * f; car.rz += (gz - g[3] * wb - car.rz) * f;
      }
      let hx = gx - car.rx, hz = gz - car.rz; const L = Math.hypot(hx, hz);
      if (L > 1e-3) { hx /= L; hz /= L; } else { hx = g[2]; hz = g[3]; }
      car.rx = gx - hx * wb; car.rz = gz - hz * wb;
      car.x = (gx + car.rx) / 2; car.z = (gz + car.rz) / 2; car.hx = hx; car.hz = hz;
      // up a ramp or down into a cutting: height, and the nose up or down with the slope
      const yf = this.hAt(car, car.s - car.len * .2), yr = this.hAt(car, car.s - car.len * .8);
      car.y = (yf + yr) / 2; car.pitch = yf === yr ? 0 : Math.atan2(yf - yr, car.len * .6);
      // blinkers: moving over, turning at the junction ahead, pulling out (left) or in (right)
      let sg = 0;
      if (car.hold && car.crashed) sg = 3;   // hazard lights
      else if (car.cyclist) sg = 0;
      else if (car.aside && car.yieldT > 0) sg = car.ySide < 0 ? 1 : 2;   // (pulled over for a siren: towards the side it moved to)
      else if (car.latT || car.aside) sg = 2;
      else if (car.side && Math.abs(car.lat) > .4) sg = car.lat < 0 ? 2 : 1;   // still easing over after a lane change
      else if (car.lotIn && car.lane === car.dest && car.destS - car.s < 35) sg = car.lotSig;   // about to turn in to a lot
      else if (car.lat > .3 && car.born > this.time - 6 && car.s < 20) sg = 1;
      else if (car.chgTo) sg = car.chgTo.off > car.lane.off ? 2 : 1;
      else {
        const nx = car.lane.conn ? car.lane : car.route[car.ri + 1];
        if (nx && nx.conn && !nx.in.edge.ring && (car.lane.conn || car.lane.len - car.s < 45)) sg = nx.turn === 1 ? 2 : nx.turn === 2 ? 1 : 0;
        if (nx && nx.conn && nx.out.edge.ring === 0 && nx.in.edge.ring) sg = 2;   // leaving a roundabout
      }
      car.sig = sg;
    }
  }
  // a point (and heading) s metres along the car's path, reaching back onto the lane it came from
  posAt(car, s) {
    const l = car.lane;
    if (s >= 0 || (!car.prev && !car.side)) return along(l.pts, l.cum, s);
    if (car.side) { const q = along(l.pts, l.cum, 0); return [q[0] + q[2] * s, q[1] + q[3] * s, q[2], q[3]]; }   // (just moved over: straight back from the start of this lane; the sideways offset puts it where it was)
    const p = car.prev; return along(p.pts, p.cum, p.len + s);
  }
  // road height under a lane at s (0 at junctions and on ordinary roads)
  laneH(l, s) {
    if (!l || l.conn) return 0;
    let h = 0;
    if (l.edge.lv) { const F = l.Fa + Math.max(0, Math.min(1, s / l.len)) * (l.Fb - l.Fa), e = l.edge; h = edgeH(e, (l.dir > 0 ? F : 1 - F) * e.len); }
    if (l.humpS) for (const hs of l.humpS) { const d = Math.abs(s - hs); if (d < HUMP_L / 2) h += HUMP_H * Math.cos(d / (HUMP_L / 2) * Math.PI / 2) ** 2; }   // over a speed hump
    return h;
  }
  hAt(car, s) {
    const l = car.lane;
    if (s >= 0 || (!car.prev && !car.side)) return this.laneH(l, s);
    if (car.side) return this.laneH(car.side, this.mapS(l, s, car.side));
    return this.laneH(car.prev, car.prev.len + s);
  }
  // is there room to move into lane B at sb (cars ahead and behind far enough)?
  gapOK(car, B, sb) {
    if (!B.pk && sb - car.len < B.inc + 2) return false;   // keep the start clear for cars coming out of the junction
    const k = 1 - .35 * (car.imp || 0);   // (a driver who has waited a long time takes a smaller gap)
    if (!car.siren) for (const L of [car.lane, B]) for (const o of L.cars) if (o.siren) {   // (lights and sirens coming up in this lane or the one it'd move to: stays put)
      const so = L === B ? o.s : this.mapS(L, o.s, B);
      if (so > sb - car.len - 50 && so - o.len < sb + 4) return false;
    }
    for (const o of B.cars) {
      if (o === car) continue;
      if (o.s >= sb) { if (o.s - o.len - sb < 1.2 + (.3 + car.v * .5) * k) return false; }
      else if (sb - car.len - o.s < 1.2 + (.3 + o.v * .9 + Math.max(0, o.v - car.v) * 1.2) * k) return false;
    }
    return true;
  }
  // the gridlock sign, 0-1, moved on by dt seconds: how many drivers have sat still for longer than a whole cycle of the
  // lights (JAM_S), eased in over half a minute, plus a jump for each driver who gave up. A wait at a red light is not a jam
  gridlock(meter, dt) {
    let st = 0; for (const c of this.cars) if (c.stuck > JAM_S && !c.hide && !c.hold && !c.keep && !c.aside) st++;
    const g = Math.max(0, this.stats.gaveUp - (this.gaveSeen ?? this.stats.gaveUp)); this.gaveSeen = this.stats.gaveUp;
    const want = Math.min(1, st / Math.max(40, this.cars.length) * JAM_K);
    return Math.max(0, Math.min(1, meter + (want - meter) * Math.min(1, dt / 30) + g * .03));
  }
  remove(car) {
    const l = car.lane, i = l.cars.indexOf(car); if (i >= 0) l.cars.splice(i, 1);
    if (l.conn) l.busy = Math.max(0, l.busy - 1);
    if (car.granted && car.granted !== l) car.granted.busy = Math.max(0, car.granted.busy - 1);
    const j = this.cars.indexOf(car); if (j >= 0) this.cars.splice(j, 1);
    if (car.gave) this.stats.gaveUp++; else { const d = this.time - car.born; this.stats.arrived++; this.stats.tripSec += d; this.stats.ema = this.stats.ema ? this.stats.ema * .97 + d * .03 : d; }
    if (this.onDone) this.onDone(car);
  }
}

// where a car at s in lane A is, as a distance along lane B running the other way on the same road
function oppS(A, s, B) { const F = 1 - (A.Fa + (s / A.len) * (A.Fb - A.Fa)); return (F - B.Fa) / ((B.Fb - B.Fa) || 1e-6) * B.len; }
// a cubic curve from pose a (heading ha) to pose b (heading hb), points appended to out
function bez(a, ha, b, hb, out) {
  const ch = Math.hypot(b[0] - a[0], b[1] - a[1]); if (ch < .05) return;
  const k = ch * .55, p1 = [a[0] + ha[0] * k, a[1] + ha[1] * k], p2 = [b[0] - hb[0] * k, b[1] - hb[1] * k], n = Math.max(3, Math.ceil(ch / .6));
  for (let i = 1; i <= n; i++) { const t = i / n, m = 1 - t; out.push([m * m * m * a[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * b[0], m * m * m * a[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * b[1]]); }
}
// ray/ray: p + t*d = q + u*e -> [t, u]
function segLine(p, d, q, e) {
  const den = d[0] * e[1] - d[1] * e[0]; if (Math.abs(den) < 1e-6) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  const u = ((q[0] - p[0]) * d[1] - (q[1] - p[1]) * d[0]) / den;
  return [t, u];
}
