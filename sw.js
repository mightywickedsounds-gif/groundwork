// Gridlock's offline copy (service worker). game.js registers it as sw.js?v=N, with N = the ?v of the game.js that loaded.
// Each N gets its own cache, "gridlock-vN", filled at install with every file the game needs, under the exact addresses the
// game asks for (the game's modules and models with ?v=N, as index.html's import map and game.js fetch them). A new N
// (a new version on the site) installs a fresh cache and the old ones are deleted, so ?v cache-busting keeps working.
// The page itself (index.html) is asked from the network first, so a new version is seen as soon as there's a connection;
// offline, or after 4 s with no answer, the cached copy is used. Everything else comes from the cache first.
// Add any new file the game loads to the lists below (tests/offline.cjs checks they match the files in the repo).

const V = new URL(self.location.href).searchParams.get('v') || '0';
const CACHE = 'gridlock-v' + V;

// the game's own modules: fetched as <name>?v=N (game.js too, from the script tag)
const MODS = ['game.js', 'net.js', 'city.js', 'draw.js', 'sky.js', 'life.js', 'police.js', 'scenery.js', 'parking.js', 'layout.js', 'sound.js', 'rail.js', 'country.js', 'events.js', 'challenges.js', 'mood.js', 'weather.js'];
// the Blender models: game.js fetches them with its own ?v=N
const MODELS = ['vehicles', 'people', 'props', 'trees'].map(m => 'assets/models/' + m + '.glb');
// everything else, fetched without a query
const FILES = [
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-180.png',
  'lib/three/three.module.min.js',
  'lib/three/addons/csm/CSM.js', 'lib/three/addons/csm/CSMFrustum.js', 'lib/three/addons/csm/CSMShader.js',
  'lib/three/addons/math/SimplexNoise.js',
  'lib/three/addons/postprocessing/GTAOPass.js', 'lib/three/addons/postprocessing/OutputPass.js', 'lib/three/addons/postprocessing/Pass.js',
  'lib/three/addons/postprocessing/ShaderPass.js', 'lib/three/addons/postprocessing/UnrealBloomPass.js',
  'lib/three/addons/shaders/CopyShader.js', 'lib/three/addons/shaders/GTAOShader.js', 'lib/three/addons/shaders/LuminosityHighPassShader.js',
  'lib/three/addons/shaders/OutputShader.js', 'lib/three/addons/shaders/PoissonDenoiseShader.js',
  'lib/three/addons/utils/BufferGeometryUtils.js',
  'assets/fonts/overpass-400.woff2', 'assets/fonts/overpass-800.woff2', 'assets/fonts/overpass-900.woff2',
  'assets/grass.jpg',
  'assets/tex/asphalt.jpg', 'assets/tex/brick.jpg', 'assets/tex/gravel.jpg', 'assets/tex/lawn.jpg', 'assets/tex/shingle.jpg', 'assets/tex/stone.jpg', 'assets/tex/stucco.jpg',
  ...['asphalt', 'walk', 'concrete', 'brick', 'stone', 'shingle'].map(t => 'assets/tex/' + t + '_d.jpg'),   // (surface detail: tools/textures/make_maps.py)
];
const PAGE = new URL('index.html', self.registration.scope).href;
const LIST = [...MODS, ...MODELS].map(f => f + '?v=' + V).concat(FILES);
self.GRIDLOCK = { V, CACHE, MODS, MODELS, FILES };   // (read by tests/offline.cjs)

// 'no-cache' = ask the server whether the browser's own copy is still current (cheap when it is), never take it blindly
const fresh = u => fetch(new Request(u, { cache: 'no-cache' })).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r; });

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  // the page must belong to this version: if the site moved on while this was starting, give up (the newer page installs its own)
  const page = await fresh(PAGE), text = await page.clone().text();
  if (!text.includes('game.js?v=' + V + '"')) throw new Error('index.html is not version ' + V);
  await c.put(PAGE, page);
  await c.addAll(LIST.map(u => new Request(u, { cache: 'no-cache' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('gridlock-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

async function page(req) {
  try {
    const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000))]);
    if (res.ok) return res;
    throw new Error(res.status);
  } catch (err) {
    const hit = await caches.match(PAGE, { cacheName: CACHE }) || await caches.match(PAGE);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return;
  if (req.mode === 'navigate') { e.respondWith(page(req)); return; }
  e.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    // keep a copy of anything else of this version the game loads (never an older version's file, which an old tab may still ask for)
    const v = u.searchParams.get('v');
    if (res.ok && res.type === 'basic' && (v === null || v === V) && !u.pathname.endsWith('/sw.js')) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })());
});
