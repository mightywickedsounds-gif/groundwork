// Parking lots: their layout (rows of stalls, aisles, driveways to the street) and the cars that drive in, park,
// and back out again. Shared by the drawing (draw.js) and the town (life.js). No three.js here (runs in Node).
import { along, closestOnPoly, halfW, TYPES, WALK_W } from './net.js';

const STALL_W = 2.6, ROW_GAP = 5.2, AISLE = 6.4;
// a lot's own frame: x along its rows, z across them (for a lot in front of a building, +z points to the street)
export function frame(l) {
  const r = l.rot || 0, c = Math.cos(r), s = Math.sin(r);
  return { c, s, W: (x, z) => { const u = x - l.x, v = z - l.z; return [l.x + u * c - v * s, l.z + u * s + v * c]; }, L: (x, z) => { const u = x - l.x, v = z - l.z; return [l.x + u * c + v * s, l.z - u * s + v * c]; } };
}
// rows of head-in stalls: a row, an aisle, two rows back to back, an aisle, ... (in the lot's frame, x0..x1 / z0..z1)
export function layout(l) {
  if (l._lay && l._lay.key === l.x + ',' + l.z + ',' + l.w + ',' + l.d + ',' + (l.rot || 0)) return l._lay;
  const x0 = l.x - l.w / 2, x1 = l.x + l.w / 2, z0 = l.z - l.d / 2, z1 = l.z + l.d / 2, rows = [];
  let z = z0 + (l.bid ? 3.2 : 1), row = 0;   // (a business's lot: a walkway along the shopfront first)
  const fuel = pumpZone(l);   // a gas station: one row of stalls by the shop, the pumps under a canopy beyond
  while (z + ROW_GAP <= z1 - 1 && !(fuel && row >= 1)) {
    const flip = row % 2, stalls = [];
    const aisle = flip ? z - AISLE / 2 : Math.min(z1 - 1.8, z + ROW_GAP + AISLE / 2);   // where cars back out to
    for (let x = x0 + 1, i = 0; x + STALL_W <= x1 - 1; x += STALL_W, i++) stalls.push({ x: x + STALL_W / 2, z: z + 2.6, i });
    // the ends of each row stay clear for a planted island (wider lots)
    const isl = l.w > 22 && stalls.length > 7 ? 1 : 0;
    let st = stalls.slice(isl, stalls.length - isl), access = null;
    // a business's lot: a clear lane through the rows past the first, in line with each driveway, so cars can reach the aisles behind
    if (l.bid && row > 0) { const xs = l.w > 26 ? [l.x - (l.w / 2 - 5.5), l.x + (l.w / 2 - 5.5)] : [l.x]; st = st.filter(o => xs.every(x => Math.abs(o.x - x) > 3.6)); }
    if (row === 0 && st.length > 6) { const m = Math.floor(st.length / 2); access = { x: st[m].x, ax: st[m + 1].x }; st = st.filter((_, j) => j !== m + 1); }   // the accessible stall nearest the door, and its striped aisle (nobody parks there)
    rows.push({ z, flip, aisle, stalls: st, island: isl, ends: [x0 + 1, x1 - 1], access });
    z += flip ? ROW_GAP : ROW_GAP + AISLE; row++;
  }
  l._lay = { key: l.x + ',' + l.z + ',' + l.w + ',' + l.d + ',' + (l.rot || 0), rows, x0, x1, z0, z1 };
  Object.defineProperty(l, '_lay', { enumerable: false, writable: true, value: l._lay });   // (never saved)
  return l._lay;
}
// a gas station's forecourt: the strip of the lot (in its own frame, z from..to) left for the pump canopy, or null
export const PUMP_FROM = 3.2 + 5.2 + 6.4;
export function pumpZone(l) { const z0 = l.z - l.d / 2, z1 = l.z + l.d / 2; return l.fuel && z1 - z0 - PUMP_FROM >= 11 ? [z0 + PUMP_FROM, z1 - .8] : null; }
// a house's driveway (shared with the drawing): from the house front to the street, beside the house (b.tone picks the side).
// n = toward the street, q(t, across) = a point t metres out from the house centre, K = where it meets the kerb, slots = up to two cars
export function driveway(b) {
  if (!b || b.kind !== 'house' || !b.e || !b.e.pts) return null;
  let fx = b.fx - b.x, fz = b.fz - b.z; const L = Math.hypot(fx, fz); if (L < 4) return null; fx /= L; fz /= L;
  const px = -fz, pz = fx, c = Math.cos(b.rot || 0), sn = Math.sin(b.rot || 0);
  const hf = Math.abs(fx * c + fz * sn) * b.w / 2 + Math.abs(-fx * sn + fz * c) * b.d / 2;   // half the house toward the street
  const hp = Math.abs(px * c + pz * sn) * b.w / 2 + Math.abs(-px * sn + pz * c) * b.d / 2;   // ... and across
  const hw = halfW(b.e), len = L - hf - hw - WALK_W; if (len <= 1.5) return null;
  const o = (b.tone < .5 ? -1 : 1) * Math.max(0, hp - 2.9);
  const q = (t, a = 0) => [b.x + fx * t + px * (o + a), b.z + fz * t + pz * (o + a)];
  return { n: [fx, fz], p: [px, pz], hf, hp, len, o, q, kerb: L - hw, slots: len >= 6.1 ? [-1.3, 1.3] : [], at: hf + Math.max(3.85, len - 2.65) };   // (at: where a car stands, clear of a garage wing and short of the sidewalk)
}
// where a lot meets its street: the side facing the nearest road, one or two driveways across the sidewalk
export function entries(l, net) {
  let best = null, bd = 90;
  for (const e of net.edges.values()) {
    if (e.ring || e.lv || !e.bb || e.bb[0] - 90 > l.x || e.bb[1] + 90 < l.x || e.bb[2] - 90 > l.z || e.bb[3] + 90 < l.z) continue;
    const c = closestOnPoly(e.pts, e.cum, l.x, l.z); if (c.d < bd) { bd = c.d; best = { e, c }; }
  }
  if (!best) return [];
  const F = frame(l), lc = F.c, ls = F.s;
  const q = along(best.e.pts, best.e.cum, best.c.s), dx = q[0] - l.x, dz = q[1] - l.z, lx = dx * lc + dz * ls, lz = -dx * ls + dz * lc;
  const alongX = Math.abs(lx) > Math.abs(lz), sgn = alongX ? Math.sign(lx) : Math.sign(lz);
  const n = alongX ? [lc * sgn, ls * sgn] : [-ls * sgn, lc * sgn], t = [-n[1], n[0]];
  const half = alongX ? l.w / 2 : l.d / 2, span = alongX ? l.d : l.w, hw = halfW(best.e);
  const us = span > 26 ? [-(span / 2 - 5.5), span / 2 - 5.5] : [0], out = [];
  for (const u of us) {
    const P = [l.x + n[0] * half + t[0] * u, l.z + n[1] * half + t[1] * u];
    const c = closestOnPoly(best.e.pts, best.e.cum, P[0], P[1]); if (c.d - hw > 30 || c.d - hw < .8) continue;
    const r = along(best.e.pts, best.e.cum, c.s); if (Math.abs((r[0] - P[0]) * n[0] + (r[1] - P[1]) * n[1]) < c.d * .8) continue;   // the street isn't straight out from here
    const L = c.d - hw;
    out.push({ P, n, t, L, u, e: best.e, s: c.s, alongX, sgn, K: [P[0] + n[0] * L, P[1] + n[1] * L] });
  }
  return out;
}
const cumOf = p => { const c = [0]; for (let i = 1; i < p.length; i++) c.push(c[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); return c; };
export const typeOf = roll => { let a = 0; for (const t of TYPES) { a += t.share; if (roll < a) return t.k; } return 'car'; };

// ---------- driving in the lot: smooth paths, speeds, and waiting for gaps ----------
const R_TURN = 3.4;            // turning circle in the lot (m)
const KEEP = 1.4;              // keep right of the middle of an aisle or a driveway
// a cubic curve from pose a ([x, z] heading [hx, hz]) to pose b, bent like a car would steer it
function curve(a, ha, b, hb, out) {
  const dx = b[0] - a[0], dz = b[1] - a[1], ch = Math.hypot(dx, dz); if (ch < .05) return;
  let k0 = ch * .4, k1 = ch * .4;
  const den = ha[0] * hb[1] - ha[1] * hb[0];
  if (Math.abs(den) > .05) {   // where the two headings meet: the corner the curve rounds
    const t = (dx * hb[1] - dz * hb[0]) / den, u = (dx * ha[1] - dz * ha[0]) / den;
    if (t > .2 && u > .2) { k0 = t * .56; k1 = u * .56; }
  }
  const p1 = [a[0] + ha[0] * k0, a[1] + ha[1] * k0], p2 = [b[0] - hb[0] * k1, b[1] - hb[1] * k1];
  const n = Math.max(4, Math.ceil((k0 + k1 + ch) / .35));
  for (let i = 1; i <= n; i++) {
    const t = i / n, m = 1 - t;
    out.push([m * m * m * a[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * b[0], m * m * m * a[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * b[1]]);
  }
}
// a leg of driving through poses [[x, z], [hx, hz]]; `lead` = the straight bit behind the first pose (where the other axle is)
function leg(poses, lead, vmax, endV, rev = false) {
  const p0 = poses[0][0], h0 = poses[0][1], pts = [[p0[0] - h0[0] * lead, p0[1] - h0[1] * lead], p0];
  for (let i = 1; i < poses.length; i++) curve(poses[i - 1][0], poses[i - 1][1], poses[i][0], poses[i][1], pts);
  const cum = cumOf(pts), n = pts.length, cap = new Float32Array(n), vp = new Float32Array(n);
  for (let i = 0; i < n; i++) {   // as fast as the bend allows
    const a = pts[Math.max(0, i - 2)], b = pts[i], c = pts[Math.min(n - 1, i + 2)];
    const h1 = Math.atan2(b[1] - a[1], b[0] - a[0]), h2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let d = Math.abs(h2 - h1); if (d > Math.PI) d = 2 * Math.PI - d;
    const L = (Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1])) || 1, k = d / L;
    cap[i] = Math.min(vmax, Math.max(1.3, Math.sqrt(2.2 / Math.max(1e-4, k))));
  }
  vp[n - 1] = Math.min(cap[n - 1], endV);
  for (let i = n - 2; i >= 0; i--) vp[i] = Math.min(cap[i], Math.sqrt(vp[i + 1] ** 2 + 2 * 1.9 * (cum[i + 1] - cum[i])));
  return { pts, cum, vp, s: lead, rev, len: cum[n - 1] };
}
const at = (L, s) => along(L.pts, L.cum, s);
const vAt = (L, s) => { let lo = 0, hi = L.cum.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L.cum[m] <= s) lo = m; else hi = m; } return L.vp[hi]; };
const sNear = (L, p) => { let bi = 0, bd = 1e9; L.pts.forEach((q, j) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; bi = j; } }); return L.cum[bi]; };

