// The people of the town and its money: names, homes, jobs, bosses, daily routines, businesses, coins, goals.
// No drawing here (runs in Node for the tests).
import { along, closestOnPoly, halfW, WALK_W } from './net.js';
import { DAY, BLOCK } from './city.js';
import { createParking } from './parking.js';
import { createMood, MOOD } from './mood.js';

const hash = (a, b, c = 0) => { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const pickH = (list, a, b, c) => list[Math.floor(hash(a, b, c) * list.length) % list.length];

const FIRST = ['James', 'Maria', 'Robert', 'Jennifer', 'Michael', 'Linda', 'David', 'Elizabeth', 'Jose', 'Patricia', 'Daniel', 'Sarah', 'Carlos', 'Jessica', 'Luis', 'Ashley', 'Matthew', 'Emily', 'Juan', 'Brittany', 'Joshua', 'Amanda', 'Tyler', 'Megan', 'Brandon', 'Laura', 'Austin', 'Rachel', 'Cody', 'Kayla', 'Travis', 'Lauren', 'Dustin', 'Hannah', 'Ricardo', 'Sofia', 'Miguel', 'Isabella', 'Diego', 'Valeria', 'Kevin', 'Heather', 'Brian', 'Crystal', 'Ray', 'Dolores', 'Wade', 'Tammy', 'Earl', 'Peggy', 'Hector', 'Rosa', 'Javier', 'Lupe', 'Dwayne', 'Shelby', 'Colton', 'Kaitlyn', 'Ethan', 'Olivia', 'Noah', 'Ava', 'Mateo', 'Camila', 'Grant', 'Paige', 'Marcus', 'Tasha', 'Andre', 'Keisha', 'Tran', 'Mai', 'Raj', 'Priya', 'Wei', 'Lin'];
const LAST = ['Smith', 'Garcia', 'Johnson', 'Martinez', 'Williams', 'Hernandez', 'Brown', 'Lopez', 'Jones', 'Gonzalez', 'Miller', 'Rodriguez', 'Davis', 'Perez', 'Wilson', 'Sanchez', 'Anderson', 'Ramirez', 'Taylor', 'Torres', 'Thomas', 'Flores', 'Moore', 'Rivera', 'Jackson', 'Gomez', 'White', 'Diaz', 'Harris', 'Reyes', 'Clark', 'Cruz', 'Lewis', 'Morales', 'Walker', 'Ortiz', 'Hall', 'Gutierrez', 'Young', 'Chavez', 'King', 'Ramos', 'Wright', 'Ruiz', 'Hill', 'Mendoza', 'Scott', 'Vasquez', 'Green', 'Castillo', 'Baker', 'Jimenez', 'Nelson', 'Moreno', 'Carter', 'Herrera', 'Mitchell', 'Medina', 'Roberts', 'Aguilar', 'Phillips', 'Garza', 'Evans', 'Vargas', 'Turner', 'Guerrero', 'Parker', 'Salinas', 'Collins', 'Trevino', 'Stewart', 'Pena', 'Morris', 'Cantu', 'Murphy', 'Nguyen', 'Cook', 'Tran', 'Rogers', 'Patel', 'Reed', 'Kim', 'Bell', 'Huber', 'Schmidt', 'Weber', 'Krause', 'Meyer'];
// street names: Main Street runs east-west through the middle; the rest come from the grid line
const EW = ['Pecan St', 'Live Oak St', 'Cedar St', 'Main St', 'Mesquite St', 'Bluebonnet Dr', 'Hackberry St', 'Sycamore St', 'Elm St', 'Walnut St', 'Juniper St', 'Willow St', 'Magnolia St', 'Cypress St', 'Persimmon St', 'Redbud Ln', 'Agarita St', 'Yaupon St', 'Laurel St', 'Sumac St', 'Chinquapin St', 'Hawthorn St'];
const NS = ['1st St', '2nd St', '3rd St', '4th St', '5th St', '6th St', '7th St', '8th St', '9th St', '10th St', '11th St', '12th St', '13th St', '14th St', '15th St', '16th St', '17th St', '18th St', '19th St', '20th St', '21st St', '22nd St'];
const BENT = ['Creek Bend', 'Ranch Rd', 'Mesa Trl', 'Limestone Way', 'Prairie Loop', 'Canyon Dr', 'Hilltop Rd', 'Bluff View', 'Ridge Rd', 'Arroyo Dr', 'Sunset Loop', 'Quarry Rd', 'Mill Rd', 'Pasture Ln', 'Bridle Path', 'Windmill Dr'];

// what you can build. kind = how it's drawn; fw x fd = frontage x depth (m); h = height; jobs per level; rate = coins an hour
// with full staff at level 1; spend = what a customer leaves; hours open; titles: [boss, second, staff...]; pop = people needed first
export const BIZ = {
  diner: { name: 'Diner', kind: 'shop', fw: 18, fd: 16, h: 5, jobs: [4, 6, 8, 11, 14], rate: 30, spend: 9, hours: [6, 22], cost: 700, up: 420, food: 1,
    titles: ['Owner', 'Manager', 'Head Cook', 'Cook', 'Server', 'Server', 'Dishwasher', 'Host'], names: ['Bluebonnet Diner', 'Lone Star Grill', '{L} Family Diner', 'Pecan Street Cafe', 'Two Creeks Diner', 'The Chuckwagon', 'Sunrise Kitchen', '{L}\'s Kitchen'] },
  cafe: { name: 'Coffee Shop', kind: 'shop', fw: 12, fd: 13, h: 4.6, jobs: [3, 4, 6, 8, 10], rate: 20, spend: 6, hours: [6, 18], cost: 500, up: 320, food: 1, pop: 25,
    titles: ['Owner', 'Shift Lead', 'Barista', 'Barista', 'Baker'], names: ['Limestone Coffee', 'Cedar Roasters', 'Porch Light Coffee', 'Daybreak Coffee Co.', 'Bean & Barrel'] },
  gas: { name: 'Gas Station', kind: 'shop', fw: 20, fd: 14, h: 4.6, jobs: [3, 4, 6, 8, 10], rate: 24, spend: 15, hours: [0, 24], cost: 900, up: 500,
    titles: ['Owner', 'Manager', 'Clerk', 'Clerk', 'Mechanic'], names: ['Hill Country Fuel', '{L} Gas & Go', 'Crossroads Fuel Stop', 'Blue Star Gas', 'Red Mesa Fuel'] },
  salon: { name: 'Salon', kind: 'shop', fw: 12, fd: 14, h: 4.6, jobs: [3, 4, 6, 8, 10], rate: 20, spend: 14, hours: [9, 19], cost: 500, up: 350,
    titles: ['Owner', 'Salon Manager', 'Stylist', 'Stylist', 'Receptionist', 'Barber'], names: ['Shear Country', 'Main Street Salon', 'The Velvet Chair', '{L} Barber Shop', 'Hilltop Hair'] },
  hardware: { name: 'Hardware Store', kind: 'shop', fw: 28, fd: 22, h: 6, jobs: [4, 6, 9, 12, 16], rate: 34, spend: 18, hours: [7, 19], cost: 1100, up: 650,
    titles: ['Owner', 'Store Manager', 'Sales Associate', 'Cashier', 'Yard Worker'], names: ['{L} Hardware', 'Cedar Creek Lumber & Supply', 'Hill Country Hardware', 'Fence Post Supply'] },
  auto: { name: 'Auto Repair', kind: 'shop', fw: 22, fd: 18, h: 5.6, jobs: [3, 5, 7, 9, 12], rate: 32, spend: 25, hours: [7, 18], cost: 900, up: 550,
    titles: ['Owner', 'Shop Foreman', 'Mechanic', 'Mechanic', 'Service Writer', 'Tire Tech'], names: ['{L} Auto Repair', 'Precision Auto', 'Ranch Road Garage', 'Tri-County Tire & Lube'] },
  grocery: { name: 'Grocery', kind: 'shop', fw: 34, fd: 24, h: 6.5, jobs: [6, 9, 13, 18, 24], rate: 52, spend: 22, hours: [7, 22], cost: 1500, up: 850, food: 1, pop: 35,
    titles: ['Owner', 'Store Manager', 'Assistant Manager', 'Cashier', 'Stocker', 'Butcher', 'Produce Clerk'], names: ['{L} Grocery', 'Town & Country Market', 'Fresh Harvest Foods', 'Corner Market'] },
  office: { name: 'Offices', kind: 'office', fw: 24, fd: 20, h: 7.5, grow: 3.6, jobs: [8, 14, 20, 28, 38], rate: 75, spend: 0, hours: [8, 17], cost: 2200, up: 1300, pop: 60,
    titles: ['CEO', 'Director', 'Senior Analyst', 'Accountant', 'Analyst', 'Office Assistant', 'Receptionist', 'Sales Rep', 'Software Developer'], names: ['{L} & Associates', 'Hill Country Insurance', 'Limestone Realty', 'Cedar Point Software', 'Pecan Valley Title Co.', '{L} Law Office'] },
  bank: { name: 'Bank', kind: 'office', fw: 20, fd: 18, h: 6.5, jobs: [5, 7, 10, 13, 17], rate: 70, spend: 0, hours: [9, 17], cost: 2600, up: 1500, pop: 90,
    titles: ['Branch President', 'Branch Manager', 'Loan Officer', 'Teller', 'Teller', 'Personal Banker'], names: ['First Hill Country Bank', 'Pecan Valley Savings', 'Lone Oak Credit Union'] },
  market: { name: 'Supermarket', kind: 'big', fw: 62, fd: 40, h: 8.5, jobs: [14, 20, 28, 38, 50], rate: 95, spend: 40, hours: [6, 23], cost: 5200, up: 2800, food: 1, pop: 200,
    titles: ['Store Director', 'Store Manager', 'Department Manager', 'Cashier', 'Stocker', 'Butcher', 'Baker', 'Pharmacist', 'Bagger'], names: ['Big Bluebonnet Market', 'Hill Country Supercenter', 'ValuMart'] },
  police: { name: 'Police Station', kind: 'office', svc: 1, fw: 26, fd: 22, h: 7, jobs: [5, 8, 11, 15, 20], rate: 0, spend: 0, hours: [0, 24], cost: 3000, up: 1800, upkeep: 320, pop: 30,
    titles: ['Chief of Police', 'Lieutenant', 'Sergeant', 'Patrol Officer', 'Patrol Officer', 'Patrol Officer', 'Detective', 'Dispatcher', 'Traffic Officer'], names: ['Gridlock Police Department'] },
  fire: { name: 'Fire Station', kind: 'office', svc: 1, fw: 24, fd: 20, h: 7.5, jobs: [5, 8, 11, 14, 18], rate: 0, spend: 0, hours: [0, 24], cost: 2800, up: 1600, upkeep: 280, pop: 60,
    titles: ['Fire Chief', 'Captain', 'Lieutenant', 'Firefighter', 'Firefighter', 'Engineer', 'Paramedic'], names: ['Gridlock Fire Station'] },
  hospital: { name: 'Hospital', kind: 'office', svc: 1, fw: 40, fd: 30, h: 11, jobs: [10, 16, 24, 32, 44], rate: 0, spend: 30, hours: [0, 24], cost: 4500, up: 2500, upkeep: 450, pop: 120,
    titles: ['Chief of Medicine', 'Head Nurse', 'Doctor', 'Nurse', 'Nurse', 'EMT', 'Paramedic', 'Orderly', 'Receptionist'], names: ['Hill Country Medical Center'] },
  // the stadium (the top of the milestone ladder): on game days the fans drive in, buy tickets, and all leave at once
  stadium: { name: 'Stadium', kind: 'big', fw: 84, fd: 72, h: 15, jobs: [12, 18, 26, 36, 48], rate: 0, spend: 0, ticket: 14, cap: 900, hours: [10, 23], cost: 9000, up: 4800, upkeep: 180, rung: 'stadium',
    titles: ['General Manager', 'Operations Manager', 'Usher', 'Ticket Seller', 'Concessions', 'Groundskeeper', 'Security'], names: ['Hill Country Stadium', 'Lone Star Field', 'Bluebonnet Park', 'Cedar Bowl'] },
  // a park (round 47): grass, paths, a pavilion and a playground; homes near one are happier (more so as it's upgraded)
  park: { name: 'Park', kind: 'park', svc: 1, fw: 40, fd: 34, h: .3, jobs: [1, 2, 2, 3, 3], rate: 0, spend: 0, hours: [6, 22], cost: 800, up: 500, upkeep: 60,
    titles: ['Park Ranger', 'Groundskeeper', 'Groundskeeper'], names: ['Pecan Grove Park', 'Live Oak Park', 'Cedar Creek Park', 'Mesquite Flats Park', 'Town Square Park', '{L} Memorial Park', 'Prairie Dog Park', 'Two Creeks Park'] },
  // civic buildings: the town pays their upkeep; nobody shops there
  post: { name: 'Post Office', kind: 'office', svc: 1, fw: 20, fd: 18, h: 5.2, jobs: [3, 5, 7, 9, 12], rate: 0, spend: 0, hours: [8.5, 17], cost: 1400, up: 900, upkeep: 90, pop: 40,
    titles: ['Postmaster', 'Supervisor', 'Clerk', 'Mail Carrier', 'Mail Carrier', 'Mail Carrier'], names: ['Gridlock Post Office'] },
  library: { name: 'Library', kind: 'office', svc: 1, fw: 24, fd: 20, h: 6, jobs: [3, 4, 6, 8, 10], rate: 0, spend: 0, hours: [9, 20], cost: 1600, up: 1000, upkeep: 100, pop: 50,
    titles: ['Head Librarian', 'Librarian', 'Library Assistant', 'Library Assistant'], names: ['Gridlock Public Library', 'Pecan Grove Library'] },
  church: { name: 'Church', kind: 'shop', svc: 1, fw: 18, fd: 30, h: 7, jobs: [2, 3, 4, 5, 6], rate: 0, spend: 0, hours: [8, 21], cost: 1500, up: 800, upkeep: 40, pop: 35,
    titles: ['Pastor', 'Associate Pastor', 'Music Director', 'Secretary', 'Custodian'], names: ['First Baptist Church', 'Hill Country Methodist Church', "St. Mary's Church", 'Grace Lutheran Church', 'Cedar Creek Church of Christ'] },
  school: { name: 'School', kind: 'office', svc: 1, fw: 50, fd: 30, h: 6, jobs: [8, 12, 16, 22, 28], rate: 0, spend: 0, hours: [7, 16], cost: 3600, up: 2000, upkeep: 300, pop: 45,
    titles: ['Principal', 'Assistant Principal', 'Teacher', 'Teacher', 'Teacher', 'Teacher', 'Teacher', 'Counselor', 'Nurse', 'Custodian', 'Cafeteria Cook', 'Bus Driver', 'Crossing Guard'], names: ['Bluebonnet Elementary', 'Pecan Creek Elementary', 'Live Oak Elementary', 'Cedar Hills Elementary'] },
};
export const BUILD_ORDER = ['diner', 'cafe', 'salon', 'gas', 'auto', 'hardware', 'grocery', 'office', 'bank', 'market', 'post', 'library', 'church', 'park', 'school', 'police', 'fire', 'hospital', 'stadium'];
// the milestone ladder: each rung unlocks a tool or a building once the town has grown by d people since it was founded
// (towns start with 30-45), or a little sooner (80 % of that) if it has kept the gridlock sign under jam for the whole of
// the last game day. Paced so a new town gets the first in about 5 minutes and the tenth in about 3 hours at normal speed
// (BALANCE=1 node tests/ladder.mjs plays a town to check)
const rung = (k, name, d, jam = .4) => ({ k, name, d, jam });
export const LADDER = [
  rung('signal', 'Traffic lights', 1, 0),
  rung('oneway', 'One-way streets', 30),
  rung('turn', 'Turn lanes', 55),
  rung('lane2', '2-lane roads', 80),
  rung('ring', 'Roundabouts', 100),
  rung('over', 'Overpasses', 120),
  rung('under', 'Underpasses', 140),
  rung('lane3', '3-lane roads', 160),
  rung('ichg', 'Interchange', 175),
  rung('stadium', 'Stadium', 185),
];
export const schoolDay = d => ((d % 7) + 7) % 7 < 5;   // (day 0 is a Monday)
export const MAX_LVL = 5;
export const lvlMul = l => Math.pow(1.7, l - 1);
export const upCost = (t, l) => Math.round(BIZ[t].up * Math.pow(2.05, l - 1) / 10) * 10;
// player costs
export const COST = { road: 1.6, lane: 1.1, light: 250, ring: 650, ichg: 6000, land: n => Math.round(2200 * Math.pow(1.85, n) / 100) * 100 };
// fines go to the town
export const FINE = { speeding: 160, redlight: 220, noins: 300, expired: 120, reckless: 400, hitrun: 900, robbery: 0 };

const hrIn = (h, a, b) => { a = ((a % 24) + 24) % 24; b = ((b % 24) + 24) % 24; if (b - a === 0) return true; return a < b ? h >= a && h < b : h >= a || h < b; };
const GAME_H = 2.5;   // how long a game at the stadium lasts (game hours)

export function createLife(net, city, seed = 1) {
  const L = { coins: 1500, people: new Map(), walkers: [], bmap: new Map(), ver: 0, seed,
    day: null, dayN: 0, goalI: 0, feed: [], events: [], hireT: 0, sliceI: 0, earnT: 0, bought: 0 };
  const newDay = () => ({ biz: 0, tax: 0, fines: 0, upkeep: 0, spent: 0, trips: 0, late: 0, crashes: 0, skids: 0, stops: 0, arrests: 0, robberies: 0, fans: 0, bonus: 0 });
  L.day = newDay();
  L.vac = new Map(); L.gen = new Map();   // empty homes (person id -> when their family moved out); how many families have lived there since (new names)
  L.mood = createMood(L, net, city);      // happiness, reputation, moving out and in (mood.js)
  L.park = createParking(net, city);   // cars in the parking lots
  net.lotWait = (car, x, z) => {   // (it couldn't drive straight in to a stall: wait on the street, back from the driveway)
    if (car.lwT != null && net.time - car.lwT < .5) return car.lw;
    const b = car.kerbAt && L.bmap.get(car.kerbAt.b); car.lwT = net.time;
    return (car.lw = !!b && L.park.entryBusy(x, z));
  };
  net.lotFull = car => { const b = car.kerbAt && L.bmap.get(car.kerbAt.b); return !b || !L.park.hasFree(b, null, car.type); };   // (heading for a lot: still a stall free?)
  const now = () => net.time;
  L.T = 0;   // the game clock (S.time); the game sets it every step
  L.hour = () => (L.T / DAY * 24) % 24;
  L.dayNum = () => Math.floor(L.T / DAY);

  // ---------- people from homes ----------
  function makePerson(b, k) {
    const id = b.id * 256 + k, g = L.gen.get(id) || 0, sd = g ? seed + g * 7919 : seed, h = (n) => hash(b.id, k, n * 31 + sd);   // (g: a family that moved in later: new names)
    const ln = k > 0 && h(1) < .7 && b.kind === 'house' ? (L.people.get(b.id * 256) || {}).ln || pickH(LAST, b.id, 0, sd) : pickH(LAST, b.id, k, sd + 3);
    const kid = b.kind === 'house' && k >= 2 && h(2) < .75;
    const age = kid ? 5 + Math.floor(h(3) * 13) : 19 + Math.floor(Math.pow(h(3), 1.3) * 64);
    return { id, home: b.id, fn: pickH(FIRST, b.id, k, sd + 7), ln, age, kid, ret: age >= 67,
      ins: h(4) < .82, reg: h(5) < .9, temper: h(6), carK: h(7), carC: h(8), lead: .45 + h(9) * .5,
      work: 0, rank: -1, state: 'in', at: b.id, since: now(), until: 0, back: 0, why: 'home', lunchDay: -1, workDay: -1, car: null, walk: null, late: 0 };
  }
  // someone at home with a car: it's on the driveway (if there's a free spot)
  function homeCar(p) {
    if (p.kid || p.parked || p.guest) return;
    const b = L.bmap.get(p.home); if (!b || b.kind !== 'house') return;
    const k = L.park.parkNow(b, p.id, p.carK, p.carC); if (k) p.parked = { k, bid: b.id };
  }
  L.sync = function () {
    L.bmap = new Map(city.buildings.map(b => [b.id, b]));
    const fresh = [];
    const want = new Set();
    for (const b of city.buildings) {
      if (b.biz) { const B = BIZ[b.biz.t]; b.jobs = B.jobs[b.biz.lvl - 1]; b.biz.staff = (b.biz.staff || []).filter(id => L.people.has(id)); if (!b.biz.name) b.biz.name = bizName(b); }
      for (let k = 0; k < b.res; k++) { const id = b.id * 256 + k; if (L.vac.has(id)) continue; want.add(id); if (!L.people.has(id)) { const p = makePerson(b, k); L.people.set(id, p); fresh.push(p); } }
    }
    for (const [id, p] of L.people) if (!want.has(id)) { leaveJob(p); unpark(p); L.people.delete(id); }
    for (const id of [...L.vac.keys()]) { const b = L.bmap.get(Math.floor(id / 256)); if (!b || id % 256 >= b.res) { L.vac.delete(id); L.gen.delete(id); } }
    for (const id of L.gen.keys()) if (!L.bmap.has(Math.floor(id / 256))) L.gen.delete(id);
    L.mood.prune();
    for (const p of L.people.values()) {
      if (p.work && !(L.bmap.get(p.work) || {}).biz) { p.work = 0; p.rank = -1; }
      if (p.state === 'in' && !L.bmap.has(p.at)) { p.at = p.home; }
    }
    for (const b of city.buildings) if (b.biz) b.biz.staff = b.biz.staff.filter(id => { const p = L.people.get(id); return p && p.work === b.id; });
    L.park.prune();
    for (const p of fresh) if (p.state === 'in' && p.at === p.home) homeCar(p);   // (new families: their cars on the driveway)
    L.ver++;
  };
  function bizName(b) {
    const B = BIZ[b.biz.t], used = new Set(city.buildings.filter(o => o.biz && o !== b).map(o => o.biz.name));
    for (let i = 0; i < 12; i++) { const n = pickH(B.names, b.id, i, seed).replace('{L}', pickH(LAST, b.id, i + 50, seed)); if (!used.has(n)) return n; }
    return B.name + ' #' + b.id;
  }
  function leaveJob(p) { const w = p.work && L.bmap.get(p.work); if (w && w.biz) w.biz.staff = w.biz.staff.filter(id => id !== p.id); p.work = 0; p.rank = -1; }
  // job titles and bosses come from the order people were hired in
  L.title = p => { const w = p.work && L.bmap.get(p.work); if (!w || !w.biz) return ''; const T = BIZ[w.biz.t].titles, i = w.biz.staff.indexOf(p.id); return i < 0 ? '' : i < 2 ? T[i] : T[2 + (i - 2) % (T.length - 2)]; };
  L.boss = p => { const w = p.work && L.bmap.get(p.work); if (!w || !w.biz) return null; const i = w.biz.staff.indexOf(p.id); if (i <= 0) return null; return L.people.get(w.biz.staff[i === 1 ? 0 : (w.biz.staff.length > 1 ? 1 : 0)]) || null; };
  // work hours: long-hours places run shifts
  L.shift = p => {
    const w = L.bmap.get(p.work); if (!w || !w.biz) return null;
    const [o, c] = BIZ[w.biz.t].hours, i = Math.max(0, w.biz.staff.indexOf(p.id)), span = c - o;
    if (span >= 24) return [[6, 14], [14, 22], [22, 30]][i < 2 ? 0 : i % 3];
    if (span > 10 && i >= 2) return i % 2 ? [c - 8, c] : [o, o + 8];
    return [o, Math.min(c, o + (span > 10 ? 9 : span))];
  };
  function hire() {
    const free = [...L.people.values()].filter(p => !p.work && !p.kid && !p.ret && p.age >= 18);
    if (!free.length) return;
    for (const b of city.buildings) {
      if (!b.biz) continue;
      while (b.biz.staff.length < b.jobs && free.length) {
        let bi = 0, bd = 1e18;   // the nearest one looking for work
        for (let i = 0; i < free.length; i++) { const h = L.bmap.get(free[i].home); const d = h ? Math.hypot(h.x - b.x, h.z - b.z) + hash(free[i].id, b.id, seed) * 200 : 1e9; if (d < bd) { bd = d; bi = i; } }
        const p = free.splice(bi, 1)[0]; p.work = b.id; b.biz.staff.push(p.id);
      }
    }
  }
  L.openJobs = () => { let n = 0; for (const b of city.buildings) if (b.biz) n += Math.max(0, b.jobs - b.biz.staff.length); return n; };
  L.jobless = () => { let n = 0; for (const p of L.people.values()) if (!p.work && !p.kid && !p.ret) n++; return n; };
  // how many more homes the town wants: people move in when there's work
  L.wantHomes = () => L.mood.rep < MOOD.noUp ? 0 : Math.max(0, Math.ceil((L.openJobs() - L.jobless()) / 2.2) - L.mood.vacantHouseholds());   // (nobody new comes to a town with a bad name; empty homes fill first)
  // a household moves out (unhappy for too long): the home stands empty, a moving truck drives off out of town
  L.moveOut = function (b, ps, why) {
    if (!ps.length) return;
    for (const p of ps) L.vac.set(p.id, L.T);
    const fam = b.kind === 'house' && ps.length > 1 ? 'The ' + ps[0].ln + (/(s|x|z|ch|sh)$/.test(ps[0].ln) ? 'es' : 's') : ps[0].fn + ' ' + ps[0].ln;
    L.events.push({ k: 'moveout', who: fam, addr: L.address(b), why, bid: b.id });
    L.feedPush('move', fam + ' moved out of ' + L.address(b), [b.x, b.z]);
    L.sync();
    const X = L.exits(); if (!X.length || !b.e) return;
    const R = Math.random, g = { id: -(++guestN), guest: true, fn: ps[0].fn, ln: ps[0].ln, age: ps[0].age, ins: true, reg: true, temper: .3, carK: .965, carC: R(), state: 'in', at: b.id, why: 'leave', mover: true };
    L.guests.set(g.id, g); guestTrip(g, b, X[Math.floor(R() * X.length)]);
  };
  // a new family moves in to an empty home (a whole house, or one flat)
  L.moveIn = function () {
    let id = null; for (const [v, t] of L.vac) if (L.T - t >= DAY * MOOD.emptyDays) { id = v; break; }   // (on the market a while first)
    if (id == null) return false;
    const b = L.bmap.get(Math.floor(id / 256)); if (!b) { L.vac.delete(id); return false; }
    const ids = b.kind === 'house' ? [...L.vac.keys()].filter(v => Math.floor(v / 256) === b.id) : [id];
    for (const v of ids) { L.vac.delete(v); L.gen.set(v, (L.gen.get(v) || 0) + 1); }
    L.sync();
    const p = L.people.get(ids[0]); if (p) L.events.push({ k: 'movein', who: b.kind === 'house' && ids.length > 1 ? 'The ' + p.ln + ' family' : p.fn + ' ' + p.ln, addr: L.address(b), bid: b.id });
    return true;
  };
  L.residents = b => { let n = 0; for (let k = 0; k < b.res; k++) if (!L.vac.has(b.id * 256 + k)) n++; return n; };

  // ---------- where things are ----------
  // the door of a building and the sidewalk spot in front of it
  L.door = function (b) {
    const e = b.e; if (!e || !e.pts) return null;
    const c = closestOnPoly(e.pts, e.cum, b.fx, b.fz), q = along(e.pts, e.cum, c.s);
    let side = Math.sign((b.x - q[0]) * -q[3] + (b.z - q[1]) * q[2]) || 1;   // right of the street = +1
    const w = halfW(e) + WALK_W * .75, sx = q[0] - q[3] * w * side, sz = q[1] + q[2] * w * side;
    let ux = b.x - sx, uz = b.z - sz; const D = Math.hypot(ux, uz) || 1; ux /= D; uz /= D;
    const r = b.rot || 0, cs = Math.cos(r), sn = Math.sin(r), lx = ux * cs + uz * sn, lz = -ux * sn + uz * cs;
    const hd = Math.min(b.w / 2 / Math.max(1e-3, Math.abs(lx)), b.d / 2 / Math.max(1e-3, Math.abs(lz)));
    const dd = Math.max(0, D - hd + .3), door = [sx + ux * dd, sz + uz * dd];
    const out = { e, s: c.s, side, walk: [sx, sz], door, path: [door, [sx, sz]], kerb: [q[0] - q[3] * (halfW(e) - 1.2) * side, q[1] + q[2] * (halfW(e) - 1.2) * side] };
    // a lot in front: on foot round the parked cars (not straight through them), out by the driveway
    const fp = L.park && L.park.footPath(b, door);
    if (fp) { const w2 = fp[fp.length - 1], c2 = closestOnPoly(e.pts, e.cum, w2[0], w2[1]); if (c2.d < halfW(e) + WALK_W + 1.5) { out.path = fp; out.walk = w2; out.s = c2.s; } }
    return out;
  };
  const rev = a => a.slice().reverse();
  const swPt = (e, s, side, o) => { const q = along(e.pts, e.cum, s), w = halfW(e) + o; return [q[0] - q[3] * w * side, q[1] + q[2] * w * side]; };
  // where the sidewalk meets a junction: just short of the junction mouth, in line with the zebra across each leg
  const zebraT = node => net.trimOf(node) - 2.1;
  const trimAt = (e, nid) => { const node = net.nodes.get(nid), big = node && node.edges.size > 2 && !node.ring, t = !node || node.edges.size < 2 ? 1 : big ? Math.max(1, zebraT(node)) : net.trimOf(node) + 1.5; return e.a === nid ? Math.min(e.len / 2, t) : Math.max(e.len / 2, e.len - t); };
  // round a junction on foot from the sidewalk of leg e (side se) to that of leg f (side sf), crossing each road in
  // between on its zebra (the fewest crossings). Points to walk through
  function roundCorner(nid, e, se, f, sf, o) {
    const node = net.nodes.get(nid); if (!node || node.edges.size < 3 || node.ring) return [];
    const legs = [...node.edges].map(id => net.edges.get(id)).filter(Boolean).map(g => { const h = net.endHeading(g, nid, false); return { g, a: Math.atan2(h[1], h[0]) }; }).sort((p, q) => p.a - q.a);
    const n = legs.length, sec = (g, sd) => { const i = legs.findIndex(L => L.g === g); if (i < 0) return -1; return (g.a === nid ? sd : -sd) > 0 ? i : (i - 1 + n) % n; };
    const si = sec(e, se), sj = sec(f, sf); if (si < 0 || sj < 0 || si === sj) return [];
    const ccw = (sj - si + n) % n, cw = (si - sj + n) % n, seq = [];
    const wid = list => list.reduce((a, L) => a + halfW(L.g), 0), A = [], B = [];
    for (let k = 1; k <= ccw; k++) A.push(legs[(si + k) % n]);
    for (let k = 0; k < cw; k++) B.push(legs[(si - k + n) % n]);
    seq.push(...(A.length < B.length || (A.length === B.length && wid(A) <= wid(B)) ? A : B));
    const t = Math.max(1, zebraT(node)), out = [], d2 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    let at = swPt(e, e.a === nid ? Math.min(e.len / 2, t) : Math.max(e.len / 2, e.len - t), se, o);
    for (const { g } of seq) {
      if (g.lv) return [];   // (a ramp: no zebra on it)
      const sg = g.a === nid ? Math.min(g.len / 2, t) : Math.max(g.len / 2, g.len - t), p1 = swPt(g, sg, 1, o), p2 = swPt(g, sg, -1, o);
      const [a, b] = d2(p1, at) < d2(p2, at) ? [p1, p2] : [p2, p1]; out.push(a, b); at = b;
    }
    return out;
  }
  // a walk along the sidewalks from one building to another (or back home), crossing at corners
  function walkRoute(A, B, o) {
    if (!A || !B) return null;
    const pts = A.path ? [...A.path] : [A.door, A.walk];
    // (people keep to the right: on the outer half of the sidewalk going one way, the inner half coming back)
    const run = (e, s0, s1, side) => { const st = s1 > s0 ? 2.5 : -2.5, oo = Math.max(1.75, Math.min(2.75, o + .32 * (st > 0 ? side : -side))); for (let s = s0; st > 0 ? s < s1 : s > s1; s += st) pts.push(swPt(e, s, side, oo)); pts.push(swPt(e, s1, side, oo)); };
    const quiet = e => e.kind !== 'avenue' && (e.nl || 1) < 2 && !e.tl;
    if (A.e === B.e) {
      // the other side of a busy road: over at the nearer junction's zebra (a quiet street: straight across)
      const e = A.e, ends = A.side === B.side || quiet(e) ? [] : [[e.a, A.s + B.s], [e.b, 2 * e.len - A.s - B.s]].filter(([nid]) => { const nd = net.nodes.get(nid); return nd && nd.edges.size > 2 && !nd.ring; }).sort((x, y) => x[1] - y[1]);
      if (ends.length) { const nid = ends[0][0], t = trimAt(e, nid); run(e, A.s, t, A.side); pts.push(...roundCorner(nid, e, A.side, e, B.side, o)); run(e, t, B.s, B.side); }
      else { run(e, A.s, B.s, A.side); if (A.side !== B.side) pts.push(swPt(e, B.s, B.side, o)); }
    } else {
      // nodes: shortest way by street length (no roundabouts)
      const dist = new Map(), prev = new Map(), todo = [];
      for (const [nid, d0] of [[A.e.a, A.s], [A.e.b, A.e.len - A.s]]) { dist.set(nid, d0); prev.set(nid, null); todo.push(nid); }
      let guard = 0;
      while (todo.length && guard++ < 4000) {
        let bi = 0; for (let i = 1; i < todo.length; i++) if (dist.get(todo[i]) < dist.get(todo[bi])) bi = i;
        const n = todo.splice(bi, 1)[0], dn = dist.get(n), node = net.nodes.get(n); if (!node || dn > 2500) continue;
        for (const id of node.edges) {
          const e = net.edges.get(id); if (!e || e.ring || e.lv) continue; const m = e.a === n ? e.b : e.a, d = dn + e.len;
          if (d < (dist.get(m) ?? 1e18)) { if (!dist.has(m)) todo.push(m); dist.set(m, d); prev.set(m, [n, e]); }
        }
      }
      let end = null, bd = 1e18;
      for (const [nid, d1] of [[B.e.a, B.s], [B.e.b, B.e.len - B.s]]) { const d = (dist.get(nid) ?? 1e18) + d1; if (d < bd) { bd = d; end = nid; } }
      if (!end || bd > 2500) return null;
      const chain = []; let n = end; while (prev.get(n)) { const [p, e] = prev.get(n); chain.unshift([p, e, n]); n = p; }
      const startNode = n;
      let side = A.side, e = A.e;
      run(e, A.s, trimAt(e, startNode), side);
      for (const [from, f, to] of chain) {
        const s0 = trimAt(f, from), cur = pts[pts.length - 1];
        const fs = f === B.e ? B.side : (() => { const a = swPt(f, s0, 1, o), b = swPt(f, s0, -1, o); return Math.hypot(a[0] - cur[0], a[1] - cur[1]) < Math.hypot(b[0] - cur[0], b[1] - cur[1]) ? 1 : -1; })();
        pts.push(...roundCorner(from, e, side, f, fs, o));
        run(f, s0, trimAt(f, to), fs); side = fs; e = f;
      }
      const last = trimAt(B.e, end);
      pts.push(...roundCorner(end, e, side, B.e, B.side, o));
      const cur = pts[pts.length - 1], a = swPt(B.e, last, B.side, o);
      if (Math.hypot(a[0] - cur[0], a[1] - cur[1]) > .5) pts.push(a);
      run(B.e, last, B.s, B.side);
    }
    pts.push(...(B.path ? rev(B.path) : [B.walk, B.door]));
    return pts;
  }
  // ---------- crossing the road on foot ----------
  const walkAt = (w, s) => { let j = 0; while (j < w.cum.length - 2 && w.cum[j + 1] < s) j++; const a = w.pts[j], b = w.pts[Math.min(j + 1, w.pts.length - 1)], t = Math.max(0, Math.min(1, (s - w.cum[j]) / ((w.cum[j + 1] - w.cum[j]) || 1))); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; };
  // the stretches of a walk out in the roadway: [{ s0, s1, pts }]
  function crossings(w) {
    const out = []; let cur = null;
    for (let s = 0; s <= w.len + .49; s += .5) {
      const q = walkAt(w, Math.min(s, w.len)), h = net.nearestEdge(q[0], q[1], 14), inR = h && !h.e.lv && h.d < halfW(h.e) - .15;
      if (inR) { if (!cur) cur = { s0: Math.max(0, s - .5), pts: [] }; cur.pts.push(q); }
      else if (cur) { cur.s1 = s; out.push(cur); cur = null; }
    }
    if (cur) { cur.s1 = w.len; out.push(cur); }
    return out.filter(x => x.s1 - x.s0 > .9);
  }
  // nothing coming that would reach these points before someone on foot is across (cars standing still only if right there)
  function roadClear(pts) {
    const p0 = pts[0], p1 = pts[pts.length - 1];
    for (const c of net.cars) {
      if (c.hide || Math.min(Math.abs(c.x - p0[0]), Math.abs(c.x - p1[0])) > 70 || Math.min(Math.abs(c.z - p0[1]), Math.abs(c.z - p1[1])) > 70) continue;
      for (let k = 0; k < pts.length; k += 2) {
        const dx = pts[k][0] - c.x, dz = pts[k][1] - c.z, ahead = dx * c.hx + dz * c.hz, side = Math.abs(dx * c.hz - dz * c.hx);
        if (Math.abs(ahead) < c.len / 2 + (c.v < .5 ? 1 : 2.2) && side < c.w / 2 + (c.v < .5 ? .8 : 1.6)) return false;   // right there
        if (c.v >= .5 && ahead > 0 && side < c.w / 2 + 1.6 && ahead < c.len / 2 + 5 + c.v * 3.2) return false;             // on its way
      }
    }
    for (const m of L.park.movers) if (m.onRoad) { const q = L.park.pose(m); for (const p of pts) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 5) return false; }
    return true;
  }
  // would the next step put this walker in front of (or into) a car driving in a parking lot? (not their own; not for ever)
  const LEN = { car: 4.6, suv: 4.9, van: 5.6 };
  let moverPose = [];   // where each car moving in a lot is this step (worked out once, not once per walker)
  function lotCarAhead(w, dt) {
    if (!moverPose.length) return false;
    if ((w.lotHeld || 0) > 20) { w.lotHeld = 0; return false; }   // (never stuck for good)
    const q = walkAt(w, Math.min(w.len, w.s + w.v * dt + .45)), q0 = walkAt(w, w.s);
    for (const [m, me] of moverPose) {
      if (m.pid === w.pid) continue;
      if (Math.abs(me[0] - q[0]) > 9 || Math.abs(me[1] - q[1]) > 9) continue;
      const lg = m.legs[m.li], dir = lg && lg.rev ? -1 : 1, c = Math.cos(me[2]) * dir, sn = -Math.sin(me[2]) * dir, hl = (LEN[m.type] || 4.6) / 2;
      const moving = m.v > .25, front = hl + (moving ? .7 + m.v * 1.3 : .35), sideMax = moving ? 1.55 : 1.3;
      const inZone = p => { const dx = p[0] - me[0], dz = p[1] - me[1], al = dx * c + dz * sn, sd = Math.abs(-dx * sn + dz * c); return al < front && al > -hl - .35 && sd < sideMax; };
      if (!moving) {   // standing still: walk round it if the way goes through it
        const dx = q[0] - me[0], dz = q[1] - me[1];
        if ((w.detours || 0) < 3 && Math.abs(dx * c + dz * sn) < hl + .2 && Math.abs(-dx * sn + dz * c) < 1.1 && aroundCar(w, me, hl)) { w.detours = (w.detours || 0) + 1; return true; }   // (a few times at most: never round and round two cars)
        continue;
      }
      if (inZone(q0)) continue;   // (already beside or in front of it, e.g. just out of the car next to it: walk on out of the way)
      if (inZone(q)) { w.lotHeld = (w.lotHeld || 0) + dt; return true; }   // moving: let it by
    }
    w.lotHeld = 0; return false;
  }
  // step round a car standing in the way: along the outside of its box (the shorter way), back onto the path beyond it
  function aroundCar(w, me, hl) {
    const c = Math.cos(me[2]), sn = -Math.sin(me[2]), hu = hl + .7, hv = 1.65;
    const loc = p => { const dx = p[0] - me[0], dz = p[1] - me[1]; return [dx * c + dz * sn, -dx * sn + dz * c]; };
    const wor = u => [me[0] + u[0] * c - u[1] * sn, me[1] + u[0] * sn + u[1] * c];
    const inside = p => { const l = loc(p); return Math.abs(l[0]) < hu - .05 && Math.abs(l[1]) < hv - .05; };
    let sx = null; for (let s = w.s; s <= w.len; s += .3) if (!inside(walkAt(w, s))) { if (s > w.s + .3) { sx = s; break; } } else sx = null;
    if (sx == null) { for (let s = w.s + .3; s <= w.len; s += .3) if (!inside(walkAt(w, s))) { sx = s; break; } }
    if (sx == null) return false;
    // the box outline as a loop, and where on it we start and end
    const C = [[hu, hv], [-hu, hv], [-hu, -hv], [hu, -hv]], per = 4 * hu + 4 * hv;
    const tOf = l => { const u = Math.max(-hu, Math.min(hu, l[0])), v = Math.max(-hv, Math.min(hv, l[1])), du = hu - Math.abs(u), dv = hv - Math.abs(v);
      const [x, y] = du < dv ? [Math.sign(u) * hu || hu, v] : [u, Math.sign(v) * hv || hv];   // onto the nearest side
      if (y === hv) return hu - x; if (x === -hu) return 2 * hu + hv - y; if (y === -hv) return 2 * hu + 2 * hv + x + hu; return 4 * hu + 2 * hv + y + hv; };
    const ptT = t => { t = ((t % per) + per) % per; if (t < 2 * hu) return [hu - t, hv]; t -= 2 * hu; if (t < 2 * hv) return [-hu, hv - t]; t -= 2 * hv; if (t < 2 * hu) return [-hu + t, -hv]; t -= 2 * hu; return [hu, -hv + t]; };
    const cur = walkAt(w, w.s), out = walkAt(w, sx), t0 = tOf(loc(cur)), t1 = tOf(loc(out));
    const fwd = ((t1 - t0) % per + per) % per, dirn = fwd <= per / 2 ? 1 : -1, span = dirn > 0 ? fwd : per - fwd;
    const via = [ptT(t0)]; const cs = [0, 2 * hu, 2 * hu + 2 * hv, 4 * hu + 2 * hv];
    const between = cs.map(t => ({ t, d: dirn > 0 ? ((t - t0) % per + per) % per : ((t0 - t) % per + per) % per })).filter(o => o.d > .01 && o.d < span - .01).sort((a, b) => a.d - b.d);
    for (const o of between) via.push(ptT(o.t));
    via.push(ptT(t1)); void C;
    // the new walk: here, round the car, then the rest as before
    let j = 0; while (j < w.cum.length - 2 && w.cum[j + 1] < sx) j++;
    const rest = w.pts.slice(j + 1), pts = [cur, ...via.map(wor), out, ...rest].filter((p, k, a) => !k || Math.hypot(p[0] - a[k - 1][0], p[1] - a[k - 1][1]) > .05);
    const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    const shift = cum[cum.length - 1] - (w.len - w.s);   // the crossings further on move by how much longer the walk got
    for (const x of w.xs || []) if (!x.go) { x.s0 = x.s0 - w.s + shift; x.s1 = x.s1 - w.s + shift; }
    w.pts = pts; w.cum = cum; w.len = cum[cum.length - 1]; w.s = 0; w.i = 0;
    return true;
  }
  function startWalk(p, pts, to, why) {
    if (!pts || pts.length < 2) { arrive(p, to, why); return; }
    const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const w = { pid: p.id, pts, cum, s: 0, len: cum[cum.length - 1], v: (p.kid ? 1.25 : 1.05 + hash(p.id, 3, seed) * .5) * (p.age > 70 ? .75 : 1), to, why, ph: hash(p.id, 4, seed) * 6 };
    // who's out walking: dog walkers, joggers and kids on bikes on an evening stroll, a parent with a stroller,
    // shopping bags on the way home from the shops, and the old folk slower (and some with a cane)
    const hk = hash(p.id, Math.floor(L.T / 480), seed + 23), from = L.bmap.get(p.at);
    if (why === 'walk') {
      if (p.kid) { if (hk < .6) w.kind = 'bike'; }
      else if (p.age < 45 && hk < .3) w.kind = 'jog';
      else if (p.age >= 24 && p.age < 42 && hk < .45) w.kind = 'stroller';
      else if (hk < .8) w.kind = 'dog';
    } else if (from && from.biz && ['grocery', 'market', 'hardware'].includes(from.biz.t) && !p.kid) w.kind = 'bags';
    if (!w.kind && p.age > 70 && hash(p.id, 7, seed) < .5) w.kind = 'cane';
    if (w.kind === 'jog') w.v *= 2.3; else if (w.kind === 'bike') w.v *= 2.7; else if (w.kind === 'stroller') w.v *= .9;
    w.xs = crossings(w); w.xi = 0;
    // a crossing at a junction with lights: wait for the walk signal
    for (const x of w.xs) {
      const m = x.pts[x.pts.length >> 1], h = net.nearestEdge(m[0], m[1], 14); if (!h) continue;
      for (const nid of [h.e.a, h.e.b]) { const n = net.nodes.get(nid); if (n && n.sig && Math.hypot(n.x - m[0], n.z - m[1]) < net.trimOf(n) + 6) x.sig = { nid, eid: h.e.id }; }
    }
    p.state = 'walk'; p.walk = w; L.walkers.push(w);
  }
  // ---------- going places ----------
  const D = b => b && L.door(b);
  function go(p, to, why) {
    const A = L.bmap.get(p.at), B = L.bmap.get(to);
    if (!A || !B) return;
    p.cmT = why === 'work' && p.at === p.home && !p.guest ? now() : null;   // (the commute: from leaving home to walking in at work)
    if (A === B) { arrive(p, to, why); return; }
    const dA = D(A), dB = D(B); if (!dA || !dB) return;
    const d = Math.hypot(A.x - B.x, A.z - B.z);
    const walkMax = p.kid ? 900 : why === 'lunch' ? (net.rain > .2 ? 120 : 460) : why === 'walk' ? 900 : 90;   // Texas: most people drive anywhere further than next door (and in the rain they drive to lunch too)
    if (d < walkMax) {    // close: walk
      const pts = walkRoute(dA, dB, 1.75 + hash(p.id, 5, seed) * .95);   // (on the concrete: house streets have a grass strip by the curb)
      if (pts) { startWalk(p, pts, to, why); return; }
      if (p.kid) return;
    }
    // a few people ride a bike instead (not far, not in the rain, not the very young or old)
    if (!p.kid && !p.guest && p.age >= 16 && p.age < 66 && d < 1800 && hash(p.id, 41, seed) < .1 && !(net.wet > .2)) {
      p.state = 'wait'; p.why = why; p.dest = to;
      city.queue.push({ from: A, to: B, t: 0, pid: p.id, kindRoll: -1, colorRoll: p.carC, toAt: null, fromAt: null,
        ok: car => { car.pid = p.id; p.car = car; p.state = 'drive'; L.day.trips++; drives(p, car); },
        fail: () => { p.state = 'in'; arrive(p, to, why); } });
      return;
    }
    // drive: queue a trip; the driver walks out to the car
    p.state = 'wait'; p.why = why; p.dest = to;
    city.queue.push({ from: A, to: B, t: 0, pid: p.id, kindRoll: p.carK, colorRoll: p.carC, toAt: L.park.hasFree(B, p.carK) ? L.park.gate(B, p.id) : null, fromAt: p.parked && p.parked.bid === A.id ? L.park.gate(A, p.id + 1) : null,
      ok: car => { car.pid = p.id; p.car = car; car.kerbAt = { e: B.e, x: B.fx, z: B.fz, b: B.id }; p.state = 'drive'; L.day.trips++; if (!pullOut(p, A, car, dA)) ghost(p, rev(carWalk(car, dA))); drives(p, car); },
      fail: why2 => { if (why2 !== 'stranded') unpark(p); if (why2 === 'stranded') { p.state = 'in'; p.since = now(); p.until = now() + 40; p.blocked = why2; } else arrive(p, to, why); } });   // roads too full to pull out: they get there anyway (unseen)
  }
  // their car is in the building's lot: they walk out to it, it backs out and drives to the street, then the trip carries on
  function pullOut(p, A, car, dA) {
    if (!p.parked || p.parked.bid !== A.id) { unpark(p); return false; }
    const sp = L.park.parked.get(p.parked.k); if (!sp) { p.parked = null; return false; }
    const walkT = Math.hypot(sp.x - dA.door[0], sp.z - dA.door[1]) / 1.6 + .5;
    car.hide = true; car.hold = true; car.aside = true;
    const ok = car.lotOut && L.park.leave(p.parked.k, car, walkT, () => { car.hide = false; car.hold = false; car.aside = false; });
    if (!ok) { car.hide = false; car.hold = false; car.aside = false; p.parked = null; return false; }
    const wp = L.park.walkPath(p.parked.k, dA.door); ghost(p, wp ? wp.reverse() : [dA.door, [sp.x, sp.z]]); p.parked = null; return true;
  }
  function unpark(p) { if (p.parked) { L.park.free(p.parked.k); p.parked = null; } }
  // drove in: park in the lot if there's one (and a free stall), then walk in from the car
  function parkAndWalk(p, car, B, why) {
    const dB = D(B); if (!dB) return false;
    const k = L.park.arrive(car, B, p.id, (x, z, k2) => { startWalk(p, L.park.walkPath(k2, dB.door) || [[x, z], ...rev(dB.path)], B.id, why); });
    if (!k) return false;
    p.parked = { k, bid: B.id }; p.state = 'park'; p.dest = B.id; p.why = why; p.at = B.id;
    return true;
  }
  // a short walk drawn for someone already in their car (out of the door to the kerb)
  function ghost(p, pts) { const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); L.walkers.push({ pid: p.id, pts, cum, s: 0, len: cum[cum.length - 1], v: 1.6, ghost: true, ph: 0 }); }
  function arrive(p, to, why) {
    p.state = 'in'; p.at = to; p.since = now(); p.walk = null; p.car = null; p.why = why; p.blocked = null;
    const b = L.bmap.get(to);
    if (p.guest) p.until = now() + (20 + Math.random() * 30) * DAY / 24 / 60 * 1.6;
    if (b && b.biz && (why === 'shop' || why === 'lunch')) {
      const B = BIZ[b.biz.t]; if (B.spend && hrIn(L.hour(), B.hours[0], B.hours[1])) { const c = B.spend * lvlMul(b.biz.lvl) * (.7 + hash(p.id, L.dayNum(), seed) * .6); addCash(b, c); }
      p.until = now() + (why === 'lunch' ? 30 : 25 + hash(p.id, 9, seed) * 40) * DAY / 24 / 60 * 1.6;
    }
    if (why === 'game' && b && b.biz && b.biz.t === 'stadium') {   // a ticket, then the game (everyone leaves at the final whistle, give or take)
      addCash(b, BIZ.stadium.ticket * lvlMul(b.biz.lvl) * (.8 + Math.random() * .4)); L.day.fans++;
      const left = L.game && L.game.day === L.dayNum() ? L.game.start + GAME_H - L.hour() : 0;
      p.until = now() + (left > 0 ? left + Math.random() * .5 : .05 + Math.random() * .1) / 24 * DAY;   // (too late for the game: it's over, so straight back home)
    }
    if (why === 'school') p.until = now() + Math.max(.5, 15.2 - L.hour()) / 24 * DAY;   // home time at a quarter past three
    if (why === 'church') p.until = now() + Math.max(.5, 11.8 - L.hour()) / 24 * DAY;
    if (why === 'work' && p.cmT != null && !p.guest) { L.mood.commute(p, now() - p.cmT, p.cmGave); p.cmT = null; p.cmGave = false; }
    if (why === 'work' && p.workDay !== L.dayNum()) { const sh = L.shift(p); if (sh) { const h = L.hour(), late = ((h - sh[0]) % 24 + 24) % 24; if (late > .25 && late < 8) { p.late = late; L.day.late++; } else p.late = 0; } }
  }
  function addCash(b, c) {
    const cap = L.cashCap(b);
    if (b.biz.lvl >= 3) { L.coins += c; L.day.biz += c; b.biz.auto = (b.biz.auto || 0) + c; return; }   // a manager banks it
    b.biz.cash = Math.min(cap, (b.biz.cash || 0) + c);
  }
  L.collect = function (b) { if (!b || !b.biz || !b.biz.cash) return 0; const c = Math.floor(b.biz.cash); L.coins += c; L.day.biz += c; b.biz.cash -= c; return c; };
  L.cashCap = b => { const B = BIZ[b.biz.t]; return Math.max(60, B.rate * lvlMul(b.biz.lvl) * 7 + (B.spend || 0) * 20, (B.cap || 0) * lvlMul(b.biz.lvl)); };

  // where the driver steps out: beside the car on the kerb side (not out of the middle of it)
  const outSide = car => {
    if (car.x || car.z) return [car.x - (car.hz || 0) * (car.w / 2 + .35), car.z + (car.hx || 0) * (car.w / 2 + .35)];
    const q = along(car.lane.pts, car.lane.cum, Math.max(0, car.s - car.len / 2)), o = (car.lat || 0) + car.w / 2 + .35;   // (just made: not drawn yet)
    return [q[0] - q[3] * o, q[1] + q[2] * o];
  };
  // on foot between a car at the kerb and a building's door: if the car is on the far side of the street, over to
  // the sidewalk there first and across (at the zebra on a busy road). Points from the car to the door
  function carWalk(car, dB) {
    const o = outSide(car), e = car.lane && !car.lane.conn ? car.lane.edge : null;
    if (e && e === dB.e) {
      const c = closestOnPoly(e.pts, e.cum, o[0], o[1]), q = along(e.pts, e.cum, c.s), side = Math.sign((o[0] - q[0]) * -q[3] + (o[1] - q[1]) * q[2]) || 1;
      if (side !== dB.side) { const r = walkRoute({ e, s: c.s, side, path: [o, swPt(e, c.s, side, 2.2)] }, dB, 2.2); if (r) return r; }
    }
    return [o, dB.kerb, ...rev(dB.path)];
  }
  // a car got there (or gave up): the driver walks in
  L.carDone = function (car) {
    const g = car.pid < 0 && L.guests.get(car.pid);
    if (g && g.fan) {   // a stadium fan: parked on a street near the ground (walks in unseen), or home again after the game
      if (g.car !== car) return; g.car = null;
      if (g.crowd && g.why === 'crowd') { crowdIn(g, g.dest); doorAt(car); return; }   // (a crowd for one of the town's events: the same)
      const b = g.why === 'game' && L.bmap.get(g.dest.id); if (!b) { L.guests.delete(g.id); return; }
      g.spot = g.dest; doorAt(car); arrive(g, b.id, 'game'); return;
    }
    if (g) {
      if (g.car !== car) return; g.car = null;
      const to = g.dest; if (!to || to.exit || car.gave) { L.guests.delete(g.id); return; }   // out of town
      const dB = D(to); if (!dB) { L.guests.delete(g.id); return; }
      g.at = to.id; if (parkAndWalk(g, car, to, 'shop')) return; doorAt(car); startWalk(g, carWalk(car, dB), to.id, 'shop'); return;
    }
    const p = car.pid && L.people.get(car.pid); if (!p || p.car !== car) return;
    const to = p.dest, B = L.bmap.get(to); p.car = null;
    if (!B) { p.state = 'in'; p.at = p.home; return; }
    if (car.gave) { L.day.late++; p.cmGave = true; arrive(p, to, p.why); return; }
    const dB = D(B); if (!dB) { arrive(p, to, p.why); return; }
    if (car.cyclist) { arrive(p, to, p.why); return; }   // (a bike: off at the door)
    if (parkAndWalk(p, car, B, p.why)) return;   // (a business's or an apartment block's lot, or the driveway at home)
    doorAt(car); startWalk(p, carWalk(car, dB), to, p.why);
  };
  // a car door swings open where someone gets out at the kerb (or in): the game draws it for a few seconds
  L.doors = [];
  function doorAt(car) { if (!car || car.type === 'bus' || car.cyclist) return; L.doors.push({ x: car.x, z: car.z, hx: car.hx, hz: car.hz, len: car.len, w: car.w, y: car.y || 0, t: L.T, side: outSide(car) }); if (L.doors.length > 40) L.doors.shift(); }

  // ---------- visitors: through traffic on the edge roads, and out-of-towners stopping at the shops ----------
  L.guests = new Map(); let guestN = 0, guestAcc = 0;
  L.exits = function () {   // dead ends on the outer edge of the town's land
    const bb = city.bounds(), out = [];
    for (const n of net.nodes.values()) {
      if (n.edges.size !== 1) continue;
      if (city.inCity(n.x, n.z) && (city.plan === 2 || Math.min(Math.abs(n.x - bb.x0), Math.abs(n.x - bb.x1), Math.abs(n.z - bb.z0), Math.abs(n.z - bb.z1)) > 20)) continue;   // out of town (the old grid: or on its edge; a new town's cul-de-sacs are not ways out)
      const e = net.edges.get([...n.edges][0]); if (!e || e.ring || e.lv || e.len < 25) continue;
      const s = e.a === n.id ? 6 : e.len - 6, q = along(e.pts, e.cum, s);
      out.push({ id: -n.id, e, fx: q[0], fz: q[1], exit: true, x: q[0], z: q[1] });
    }
    return out;
  };
  function guestTrip(g, from, to) {
    g.state = 'wait'; g.dest = to;
    city.queue.push({ from, to, t: 0, pid: g.id, kindRoll: g.carK, colorRoll: g.carC, toAt: !to.exit && L.park.hasFree(to, g.carK) ? L.park.gate(to, g.id) : null, fromAt: !from.exit && g.parked && g.parked.bid === from.id ? L.park.gate(from, g.id + 1) : null,
      ok: car => { car.pid = g.id; g.car = car; if (!to.exit) car.kerbAt = { e: to.e, x: to.fx, z: to.fz, b: to.id }; g.state = 'drive'; if (!from.exit) { const dA = D(from); if (dA) pullOut(g, from, car, dA); } drives(g, car); if (L.onCarOut) L.onCarOut(car); },
      fail: () => { if (to.exit) L.guests.delete(g.id); else { g.state = 'in'; g.at = to.id; g.until = now() + 60; } } });
  }
  function guests(dt) {
    const h = L.hour(), rate = (7 + L.people.size * .09) * (.25 + .9 * Math.exp(-((h - 8.2) ** 2) / 3) + .8 * Math.exp(-((h - 17.3) ** 2) / 3.5) + .5 * Math.exp(-((h - 12.5) ** 2) / 6)) * (h < 5.5 || h > 22.5 ? .25 : 1);
    guestAcc += rate * dt / DAY * 24;
    if (guestAcc >= 1) {
      guestAcc -= 1;
      const X = L.exits(); if (!X.length) return;
      const from = X[Math.floor(Math.random() * X.length)], R = Math.random;
      const g = { id: -(++guestN), guest: true, fn: FIRST[Math.floor(R() * FIRST.length)], ln: LAST[Math.floor(R() * LAST.length)], age: 18 + Math.floor(R() * 60),
        ins: R() < .78, reg: R() < .86, temper: R(), carK: R(), carC: R(), state: 'out', why: 'through', from: from.id };   // (a visitor)
      const shops = city.buildings.filter(b => b.biz && BIZ[b.biz.t].spend > 0 && !BIZ[b.biz.t].svc && hrIn(h, BIZ[b.biz.t].hours[0], BIZ[b.biz.t].hours[1] - .5));
      L.guests.set(g.id, g);
      if (shops.length && R() < .45) { const b = shops[Math.floor(R() * shops.length)]; g.why = 'shop'; guestTrip(g, from, b); }
      else { const others = X.filter(x => x !== from && Math.hypot(x.x - from.x, x.z - from.z) > 80); if (!others.length) { L.guests.delete(g.id); return; } g.why = 'through'; guestTrip(g, from, others[Math.floor(R() * others.length)]); }
    }
    for (const g of L.guests.values()) if (g.state === 'in' && !g.fan && now() > g.until) {
      const X = L.exits(), b = L.bmap.get(g.at); if (!X.length || !b) { L.guests.delete(g.id); continue; }
      g.why = 'leave'; guestTrip(g, b, X[Math.floor(Math.random() * X.length)]);
    }
  }
  // ---------- the stadium: a game on most days (afternoon or evening); fans drive in over the two hours before ----------
  L.gameOf = d => hash(d, 31, seed) < .72 ? (hash(d, 32, seed) < .3 ? 13 : 19) : 0;   // start hour, 0 = no game that day
  L.game = null;
  function fans() {
    const st = city.buildings.find(b => b.biz && b.biz.t === 'stadium' && b.e);
    const X = L.exits(), R = Math.random;
    // after the game: back to the car, then home (or out of town)
    for (const f of L.guests.values()) if (f.fan && f.state === 'in' && now() > f.until) {
      const hm = f.home && L.bmap.get(f.home), to = hm || X[Math.floor(R() * X.length)], from = f.spot || (st && { id: st.id, e: st.e, fx: st.fx, fz: st.fz });
      if (!to || !from || !from.e || !net.edges.has(from.e.id)) { L.guests.delete(f.id); continue; }
      f.why = 'home'; fanTrip(f, from, to);
    }
    if (!st) { L.game = null; return; }
    const d = L.dayNum(), h = L.hour(), start = L.gameOf(d);
    if (!L.game || L.game.day !== d) {
      if (!start || h < start - 4 || h > start) return;
      // where the fans park: kerbside on the streets round the ground
      const spots = [];
      for (const e of net.edges.values()) { if (e.ring || e.lv || e.len < 30 || !city.inCity(e.cx, e.cz)) continue; for (let s = 12; s < e.len - 12; s += 22) { const q = along(e.pts, e.cum, s); if (Math.hypot(q[0] - st.x, q[1] - st.z) < 160) spots.push({ id: st.id, e, fx: q[0], fz: q[1], x: q[0], z: q[1] }); } }
      const n = Math.round(Math.min(170, 35 + L.people.size * .22) * (.8 + st.biz.lvl * .2)), nOut = X.length ? Math.round(n * .35) : 0;
      L.game = { day: d, start, bid: st.id, spots, nOut, nLoc: n - nOut, sentOut: 0, sentLoc: 0 };
      L.events.push({ k: 'game', start, x: st.x, z: st.z });
    }
    const g = L.game, frac = (a, b) => Math.max(0, Math.min(1, (h - (start - a)) / (a - b)));
    if (!g.spots.length) return;
    const homes = city.buildings.filter(b => b.res > 0 && b.e); if (!homes.length) g.nLoc = 0;
    const wantOut = Math.floor(g.nOut * frac(4, 1.5)), wantLoc = Math.floor(g.nLoc * frac(3, .5));   // (from out of town they set off earlier: it's a long drive)
    for (let k = 0; (g.sentOut < wantOut || g.sentLoc < wantLoc) && k < 3; k++) {   // (a few a step at most)
      const local = g.sentLoc < wantLoc && (g.sentOut >= wantOut || R() < .6); if (local) g.sentLoc++; else g.sentOut++;
      const from = local ? homes[Math.floor(R() * homes.length)] : X[Math.floor(R() * X.length)];
      const f = { id: -(++guestN), guest: true, fan: true, fn: FIRST[Math.floor(R() * FIRST.length)], ln: LAST[Math.floor(R() * LAST.length)], age: 10 + Math.floor(R() * 65),
        ins: R() < .85, reg: R() < .9, temper: R() * .97, carK: R(), carC: R(), state: 'out', why: 'game', home: local ? from.id : 0 };
      L.guests.set(f.id, f); fanTrip(f, from, g.spots[Math.floor(R() * g.spots.length)]);
    }
  }
  function fanTrip(f, from, to) {
    f.state = 'wait'; f.dest = to;
    city.queue.push({ from, to, t: 0, pid: f.id, kindRoll: f.carK, colorRoll: f.carC,
      ok: car => { car.pid = f.id; f.car = car; f.state = 'drive'; drives(f, car); if (L.onCarOut) L.onCarOut(car); },
      fail: () => { if (f.why === 'game' && L.bmap.get(to.id) && L.game && L.game.day === L.dayNum() && L.hour() < L.game.start + GAME_H) { f.spot = to; arrive(f, to.id, 'game'); } else if (f.why === 'crowd') crowdIn(f, to); else L.guests.delete(f.id); } });   // (no room on the road: they got there some other way, or gave up if the game is over)
  }
  // ---------- crowds for the town's events (events.js): a football game, a grand opening, a parade ----------
  // c = { id, x, z, r (how far out they park), n (how many), out (share from out of town), a, b (hours: when they set
  // off, from a to b), leave (game time they head home), or stay (hours they stay), bid (the building, if any), spend,
  // sent }. They drive in, park at the kerb nearby (never on a road that's closed), walk in unseen, then drive home.
  L.crowdStep = function (c) {
    const R = Math.random, h = L.hour();
    if (!c.spots || c.spotV !== net.ver) {
      c.spotV = net.ver; c.spots = [];
      for (const e of net.edges.values()) { if (e.ring || e.lv || e.shut || e.len < 30 || !city.inCity(e.cx, e.cz) || (c.avoid && c.avoid.includes(e.id))) continue; for (let s = 12; s < e.len - 12; s += 22) { const q = along(e.pts, e.cum, s), d = Math.hypot(q[0] - c.x, q[1] - c.z); if (d < c.r && d > (c.r0 || 0)) c.spots.push({ id: c.bid || 0, e, fx: q[0], fz: q[1], x: q[0], z: q[1] }); } }
    }
    if (!c.spots.length) return;
    const want = Math.floor(c.n * Math.max(0, Math.min(1, (h - c.a) / (c.b - c.a)))); if (c.sent >= want) return;
    const homes = city.buildings.filter(b => b.res > 0 && b.e), X = L.exits();
    for (let k = 0; c.sent < want && k < 3; k++) {   // (a few a step at most)
      c.sent++;
      const local = homes.length && (!X.length || R() >= c.out), from = local ? homes[Math.floor(R() * homes.length)] : X[Math.floor(R() * X.length)]; if (!from) return;
      const f = { id: -(++guestN), guest: true, fan: true, crowd: c.id, fn: FIRST[Math.floor(R() * FIRST.length)], ln: LAST[Math.floor(R() * LAST.length)], age: 10 + Math.floor(R() * 65),
        ins: R() < .85, reg: R() < .9, temper: R() * .97, carK: R(), carC: R(), state: 'out', why: 'crowd', home: local ? from.id : 0, leave: c.leave, stay: c.stay, spend: c.spend || 0, bid: c.bid || 0 };
      L.guests.set(f.id, f); fanTrip(f, from, c.spots[Math.floor(R() * c.spots.length)]);
    }
  };
  // there: in for the event (and a sale for the shop), until it's time to go home
  function crowdIn(f, at) {
    f.spot = at; f.state = 'in'; f.at = f.bid || 0; f.since = now(); f.car = null; f.why = 'crowd';
    f.until = now() + (f.stay ? f.stay * (.7 + Math.random() * .6) / 24 * DAY : Math.max(3, (f.leave || 0) - L.T) + Math.random() * .4 / 24 * DAY);   // (leave: game time; until: the sim clock)
    const b = f.bid && L.bmap.get(f.bid); if (b && b.biz && f.spend) addCash(b, f.spend * lvlMul(b.biz.lvl) * (.8 + Math.random() * .4));
  }
  // ---------- the milestone ladder ----------
  L.rung = 0; L.jamH = []; L.jamHr = -1; L.pop0 = 36;   // rungs reached; the worst gridlock in each game hour of the last day; people when founded
  L.need = r => ({ pop: L.pop0 + r.d, early: r.jam ? L.pop0 + Math.round(r.d * .8) : L.pop0 + r.d });   // the people a rung needs (early: with the traffic kept moving)
  // L.ban: what a challenge doesn't allow (rung keys), whatever the rung
  L.ban = new Set();
  L.has = k => { if (L.ban.has(k)) return false; const i = LADDER.findIndex(r => r.k === k); return i < 0 || i < L.rung; };
  L.next = () => LADDER[L.rung] || null;
  L.jamDay = () => { let m = 0; for (const v of L.jamH) if (v != null && v > m) m = v; return m; };
  L.lowJam = r => r.jam && L.jamH.filter(v => v != null).length >= 24 && L.jamDay() <= r.jam;   // a whole day watched, all under the line
  L.target = r => { const q = L.need(r); return L.lowJam(r) ? q.early : q.pop; };   // the people it takes right now
  L.ladderTick = function (meter) {
    const h = Math.floor(L.hour()); if (L.jamHr !== h) { L.jamHr = h; L.jamH[h] = meter; } else L.jamH[h] = Math.max(L.jamH[h] || 0, meter);
    const r = L.next(), n = L.people.size, q = r && L.need(r); if (!r || !(n >= q.pop || (n >= q.early && L.lowJam(r)))) return null;   // (early: a whole day watched)
    L.rung++; L.events.push({ k: 'unlock', r }); return r;
  };
  // a town saved before the ladder: everything its people (or its roads) have already got to
  function oldRung() {
    let n = 0; while (n < LADDER.length && L.people.size >= L.need(LADDER[n]).pop) n++;
    const E = [...net.edges.values()], N = [...net.nodes.values()], at = k => LADDER.findIndex(r => r.k === k) + 1;
    const used = { signal: N.some(m => m.sig), oneway: E.some(e => e.oneway && !e.ring), turn: E.some(e => e.tl), lane2: E.some(e => e.nl > 1 && !e.ring), ring: N.some(m => m.ring), over: E.some(e => e.lv > 0), under: E.some(e => e.lv < 0), lane3: E.some(e => e.nl > 2) };
    for (const k in used) if (used[k]) n = Math.max(n, at(k));
    return n;
  }
  // how they drive: a few speed, a few drive like they stole it
  function drives(p, car) { if (p.temper > .955) car.reckless = true; if (p.temper > .7) car.slow *= 1.1 + (p.temper - .7) * .6; if (p.why === 'robbery') car.reckless = true; }
  // someone leaves a building and drives off to the edge of town (a robber, say)
  L.spawnGuest = function (b, to, why) {
    const R = Math.random, g = { id: -(++guestN), guest: true, fn: FIRST[Math.floor(R() * FIRST.length)], ln: LAST[Math.floor(R() * LAST.length)], age: 18 + Math.floor(R() * 30),
      ins: R() < .4, reg: R() < .5, temper: .95, carK: R() * .8, carC: R(), state: 'in', at: b.id, why };
    L.guests.set(g.id, g); g.why = why; guestTrip(g, b, to); return g;
  };
  // a carjacking: the driver is pulled out (they make their own way there), a stranger drives off
  L.jack = function (car) {
    const p = L.people.get(car.pid); if (!p) return null;
    const R = Math.random, g = { id: -(++guestN), guest: true, fn: FIRST[Math.floor(R() * FIRST.length)], ln: LAST[Math.floor(R() * LAST.length)], age: 17 + Math.floor(R() * 25),
      ins: false, reg: false, temper: .97, carK: 0, carC: 0, state: 'drive', why: 'carjacking', car };
    L.guests.set(g.id, g); car.pid = g.id; p.car = null;
    const to = p.dest; p.state = 'in'; p.at = p.home; p.since = now(); p.blocked = null; p.jacked = L.dayNum();
    void to; return g;
  };
  // an officer walks up to the driver's window and back
  L.walkOfficer = function (pid, a, b) { const p = L.people.get(pid); if (!p) return; const dx = b[0] - a[0], dz = b[1] - a[1], d = Math.hypot(dx, dz) || 1, s = [b[0] - dx / d * 1.6 - dz / d * 1.3, b[1] - dz / d * 1.6 + dx / d * 1.3], s0 = [a[0] - dz / d * 1.3, a[1] + dx / d * 1.3]; const w = { pid, pts: [s0, s, s, s, s0], cum: [0], s: 0, ghost: true, v: .9, ph: 0 }; for (let i = 1; i < w.pts.length; i++) w.cum.push(w.cum[i - 1] + Math.max(Math.hypot(w.pts[i][0] - w.pts[i - 1][0], w.pts[i][1] - w.pts[i - 1][1]), i === 2 || i === 3 ? 7 : 0)); w.len = w.cum[w.cum.length - 1]; L.walkers.push(w); };
  L.person = id => id > 0 ? L.people.get(id) : L.guests.get(id);

  // ---------- every step ----------
  function decide(p) {
    if (p.state !== 'in') return;
    const h = L.hour(), day = L.dayNum(), t = now();
    if (p.blocked && t < p.until) return;
    const atHome = p.at === p.home;
    if (p.work) {
      const sh = L.shift(p); if (!sh) return;
      const onShift = hrIn(h, sh[0], sh[1]);
      if (atHome) {
        if (hrIn(h, sh[0] - p.lead, sh[1] - 1) && p.workDay !== day) { p.workDay = day; go(p, p.work, 'work'); return; }
      } else if (p.at === p.work) {
        if (!onShift && !hrIn(h, sh[0] - p.lead - .2, sh[0])) {
          if (hash(p.id, day, seed + 11) < .22) { const s = errandSpot(p, h); if (s) { p.back = p.home; go(p, s.id, 'shop'); return; } }
          go(p, p.home, 'home'); return;
        }
        if (h > 11.4 && h < 13.2 && p.lunchDay !== day && sh[1] - sh[0] <= 10 && hash(p.id, day, seed + 13) < .4) {
          p.lunchDay = day; const f = food(p, h); if (f) { p.back = p.work; go(p, f.id, 'lunch'); return; }
        }
      } else if (t > p.until) { go(p, p.back && (p.back !== p.work || onShift) ? p.back : p.home, p.back === p.work && onShift ? 'work' : 'home'); p.back = 0; return; }
      return;
    }
    // no job (children, retired, looking for work): school on weekdays, church on Sunday morning, errands in the day, a walk in the evening
    if (atHome && p.kid && p.age >= 5 && schoolDay(day) && h > 7.1 && h < 8.1 && p.schoolDay !== day) {
      p.schoolDay = day; const sc = nearestCivic(p, 'school'); if (sc) { go(p, sc.id, 'school'); return; }
    }
    if (atHome && !p.kid && day % 7 === 6 && h > 9.6 && h < 10.4 && p.churchDay !== day) {
      p.churchDay = day; if (hash(p.id, day, seed + 31) < .35) { const ch = nearestCivic(p, 'church'); if (ch) { p.back = p.home; go(p, ch.id, 'church'); return; } }
    }
    if (atHome) {
      if (h > 8.5 && h < 19.5 && !p.kid && hash(p.id, Math.floor(t / 6), seed + 17) < .012) { const s = errandSpot(p, h); if (s) { p.back = p.home; go(p, s.id, 'shop'); return; } }
      if (h > 16 && h < 20.5 && hash(p.id, Math.floor(t / 6), seed + 19) < (p.kid ? .01 : .006)) stroll(p);
    } else if (t > p.until) go(p, p.home, 'home');
  }
  function nearestCivic(p, t) { const hm = L.bmap.get(p.home); if (!hm) return null; let best = null, bd = 2500; for (const b of city.buildings) if (b.biz && b.biz.t === t) { const d = Math.hypot(b.x - hm.x, b.z - hm.z); if (d < bd) { bd = d; best = b; } } return best; }
  // an evening walk round the block
  function stroll(p) {
    if (net.rain > .2) return;   // (not in the rain)
    const A = D(L.bmap.get(p.home)); if (!A) return;
    const hm = L.bmap.get(p.home); let pk = null, pd = 520;
    for (const b of city.buildings) if (b.biz && b.biz.t === 'park') { const d = Math.hypot(b.x - hm.x, b.z - hm.z); if (d < pd) { pd = d; pk = b; } }
    const P = pk && hash(p.id, Math.floor(now()), seed + 47) < .65 && D(pk);   // (a park not far off: most walks go there and back)
    if (P) { const o = 1.75 + hash(p.id, 5, seed) * .95, out = walkRoute(A, P, o), back = walkRoute(P, A, o); if (out && back) { startWalk(p, out.concat(back.slice(1)), p.home, 'walk'); return; } }
    const E = [...net.edges.values()].filter(e => !e.ring && !e.lv && e.len > 30 && Math.hypot(e.cx - A.walk[0], e.cz - A.walk[1]) < 260); if (!E.length) return;
    const e = E[Math.floor(hash(p.id, Math.floor(now()), seed) * E.length)], s = e.len * (.2 + hash(p.id, 2, Math.floor(now())) * .6);
    const mid = { e, s, side: hash(p.id, 3, Math.floor(now())) < .5 ? 1 : -1 }; mid.walk = swPt(e, s, mid.side, 2.2); mid.door = mid.walk; mid.path = [mid.walk];
    const o = 1.75 + hash(p.id, 5, seed) * .95, out = walkRoute(A, mid, o), back = walkRoute(mid, A, o);
    if (out && back) startWalk(p, out.concat(back.slice(1)), p.home, 'walk');
  }
  function openNear(p, h, filter, maxD) {
    const home = L.bmap.get(p.at); if (!home) return null;
    let best = null, bd = 1e18;
    for (const b of city.buildings) {
      if (!b.biz || !filter(BIZ[b.biz.t]) || b.id === p.at) continue;
      const B = BIZ[b.biz.t]; if (!hrIn(h, B.hours[0], B.hours[1] - .5)) continue;
      const d = Math.hypot(b.x - home.x, b.z - home.z) * (.6 + hash(p.id, b.id, seed + L.dayNum()) * .9); if (d < bd && d < maxD) { bd = d; best = b; }
    }
    return best;
  }
  const errandSpot = (p, h) => openNear(p, h, B => B.spend > 0 && !B.svc, 2500);
  const food = (p, h) => openNear(p, h, B => B.food, 420);

  // businesses earn while their staff are in
  function earn(dt) {
    const h = L.hour(), dh = dt / DAY * 24;
    for (const b of city.buildings) {
      if (!b.biz) continue; const B = BIZ[b.biz.t];
      let here = 0; for (const id of b.biz.staff) { const p = L.people.get(id); if (p && p.state === 'in' && p.at === b.id) here++; }
      b.biz.here = here;
      if (!B.rate || !hrIn(h, B.hours[0], B.hours[1]) || !b.jobs) continue;
      addCash(b, B.rate * lvlMul(b.biz.lvl) * (here / b.jobs) * dh);
    }
  }
  L.step = function (dt) {
    // every person gets a look every couple of seconds
    const ids = L.ids || (L.ids = [...L.people.keys()]);
    if (L.idsVer !== L.ver) { L.ids = [...L.people.keys()]; L.idsVer = L.ver; }
    const n = L.ids.length, k = Math.max(1, Math.ceil(n * dt / 2));
    for (let i = 0; i < k && n; i++) { const p = L.people.get(L.ids[L.sliceI++ % n]); if (p) decide(p); }
    // walkers move on (and the drivers see who is out in the road)
    const peds = net.peds = [];
    moverPose = []; for (const m of L.park.movers) if (!(m.wait > 0)) moverPose.push([m, L.park.pose(m)]);
    for (let i = L.walkers.length - 1; i >= 0; i--) {
      const w = L.walkers[i], x = w.xs && w.xs[w.xi];
      if (x && w.s > x.s1) { w.xi++; w.held = 0; }
      else if (x && !x.go && w.s + w.v * dt >= x.s0 - .8) {   // at the curb: look both ways, wait for a gap (not for ever)
        w.held = (w.held || 0) + dt;
        const sn = x.sig && net.nodes.get(x.sig.nid), sl = sn && sn.sig && !sn.flash && sn.ins && sn.ins.find(l => l.edge.id === x.sig.eid);
        if (sl) {   // lights here: press the button, cross on the walking figure (only if it has only just come on: not into the countdown)
          if (sn.sig.call == null) { sn.sig.call = net.time; sn.sig.callPh = sl.sg; }
          if (x.s0 < 1 || net.pedPhase(sn, sl.sg).st === 'walk' || w.held > 150) x.go = true;
        } else if (x.s0 < 1 || w.held > (x.s1 - x.s0 > 9 ? 30 : 15) || roadClear(x.pts)) x.go = true;   // (already out in the road: getting out of a car)
        else { w.s = Math.max(w.s, x.s0 - .8); w.ph = Math.round(w.ph / Math.PI) * Math.PI; continue; }
      }
      if (!w.ghost && lotCarAhead(w, dt)) { w.ph = Math.round(w.ph / Math.PI) * Math.PI; continue; }   // a car moving in the lot: let it by
      w.s += w.v * dt; w.ph += dt * w.v * 4.4;
      if (x && x.go && w.s >= x.s0 && w.s <= x.s1) { const q = walkAt(w, w.s); peds.push({ x: q[0], z: q[1] }); }
      if (w.s >= w.len) { L.walkers.splice(i, 1); if (!w.ghost) { const p = L.person(w.pid); if (p && p.walk === w) arrive(p, L.bmap.has(w.to) ? w.to : p.home, w.why); } }
    }
    guests(dt); fans();
    L.park.peds = L.walkers.map(w => { const q = walkAt(w, Math.min(w.s, w.len)); return [q[0], q[1], w.pid]; });   // (cars in the lots stop for them)
    L.park.step(dt);
    L.hireT += dt; if (L.hireT > 3) { L.hireT = 0; hire(); }
    L.earnT += dt; if (L.earnT >= 1) { earn(L.earnT); L.earnT = 0; }
    L.mood.step(dt);
    // midnight: the day's books (the first midnight of a new game or after a load too: only a jump of days, like a
    // challenge setting its clock, skips them)
    const d = L.dayNum(); if (d !== L.dayN) { const was = L.dayN; L.dayN = d; if (was >= 0 && (L.started || d === was + 1)) L.events.push({ k: 'day', day: was + 1, sum: settle() }); L.started = true; }
  };
  function settle() {
    let tax = 0, upkeep = 0;
    for (const b of city.buildings) { if (b.res) tax += L.residents(b) * (b.kind === 'house' ? 9 : 7); if (b.biz && BIZ[b.biz.t].upkeep) upkeep += BIZ[b.biz.t].upkeep * (1 + (b.biz.lvl - 1) * .35); }
    tax = Math.round(tax); upkeep = Math.round(upkeep);
    L.coins += tax - upkeep; L.day.tax += tax; L.day.upkeep += upkeep;
    const sum = { ...L.day, people: L.people.size, mood: L.mood.settle(), net: Math.round(L.day.biz + L.day.tax + L.day.fines + (L.day.bonus || 0) - L.day.upkeep - L.day.spent) };
    L.day = newDay();
    return sum;
  }
  // where someone is and what they're doing, in words
  L.doing = function (p) {
    if (p.guest && p.mover) return 'Moving away';
    if (p.guest) return p.state === 'drive' ? (p.why === 'through' ? 'Passing through town' : p.why === 'leave' ? 'Leaving town' : 'Driving to ' + ((p.dest && p.dest.biz && p.dest.biz.name) || 'town')) : p.state === 'walk' ? 'Walking in to ' + ((L.bmap.get(p.walk && p.walk.to) || {}).biz || {}).name : 'Shopping at ' + ((L.bmap.get(p.at) || {}).biz || {}).name;
    const nm = id => { const b = L.bmap.get(id); return b ? (b.biz ? b.biz.name : id === p.home ? 'home' : 'a friend\'s place') : 'somewhere'; };
    if (p.state === 'drive') return p.why === 'work' ? 'Driving to work' : p.why === 'home' ? 'Driving home' : p.why === 'lunch' ? 'Driving to lunch' : 'Driving to ' + nm(p.dest);
    if (p.state === 'walk') return p.why === 'walk' ? 'Out for a walk' : p.why === 'work' ? 'Walking to work' : p.why === 'home' ? 'Walking home' : p.why === 'lunch' ? 'Walking to lunch at ' + nm(p.walk && p.walk.to) : 'Walking to ' + nm(p.walk && p.walk.to);
    if (p.state === 'park') return 'Parking at ' + ((L.bmap.get(p.dest) || {}).biz || { name: 'the lot' }).name;
    if (p.state === 'wait') return p.blocked ? 'Can\'t get there: no road' : 'Heading out';
    if (p.blocked) return 'Stuck: no road to get there';
    if (p.at === p.home) return 'At home';
    if (p.at === p.work) return p.late ? 'At work (late in)' : 'At work';
    const b = L.bmap.get(p.at); return b && b.biz ? (p.why === 'lunch' ? 'Lunch at ' : 'Shopping at ') + b.biz.name : 'Visiting';
  };
  // ---------- streets and addresses ----------
  L.streetName = function (e) {
    if (!e) return '';
    const planned = city.nameOf && city.nameOf(e); if (planned) return planned;   // (a new town: the street plan's names)
    const A = e.pts[0], B = e.pts[e.pts.length - 1], g0 = -BLOCK * 1.5;
    if (Math.abs(A[1] - B[1]) < 1 && Math.abs(e.cz - A[1]) < 1) { const k = Math.round((A[1] - g0) / BLOCK); if (Math.abs((A[1] - g0) / BLOCK - k) < .02) return EW[((k + 2) % EW.length + EW.length) % EW.length]; }
    if (Math.abs(A[0] - B[0]) < 1 && Math.abs(e.cx - A[0]) < 1) { const k = Math.round((A[0] - g0) / BLOCK); if (Math.abs((A[0] - g0) / BLOCK - k) < .02) return NS[((k - 1) % NS.length + NS.length) % NS.length]; }
    return BENT[Math.floor(hash(Math.round(e.cx), Math.round(e.cz), 5) * BENT.length)];
  };
  L.address = function (b) {
    const d = L.door(b); if (!d) return '';
    const q = along(d.e.pts, d.e.cum, d.s), n = Math.round((Math.abs(q[0]) + Math.abs(q[1])) / 5) * 2 + 100 + (d.side > 0 ? 1 : 0);
    return n + ' ' + L.streetName(d.e);
  };
  // ---------- spending ----------
  // a challenge with a fixed budget (L.budget): spending comes out of it, and what the town earns doesn't top it up
  L.budget = null;
  L.can = c => (L.budget ?? L.coins) >= c;
  L.spend = c => { if (L.budget != null) { if (L.budget < c) return false; L.budget -= c; L.day.spent += c; return true; } if (L.coins < c) return false; L.coins -= c; L.day.spent += c; return true; };
  L.fine = (k, amt = FINE[k]) => { L.coins += amt; L.day.fines += amt; };
  L.upgrade = function (b) {
    if (!b || !b.biz || b.biz.lvl >= MAX_LVL) return false;
    const c = upCost(b.biz.t, b.biz.lvl); if (!L.spend(c)) return false;
    b.biz.lvl++; const B = BIZ[b.biz.t]; b.jobs = B.jobs[b.biz.lvl - 1];
    if (B.grow) b.h = +(b.h + B.grow).toFixed(1);
    if (b.biz.lvl >= 3 && b.biz.cash) { L.collect(b); }
    city.ver++; L.ver++; return true;
  };
  L.feedPush = (k, txt, at) => { L.feed.unshift({ k, txt, at, t: now() }); if (L.feed.length > 30) L.feed.length = 30; };

  // ---------- goals: one at a time, a reward for each ----------
  const has = t => city.buildings.some(b => b.biz && b.biz.t === t);
  L.GOALS = [
    { txt: 'Collect from a business', test: () => L.stat.collected >= 1, pay: 150 },
    { txt: 'Upgrade a business', test: () => city.buildings.some(b => b.biz && b.biz.lvl >= 2), pay: 300 },
    { txt: 'Build a road', test: () => L.stat.roads >= 1, pay: 200 },
    { txt: 'Open a new business', test: () => L.stat.built >= 1, pay: 400 },
    { txt: 'Reach 40 people', test: () => L.people.size >= 40, pay: 500 },
    { txt: 'Build a police station', test: () => has('police'), pay: 900 },
    { txt: 'Put up traffic lights', test: () => [...net.nodes.values()].some(n => n.sig), pay: 300 },
    { txt: 'Get a business to level 3', test: () => city.buildings.some(b => b.biz && b.biz.lvl >= 3), pay: 700 },
    { txt: 'Reach 90 people', test: () => L.people.size >= 90, pay: 1000 },
    { txt: 'Build a fire station', test: () => has('fire'), pay: 1200 },
    { txt: 'Buy more land', test: () => L.bought >= 1, pay: 1500 },
    { txt: 'Build a hospital', test: () => has('hospital'), pay: 1800 },
    { txt: 'Reach 200 people', test: () => L.people.size >= 200, pay: 2500 },
    { txt: 'Open a supermarket', test: () => has('market'), pay: 3000 },
  ];
  L.stat = { collected: 0, roads: 0, built: 0 };
  L.goal = () => L.goalI < L.GOALS.length ? L.GOALS[L.goalI] : { txt: 'Reach ' + (Math.ceil((L.people.size + 1) / 250) * 250) + ' people', test: () => false, pay: 0, open: true };
  L.checkGoal = function () { const g = L.goal(); if (!g.open && g.test()) { L.coins += g.pay; L.goalI++; L.events.push({ k: 'goal', txt: g.txt, pay: g.pay }); return g; } return null; };

  // ---------- saving ----------
  L.hireNow = () => hire();
  L.serialize = () => ({ coins: Math.round(L.coins), budget: L.budget, goalI: L.goalI, bought: L.bought, stat: L.stat, day: L.day, dayN: L.dayN, rung: L.rung, jamH: L.jamH, pop0: L.pop0,
    vac: [...L.vac], gen: [...L.gen], mood: L.mood.serialize(),
    jobs: city.buildings.filter(b => b.biz).map(b => [b.id, b.biz.staff]) });
  L.load = function (d) {
    L.coins = d.coins; L.budget = d.budget ?? null; L.goalI = d.goalI || 0; L.bought = d.bought || 0; L.stat = Object.assign(L.stat, d.stat || {}); if (d.day) L.day = Object.assign(newDay(), d.day);
    for (const [bid, staff] of d.jobs || []) { const b = city.buildings.find(o => o.id === bid); if (b && b.biz) b.biz.staff = staff; }
    L.vac = new Map((d.vac || []).map(v => Array.isArray(v) ? v : [v, 0])); L.gen = new Map(d.gen || []); L.mood.load(d.mood);   // (before sync: nobody is made for an empty home)
    L.sync();
    for (const b of city.buildings) if (b.biz) for (const id of b.biz.staff) { const p = L.people.get(id); if (p) p.work = b.id; }
    L.placeAll();
    L.jamH = Array.isArray(d.jamH) ? d.jamH.slice(0, 24) : []; L.jamHr = -1; L.pop0 = d.pop0 || 36;
    L.rung = d.rung != null ? Math.max(0, Math.min(LADDER.length, d.rung | 0)) : oldRung();
  };
  // after loading: everyone where their day says they'd be
  L.placeAll = function () {
    const h = L.hour();
    L.park.parked.clear(); L.park.movers.length = 0;
    for (const p of L.people.values()) {
      const sh = p.work && L.shift(p); p.state = 'in'; p.walk = p.car = null; p.parked = null; p.at = sh && hrIn(h, sh[0], sh[1] - .3) ? p.work : p.home; if (p.at === p.work) p.workDay = L.dayNum();
      if (p.at === p.home && !p.kid) homeCar(p);
      if (p.at === p.work && !p.kid) { const w = L.bmap.get(p.work), hm = L.bmap.get(p.home); if (w && hm && Math.hypot(w.x - hm.x, w.z - hm.z) > 90) { const k = L.park.parkNow(w, p.id, p.carK, p.carC); if (k) p.parked = { k, bid: w.id }; } }
    }
    L.walkers.length = 0;
  };
  // open a business (or a service) at a spot on a street
  L.place = function (t, e, sAt, sg) {
    const B = BIZ[t]; const b = city.build(e, sAt, sg, B.kind, B.fw, B.fd, B.h, { biz: L.newBiz(t) });
    if (b) { if (t === 'church') b.roof = 1; L.sync(); b.biz.name = bizName(b); }   // (a church gets a pitched roof)
    return b;
  };
  // a new game: the crossroads village, its first shops (on Main Street) and its first families
  L.startTown = function () {
    city.coreR = 0;   // a village: no town centre yet
    const shop = t => (e, s, sg) => L.place(t, e, s, sg);
    city.startTown([[shop('diner'), 1, 1, .28], [shop('gas'), 0, -1, .55], [shop('salon'), 1, 1, .78], [shop('hardware'), 2, -1, .45], [shop('auto'), 1, -1, .55]]);
    L.sync(); hire(); L.placeAll(); L.coins = 1500; L.pop0 = L.people.size;
  };
  L.newBiz = (t, R = Math.random) => ({ t, name: '', lvl: 1, cash: 0, staff: [], here: 0, auto: 0, r: R() });
  return L;
}
