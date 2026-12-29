/* Trainingsrondje · js/kaart.js
   De achtergrondkaart onder de routes: OpenFreeMap (vectorkaart, zonder sleutel), met CARTO en OpenStreetMap als keuze en als reserve.
   Licentie: GPL-3.0-or-later. */

const ML = 'https://cdn.jsdelivr.net/npm/';
const ML_FILES = [
  [ML + 'maplibre-gl@5.24.2/dist/maplibre-gl.js', 'sha384-X6kbdejl82fAIaiA17OIV7LfhWyT6rQvwuUjE6h1+vcrMM+DMjVkzy6lgHDrNksF'],
  [ML + '@maplibre/maplibre-gl-leaflet@0.1.4/leaflet-maplibre-gl.js', 'sha384-tXYNKOHx4T02jMP7YYCtBxPIv1B5gaA5mcVPBzqMp6d7VzWzxJgI2aWF/nJLrQdS']
];
const loadScript = ([url, hash]) => new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = url; s.integrity = hash; s.crossOrigin = 'anonymous'; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('kaartprogramma')); };
  document.head.appendChild(s);
});
let mlReady = null;                                    // pas ophalen als de kaart nodig is: de rest van de app hoeft er niet op te wachten
const loadMapLibre = () => mlReady || (mlReady = loadScript(ML_FILES[0]).then(() => loadScript(ML_FILES[1])).catch((e) => { mlReady = null; throw e; }));
const hasWebGL = () => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } };

// De kaartstijl rustiger maken, zodat de routes eruit springen, en fietspaden en onverharde paden juist laten opvallen.
function tuneStyle(style, dark) {
  const s = Object.assign({}, style), hide = /^(natural_earth|building-3d|poi_)/;
  s.layers = style.layers.filter((l) => !hide.test(l.id)).map((l) => {
    // fiord is overdag mooi, maar 's avonds te licht en te blauw onder een blauwe route
    if (dark && l.id === 'background') return Object.assign({}, l, { paint: { 'background-color': '#2d3750' } });
    if (dark && l.id === 'water') return Object.assign({}, l, { paint: Object.assign({}, l.paint, { 'fill-color': '#1a2236' }) });
    if (dark || l.type !== 'line' || !/^(road|bridge|tunnel)_/.test(l.id)) return l;
    const big = /motorway/.test(l.id), mid = /(trunk_primary|secondary_tertiary|link)/.test(l.id);
    if (!big && !mid) return l;
    const color = /casing/.test(l.id) ? '#d5c8b4' : big ? '#f4dcb8' : '#fff6d8';
    return Object.assign({}, l, { paint: Object.assign({}, l.paint, { 'line-color': color }) });
  });
  const base = { type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', layout: { 'line-join': 'round', 'line-cap': 'butt' } };
  const width = ['interpolate', ['exponential', 1.2], ['zoom'], 12, 0.8, 14, 1.6, 20, 9];
  const extra = [
    Object.assign({ id: 'tr-onverhard', minzoom: 13, filter: ['all', ['in', ['get', 'class'], ['literal', ['path', 'track']]], ['==', ['get', 'surface'], 'unpaved']],
      paint: { 'line-color': dark ? '#c9a36a' : '#a9824c', 'line-opacity': 0.75, 'line-width': width, 'line-dasharray': [3, 1.5] } }, base),
    Object.assign({ id: 'tr-fietspad', minzoom: 12, filter: ['==', ['get', 'subclass'], 'cycleway'],
      paint: { 'line-color': dark ? '#7fc7b4' : '#3e8e7e', 'line-opacity': 0.6, 'line-width': width } }, base)
  ];
  const at = s.layers.findIndex((l) => l.type === 'symbol' && /name|label|place/.test(l.id));
  s.layers.splice(at < 0 ? s.layers.length : at, 0, ...extra);
  return s;
}
const styleMem = {};
const ofmStyle = (dark) => { const n = dark ? 'fiord' : 'liberty'; return styleMem[n] || (styleMem[n] = fetch('https://tiles.openfreemap.org/styles/' + n).then((r) => { if (!r.ok) throw new Error('kaartstijl'); return r.json(); }).then((j) => tuneStyle(j, dark)).catch((e) => { delete styleMem[n]; throw e; })); };

function baseMap(map) {
  const dark = window.matchMedia('(prefers-color-scheme: dark)');   // licht of donker, net als je telefoon
  const cartoKey = () => Store.get('cartoKey', '') || BUILTIN_CARTO_KEY;
  const ATTR_OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', ATTR_ROUTE = ' · routes: <a href="https://brouter.de">BRouter</a>, <a href="https://openrouteservice.org">openrouteservice</a> (HeiGIT), <a href="https://www.graphhopper.com">GraphHopper</a> · gravel: <a href="https://www.pdok.nl">Kadaster</a> · hoogte: <a href="https://mapterhorn.com/attribution">Mapterhorn</a>';
  const failed = new Set();                            // wat het deze keer niet deed: OpenFreeMap → CARTO → OpenStreetMap
  let tiles = null, turn = 0;
  const drop = () => { if (!tiles) return; try { map.removeLayer(tiles); } catch { delete map._layers[L.stamp(tiles)]; if (tiles._container) tiles._container.remove(); } tiles = null; };
  const fail = (which, mine) => { if (mine !== turn) return; failed.add(which); setTiles(); };

  async function addOfm(mine) {
    try {
      if (!hasWebGL()) throw new Error('geen WebGL');
      const isDark = dark.matches, [style] = await Promise.all([ofmStyle(isDark), loadMapLibre()]);
      if (mine !== turn) return;
      tiles = L.maplibreGL({ style, attributionControl: { customAttribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> · ' + ATTR_OSM + ATTR_ROUTE } });
      tiles.addTo(map);
      const gl = tiles.getMaplibreMap(); let seen = false, errs = 0;
      gl.on('data', (e) => { if (e.tile && e.dataType === 'source') seen = true; });
      gl.on('error', () => { if (++errs >= 6 && !seen) fail('ofm', mine); });
      // Na 15 seconden nog geen enkel stukje kaart? Dan de volgende bron. In een verborgen tabblad staat het laden stil, dus dan wachten.
      const check = () => { if (mine !== turn || seen) return; if (document.hidden) setTimeout(check, 5000); else fail('ofm', mine); };
      setTimeout(check, 15000);
    } catch { fail('ofm', mine); }
  }
  function setTiles() {
    const mine = ++turn, want = src().map; drop();
    if (want === 'ofm' && !failed.has('ofm')) { addOfm(mine); return; }
    const k = want === 'osm' || failed.has('carto') ? '' : cartoKey();
    tiles = k
      ? L.tileLayer('https://basemaps.cartocdn.com/' + (dark.matches ? 'rastertiles/dark_all' : 'rastertiles/voyager') + '/{z}/{x}/{y}{r}.png?key=' + encodeURIComponent(k), { maxZoom: 20, className: dark.matches ? 'carto-dark' : '', attribution: ATTR_OSM + ' · © <a href="https://carto.com/attributions">CARTO</a>' + ATTR_ROUTE })
      : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'osm-soft', attribution: ATTR_OSM + ATTR_ROUTE });
    tiles.addTo(map);
    if (k) { let errs = 0; tiles.on('tileerror', () => { if (++errs === 6) fail('carto', mine); }); }
  }
  setTiles();
  window.__setTiles = () => { failed.clear(); setTiles(); };   // andere keuze bij Instellingen: alles weer proberen
  if (dark.addEventListener) dark.addEventListener('change', setTiles);
}
