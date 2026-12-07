// Headless: drivers making way for a siren. node tests/siren.mjs [runs] [seed]
// Sends units with lights and siren across town at rush hour and watches: drivers ahead pull over on both sides of the
// road, nearest first (a wave), queues at red lights shuffle apart, the unit gets through without driving into anyone,
// it yelps crossing a junction against the light, and everyone drives on again afterwards.
import { Net } from '../net.js';
{ let x = +(process.env.DICE || 12345); Math.random = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648); }   // (same dice each run: DICE=n for others)
import { createCity, DAY } from '../city.js';
import { createLife } from '../life.js';
import { createLaw } from '../police.js';
const runs = +(process.argv[2] || 8), seed = +(process.argv[3] || 11);
const net = new Net(), city = createCity(net, seed), life = createLife(net, city, seed), law = createLaw(net, city, life);
net.onDone = c => life.carDone(c); life.onCarOut = c => law.carOut(c);
let T = DAY * 7.4 / 24; life.T = T;
life.startTown(); city.sync(); life.sync();
let fails = 0; const check = (n, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (info ? '  ' + info : '')); if (!ok) fails++; };
const dt = .1;
const step = () => { T += dt; life.T = T; city.release(dt, 500); net.step(dt); life.step(dt); law.step(dt); life.events.length = 0; law.events.length = 0; };
for (let i = 0; i < 900; i++) step();   // (traffic builds up)

