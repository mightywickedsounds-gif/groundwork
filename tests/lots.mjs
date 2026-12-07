// Headless: every way a car drives in a parking lot keeps clear of the cars parked in the other stalls.
// node tests/lots.mjs [seeds]  For each business lot in each town: fill every stall with the biggest car that parks
// (an SUV), then for each stall plan the drive in to it and the drive out of it (backing out, then to the street) and
// look for any point where the car's body would touch a parked one.
import { Net, TYPES } from '../net.js';
import { createCity, DAY } from '../city.js';
import { createLife } from '../life.js';
const seeds = (process.argv[2] || '3,5,7,11').split(',').map(Number);
const dim = Object.fromEntries(TYPES.map(t => [t.k, t]));
const boxOf = sp => [sp.x, sp.z, Math.cos(sp.yaw), -Math.sin(sp.yaw), dim[sp.type].len / 2, dim[sp.type].w / 2];
function touch(A, B, pad = -.05) {
  const d = [B[0] - A[0], B[1] - A[1]]; if (Math.abs(d[0]) > 16 || Math.abs(d[1]) > 16) return false;
  for (const n of [[A[2], A[3]], [-A[3], A[2]], [B[2], B[3]], [-B[3], B[2]]]) {
    const ra = A[4] * Math.abs(A[2] * n[0] + A[3] * n[1]) + A[5] * Math.abs(-A[3] * n[0] + A[2] * n[1]);
    const rb = B[4] * Math.abs(B[2] * n[0] + B[3] * n[1]) + B[5] * Math.abs(-B[3] * n[0] + B[2] * n[1]);
    if (Math.abs(d[0] * n[0] + d[1] * n[1]) > ra + rb + pad) return false;
  }
  return true;
}
let fails = 0, ways = 0, lots = 0; const ex = [];
for (const seed of seeds) {
  const net = new Net(), city = createCity(net, seed), life = createLife(net, city, seed), P = life.park;
  life.T = DAY * 7 / 24; life.startTown(); city.sync(); life.sync(); net.step(.1);
  P.parked.clear(); P.movers.length = 0;
  for (const b of city.buildings) {
    const L = P.lotFor(b); if (!L) continue; lots++;
    let pid = 1; while (P.parkNow(b, pid++, .8, .5)) {}   // (every stall: an SUV)
    const keys = [...P.parked.keys()].filter(k => k.startsWith(b.id + ':'));
    for (const ent of L.E) for (const dest of [false, true]) {
      const spots = net.lotSpots({ e: b.e, lot: ent.K }, dest);
      for (const sp of spots) for (const k of keys) {
        const car = { lane: sp.lane, s: sp.s, len: dim.suv.len, w: dim.suv.w, type: 'suv', lat: 0, v: dest ? 4 : 0, id: 1, color: .5 };
        const mine = P.parked.get(k);
        if (dest) P.parked.delete(k); else mine.moving = false;
        const n0 = P.movers.length;
        const ok = dest ? P.arrive(car, b, 1, () => {}) : P.leave(k, car, 0, () => {});
        const m = P.movers[n0];
        if (ok && m) {
          ways++;
          const way = P.wayOf(m), others = [...P.parked.entries()].filter(([k2, o]) => k2 !== (dest ? m.k : k) && !o.moving && k2.startsWith(b.id + ':'));
          let hitAt = -1, who = null;
          for (let i = 0; i < way.length && hitAt < 0; i++) for (const [k2, o] of others) if (touch(way[i], boxOf(o))) { hitAt = i; who = k2; break; }
          if (hitAt >= 0) { fails++; if (ex.length < 400) ex.push(`seed ${seed} lot of ${b.id} (${L.l.w}x${L.l.d}) ${dest ? 'in to' : 'out of'} ${k}: touches ${who} at ${(hitAt / way.length * 100).toFixed(0)}% of the way`); }
        }
        P.movers.length = n0; for (const b2 of net.blocks) net.unblock(b2);
        if (dest) { if (P.parked.get(m && m.k)) P.parked.delete(m.k); P.parked.set(k, mine); } mine.moving = false;
      }
    }
  }
}
console.log(`${lots} lots, ${ways} ways in and out checked, ${fails} touch a parked car`);
for (const e of ex) console.log('  ' + e);
console.log(fails ? 'FAIL' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
