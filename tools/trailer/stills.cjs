// Test pictures for picking light and framing: node tools/trailer/stills.cjs <town.json> <outdir> <json list of {name, hour, cv, fov, wx, fog, warm, js}>
const fs = require('fs');
const { rig } = require('./rig.cjs');
const [TOWN, OUT, LIST] = process.argv.slice(2);
(async () => {
  const R = await rig({});
  const town = JSON.parse(fs.readFileSync(TOWN));
  const list = JSON.parse(fs.existsSync(LIST) ? fs.readFileSync(LIST) : LIST);
  await R.ev(d => { FT.tr.Q.maxCars = 650; FT.tr.loadTown(d); }, town);
  await R.manual(true);
  await R.ev(() => { FT.tr.enter(); FT.tr.shadows(); FT.setSpeed(1); });
  let lastHour = null;
  for (const s of list) {
    await R.ev(s => {
      FT.tr.wx = s.wx ? (() => s.wx) : null; FT.tr.fog = s.fog ? (() => s.fog) : null;
      if (s.hour != null) { FT.setHour(s.hour - (s.warm ?? .6)); FT.step((s.warm ?? .6) * 20); }
      FT.tr.CV = s.cv; FT.tr.fov = s.fov || 40;
      if (s.js) (0, eval)(s.js);
    }, s);
    for (let k = 0; k < (s.frames || 3); k++) await R.frame(33.3, k === (s.frames || 3) - 1 ? `${OUT}/${s.name}.jpg` : null);
    console.log(s.name, await R.ev(() => ({ cars: FT.net.cars.length, hour: +((FT.S.time / 480 * 24) % 24).toFixed(2) })));
  }
  if (R.errs.length) console.log(R.errs.slice(0, 5));
  await R.close();
})();