// the cars in the lots: parked ones, and ones driving in or backing out
export function createParking(net, city) {
  const P = { parked: new Map(), movers: [], ver: 0 };
  const lotsOf = new Map();
  // the lot in front of a building, if cars can drive into it from the building's own street
  P.lotFor = function (b) {
    if (!b) return null;
    let k = lotsOf.get(b.id);
    if (k && k.ver === net.ver + ':' + city.ver) return k.lot;
    const l = city.lots.find(l => l.bid === b.id && l.k === 'parking');
    let ok = null;
    if (l) { const E = entries(l, net); if (E.length && !E[0].alongX && E[0].e === b.e && E[0].sgn > 0) ok = { l, E }; }
    lotsOf.set(b.id, { ver: net.ver + ':' + city.ver, lot: ok });
    return ok;
  };
  // where a trip to or from a building with a lot starts or ends: in the lane by one of its driveways (`lot` = the kerb point there)
  // ---------- house driveways: the family's cars, nose in; they back out into the street ----------
  const hkey = (b, i) => 'h:' + b.id + ':' + i;
  const freeSlot = b => { const D = driveway(b); if (!D) return -1; for (let i = 0; i < D.slots.length; i++) if (!P.parked.has(hkey(b, i))) return i; return -1; };
  const big = type => ['truck', 'bus', 'ems', 'fire', 'police'].includes(type);
  // a slot: the car's middle, and its heading (nose to the house)
  const slotPose = (D, i) => ({ c: D.q(D.at, D.slots[i]), IN: [-D.n[0], -D.n[1]] });
  // can a car (of this kind) park in the building's lot (or the house's driveway) right now?
  P.hasFree = function (b, kindRoll, type) {
    if (!b) return false; type = type || (kindRoll != null ? typeOf(kindRoll) : 'car');
    if (['truck', 'bus', 'ems', 'fire'].includes(type)) return false;
    if (b.kind === 'house') return !big(type) && freeSlot(b) >= 0;
    const L = P.lotFor(b); return !!(L && freeStall(L, L.E[0]));
  };
  P.gate = function (b, pick = 0) {
    if (b && b.kind === 'house') { const D = driveway(b); if (!D || !D.slots.length) return null; const K = D.q(D.kerb); return { e: b.e, x: K[0], z: K[1], lot: K, near: true }; }   // (backing out: into the near lane only)
    const L = P.lotFor(b); if (!L) return null; const en = L.E[Math.abs(Math.floor(pick)) % L.E.length]; return { e: en.e, x: en.K[0], z: en.K[1], lot: en.K }; };
  const key = (l, r, i) => l.bid + ':' + r + ':' + i;
  const entNear = (L, x, z) => L.E.reduce((b, e) => Math.hypot(e.K[0] - x, e.K[1] - z) < Math.hypot(b.K[0] - x, b.K[1] - z) ? e : b, L.E[0]);
  // the free stall nearest the building's door that a car coming in at this driveway can turn into
  function freeStall(L, ent) {
    const F = frame(L.l), lay = layout(L.l), xin = F.L(ent.P[0], ent.P[1])[0] + KEEP; let best = null, bd = 1e9;
    lay.rows.forEach((row, r) => row.stalls.forEach(st => {
      const k = key(L.l, r, st.i); if (P.parked.has(k)) return;
      if (row.flip && Math.abs(st.x - xin) < 2 * R_TURN + .6) return;   // (facing the street right by the driveway: no room to swing round)
      if (!row.flip && lay.z1 - (row.z + ROW_GAP) < 3.5 && Math.abs(st.x - xin) > 1.3 && Math.abs(st.x - xin) < 2 * R_TURN + .6) return;   // (a shallow aisle: no room to ease across into one just beside the driveway)
      const d = (st.z - lay.z0) + Math.abs(st.x - L.l.x) * .6 + Math.abs(st.x - xin) * .15;
      if (d < bd) { bd = d; best = { r, st, k }; }
    }));
    return best;
  }
  // the lot's frame: points and directions to the world
  const toW = F => ({ p: (x, z) => F.W(x, z), h: (hx, hz) => [hx * F.c - hz * F.s, hx * F.s + hz * F.c] });
  // the lanes a car crosses between the road edge and its lane (turning left in or out across traffic), as points to keep clear
  function crossing(lg, K, sFrom, sTo) {
    const pts = []; for (let s = sFrom; s <= sTo; s += 2.5) pts.push(at(lg, s)); pts.push(K); return pts;
  }
  // nothing coming that would hit a car crossing these points (visible traffic heading for them, or a car right there)
  function clear(pts, me, mv, at, patient) {
    for (const c of net.cars) {
      if (c === me || (c.hide && !c.lotGo)) continue;   // (another car still waiting in its lot)
      if (me && !me.aside && c.lane === me.lane && c.s < me.s) continue;   // (behind its kept place in the lane: held up by it)
      if (at && c.hx * at[2] + c.hz * at[3] > .6) continue;   // (going its way, beside or behind: turning left across the other side, only that traffic matters)
      for (const p of pts) {
        const dx = p[0] - c.x, dz = p[1] - c.z, d = Math.hypot(dx, dz);
        if (d < (patient > 1 ? 2.6 : 4.2)) { if (mv) mv.why = c; return false; }
        if (c.v < .5 || patient) continue;   // (standing still: waiting for something else)
        const ahead = dx * c.hx + dz * c.hz, side = Math.abs(dx * c.hz - dz * c.hx);
        if (ahead > 0 && side < 3 && ahead < 9 + c.v * 3.4) { if (mv) mv.why = c; return false; }
      }
    }
    for (const m of P.movers) if (m.onRoad && m !== mv && (m.go || m.v > .3) && (m.way || m.v > .3)) { const q = P.pose(m); for (const p of pts) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 5) return false; }   // (one already turning; not one standing in the lane waiting for this one's way to clear)
    return true;
  }
  // a line to drive along an aisle, kept clear of the parked cars' tails (shallow lots have a narrow aisle) and inside the lot
  // (a shallow aisle by the street, as in a narrow lot in front of a shop: drive along its outer edge, clear of the tails)
  const aisleZ = (row, lay, z) => { const tail = row.flip ? row.z : row.z + ROW_GAP, away = row.flip ? -1 : 1, near = tail + away * 1.55, far = away > 0 ? lay.z1 - (lay.z1 - tail < 3.5 ? .2 : 1.1) : lay.z0 + 1.1;
    return away > 0 ? Math.min(far, Math.max(near, z)) : Math.max(far, Math.min(near, z)); };
  // a car has arrived at a building with a lot: it turns in at the driveway, finds a stall and parks. done(x, z) once parked
  P.arrive = function (car, b, pid, done) {
    if (car.type === 'truck' || car.type === 'bus' || car.type === 'ems' || car.type === 'fire') return false;   // (too big for a stall: they stop at the kerb)
    if (b && b.kind === 'house') return arriveHome(car, b, pid, done);
    const L = P.lotFor(b); if (!L) return false;
    const ent = entNear(L, car.x, car.z), f = freeStall(L, ent); if (!f) return false;
    const F = frame(L.l), w = toW(F), lay = layout(L.l), row = lay.rows[f.r], st = f.st, wb = car.len * .6;
    const Pl = F.L(ent.P[0], ent.P[1]), Kl = F.L(ent.K[0], ent.K[1]), xin = Pl[0] + KEEP, nose = row.flip ? 1 : -1, IN = w.h(0, -1);
    const g = net.posAt(car, car.s - car.len * .2), lat = car.lat || 0, g0 = [g[0] - g[3] * lat, g[1] + g[2] * lat];   // the car's front wheels, where they are now
    const hv = car.rx === undefined ? [g[2], g[3]] : [g0[0] - car.rx, g0[1] - car.rz], hl = Math.hypot(hv[0], hv[1]) || 1, h = [hv[0] / hl, hv[1] / hl];
    const deep = Math.min(3, Math.max(1, (Kl[1] - Pl[1]) * .8)), poses = [[g0, h], [w.p(xin, Kl[1] - deep), IN]];
    const end = [w.p(st.x, st.z + nose * wb / 2), w.h(0, nose)], mouth = [w.p(st.x, st.z - nose * 3.4), w.h(0, nose)];   // (square to the stall before it goes in: no clipping the cars either side)
    const dir = Math.sign(st.x - xin) || 1, zl = aisleZ(row, lay, row.aisle - nose * 1.0);   // (swings in from the far side of the aisle)
    if (!row.flip && Math.abs(st.x - xin) < 2 * R_TURN + .6) {   // straight ahead from the driveway: ease across into it
      if (Kl[1] - deep - Pl[1] > .5) poses.push([w.p(xin, Pl[1]), IN]);
      poses.push(mouth, end);
    } else {
      if (Pl[1] - zl > R_TURN + .8 && Kl[1] - deep - Pl[1] > .5) poses.push([w.p(xin, Pl[1]), IN]);
      const a3 = xin + dir * R_TURN, a4 = st.x - dir * (R_TURN + .6);
      poses.push([w.p(a3, zl), w.h(dir, 0)]);
      if ((a4 - a3) * dir > .4) poses.push([w.p(a4, zl), w.h(dir, 0)]);
      poses.push(mouth, end);
    }
    const lg = leg(poses, wb, 4.6, 0), sK = sNear(lg, ent.K);
    const cr = h[0] * IN[1] - h[1] * IN[0];   // turning right (with the traffic on this side) or left (across it)
    const far = cr < 0 && !ent.e.oneway;   // a left turn in across the oncoming lanes: wait for a gap first
    const spot = { x: w.p(st.x, st.z)[0], z: w.p(st.x, st.z)[1], yaw: yawAt(...w.h(0, nose)), type: car.type, color: car.color, id: car.id, pid, bid: b.id };
    P.parked.set(f.k, { ...spot, moving: true });
    const blk = [net.block(car.lane, car.s, car.len)];   // traffic behind waits while it turns in
    P.movers.push({ legs: [lg], li: 0, v: Math.min(car.v, lg.vp[1] + 2), wb, len: car.len, type: car.type, color: car.color, id: car.id, pid, k: f.k, done, park: true,
      sig: cr > 0 ? 2 : 1, onRoad: true, sK, blk, at: [g0[0], g0[1], h[0], h[1]], e: ent.e, cross: far ? crossing(lg, ent.K, lg.s + 3, sK) : null, go: !far });
    // one on its way out holds the driveway (or stands in it): don't nose in and stand in the street, both waiting on the
    // other; stop at the kerb instead
    const m = P.movers[P.movers.length - 1];
    if (!holdWay(m) && P.movers.some(o => o !== m && !o.park && o.legs && !(o.wait > 0) && !(o.li === 0 && !o.way && o.legs[0].s <= o.wb + .05) && clashes(m.want, kept(o)))) {
      P.movers.pop(); unblock(m); P.parked.delete(f.k); return false;
    }
    return f.k;
  };
  // they're leaving: the driver walks out to it, it backs out, drives to the driveway, stops, waits for a gap, pulls out
  // into the street where `car` (waiting hidden in its lane) takes over
  P.leave = function (k, car, wait, ready) {
    const sp = P.parked.get(k); if (!sp) return false;
    if (sp.house) return leaveHome(k, sp, car, wait, ready);
    const b = city.buildings.find(o => o.id === sp.bid), L = P.lotFor(b); if (!L) { P.parked.delete(k); return false; }
    const [, r, i] = k.split(':').map(Number), lay = layout(L.l), row = lay.rows[r], st = row && row.stalls.find(s => s.i === i); if (!st) { P.parked.delete(k); return false; }
    const F = frame(L.l), w = toW(F), wb = car.len * .6, nose = row.flip ? 1 : -1;
    const tg = along(car.lane.pts, car.lane.cum, Math.max(0, car.s - car.len * .2));   // where its front wheels will be in the lane
    const ent = entNear(L, tg[0], tg[1]), Pl = F.L(ent.P[0], ent.P[1]), Kl = F.L(ent.K[0], ent.K[1]), xout = Pl[0] - KEEP, OUT = w.h(0, 1);
    const dOut = Math.sign(xout - st.x) || 1, zl = aisleZ(row, lay, row.aisle + dOut * KEEP * .9);
    // backing out: the rear wheels lead, swinging away from the way out so it ends up facing it
    const room = dOut > 0 ? st.x - (lay.x0 + .4) : (lay.x1 - .4) - st.x, rb = Math.max(1.6, Math.min(R_TURN + 1, room)), str = Math.max(0, Math.min(wb * .8, room - rb));
    // (backs right out into the aisle before pulling away; where the aisle is shallow, with the street side beyond it, on
    // out over the edge of the sidewalk, as drivers there do: else its nose would swing into the car alongside)
    const zb = aisleZ(row, lay, row.aisle - nose * .6), zDeep = st.z - nose * (2.6 + wb + 1.2);
    const r0 = [st.x, st.z - nose * wb / 2], rEnd = [st.x - dOut * rb, nose < 0 && zb < zDeep ? Math.min(zDeep, lay.z1 + 1.6) : zb];
    const bp = [[w.p(...r0), w.h(0, -nose)]];
    // straight back first, until its nose is about out of the stall (it would swing into the car alongside), then round
    const zs = st.z - nose * Math.min(2.6 + wb, Math.abs(rEnd[1] - st.z) - 1.2);
    if ((zs - r0[1]) * -nose > .3) bp.push([w.p(st.x, zs), w.h(0, -nose)]);
    bp.push([w.p(...rEnd), w.h(-dOut, 0)]);
    if (str > .5) { bp.push([w.p(rEnd[0] - dOut * str, rEnd[1]), w.h(-dOut, 0)]); rEnd[0] -= dOut * str; }   // ... and on, straight, until it's square to the aisle
    const back = leg(bp, wb, 1.6, 0, true);
    // then forward (planned once it has backed out, from where it really is): along the aisle, up the driveway to the stop bar, out into the lane
    const rest = [], f0x = rEnd[0] + dOut * wb, deep = Math.min(3, Math.max(1, (Kl[1] - Pl[1]) * .8));
    if ((xout - dOut * R_TURN - f0x) * dOut > .4) rest.push([w.p(xout - dOut * R_TURN, zl), w.h(dOut, 0)]);
    if (Kl[1] - deep - (zl + R_TURN) > .5) rest.push([w.p(xout, zl + R_TURN), OUT]);
    rest.push([w.p(xout, Kl[1] - deep), OUT], [[tg[0], tg[1]], [tg[2], tg[3]]]);
    const cr = OUT[0] * tg[3] - OUT[1] * tg[2];
    sp.moving = true;   // (drawn as the car backing out from now on, not as a parked one too)
    P.movers.push({ legs: [back], li: 0, v: 0, wb, len: car.len, type: sp.type, color: sp.color, id: sp.id, pid: sp.pid, k, wait, car, ready,
      sig: 0, turn: cr > 0 ? 2 : 1, e: ent.e, blk: [], rest, bar: w.p(xout, Pl[1] + (Kl[1] - Pl[1]) * .3), K: ent.K });
    return true;
  };
  function plan(m) {   // the forward way from the end of the leg it backs out on (worked out ahead, so it can be held)
    if (m.fwd) return m.fwd;
    const li = m.restAt || 0, lg = m.legs[li], keepLi = m.li, keepS = lg.s; m.li = li; lg.s = lg.len;
    const f = frontBack(m), L = Math.hypot(f.hx, f.hz) || 1, h = [f.hx / L, f.hz / L], g = [f.lead[0] + h[0] * m.wb, f.lead[1] + h[1] * m.wb];
    m.li = keepLi; lg.s = keepS;
    return (m.fwd = leg([[g, h], ...m.rest], m.wb, 4.6, 4.5));
  }
  function drive(m) {   // backed out: the way on from here
    const fwd = plan(m);
    m.legs.push(fwd); m.sK = sNear(fwd, m.K); if (m.bar) { m.sBar = sNear(fwd, m.bar); m.cross = crossing(fwd, m.K, m.sK, fwd.len); }
  }
  // home: turn in off the street, up the driveway, nose in
  function arriveHome(car, b, pid, done) {
    const i = freeSlot(b); if (i < 0 || big(car.type)) return false;
    const D = driveway(b), S = slotPose(D, i), IN = S.IN, wb = car.len * .6, K = D.q(D.kerb), k = hkey(b, i);
    const g = net.posAt(car, car.s - car.len * .2), lat = car.lat || 0, g0 = [g[0] - g[3] * lat, g[1] + g[2] * lat];
    const hv = car.rx === undefined ? [g[2], g[3]] : [g0[0] - car.rx, g0[1] - car.rz], hl = Math.hypot(hv[0], hv[1]) || 1, h = [hv[0] / hl, hv[1] / hl];
    const lg = leg([[g0, h], [D.q(D.kerb - 1.2, D.slots[i]), IN], [[S.c[0] + IN[0] * wb / 2, S.c[1] + IN[1] * wb / 2], IN]], wb, 4, 0), sK = sNear(lg, K);
    const cr = h[0] * IN[1] - h[1] * IN[0], far = cr < 0 && !b.e.oneway;   // (a left turn in, across the oncoming lane: wait for a gap)
    P.parked.set(k, { x: S.c[0], z: S.c[1], yaw: yawAt(IN[0], IN[1]), type: car.type, color: car.color, id: car.id, pid, bid: b.id, house: true, moving: true });
    P.movers.push({ legs: [lg], li: 0, v: Math.min(car.v, lg.vp[1] + 2), wb, len: car.len, type: car.type, color: car.color, id: car.id, pid, k, done, park: true,
      sig: cr > 0 ? 2 : 1, onRoad: true, sK, blk: [net.block(car.lane, car.s, car.len)], at: [g0[0], g0[1], h[0], h[1]], e: b.e, cross: far ? crossing(lg, K, lg.s + 3, sK) : null, go: !far });
    return k;
  }
  // leaving home: the driver walks out, then the car backs down the driveway to the curb, waits for the lane to be clear,
  // backs out into it swinging round to face the way it's going, and pulls away (the hidden `car` in the lane takes over)
  function leaveHome(k, sp, car, wait, ready) {
    const b = city.buildings.find(o => o.id === sp.bid), D = driveway(b), i = +k.split(':')[2]; if (!D || !(i < D.slots.length)) { P.parked.delete(k); return false; }
    const S = slotPose(D, i), OUT = D.n, wb = car.len * .6, K = D.q(D.kerb), L = car.lane;
    const tg = along(L.pts, L.cum, Math.max(0, car.s - car.len * .2)), t = [tg[2], tg[3]];   // its front wheels' place in the lane, and the way the lane runs
    const cK = closestOnPoly(L.pts, L.cum, K[0], K[1]), Kl = along(L.pts, L.cum, cK.s);
    const r0 = [S.c[0] + OUT[0] * wb / 2, S.c[1] + OUT[1] * wb / 2], rb = D.q(D.kerb - .4, D.slots[i]), Er = [Kl[0] - t[0] * 3.4, Kl[1] - t[1] * 3.4];
    const down = leg([[r0, OUT], [rb, OUT]], wb, 1.4, 0, true), out = leg([[rb, OUT], [Er, [-t[0], -t[1]]]], wb, 1.6, 0, true);
    const cross = [-7, -4, -1, 2, 5].map(a => [Kl[0] + t[0] * a, Kl[1] + t[1] * a]);
    sp.moving = true;
    P.movers.push({ legs: [down, out], li: 0, v: 0, wb, len: car.len, type: sp.type, color: sp.color, id: sp.id, pid: sp.pid, k, wait, car, ready,
      sig: 0, turn: 0, e: b.e, blk: [], rest: [[[tg[0], tg[1]], t]], restAt: 1, gate: 1, cross, ownBlk: [L, Math.min(L.len, cK.s + 4), 11], K });
    return true;
  }
  P.free = k => { P.parked.delete(k); };
  P.wayOf = m => wayOf(m);   // (for tests/lots.mjs)
  // a car on the street heading for a lot or a driveway: could it drive all the way in to a stall from here, right now?
  // (worked out by planning it and taking it back; if not, it waits on the street, back from the driveway)
  P.canArrive = function (car, b) {
    const n0 = P.movers.length, k = P.arrive(car, b, 0, () => {});
    const m = P.movers[n0]; if (!k || !m) return true;
    const ok = holdWay(m, true);
    P.movers.splice(n0, 1); unblock(m); P.parked.delete(k);
    return ok;
  };
  // a car in a lot near this spot by the street holds its way, or stands, there: someone about to turn in waits
  P.entryBusy = (x, z) => P.movers.some(m => m.legs && !(m.wait > 0) && !(!m.park && m.li === 0 && !m.way && m.legs[0].s <= m.wb + .05) && (m.way || (m.waitWay > 20 && m.want) || [m.box]).some(b => b && Math.abs(b[0] - x) < 9 && Math.abs(b[1] - z) < 9 && Math.hypot(b[0] - x, b[1] - z) < 9));
  // the driver's walk from their parked car to the shop door: out of the driver's door, along the line between
  // the stalls (clear of the parked cars), along the walkway in front of the shop, in at the door
  P.walkPath = function (k, door) {
    const sp = P.parked.get(k); if (!sp) return null;
    if (sp.house) {   // out of the driver's door, past the front of the car, to the front door
      const h = [Math.cos(sp.yaw), -Math.sin(sp.yaw)], left = [h[1], -h[0]], a = [sp.x + left[0] * 1.35, sp.z + left[1] * 1.35];
      return [a, [a[0] + h[0] * 2.8, a[1] + h[1] * 2.8], door];
    }
    const b = city.buildings.find(o => o.id === sp.bid), L = P.lotFor(b); if (!L) return null;
    const [, r, i] = k.split(':').map(Number), lay = layout(L.l), row = lay.rows[r], st = row && row.stalls.find(s => s.i === i); if (!st) return null;
    const F = frame(L.l), nose = row.flip ? 1 : -1, xl = st.x - nose * 1.3, zw = lay.z0 + 1.3, d = F.L(door[0], door[1]);
    const pts = [F.W(xl, st.z + nose * .4), F.W(xl, zw), F.W(Math.max(lay.x0 + .5, Math.min(lay.x1 - .5, d[0])), zw), door];
    return pts.filter((q, j) => !j || Math.hypot(q[0] - pts[j - 1][0], q[1] - pts[j - 1][1]) > .05);
  };
  // on foot between the shop door and the street sidewalk, for a building with a lot in front: along the walkway by the
  // shopfront, out between two stalls of the first row (the striped aisle by the accessible stall where there is one),
  // along the back of the parked cars to the driveway, and down the side of the driveway to the sidewalk.
  // Points from the door to the sidewalk, or null (no lot)
  P.footPath = function (b, door) {
    const l = city.lots.find(o => o.bid === b.id && o.k === 'parking'); if (!l) return null;
    const lay = layout(l); if (!lay.rows.length) return null;
    const E = entries(l, net); if (!E.length) return null;
    const F = frame(l), dl = F.L(door[0], door[1]);
    const en = E.reduce((a, c) => Math.abs(F.L(c.P[0], c.P[1])[0] - dl[0]) < Math.abs(F.L(a.P[0], a.P[1])[0] - dl[0]) ? c : a, E[0]);
    const Pl = F.L(en.P[0], en.P[1]); if (en.alongX) return null;   // (a lot whose street runs along its end: no shopfront walkway to follow)
    const row = lay.rows[0], zw = lay.z0 + (l.bid ? 1.3 : .5), xd = Pl[0] + (dl[0] >= Pl[0] ? 1 : -1) * 3;
    // where to cross the first row: the striped aisle, else the line between two stalls nearest the driveway
    let xc = row.access ? row.access.ax : null;
    if (xc == null) { let bd = 1e9; for (const st of row.stalls) for (const x of [st.x - STALL_W / 2, st.x + STALL_W / 2]) { const d = Math.abs(x - xd) + Math.abs(x - dl[0]) * .3; if (d < bd) { bd = d; xc = x; } } }
    if (xc == null) xc = xd;
    const zb = row.z + ROW_GAP + .8;   // just behind the parked cars' tails
    const dx = Math.max(lay.x0 + .5, Math.min(lay.x1 - .5, dl[0]));
    const loc = [[dx, zw], [xc, zw], [xc, zb], [xd, zb], [xd, lay.z1 - .3]];
    const n = en.n, side = F.W(xd, lay.z1)[0] - en.P[0], sideZ = F.W(xd, lay.z1)[1] - en.P[1];
    const walk = [en.P[0] + side + n[0] * (en.L - WALK_W * .75), en.P[1] + sideZ + n[1] * (en.L - WALK_W * .75)];
    const pts = [door, ...loc.map(q => F.W(q[0], q[1])), walk];
    return pts.filter((q, j) => !j || Math.hypot(q[0] - pts[j - 1][0], q[1] - pts[j - 1][1]) > .05);
  };
  const unblock = m => { for (const b of m.blk || []) net.unblock(b); m.blk = []; };
  // a mover's front (or rear, backing) wheels, heading and middle
  // the ground a mover covers with its wheels at s along its leg: [x, z, hx, hz, half length, half width]
  const WID = Object.fromEntries(TYPES.map(t => [t.k, t.w]));
  function bodyAt(m, s) {
    const lg = m.legs[m.li], a = at(lg, s), b = at(lg, s - m.wb), hx = lg.rev ? b[0] - a[0] : a[0] - b[0], hz = lg.rev ? b[1] - a[1] : a[1] - b[1], L = Math.hypot(hx, hz) || 1;
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, hx / L, hz / L, m.len / 2, (WID[m.type] || 1.9) / 2];
  }
  function overlap(A, B, pad) {   // two boxes closer than pad (separating axes)
    const d = [B[0] - A[0], B[1] - A[1]];
    if (Math.abs(d[0]) > 16 || Math.abs(d[1]) > 16) return false;
    for (const n of [[A[2], A[3]], [-A[3], A[2]], [B[2], B[3]], [-B[3], B[2]]]) {
      const ra = A[4] * Math.abs(A[2] * n[0] + A[3] * n[1]) + A[5] * Math.abs(-A[3] * n[0] + A[2] * n[1]);
      const rb = B[4] * Math.abs(B[2] * n[0] + B[3] * n[1]) + B[5] * Math.abs(-B[3] * n[0] + B[2] * n[1]);
      if (Math.abs(d[0] * n[0] + d[1] * n[1]) > ra + rb + pad) return false;
    }
    return true;
  }
  // A mover only drives once it holds its whole way (from where it is to its stall, or to the street): the ground its
  // body will cover, as boxes every half metre. Nobody else may start on a way that crosses a held one or the place
  // where a waiting car stands, so lot cars never run into each other, and never lock each other up
  function sweep(m, li, s0, out) {   // boxes along leg li from s0 to its end
    const lg = m.legs[li], keep = m.li, ks = lg.s; m.li = li;
    for (let s = Math.max(s0, m.wb + .01); ; s += .5) { const e = Math.min(s, lg.len); out.push(bodyAt(m, e)); if (e >= lg.len) break; }
    m.li = keep; lg.s = ks; return out;
  }
  function wayOf(m) {   // all the ground still ahead of it, the planned way out of the lot included
    const out = []; sweep(m, m.li, m.legs[m.li].s, out);
    for (let li = m.li + 1; li < m.legs.length; li++) sweep(m, li, m.legs[li].s, out);
    if (m.rest) { const f = plan(m); if (f) { m.legs.push(f); sweep(m, m.legs.length - 1, f.s, out); m.legs.pop(); } }
    return out;
  }
  function standing(m) {   // where a mover that holds no way may still be in a moment (it may be braking)
    const lg = m.legs[m.li], out = [], d = m.v * m.v / 8 + .3;
    for (let x = 0; x <= d + .01; x += .5) out.push(bodyAt(m, Math.min(lg.len, lg.s + x)));
    return out;
  }
  const kept = o => o.way || standing(o);   // (the ground another mover keeps others off)
  function clashes(A, B) { for (const a of A) for (const b of B) if (overlap(a, b, .2)) return true; return false; }
  function holdWay(m, dry) {
    const mine = wayOf(m);
    // (on the way out: someone waiting on the street to turn in at this driveway goes first, they're holding up the road;
    // after 20 s it's this one's turn)
    if (!dry) m.want = mine;
    // (driving in: one that has waited 20 s to get out of the lot goes first, if it could then go)
    if (m.park && P.movers.some(o => !o.park && !o.way && o.want && o.waitWay > 20 && !(o.wait > 0) && clashes(mine, o.want) && !clashes(o.want, standing(m)))) return false;
    if (!m.park && !(m.waitWay > 20) && (net.lotQ || []).some(q => mine.some(b => Math.abs(b[0] - q[0]) < 9 && Math.abs(b[1] - q[1]) < 9))) return false;
    for (const o of P.movers) {
      if (o === m || !o.legs) continue;
      if (o.wait > 0 || (!o.park && o.li === 0 && !o.way && o.legs[0].s <= o.wb + .05)) continue;   // (still in its stall: a parked car, which every way already keeps clear of)
      if (clashes(mine, kept(o))) return false;
    }
    if (!dry) m.way = mine; return true;
  }
  function frontBack(m) {
    const lg = m.legs[m.li], a = at(lg, lg.s), b = at(lg, lg.s - m.wb);
    return lg.rev ? { lead: a, other: b, hx: b[0] - a[0], hz: b[1] - a[1] } : { lead: a, other: b, hx: a[0] - b[0], hz: a[1] - b[1] };
  }
  P.step = function (dt) {
    for (const m of P.movers) if (m.legs) m.box = bodyAt(m, m.legs[m.li].s);
    for (let i = P.movers.length - 1; i >= 0; i--) {
      const m = P.movers[i];
      if (m.car && !net.cars.includes(m.car)) { unblock(m); P.movers.splice(i, 1); P.parked.delete(m.k); continue; }   // (its trip is gone)
      if (m.wait > 0) { m.wait -= dt; continue; }
      if (m.pause > 0) { m.pause -= dt; continue; }
      const lg = m.legs[m.li];
      // how fast: the bends ahead, a stop at the bar, waiting for a gap, another car in the way
      let vt = vAt(lg, lg.s);
      if (!m.go && m.cross && (m.gate != null ? m.li === m.gate : !lg.rev)) {   // (backing out of a driveway: waits at the curb before backing into the street)
        if (!m.park && m.gate == null) vt = Math.min(vt, Math.sqrt(2 * 1.9 * Math.max(0, m.sBar - lg.s)));   // up to the stop bar
        if (m.park || m.gate != null || lg.s >= m.sBar - .4) {
          m.held = (m.held || 0) + dt; if (!m.park) m.sig = m.turn;
          if (m.held > (m.park ? 0 : .9) && clear(m.cross, m.car, m, m.park ? m.at : null, m.held > 45 ? 2 : m.held > 25 ? 1 : 0)) {   // a gap: go, holding the lanes it crosses
            m.go = true; m.onRoad = true;
            if (m.car) { m.car.aside = false; m.car.lotGo = true; }
            if (m.ownBlk) m.blk.push(net.block(...m.ownBlk));   // (the bit of its own lane it backs into: traffic waits behind it)
            const mine = new Set(m.blk.map(b => b.lane)); if (m.car) mine.add(m.car.lane);
            for (const l of m.e.lanes || []) {
              if (mine.has(l)) continue;
              let best = null; for (const p of m.cross) { const c = closestOnPoly(l.pts, l.cum, p[0], p[1]); if (!best || c.d < best.d) best = c; }
              if (best && best.d < 1.9) m.blk.push(net.block(l, Math.min(l.len, best.s + 2.5), 5));
            }
          } else {
            vt = 0;
            // waiting a while: the driver coming up behind leaves a gap to let it out (its place in the lane is kept clear)
            if (!m.park && m.car && m.held > 6 && m.car.aside) m.car.aside = false;
          }
        }
      }
      {
        const me = P.pose(m), fx = Math.cos(me[2]) * (lg.rev ? -1 : 1), fz = -Math.sin(me[2]) * (lg.rev ? -1 : 1);
        // its way through the lot not held yet: it waits where it is (in the lane, in its stall, ...) until it can be
        if (!m.way && !((m.tryT = (m.tryT || 0) - dt) > 0)) { m.tryT = .3; holdWay(m); }
        if (!m.way) { vt = 0; m.waitWay = (m.waitWay || 0) + dt; }
        else if (m.way.length > 4) { const here = bodyAt(m, lg.s); let k = 0; while (k < m.way.length - 2 && Math.hypot(m.way[k + 1][0] - here[0], m.way[k + 1][1] - here[1]) < Math.hypot(m.way[k][0] - here[0], m.way[k][1] - here[1]) && k < 3) k++; if (k) m.way.splice(0, k); }   // (the ground behind it is free again)
        for (const q of P.peds || []) {   // someone walking across the lot in front: stop for them
          if (q[2] === m.pid) continue;
          const dx = q[0] - me[0], dz = q[1] - me[1]; if (Math.abs(dx) > 9 || Math.abs(dz) > 9) continue;
          const ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
          if (ahead > 0 && ahead < m.len / 2 + 2.6 + m.v * 1.2 && side < 1.45) vt = Math.min(vt, Math.max(0, (ahead - m.len / 2 - .9) * .7));
        }
        if (vt > .2 || m.v > .2) m.stuck = 0; else m.stuck = (m.stuck || 0) + dt;
      }
      if (lg.len - lg.s < 1.5 && vt === vAt(lg, lg.s)) vt = Math.max(vt, .5);   // (the last bit into the stall or the stop)
      m.v = m.v < vt ? Math.min(vt, m.v + 1.8 * dt) : Math.max(vt, m.v - 4 * dt);
      lg.s = Math.min(lg.len, lg.s + m.v * dt);
      // signals: turning in at the driveway, then nothing while in the lot; pulling out: the way it'll turn
      if (m.park && lg.s > m.sK + m.len * .7) { m.sig = 0; if (m.onRoad) { m.onRoad = false; unblock(m); } }
      if (lg.s < lg.len - .05) continue;
      // end of a leg
      if (m.rest && m.li === (m.restAt || 0)) { drive(m); m.rest = null; }
      if (m.li < m.legs.length - 1) {   // backed out: into drive, and on
        m.li++; m.v = 0; m.pause = .5; m.sig = 0; continue;   // (its stall stays its own until it's out on the road: nobody pulls in on top of it)
      }
      P.movers.splice(i, 1); unblock(m);
      if (!m.park) P.parked.delete(m.k);
      if (m.park) { const sp = P.parked.get(m.k); if (sp) sp.moving = false; if (m.done) m.done(sp ? sp.x : lg.pts[lg.pts.length - 1][0], sp ? sp.z : lg.pts[lg.pts.length - 1][1], m.k); }
      else if (m.car) {   // in the lane: the car on the road takes over, at this speed, with its wheels where these are
        const c = m.car, fb = frontBack(m);
        c.hide = false; c.hold = false; c.aside = false; c.v = m.v; c.lat = 0; c.latV = 0; c.rx = fb.other[0]; c.rz = fb.other[1];
        const L = Math.hypot(fb.hx, fb.hz) || 1; c.x = (fb.lead[0] + fb.other[0]) / 2; c.z = (fb.lead[1] + fb.other[1]) / 2; c.hx = fb.hx / L; c.hz = fb.hz / L;
        if (m.ready) m.ready();
      }
    }
    P.ver++;
  };
  // where a mover is drawn: [x, z, yaw] (its middle, between front and rear wheels)
  P.pose = function (m) {
    if (!m.legs) return [0, 0, 0];
    const f = frontBack(m), L = Math.hypot(f.hx, f.hz) || 1;
    return [(f.lead[0] + f.other[0]) / 2, (f.lead[1] + f.other[1]) / 2, yawAt(f.hx / L, f.hz / L)];
  };
  // lots that are gone (building knocked down, lot cut away): their cars go too
  P.prune = function () { for (const [k, sp] of P.parked) if (sp.house ? !city.buildings.some(b => b.id === sp.bid && driveway(b)) : !city.lots.some(l => l.bid === sp.bid)) P.parked.delete(k); };
  // fill a lot with the cars of the people inside (after loading or starting)
  P.parkNow = function (b, pid, kindRoll, colorRoll) {
    if (['truck', 'bus'].includes(typeOf(kindRoll))) return null;
    if (b && b.kind === 'house') { const i = freeSlot(b); if (i < 0) return null; const D = driveway(b), S = slotPose(D, i), k = hkey(b, i);
      P.parked.set(k, { x: S.c[0], z: S.c[1], yaw: yawAt(S.IN[0], S.IN[1]), type: typeOf(kindRoll), color: colorRoll, id: pid, pid, bid: b.id, house: true }); return k; }
    const L = P.lotFor(b); if (!L) return null; const f = freeStall(L, L.E[0]); if (!f) return null;
    const F = frame(L.l), lay = layout(L.l), w = F.W(f.st.x, f.st.z), nose = lay.rows[f.r].flip ? 1 : -1, a = F.W(f.st.x, f.st.z + nose);
    P.parked.set(f.k, { x: w[0], z: w[1], yaw: yawAt(a[0] - w[0], a[1] - w[1]), type: typeOf(kindRoll), color: colorRoll, id: pid, pid, bid: b.id });
    return f.k;
  };
  return P;
}
const yawAt = (dx, dz) => Math.atan2(-dz, dx);