// oriented boxes, as in cars.mjs
const box = c => [c.x, c.z, c.hx, c.hz, c.len / 2, c.w / 2];
function hit(A, B, m = .15) {
  const ax = [[A[2], A[3]], [-A[3], A[2]], [B[2], B[3]], [-B[3], B[2]]], d = [B[0] - A[0], B[1] - A[1]];
  for (const n of ax) {
    const ra = (A[4] - m) * Math.abs(A[2] * n[0] + A[3] * n[1]) + (A[5] - m) * Math.abs(-A[3] * n[0] + A[2] * n[1]);
    const rb = (B[4] - m) * Math.abs(B[2] * n[0] + B[3] * n[1]) + (B[5] - m) * Math.abs(-B[3] * n[0] + B[2] * n[1]);
    if (Math.abs(d[0] * n[0] + d[1] * n[1]) > ra + rb) return false;
  }
  return true;
}
const edges = [...net.edges.values()].filter(e => e.len > 40 && !e.lv);
const sigNodes = new Set([...net.nodes.values()].filter(n => n.sig).map(n => n.id));
let arrived = 0, sent = 0, hits = 0, hitEx = null, both = 0, kerb = 0, shuffledL = 0, stopped = 0, yelps0 = net.stats.yelps, yields0 = net.stats.yields;
let stillAside = 0, qShuffle = 0; const wave = [];
const hash = (i, k) => (((i * 2654435761) ^ (k * 40503)) >>> 0) % 1e6 / 1e6;
for (let r = 0; r < runs * 6 && sent < runs; r++) {
  // a long trip across town, past signals where there are any
  const a = edges[Math.floor(hash(r, 1) * edges.length)], b = edges[Math.floor(hash(r, 2) * edges.length)];
  if (Math.hypot(a.cx - b.cx, a.cz - b.cz) < 350) continue;
  const pa = a.pts[Math.floor(a.pts.length / 2)], pb = b.pts[Math.floor(b.pts.length / 2)];
  const u = net.spawn({ e: a, x: pa[0], z: pa[1] }, { e: b, x: pb[0], z: pb[1] }, 0, 0, ['police', 'ems', 'fire'][r % 3]);
  if (typeof u === 'string') continue;
  if (!u.route.some(l => l.conn && sigNodes.has(l.node.id)) && sent < runs / 2) { net.remove(u); continue; }
  u.keep = true; u.siren = true; sent++;
  const first = new Map();   // car id -> [how long it took to pull over, distance from the unit when it noticed] (for those in range at the start)
  const heard = new Map();   // car id -> [time it noticed, distance]
  const t0 = net.time; let onNow = new Set(); const hist = new Map();
  for (let i = 0; i < 3600 && !u.there; i++) {
    step();
    for (const c of net.cars) {
      if (c === u) continue;
      if (c.ywAt != null && !heard.has(c.id)) heard.set(c.id, [net.time, Math.hypot(c.x - u.x, c.z - u.z)]);
      if (!(c.yieldT > 0)) continue;
      const h = heard.get(c.id); if (!first.has(c.id) && h) first.set(c.id, [net.time - h[0], h[1]]);
      if (c.lane.edge === u.lane.edge && !u.lane.conn && c.lane.dir !== u.lane.dir) both++;
      if (Math.abs(c.lat) > .5) kerb++;
      if (c.lat < -.5) shuffledL++;
      if (c.v < .3) stopped++;
      if (c.v < .3 && !c.lane.conn && c.lane.to.sig && Math.abs(c.ySide || 0) >= .8 && Math.abs(c.lat - c.ySide) < .2 && c.lane.len - c.s < 40) qShuffle++;   // (stopped at the lights, moved over)
    }
    if (process.env.VERBOSE) { for (const c of net.cars) if (Math.hypot(c.x - u.x, c.z - u.z) < 30) { const h = hist.get(c.id) || []; h.push(`${(net.time - t0).toFixed(1)} ${c.lane.key} s${c.s.toFixed(1)} v${c.v.toFixed(1)} lat${(c.lat || 0).toFixed(2)} y${(c.yieldT || 0).toFixed(1)}${c.aside ? 'A' : ''}${c.granted ? 'G' : ''}${c.ywAt != null ? 'W' : ''} ${c.gw || ''} ${c.why || ''} ${(c.sirW || 0).toFixed(1)}`); if (h.length > (process.env.HLEN || 60)) h.shift(); hist.set(c.id, h); } }
    const now = new Set();
    for (const c of net.cars) if (c !== u && !c.hide && Math.abs((c.y || 0) - (u.y || 0)) < 2.5 && Math.hypot(c.x - u.x, c.z - u.z) < 14 && hit(box(u), box(c))) {
      now.add(c.id); if (onNow.has(c.id)) continue;
      hits++;
      const ex = { at: +(net.time - t0).toFixed(1), ut: u.type, unit: u.lane.key, s: +u.s.toFixed(1), uv: +u.v.toFixed(1), lat: +(u.lat || 0).toFixed(2), thr: +(u.thr || 0).toFixed(2), gw: u.gw, uturn: !!(u.lane.conn && u.lane.in.edge === u.lane.out.edge),
        other: c.lane.key, os: +c.s.toFixed(1), cv: +c.v.toFixed(1), olat: +(c.lat || 0).toFixed(2), ySide: c.ySide, yieldT: +(c.yieldT || 0).toFixed(1), side: c.side ? c.side.key : null, chg: c.chgTo ? c.chgTo.key : null,
        ow: c.w, ol: c.len, chx: c.hx, chz: c.hz, uhx: u.hx, uhz: u.hz, ux: u.x, cx: c.x, hold: !!c.hold, lot: !!(c.lotIn || c.lotOut), ang: +(Math.acos(Math.min(1, Math.abs(c.hx * u.hx + c.hz * u.hz))) * 57.3).toFixed(1), d: +Math.hypot(c.x - u.x, c.z - u.z).toFixed(2) };
      if (!hitEx) hitEx = ex; if (process.env.VERBOSE) { console.log('  HIT', JSON.stringify(ex)); console.log('   unit: ' + (hist.get(u.id) || []).slice(-60).join(' | ')); console.log('   other: ' + (hist.get(c.id) || []).slice(-(process.env.HLEN || 40)).join(' | ')); }
    }
    onNow = now;
  }
  if (u.there) arrived++; else console.log('  not there:', u.lane.key, u.s.toFixed(1), u.gw, u.why, u.v.toFixed(1), process.env.VERBOSE ? 'ri ' + u.ri + '/' + u.route.length + ' ' + u.route.filter(l => !l.conn).map(l => l.key).join(',') + ' km ' + ((u.odo || 0) / 1000).toFixed(1) : '');
  // the wave: drivers further off pull over later (rank correlation of distance against when)
  wave.push(...first.values());
  console.log(`  run ${sent}: ${u.type} ${u.there ? 'arrived' : 'still going'} in ${(net.time - t0).toFixed(0)} s, ${first.size} drivers pulled over`);
  net.remove(u);
  for (let i = 0; i < 100; i++) step();
  stillAside += net.cars.filter(c => c.yieldT > 0).length;
}
// the wave: drivers further off pull over later (rank correlation of distance against how long they took)
const rk = j => { const s = wave.map((p, i) => [p[j], i]).sort((x, y) => x[0] - y[0]); const R = []; s.forEach(([, i], k) => R[i] = k); return R; };
const ra = rk(0), rb = rk(1), n = wave.length; let d2 = 0; for (let i = 0; i < n; i++) d2 += (ra[i] - rb[i]) ** 2;
const rho = n > 4 ? 1 - 6 * d2 / (n * (n * n - 1)) : 0;
const yelps = net.stats.yelps - yelps0, yields = net.stats.yields - yields0;
console.log({ sent, arrived, yields, yelps, both, kerb, shuffledL, stopped, qShuffle, hits, hitEx });
check('units sent', sent >= Math.min(4, runs), sent);
check('units get where they are going', arrived >= sent * .75, `${arrived}/${sent}`);
check('drivers pull over for them', yields > sent * 3, yields);
check('on both sides of the road', both > 0, both);
check('to the kerb, and stop', kerb > 0 && stopped > 0, `${kerb} ${stopped}`);
check('lanes to the left move left (a gap opens)', shuffledL > 0, shuffledL);
check('a queue at the lights shuffles aside', qShuffle > 0, qShuffle);
check('a wave: nearest first', rho > .3, `rho ${rho.toFixed(2)} over ${n} drivers`);
check('a yelp crossing on a red', yelps > 0, yelps);
check('the unit drives into nobody', hits <= sent, `${hits} ${JSON.stringify(hitEx)}`);
check('everyone drives on afterwards', stillAside === 0, stillAside);
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
