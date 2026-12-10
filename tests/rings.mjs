// Roundabouts (round 57): towns with roundabouts in them, their roads built the way the game draws them (draw.js in Node:
// three.js from lib/three, a stub canvas), then checked:
// 1) every ring is laid out with flared mouths (one may be drawn the old way: a road too short to flare out)
// 2) every car path round a ring and in and out of it stays on the drawn asphalt (a bus's width)
// 3) every way in has its yield line (shark's teeth)
// 4) no car runs over a painted splitter island
// 5) no mouth's asphalt or sidewalk runs into a building or a parking lot
// 6) no street furniture or street tree (scenery.js, placed as in the game) stands on a roundabout's asphalt
// node tests/rings.mjs [seed,seed,..]   (PLAN=1 = the old grid only; the default runs plan 2 and old-grid towns, two of them
// growing after their roundabouts were built)
import { register } from 'node:module';
const ROOT = new URL('../', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, n) {
  if (s === 'three') return n(${JSON.stringify(ROOT + 'lib/three/three.module.min.js')}, c);
  if (s.startsWith('three/addons/')) return n(${JSON.stringify(ROOT + 'lib/three/addons/')} + s.slice(13), c);
  return n(s, c);
}`));
let rs = 4242; Math.random = () => (rs = (rs * 16807) % 2147483647) / 2147483647;   // (the same towns every run)
const THREE = await import(ROOT + 'lib/three/three.module.min.js');
const ctx = new Proxy({}, { get: (t, k) => k in t ? t[k] : k === 'createImageData' || k === 'getImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }) : k === 'measureText' ? () => ({ width: 10 }) : () => {}, set: (t, k, v) => (t[k] = v, true) });
globalThis.document = { createElement: () => ({ width: 1, height: 1, getContext: () => ctx, style: {} }) };
const { buildRoads } = await import(ROOT + 'draw.js');
const { buildScenery } = await import(ROOT + 'scenery.js');
const { Net, closestOnPoly, along } = await import(ROOT + 'net.js');
const { createCity } = await import(ROOT + 'city.js');

let fails = 0;
const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); if (!ok) fails++; };
const towns = process.argv[2] ? process.argv[2].split(',').map(s => [+s, +(process.env.PLAN || 2)]) : process.env.PLAN ? [[7, +process.env.PLAN], [13, +process.env.PLAN], [21, +process.env.PLAN, 1]]
  : [[7, 2], [13, 2], [42, 2], [3, 2], [19, 2], [11, 2, 1], [13, 1], [7, 1], [21, 1, 1]];   // ([seed, plan, grows after])
const BUS = 1.25;   // (half a bus's width)
const inPoly = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > z) !== (P[j][1] > z) && x < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
const M = new Proxy({}, { get: (t, k) => k in t ? t[k] : (t[k] = new THREE.MeshBasicMaterial()) });
// buildings and lots, as game.js keepOut() hands them to buildRoads
function keepOut(city) {
  const G = new Map(), put = (x, z, hw, hd, rot) => { const r = Math.hypot(hw, hd), q = [x, z, hw, hd, Math.cos(rot), Math.sin(rot)];
    for (let i = Math.floor((x - r) / 24); i <= Math.floor((x + r) / 24); i++) for (let j = Math.floor((z - r) / 24); j <= Math.floor((z + r) / 24); j++) { const k = i * 100003 + j; let c = G.get(k); if (!c) G.set(k, c = []); c.push(q); } };
  for (const b of city.buildings) put(b.x, b.z, b.w / 2 + .6, b.d / 2 + .6, b.rot || 0);
  for (const l of city.lots) put(l.x, l.z, l.w / 2 + .2, l.d / 2 + .2, l.rot || 0);
  return (x, z) => { const c = G.get(Math.floor(x / 24) * 100003 + Math.floor(z / 24)); if (c) for (const q of c) { const dx = x - q[0], dz = z - q[1]; if (Math.abs(dx * q[4] + dz * q[5]) < q[2] && Math.abs(-dx * q[5] + dz * q[4]) < q[3]) return true; } return false; };
}

const T = { rings: 0, laid: 0, samples: 0, off: 0, worst: [], ways: 0, noTeeth: [], split: 0, splitS: 0, splitHit: [], walk: 0, hits: [], props: 0, propHit: [], ms: 0 };
for (const [seed, plan, later] of towns) {
  const t0 = performance.now(), net = new Net(), city = createCity(net, seed, plan);
  city.sync();
  for (const [i, j] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) { try { city.unlock(i, j, true); } catch (e) {} city.sync(); }
  const grow = () => { for (let k = 0; k < 1200; k++) city.regrow(1.5); city.sync(); };
  if (!later) grow();
  // roundabouts on the junctions nearest the middle, and a few put on a plain stretch of road
  const cand = [...net.nodes.values()].filter(n => !n.ring && n.edges.size >= 3 && ![...n.edges].some(id => net.edges.get(id).lv)).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  const made = [];
  for (const n of cand) { if (made.length >= 7) break; if (!net.nodes.has(n.id) || n.ring) continue; const r = net.makeRoundabout(n.id); if (typeof r === 'number') made.push(r); }
  const longE = [...net.edges.values()].filter(e => !e.lv && !e.ring && e.len > 90).sort((a, b) => Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
  for (const e of longE.slice(0, 40)) { if (made.length >= 10) break; if (!net.edges.has(e.id)) continue; const r = net.roundaboutOnRoad(e, e.len / 2); if (typeof r === 'number') made.push(r); }
  city.sync();
  if (later) grow();
  net.rebuild();
  const dbg = {}, tb = performance.now();
  const g = buildRoads(net, M, { debug: dbg, day: 30, lights: true, keep: keepOut(city) });
  T.ms = Math.max(T.ms, performance.now() - tb);
  const RL = dbg.RL, info = g.userData.rings;
  T.rings += info.all.length; T.laid += info.laid.length;
  console.log(`town ${seed} (plan ${plan}${later ? ', grown after' : ''}): ${city.buildings.length} buildings, ${info.all.length} roundabouts, ${info.laid.length} with flared mouths` + (dbg.why ? '  (old way: ' + dbg.why.map(w => w[1]).join('; ') + ')' : '') + `  ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const [rid, L] of RL) {
    const { C, Rk } = L, spokes = new Map();
    for (const m of L.mouths) for (const l of m.legs) spokes.set(l.e.id, l);
    // how far a point is off the drawn asphalt: the ring's band, a mouth, a road's own surface past its mouth (0 = on it)
    const offBy = q => {
      const r = Math.hypot(q[0] - C[0], q[1] - C[1]), ro = L.O.rho(Math.atan2(q[1] - C[1], q[0] - C[0]));
      if (r >= Rk + .05 && r <= ro) return 0;
      for (const m of L.mouths) if (inPoly(m.poly, q[0], q[1])) return 0;
      let d = r < Rk + .05 ? Rk + .05 - r : r - ro;
      for (const l of spokes.values()) { const e = l.e, c = closestOnPoly(e.pts, e.cum, q[0], q[1]), s = l.fromA ? c.s : e.len - c.s; if (s >= l.s0 - .01) { if (c.d <= l.hw + .01) return 0; d = Math.min(d, c.d - l.hw); } }
      return d;
    };
    const lanes = [];
    for (const n of net.nodes.values()) if (n.ring === rid) for (const c of n.conns || []) lanes.push(c);
    for (const e of net.edges.values()) if (e.ring === rid) for (const l of e.lanes || []) lanes.push(l);
    for (const l of spokes.values()) for (const ln of l.e.lanes || []) lanes.push(ln);
    for (const ln of lanes) {
      if (!ln.pts || ln.pts.length < 2) continue;
      const len = ln.cum.at(-1);
      for (let s = 0; s <= len; s += .5) {
        const p = along(ln.pts, ln.cum, s);
        for (const o of [-BUS, 0, BUS]) {
          const q = [p[0] - p[3] * o, p[1] + p[2] * o];
          if (!ln.conn && ln.edge && !ln.edge.ring) { const l = spokes.get(ln.edge.id), e = l.e, c = closestOnPoly(e.pts, e.cum, q[0], q[1]); if ((l.fromA ? c.s : e.len - c.s) > l.s0 + 12) continue; }   // (a road coming in: its last 12 m)
          T.samples++; const d = offBy(q);
          if (d > .02) { T.off++; if (T.worst.length < 400) T.worst.push([+d.toFixed(2), seed, rid, ln.key || 'conn', q.map(v => +v.toFixed(1))]); }
        }
      }
    }
    // splitter islands: a car's body (1.8 m wide) beside it, never over it
    for (const m of L.mouths) {
      if (!m.split) continue; T.split++;
      const { L: l, sb, tip, w } = m.split, e = l.e, full = sb + .6 * (tip - sb), wAt = s => s <= full ? w : w * (tip - s) / (tip - full);
      for (const ln of [...(e.lanes || []), ...(m.n.conns || [])]) {
        if (!ln.pts || ln.pts.length < 2) continue;
        for (let s = 0; s <= ln.cum.at(-1); s += .5) { const p = along(ln.pts, ln.cum, s);
          for (const o of [-.9, 0, .9]) { const q = [p[0] - p[3] * o, p[1] + p[2] * o], c = closestOnPoly(e.pts, e.cum, q[0], q[1]), sl = l.fromA ? c.s : e.len - c.s;
            if (sl < sb || sl > tip) continue; T.splitS++;
            const P = l.at(sl), lat = (q[0] - P[0]) * -P[3] + (q[1] - P[1]) * P[2]; if (Math.abs(lat) < wAt(sl) - .05 && T.splitHit.length < 5) T.splitHit.push([seed, rid, m.n.id, ln.key || 'conn', +sl.toFixed(1), +lat.toFixed(2)]); } } }
    }
  }
  // yield lines: every way in (not a one-way road leading out of the ring) has at least two teeth
  for (const t of dbg.teeth || []) { T.ways++; if (t[3] < 2) T.noTeeth.push([seed, ...t]); }
  // the mouths' sidewalks (sampled across their width off each curb run) and asphalt vs buildings and lots (as they stand)
  const rects = [];
  for (const b of city.buildings) rects.push({ k: 'building ' + b.kind + ' #' + b.id, x: b.x, z: b.z, hw: b.w / 2, hd: b.d / 2, rot: b.rot || 0 });
  for (const l of city.lots) rects.push({ k: 'lot ' + l.k + (l.bid ? ' #' + l.bid : ''), x: l.x, z: l.z, hw: l.w / 2, hd: l.d / 2, rot: l.rot || 0 });
  const inRect = (r, x, z) => { const dx = x - r.x, dz = z - r.z, c = Math.cos(r.rot), s = Math.sin(r.rot); return Math.abs(dx * c + dz * s) < r.hw - .05 && Math.abs(-dx * s + dz * c) < r.hd - .05; };
  const normals = p => p.map((_, i) => { const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1; return [-dz / L, dx / L]; });
  for (const L of RL.values()) for (const m of L.mouths) {
    for (const run of [m.pLo, m.pHi, ...m.corners.map(c => ({ p: c.cv, ends: c.ends }))]) {
      const p = run.p, nr = normals(p); if (run.ends) { if (run.ends[0]) nr[0] = run.ends[0]; if (run.ends[1]) nr[p.length - 1] = run.ends[1]; }
      for (let i = 0; i < p.length; i++) for (const w of [.3, 1, 2, 3]) { const q = [p[i][0] - nr[i][0] * w, p[i][1] - nr[i][1] * w]; T.walk++;
        for (const r of rects) if (inRect(r, q[0], q[1])) { if (T.hits.length < 8) T.hits.push(`town ${seed}: sidewalk on ${r.k}`); break; } }
    }
    for (const r of rects) if (m.poly.some(q => inRect(r, q[0], q[1]))) { if (T.hits.length < 8) T.hits.push(`town ${seed}: asphalt on ${r.k}`); }
  }
  // street furniture and street trees, placed as the game places them: every one within 30 m of a roundabout's outer curb
  const SG = buildScenery(net, city, null, {}, M), m4 = new THREE.Matrix4(), v3 = new THREE.Vector3(), things = [];
  SG.traverse(o => { if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m4); v3.setFromMatrixPosition(m4); things.push([v3.x, v3.z]); } });
  for (const t of SG.userData.trees || []) things.push([t[0], t[1]]);
  for (const L of RL.values()) for (const q of things) {
    const r = Math.hypot(q[0] - L.C[0], q[1] - L.C[1]); if (r > L.Ro + 30) continue; T.props++;
    if ((r >= L.Rk && r <= L.O.rho(Math.atan2(q[1] - L.C[1], q[0] - L.C[0])) + .1) || L.mouths.some(m => inPoly(m.poly, q[0], q[1]))) T.propHit.push([seed, L.rid, +q[0].toFixed(1), +q[1].toFixed(1)]);
  }
}
T.worst.sort((a, b) => b[0] - a[0]);
check('roundabouts laid out with flared mouths', T.rings > 0 && T.laid >= T.rings - towns.length && T.laid >= .9 * T.rings, `${T.laid} of ${T.rings}`);
check('car paths (a bus wide) stay on the asphalt', T.off === 0, `${T.off} of ${T.samples} samples off` + (T.worst.length ? '  worst ' + JSON.stringify(T.worst.slice(0, 4)) : ''));
check('every way in has its yield line', T.ways > 0 && !T.noTeeth.length, `${T.ways} ways in` + (T.noTeeth.length ? '  without: ' + JSON.stringify(T.noTeeth.slice(0, 4)) : ''));
check('no car over a splitter island', T.split > 0 && !T.splitHit.length, `${T.split} islands, ${T.splitS} samples` + (T.splitHit.length ? '  ' + JSON.stringify(T.splitHit) : ''));
check('mouths clear of buildings and lots', !T.hits.length, `${T.walk} sidewalk samples` + (T.hits.length ? '  ' + T.hits.join('; ') : ''));
check('no street furniture or tree on a roundabout\'s asphalt', T.props > 0 && !T.propHit.length, `${T.props} things near the roundabouts` + (T.propHit.length ? `  ${T.propHit.length} on it: ` + JSON.stringify(T.propHit.slice(0, 5)) : ''));
console.log(`slowest road build ${T.ms.toFixed(0)} ms`);
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
