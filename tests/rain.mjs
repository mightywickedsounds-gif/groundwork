// Headless: rain and storms change the driving. node tests/rain.mjs
// The same town and the same morning rush (same dice), once dry and once in a thunderstorm: in the storm cars must go
// slower, keep further apart, take longer to get places and queue more; a car taken fast round a wet bend can spin out.
import { Net, wxOf } from '../net.js';
import { createCity, DAY } from '../city.js';
import { createLife } from '../life.js';
import { createLaw } from '../police.js';
let fails = 0; const check = (n, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (info ? '  ' + info : '')); if (!ok) fails++; };
const real = Math.random;
function run(rain, storm) {
  let x = 12345; Math.random = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);   // (same dice each run)
  const net = new Net(), city = createCity(net, 7);
  for (let i = 0; i < 5; i++) { const d = city.nextDistrict(); city.unlock(d[0], d[1]); }
  city.sync();
  const dt = .1; let sv = 0, sf = 0, hw = [], stuck = 0, slow = 0, top = 0, samples = 0, cars = 0;
  for (let i = 0; i < DAY / 24 * 8 / dt; i++) {   // 6 am to 2 pm: a busy morning, measured 7-9:30, and long enough for the trips to finish (6-10 am was
    // only 80 s of play, hardly longer than one trip, so whether the first trips made it in time decided 'gets to work')
    const hour = 6 + i * dt / DAY * 24;
    const on = hour > 6.5; net.rain = on ? rain : 0; net.wet = on && rain ? 1 : 0; net.storm = on && storm;
    city.demand(dt, hour, 4); city.release(dt); net.step(dt);
    for (const c of net.cars) if (!isFinite(c.x) || !isFinite(c.v)) throw new Error('NaN car');
    if (hour > 7 && hour < 9.5 && i % 5 === 0) {
      samples++; cars = Math.max(cars, net.cars.length);
      for (const c of net.cars) { if (c.hold || c.hide) continue; sv += c.v; sf += c.lane.vmax * (c.slow || 1); top = Math.max(top, c.v); if (c.stuck > 20) stuck++; if (c.v < 2) slow++;
        if (c.ldr && c.v > 6 && !c.lane.conn && c.ldr.lane === c.lane && Math.abs(c.ldr.v - c.v) < 1.5) { const h = (c.ldr.s - c.ldr.len - c.s) / c.v; if (h < 4) hw.push(h); } }
    }
  }
  hw.sort((a, b) => a - b);
  return { eff: sv / sf, top, headway: hw.length ? hw[hw.length >> 1] : 0, follow: hw.length, stuck: stuck / samples, crawling: slow / samples, trip: net.stats.tripSec / Math.max(1, net.stats.arrived), arrived: net.stats.arrived, cars, wx: net.wx };
}
const dry = run(0, false), wet = run(1, true);
Math.random = real;
const f = v => typeof v === 'number' ? +v.toFixed(3) : v;
console.log('dry  ', Object.fromEntries(Object.entries(dry).map(([k, v]) => [k, f(v)])));
console.log('storm', Object.fromEntries(Object.entries(wet).map(([k, v]) => [k, f(v)])));
const slow = 1 - wet.eff / dry.eff;
check('weather factor: dry 0, storm 1, wet road after the rain in between', wxOf(0, 0) === 0 && wxOf(1, 1, true) === 1 && wxOf(0, 1) > .3 && wxOf(0, 1) < .7);
check('storm slows traffic (10-45%)', slow > .1 && slow < .45, (slow * 100).toFixed(0) + '%');
check('lower top speed', wet.top < dry.top * .9, dry.top.toFixed(1) + ' -> ' + wet.top.toFixed(1));
check('longer following distance', wet.headway > dry.headway * 1.15, dry.headway.toFixed(2) + ' -> ' + wet.headway.toFixed(2) + ' s behind the car ahead');
check('trips take longer', wet.trip > dry.trip * 1.05, dry.trip.toFixed(0) + ' -> ' + wet.trip.toFixed(0) + ' s');
check('more queues in the rush', wet.crawling + wet.stuck > (dry.crawling + dry.stuck) * 1.05, 'crawling ' + dry.crawling.toFixed(1) + ' -> ' + wet.crawling.toFixed(1) + ', stuck ' + dry.stuck.toFixed(1) + ' -> ' + wet.stuck.toFixed(1));
check('the town still gets to work', wet.arrived > dry.arrived * .6, dry.arrived + ' -> ' + wet.arrived);

// spin-outs on wet bends: over a stormy day there are some, on a dry day none
function skids(rain) {
  const net = new Net(), city = createCity(net, 11), life = createLife(net, city, 11), law = createLaw(net, city, life);
  net.onDone = c => life.carDone(c); life.onCarOut = c => law.carOut(c);
  let T = DAY * 7 / 24; life.T = T; life.startTown(); city.sync(); life.sync();
  let n = 0, txt = '';
  for (let i = 0; i < DAY * .3 / .1; i++) {
    T += .1; life.T = T; net.rain = rain; net.wet = rain ? 1 : 0; net.storm = !!rain;
    city.release(.1, 500); net.step(.1); life.step(.1); law.step(.1);
    if (i % 50 === 0) law.skid();   // (try for one every 5 s: the dice in law.step come up much less often)
    for (const e of law.events.splice(0)) if (e.k === 'feed' && /Spun out/.test(e.f.txt)) { n++; txt = e.f.txt; }
    life.events.length = 0;
  }
  return { n, txt, day: life.day.skids };
}
const s0 = skids(0), s1 = skids(1);
console.log('spin-outs dry', s0.n, 'storm', s1.n, s1.txt);
check('no spin-outs on a dry day', s0.n === 0);
check('a spin-out or two in a storm', s1.n > 0 && s1.day === s1.n, s1.n);
console.log(fails ? fails + ' FAILED' : 'all passed');
process.exit(fails ? 1 : 0);
