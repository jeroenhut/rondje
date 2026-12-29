/* Trainingsrondje · js/ui.js
   Interface: kaart (Leaflet), formulier, resultaten, hoogteprofiel, GPX, delen, instellingen en opstarten.
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */

/* ---------- 8. UI ---------- */
const COLORS = ['#1C4F9C', '#F08700', '#1F8A35'];
const isAB = () => state.training.trip === 'ab';
const nm = (i) => (isAB() ? 'Route ' : 'Rondje ') + 'ABC'[i];
let map, startMarker, endMarker, layers = [], extras = [];

function initMap() {
  if (!window.L) { $('#map').innerHTML = '<div class="empty mute">Kaart kon niet laden. Controleer je internet.</div>'; return; }
  map = L.map('map', { zoomControl: true, zoomSnap: 0.25 }).setView([52.99, 6.56], 12);
  // Rustige CARTO-kaart (licht of donker, net als je telefoon) zodat routes en site eruit springen
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  // Met een (gratis) CARTO-sleutel: CARTO Voyager / Dark Matter. Zonder sleutel: OSM, met CSS rustiger (en donker) gemaakt.
  const cartoKey = () => Store.get('cartoKey', '') || BUILTIN_CARTO_KEY;
  const ATTR_OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', ATTR_ROUTE = ' · routes: <a href="https://brouter.de">BRouter</a>, <a href="https://openrouteservice.org">openrouteservice</a> (HeiGIT), <a href="https://www.graphhopper.com">GraphHopper</a> · gravel: <a href="https://www.pdok.nl">Kadaster</a> · hoogte: <a href="https://mapterhorn.com/attribution">Mapterhorn</a>';
  let tiles = null, cartoFailed = false;
  const setTiles = () => {
    if (tiles) map.removeLayer(tiles);
    const k = cartoFailed || src().map === 'osm' ? '' : cartoKey();
    tiles = k
      ? L.tileLayer('https://basemaps.cartocdn.com/' + (dark.matches ? 'rastertiles/dark_all' : 'rastertiles/voyager') + '/{z}/{x}/{y}{r}.png?key=' + encodeURIComponent(k), { maxZoom: 20, className: dark.matches ? 'carto-dark' : '', attribution: ATTR_OSM + ' · © <a href="https://carto.com/attributions">CARTO</a>' + ATTR_ROUTE })
      : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, className: 'osm-soft', attribution: ATTR_OSM + ATTR_ROUTE });
    tiles.addTo(map);
    // CARTO niet bereikbaar of sleutel geweigerd? Dan terug naar de rustige OSM-kaart.
    if (k) { let errs = 0; tiles.on('tileerror', () => { if (++errs === 6 && !cartoFailed) { cartoFailed = true; setTiles(); } }); }
  };
  setTiles();
  window.__setTiles = setTiles;
  if (dark.addEventListener) dark.addEventListener('change', setTiles);
  // Op de kaart tikken kiest alleen een startpunt als er nog geen rondjes staan, of na 'Kies op kaart'.
  // Zo raak je je rondjes niet kwijt door per ongeluk op de kaart te tikken.
  map.on('click', (e) => {
    if (state.routes.length && !state.pickArmed) { setStatus('Wil je ergens anders starten? Tik op "Kies op kaart" en daarna op de kaart.'); return; }
    const which = state.pickArmed === 'end' || (!state.pickArmed && isAB() && state.start && !state.end) ? 'end' : 'start';
    state.pickArmed = false; $('#map').classList.remove('picking');
    const p = { lat: e.latlng.lat, lng: e.latlng.lng };
    if (which === 'end') setEnd(p, 'Gekozen op de kaart'); else setStart(p, 'Gekozen op de kaart');
  });
  const last = Store.get('lastStart', null);
  if (last) setStart(last, 'Vorig startpunt', true);
  if (state.end) setEnd(state.end, 'Vorig eindpunt', true);
}

// Spelden: rondje = één groene speld met finishvlag; A naar B = groene startspeld A en een finishspeld B
const PIN = (fill, inner) => '<svg width="34" height="42" viewBox="0 0 34 42" aria-hidden="true"><path d="M17 41S3 26 3 16a14 14 0 0 1 28 0c0 10-14 25-14 25z" fill="' + fill + '" stroke="#fff" stroke-width="2.5"/>' + inner + '</svg>';
const FLAG = '<rect x="10" y="9" width="12" height="9" fill="#fff"/><path d="M10 9h3v3h-3zM16 9h3v3h-3zM13 12h3v3h-3zM19 12h3v3h-3zM10 15h3v3h-3zM16 15h3v3h-3z" fill="#15305F"/><path d="M10 9v14" stroke="#fff" stroke-width="2"/>';
const LETTER = (c) => '<text x="17" y="21" text-anchor="middle" font-family="Baloo 2, Inter, sans-serif" font-weight="800" font-size="15" fill="#fff">' + c + '</text>';
const pinIcon = (html) => L.divIcon({ className: '', iconSize: [34, 42], iconAnchor: [17, 40], html });
function updatePins() {
  if (!map) return;
  const ab = isAB();
  if (startMarker) { startMarker.setIcon(pinIcon(ab ? PIN('#1F8A35', LETTER('A')) : PIN('#1F8A35', FLAG))); startMarker.options.title = ab ? 'Start (A)' : 'Start en finish'; }
  if (ab && state.end) {
    if (endMarker) endMarker.setLatLng([state.end.lat, state.end.lng]);
    else endMarker = L.marker([state.end.lat, state.end.lng], { keyboard: false, title: 'Finish (B)', zIndexOffset: 900, icon: pinIcon(PIN('#15305F', FLAG)) });
    if (!map.hasLayer(endMarker)) endMarker.addTo(map);
  } else if (endMarker && map.hasLayer(endMarker)) map.removeLayer(endMarker);
}
function clearRoutes(msg) {
  state.search++; moreBar('');
  if (!state.routes.length) return;
  state.routes = [];
  if (map) { layers.concat(extras).forEach((l) => map.removeLayer(l)); layers = []; extras = []; }
  $('#results').innerHTML = '<div class="card empty mute">' + msg + '</div>';
}
function setEnd(p, label, quiet) {
  state.end = p;
  $('#endText').textContent = label + ' (' + p.lat.toFixed(4) + ', ' + p.lng.toFixed(4) + ')';
  Store.set('lastEnd', p);
  if (!quiet) clearRoutes('Nieuw eindpunt gekozen. Tik op <b>Zoek routes</b> voor routes van A naar B.');
  updatePins(); abHint(); if (!quiet) prefetch(700);
  if (!quiet && map && state.start) map.fitBounds(L.latLngBounds([[state.start.lat, state.start.lng], [p.lat, p.lng]]), { padding: [40, 40], maxZoom: 14 });
}
function abHint() {
  const el = $('#abHint'); if (!el) return;
  if (!state.start || !state.end) { el.textContent = ''; return; }
  const d = haversine([state.start.lng, state.start.lat], [state.end.lng, state.end.lat]) / 1000;
  const want = state.training.distanceKm;
  el.textContent = 'A en B liggen hemelsbreed ' + d.toFixed(1).replace('.', ',') + ' km uit elkaar. ' +
    (want > d * 1.6 ? 'Je wilt ' + String(want).replace('.', ',') + ' km, dus Trainingsrondje maakt er een omweg van.' : 'Wil je een omweg? Zet de afstand hoger dan de directe route.');
}

function setStart(p, label, quiet) {
  state.start = p;
  $('#locText').textContent = label + ' (' + p.lat.toFixed(4) + ', ' + p.lng.toFixed(4) + ')';
  Store.set('lastStart', p);
  prefetch(quiet ? 800 : 0);
  // Nieuw startpunt: oude rondjes kloppen niet meer, en een lopende zoekactie ook niet
  if (!quiet) { state.search++; moreBar(''); }
  if (!quiet && state.routes.length) {
    state.routes = [];
    if (map) { layers.concat(extras).forEach((l) => map.removeLayer(l)); layers = []; extras = []; }
    $('#results').innerHTML = '<div class="card empty mute">Nieuw startpunt gekozen. Tik op <b>Zoek rondjes</b> voor rondjes vanaf hier.</div>';
  }
  if (!map) return;
  if (startMarker) { startMarker.setLatLng([p.lat, p.lng]); updatePins(); abHint(); }
  // Start = finish: geblokte finishvlag in een groene speld, zoals het logo van Van Start tot Finish
  else startMarker = L.marker([p.lat, p.lng], { keyboard: false, title: 'Start en finish', zIndexOffset: 1000, icon: L.divIcon({ className: '', iconSize: [34, 42], iconAnchor: [17, 40],
    html: '<svg width="34" height="42" viewBox="0 0 34 42" aria-hidden="true"><path d="M17 41S3 26 3 16a14 14 0 0 1 28 0c0 10-14 25-14 25z" fill="#1F8A35" stroke="#fff" stroke-width="2.5"/>' +
      '<rect x="10" y="9" width="12" height="9" fill="#fff"/><path d="M10 9h3v3h-3zM16 9h3v3h-3zM13 12h3v3h-3zM19 12h3v3h-3zM10 15h3v3h-3zM16 15h3v3h-3z" fill="#15305F"/><path d="M10 9v14" stroke="#fff" stroke-width="2"/></svg>' }) }).addTo(map), updatePins(), abHint();
  if (!quiet || !layers.length) map.setView([p.lat, p.lng], Math.max(map.getZoom(), 13));
}

function locate() {
  if (!navigator.geolocation) { setStatus('Locatie wordt niet ondersteund. Tik op de kaart.'); return; }
  setStatus('Locatie ophalen…');
  navigator.geolocation.getCurrentPosition(
    (pos) => { setStart({ lat: pos.coords.latitude, lng: pos.coords.longitude }, 'Je locatie'); setStatus(''); },
    (err) => setStatus(err.code === 1 ? 'Geen toestemming voor locatie. Tik op de kaart om je startpunt te kiezen.' : 'Locatie niet gevonden. Tik op de kaart.'),
    { enableHighAccuracy: true, timeout: 12000 }
  );
}

function setStatus(t) { $('#status').textContent = t; }

const HILLS_TXT = { flat: 'vlak', any: 'hoogte maakt niet uit', hilly: 'heuvels' }, SURF_TXT = { paved: 'verhard', any: 'ondergrond maakt niet uit', unpaved: 'onverhard' };
// Ondergrond volgt bij fietsen uit de fiets: racefiets = verhard, gravel = liefst onverhard. Alleen bij hardlopen kies je zelf.
const effSurface = (t) => t.sport === 'road' ? 'paved' : t.sport === 'gravel' ? 'unpaved' : t.surface;
const CHAR_TXT = { auto: 'past bij training', fast: 'snel', scenic: 'mooi & groen', quiet: 'rustig' };
// 'auto': rustige trainingen mooi, de rest snel (weinig afslagen en kruisingen)
const charOf = (t) => t.character && t.character !== 'auto' ? t.character : (t.type === 'easy' ? 'scenic' : 'fast');
const CHAR_HINT = {
  fast: 'Zo min mogelijk afslagen en woonwijken; op de fiets liefst doorgaande wegen en fietspaden.',
  scenic: 'Zoveel mogelijk groen, paden en natuur, minder bebouwing.',
  quiet: 'Weg van drukke wegen en lawaai; fietspaden en rustige paden.'
};
function setRouteFold(open) {
  $('#routeFold').setAttribute('aria-expanded', String(open)); $('#routeBody').hidden = !open;
}
function renderPrefs() {
  const p = prefs();
  $('#advFold').setAttribute('aria-expanded', String(p.show)); $('#advBox').hidden = !p.show; $('#useSignals').checked = p.signals;
  document.querySelectorAll('[data-pref]').forEach((g) => g.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(p[g.dataset.pref])))));
  $('#startTime').value = p.startTime; $('#avoidRepeat').checked = p.avoidRepeat; $('#variety').checked = p.variety;
}
function renderForm() {
  const t = state.training;
  document.querySelectorAll('.seg[data-key]').forEach((g) => {
    const k = g.dataset.key;
    g.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === t[k])));
  });
  $('#distance').value = t.distanceKm;
  $('#routeSum').textContent = CHAR_TXT[t.character || 'auto'] + ' · ' + HILLS_TXT[t.hills] + ' · ' + SURF_TXT[effSurface(t)];
  $('#charHint').textContent = (t.character === 'auto' || !t.character ? 'Nu: ' + CHAR_TXT[charOf(t)] + '. ' : '') + CHAR_HINT[charOf(t)];
  $('#formSumTxt').textContent = SPORTS[t.sport].label + ' · ' + String(t.distanceKm).replace('.', ',') + ' km · ' + TYPES[t.type].toLowerCase() + (t.intervals && t.type === 'interval' ? ' ' + t.intervals.reps + '×' + t.intervals.value + ' ' + t.intervals.unit : '');
  const ab = t.trip === 'ab';
  $('#endBox').hidden = !ab; $('#lStartA').hidden = !ab;
  $('#goTxt').textContent = ab ? 'Zoek routes' : 'Zoek rondjes';
  abHint();
  $('#surfBox').hidden = t.sport !== 'run';
  $('#surfNote').hidden = t.sport === 'run';
  $('#surfNote').innerHTML = t.sport === 'road'
    ? '<svg class="li" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21L10 3M17 21L14 3M12 5v2M12 11v2M12 17v2"/></svg><b>Ondergrond: verhard.</b> Met de racefiets zoekt Trainingsrondje alleen asfalt en klinkers.'
    : '<svg class="li" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21c2-6 9-6 7-11S9 5 12 3" stroke-dasharray="2 3"/></svg><b>Ondergrond: liefst onverhard.</b> Trainingsrondje zoekt echte gravelstroken in de buurt en rijgt die aan elkaar. Zand en gras tellen een beetje mee, asfalt alleen om er te komen.';
  const showIv = t.type === 'interval';
  $('#ivBox').hidden = !showIv;
  if (showIv) {
    const iv = Object.assign({}, DEFAULT_IV[t.sport]);
    for (const [k, v] of Object.entries(t.intervals || {})) if (v != null) iv[k] = v;
    $('#ivReps').value = iv.reps; $('#ivVal').value = iv.value; $('#ivUnit').value = iv.unit; $('#ivRest').value = iv.rest;
    $('#ivWarm').value = iv.warm; $('#ivCool').value = iv.cool; $('#ivTarget').value = iv.target || ''; $('#ivRecovery').value = iv.recovery || '';
    const run = t.sport === 'run';
    $('#lTarget').innerHTML = run ? '<span class="lg">Doeltempo (min/km)</span><span class="sm">Doel /km</span>' : '<span class="lg">Doelvermogen (W)</span><span class="sm">Doel W</span>';
    $('#lRecovery').innerHTML = run ? '<span class="lg">Hersteltempo (min/km)</span><span class="sm">Herstel /km</span>' : '<span class="lg">Herstelvermogen (W)</span><span class="sm">Herstel W</span>';
    $('#ivTarget').placeholder = run ? 'bijv. 4:20' : 'bijv. 280';
    $('#ivRecovery').placeholder = run ? 'bijv. 6:30' : 'bijv. 140';
  }
  const box = $('#trainSummary');
  if (t.source !== 'formulier' || t.intervals) {
    const iv = t.intervals && !t.title ? ' · ' + t.intervals.reps + '× ' + t.intervals.value + ' ' + t.intervals.unit : '';
    box.innerHTML = '<b>Training' + (t.source === 'agenda' ? ' uit je agenda' : '') + ':</b> ' + esc(t.title || TYPES[t.type]) + esc(iv) +
      '<br><span class="mute">' + esc(SPORTS[t.sport].label) + ', ' + esc(t.distanceKm) + ' km, ' + esc(TYPES[t.type].toLowerCase()) + '</span>';
    box.hidden = false;
  } else box.hidden = true;
  Store.set('lastTraining', t);
}

function profileSvg(r, color, idx) {
  const W = 600, H = 90, p = r.profile, maxD = p[p.length - 1][0] || 1;
  const lo = r.eleMin, hi = Math.max(r.eleMax, lo + 30); // minimaal 30 m schaal, anders lijkt vlak land heuvelachtig
  const pts = p.map(([d, e]) => (d / maxD * W).toFixed(1) + ',' + (H - 8 - (e - lo) / (hi - lo) * (H - 20)).toFixed(1));
  return '<div class="pwrap"><svg class="prof" data-i="' + idx + '" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Hoogteprofiel van ' + Math.round(lo) + ' tot ' + Math.round(r.eleMax) + ' meter. Beweeg erover om de plek op de kaart te zien.">' +
    (r.surfSegs || []).filter((x) => x.k === 'u').map((x) => { const a = r.cum[x.i0] / maxD * W, b = r.cum[Math.min(x.i1, r.cum.length - 1)] / maxD * W; return '<rect x="' + a.toFixed(1) + '" y="0" width="' + Math.max(1, b - a).toFixed(1) + '" height="' + H + '" fill="#A16207" fill-opacity=".14"/>'; }).join('') +
    '<polygon points="0,' + H + ' ' + pts.join(' ') + ' ' + W + ',' + H + '" fill="' + color + '" fill-opacity=".15"/>' +
    '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="2" vector-effect="non-scaling-stroke"/>' +
    '<line class="pcur" x1="0" x2="0" y1="0" y2="' + H + '" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke" visibility="hidden"/></svg></div>' +
    '<div class="mute" style="font-size:12px;display:flex;justify-content:space-between;gap:8px"><span>' + Math.round(lo) + ' m</span><span class="pread"></span><span>hoogste punt ' + Math.round(r.eleMax) + ' m</span></div>';
}

// Ondergrond langs de route, op dezelfde schaal als het hoogteprofiel
function surfStrip(r, color) {
  const total = r.cum[r.cum.length - 1] || 1;
  const segs = (r.surfSegs || []).map((x) => { const a = r.cum[x.i0] / total * 100, b = r.cum[Math.min(x.i1, r.cum.length - 1)] / total * 100;
    return '<span style="left:' + a.toFixed(2) + '%;width:' + Math.max(0.3, b - a).toFixed(2) + '%;background:' + (x.k === 'p' ? color : x.k === 'u' ? (x.g ? '#A16207' : 'repeating-linear-gradient(90deg,#A16207 0 3px,#FCD34D 3px 6px)') : 'var(--line)') + '"></span>'; }).join('');
  return '<div class="sstrip" role="img" aria-label="Ondergrond langs de route: ' + Math.round(r.surface.paved * 100) + '% verhard van het bekende deel">' + segs + '</div>' +
    '<div class="mute skey"><span><i style="background:' + color + '"></i>verhard</span><span><i style="background:#A16207"></i>gravel' + (r.gravelM > 50 ? ' ' + fmtKm(r.gravelM) : '') + '</span><span><i style="background:repeating-linear-gradient(90deg,#A16207 0 3px,#FCD34D 3px 6px)"></i>zand, gras, bospad' + (r.softM > 50 ? ' ' + fmtKm(r.softM) : '') + '</span><span><i style="background:var(--line)"></i>onbekend</span></div>';
}
function weatherCard(t) {
  const ctx = state.ctx || {}, w = ctx.wind;
  if (!w) return '';
  const r = state.routes[state.selected];
  const adv = weatherAdvice(ctx, t, estDuration(t, r));
  const wp = prefs().windStart;
  const arrow = '<svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(' + (w.from + 180) + 'deg);flex:none"><path d="M12 3v18M12 3l-6 6M12 3l6 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let h = '<div class="wcard">';
  if (adv) {
    h += '<div class="whead"><div><b class="wbig">' + Math.round(adv.temp) + ' °C</b> <span class="mute">voelt als ' + Math.round(adv.feel) + ' °C' + (adv.sky ? ' · ' + esc(adv.sky) : '') + '</span>' +
      '<div class="mute" style="font-size:13px">Vertrek ' + adv.when + (prefs().startTime ? '' : ' (nu)') + ' · tijdens je training ' + Math.round(adv.tMin) + (Math.round(adv.tMax) !== Math.round(adv.tMin) ? '–' + Math.round(adv.tMax) : '') + ' °C, ' + adv.pMax + '% kans op neerslag</div></div></div>';
  }
  h += '<div class="wrow">' + arrow + '<div><b>Wind ' + Math.round(w.speed) + ' km/u uit het ' + compass(w.from) + '</b><br><span class="mute">vlagen ' + Math.round(w.gust) + ' km/u' +
    (w.speed >= 10 && wp !== 'any' ? ' · rondjes met eerst ' + (wp === 'tail' ? 'wind mee' : 'tegenwind') + ' krijgen voorrang' : '') + '</span></div></div>';
  if (adv) {
    h += adv.warnings.map((x) => '<div class="warn ' + x.lvl + '">' + esc(x.txt) + '</div>').join('');
    h += '<details class="clothes" open><summary><b>Wat trek je aan?</b> <span class="mute">(' + (t.sport === 'run' ? 'hardlopen' : 'fietsen') + ')</span></summary><ul>' + adv.clothes.map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul>' +
      '<p class="mute" style="font-size:12px;margin:4px 0 0">Gebaseerd op de gevoelstemperatuur' + (t.sport === 'run' ? '' : ', je eigen fietssnelheid') + ' en je voorkeur bij geavanceerde opties.</p></details>';
  }
  return h + '</div>';
}
function compass(deg) {
  return ['noorden', 'noordoosten', 'oosten', 'zuidoosten', 'zuiden', 'zuidwesten', 'westen', 'noordwesten'][Math.round(deg / 45) % 8];
}
function planHtml(p, open) {
  if (!p) return '';
  return '<details class="plan"' + (open ? ' open' : '') + '><summary><b>Trainingsplan:</b> ' + esc(p.title) + '</summary>' +
    '<p class="mute" style="margin:6px 0">' + esc(p.summary) + '</p>' +
    (p.steps.length ? '<ol class="steps">' + p.steps.map((x) => '<li><b>' + esc(x.label) + '</b><span>' + esc(x.detail) + '</span></li>').join('') + '</ol>' : '') +
    p.notes.map((n) => '<p class="note">' + esc(n) + '</p>').join('') + '</details>';
}
// Routebeschrijving in tekst (afslagen), ook bruikbaar met een schermlezer
function directionsHtml(r) {
  const keep = new Set([0, 1, 2, 3, 4, 5, 7, 12, 13]);
  const st = (r.steps || []).filter((x) => keep.has(x.type) && x.text);
  if (!st.length) return '';
  return '<details class="desc"><summary>Routebeschrijving (' + st.length + ' afslagen)</summary><ol>' +
    st.map((x) => '<li><span class="mute">km ' + ((r.cum[x.i] || 0) / 1000).toFixed(1).replace('.', ',') + '</span>' + esc(x.text) + '</li>').join('') + '</ol></details>';
}
// Geschatte tijd met wind, en hoe hard je gaat met de wind tegen of mee (bij gelijke inspanning)
function windLine(r, t) {
  const e = r.est; if (!e) return '';
  const run = t.sport === 'run', sp = (v) => run ? secToPace(3600 / v) + '/km' : Math.round(v) + ' km/u';
  const cost = Math.round(e.windCost / 60);
  let h = '<div class="windline"><span><svg class="li" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><b>± ' + fmtDur(e.time) + '</b>' +
    (Math.abs(cost) >= 1 ? ' <span class="mute">(wind ' + (cost > 0 ? '+' : '') + cost + ' min)</span>' : '') + '</span>';
  if (e.vHead) h += '<span class="mute">tegen de wind ±' + sp(e.vHead) + '</span>';
  if (e.vTail) h += '<span class="mute">wind mee ±' + sp(e.vTail) + '</span>';
  return h + '</div>';
}
function fmtDur(s) { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? h + 'u' + String(m).padStart(2, '0') : m + ' min'; }

function renderChips() {
  const el = $('#rchips');
  if (!state.routes.length) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = state.routes.map((r, i) => '<button type="button" data-chip="' + i + '" aria-pressed="' + (i === state.selected) + '" style="--rc:' + COLORS[i] + '">' +
    '<span class="dot"></span><b>' + 'ABC'[i] + '</b><span>' + (r.distance / 1000).toFixed(1).replace('.', ',') + ' km · ' + Math.round(r.ascent) + ' m' + (r.signals ? ' · ' + r.signals.length + '<svg class="li" style="margin:0 0 0 3px" viewBox="0 0 24 24" aria-label="stoplichten"><rect x="8" y="2" width="8" height="20" rx="3"/><circle cx="12" cy="7" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="17" r="1.5"/></svg>' : '') + '</span></button>').join('');
}
function renderResults(fitAll) {
  const t = state.training, el = $('#results');
  if (!state.routes.length) return;
  const windHtml = weatherCard(t);
  el.innerHTML = windHtml + state.routes.map((r, i) => {
    const a = r.advice, c = COLORS[i];
    const s = r.surface;
    return '<div class="rcard" style="--rc:' + c + '" aria-pressed="' + (i === state.selected) + '" data-i="' + i + '">' +
      '<div class="rhead"><span class="dot"></span><h3>' + nm(i) + '</h3>' +
      '<button class="ghost" data-sel="' + i + '" aria-label="Toon ' + nm(i) + ' op de kaart">Op kaart</button></div>' +
      '<div class="stats"><span><b>' + (r.distance / 1000).toFixed(1) + '</b> km</span><span><b>' + Math.round(r.ascent) + '</b> m klimmen</span>' +
      (t.sport === 'gravel' && s.unknown < 0.95 ? '<span><b>' + (r.gravelM / 1000).toFixed(1).replace('.', ',') + '</b> km gravel</span>' + (r.softM > 300 ? '<span><b>' + (r.softM / 1000).toFixed(1).replace('.', ',') + '</b> km zand/gras</span>' : '') :
       s.unknown >= 0.95 ? '<span class="mute">ondergrond onbekend</span>' : '<span><b>' + Math.round(s.paved * 100) + '%</b> verhard' + (s.unknown > 0.25 ? ' <span class="mute">(' + Math.round(s.unknown * 100) + '% onbekend)</span>' : '') + '</span>') +
      (r.signals ? '<span><b>' + r.signals.length + '</b> ' + (r.signals.length === 1 ? 'stoplicht' : 'stoplichten') + '</span>' : '') +
      '<span><b>' + r.turns + '</b> afslagen</span>' + '</div>' + windLine(r, t) +
      profileSvg(r, c, i) +
      surfStrip(r, c) +
      (a.pros.length ? '<ul class="pc">' + a.pros.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
      (a.cons.length ? '<ul class="pc mute">' + a.cons.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
      planHtml(r.plan, i === state.selected) +
      directionsHtml(r) +
      '<div class="ract"><button class="ghost" data-gpx="' + i + '"><svg class="bi" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></svg>GPX</button>' +
      '<button class="ghost" data-share="' + i + '"><svg class="bi" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.5l6.8-4M8.6 13.5l6.8 4"/></svg>' + (r.end ? 'Deel route' : 'Deel rondje') + '</button></div>' +
      '</div>';
  }).join('');
  renderChips();
  document.body.classList.add('has-results');
  drawRoutes(fitAll);
}

function drawRoutes(fitAll) {
  if (!map) return;
  layers.forEach((l) => map.removeLayer(l)); extras.forEach((l) => map.removeLayer(l)); layers = []; extras = [];
  state.routes.forEach((r, i) => {
    const sel = i === state.selected;
    const l = L.polyline(r.coords.map((c) => [c[1], c[0]]), { color: COLORS[i], weight: sel ? 6 : 3, opacity: sel ? 0.95 : 0.4 }).addTo(map);
    l.on('click', () => select(i));
    layers.push(l);
  });
  map.invalidateSize({ pan: false });
  const r = state.routes[state.selected], t = state.training;
  if (!r) return;
  layers[state.selected].bringToFront();
  // Geel: het stuk voor je intervallen of je klim
  const marks = r.plan && r.plan.marks.length ? r.plan.marks
    : (t.hills === 'hilly' && r.climb ? [{ from: r.climb.from, to: r.climb.to, label: 'Klim' }] : []);
  for (const hl of marks) {
    const part = pathBetween(r, hl.from, hl.to);
    if (part.length > 1) extras.push(L.polyline(part, { color: '#FACC15', weight: 12, opacity: 0.85 }).bindTooltip(hl.label).addTo(map));
  }
  layers[state.selected].bringToFront();
  // Goudgeel: gravel. Bruin gestippeld: zand, gras en bospad
  for (const x of (r.surfSegs || []).filter((y) => y.k === 'u')) {
    const part = r.coords.slice(x.i0, x.i1 + 1).map((c) => [c[1], c[0]]);
    if (part.length > 1) extras.push(L.polyline(part, x.g ? { color: '#FBBF24', weight: 4, opacity: 1, interactive: false } : { color: '#92400E', weight: 4, dashArray: '3 7', opacity: 1, interactive: false }).addTo(map));
  }
  // Rood: kruispunten met stoplichten
  for (const s of r.signals || []) extras.push(L.circleMarker([s.p[1], s.p[0]], { radius: 6, color: '#fff', weight: 2, fillColor: '#DC2626', fillOpacity: 1 }).bindTooltip('Stoplicht na ' + fmtKm(s.d)).addTo(map));
  // Pijlen: looprichting
  for (const f of [0.12, 0.37, 0.62, 0.87]) {
    const d = r.cum[r.cum.length - 1] * f; let k = r.cum.findIndex((x) => x >= d); if (k < 1) k = 1;
    const a = r.coords[k - 1], b = r.coords[Math.min(k + 2, r.coords.length - 1)], deg = bearing(a, b);
    extras.push(L.marker([r.coords[k][1], r.coords[k][0]], { interactive: false, icon: L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11],
      html: '<svg width="22" height="22" viewBox="0 0 24 24" style="transform:rotate(' + deg + 'deg)"><circle cx="12" cy="12" r="11" fill="' + COLORS[state.selected] + '" stroke="#fff" stroke-width="2"/><path d="M12 6l5 8H7z" fill="#fff"/></svg>' }) }).addTo(map));
  }
  if (fitAll) fitView(true);
}
// Telefoon: inzoomen op het gekozen rondje. Groot scherm: alle drie in beeld.
function fitView(all) {
  if (!map || !layers.length) return;
  map.stop();               // lopende zoomanimatie eerst afbreken, anders stapelen ze en zoomt de kaart stap voor stap uit
  map.invalidateSize({ pan: false });
  const phone = window.innerWidth <= 860;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (phone || !all) map.fitBounds(layers[state.selected].getBounds(), { padding: phone ? [14, 14] : [24, 24], animate: !reduce });
  else { const b = layers[0].getBounds(); layers.forEach((l) => b.extend(l.getBounds())); map.fitBounds(b, { padding: [24, 24] }); }
}
// Even oplichten van een route als je over het kaartje beweegt (zonder de selectie te veranderen)
function preview(i) {
  layers.forEach((l, k) => l.setStyle({ weight: k === i ? 7 : (k === state.selected ? 4 : 2), opacity: k === i ? 1 : 0.35 }));
  if (layers[i]) layers[i].bringToFront();
}
function endPreview() {
  layers.forEach((l, k) => l.setStyle({ weight: k === state.selected ? 6 : 3, opacity: k === state.selected ? 0.95 : 0.4 }));
  if (layers[state.selected]) layers[state.selected].bringToFront();
}
let hoverDot = null;
function profileHover(svg, clientX) {
  const i = +svg.dataset.i, r = state.routes[i]; if (!r || !map) return;
  const box = svg.getBoundingClientRect(), f = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
  const d = f * r.profile[r.profile.length - 1][0], p = pointAt(r, d);
  const line = svg.querySelector('.pcur'); line.setAttribute('x1', f * 600); line.setAttribute('x2', f * 600); line.setAttribute('visibility', 'visible');
  const read = svg.closest('.rcard').querySelector('.pread');
  const pe = r.profile[Math.min(r.profile.length - 1, Math.round(d / 20))];
  if (read) read.textContent = 'km ' + (d / 1000).toFixed(1).replace('.', ',') + (pe ? ' · ' + Math.round(pe[1]) + ' m' : '');
  if (!hoverDot) hoverDot = L.circleMarker([p[1], p[0]], { radius: 9, color: '#fff', weight: 3, fillColor: COLORS[i], fillOpacity: 1, interactive: false }).addTo(map);
  else { hoverDot.setLatLng([p[1], p[0]]); hoverDot.setStyle({ fillColor: COLORS[i] }); }
  hoverDot.bringToFront();
}
function profileLeave(svg) {
  const line = svg.querySelector('.pcur'); if (line) line.setAttribute('visibility', 'hidden');
  const read = svg.closest('.rcard') && svg.closest('.rcard').querySelector('.pread'); if (read) read.textContent = '';
  if (hoverDot) { map.removeLayer(hoverDot); hoverDot = null; }
}

function pointAt(r, d) {
  let k = r.cum.findIndex((x) => x >= d); if (k < 1) k = 1;
  const a = r.coords[k - 1], b = r.coords[k], seg = r.cum[k] - r.cum[k - 1] || 1, u = Math.max(0, Math.min(1, (d - r.cum[k - 1]) / seg));
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] != null ? a[2] + ((b[2] ?? a[2]) - a[2]) * u : null];
}
function pathBetween(r, from, to) {
  const p = [pointAt(r, from)];
  r.coords.forEach((c, k) => { if (r.cum[k] > from && r.cum[k] < to) p.push(c); });
  p.push(pointAt(r, to));
  return p.map((c) => [c[1], c[0]]);
}
function select(i) {
  const changed = i !== state.selected;
  state.selected = i;
  document.querySelectorAll('.rcard').forEach((c) => { c.setAttribute('aria-pressed', String(+c.dataset.i === i)); const d = c.querySelector('details'); if (d && +c.dataset.i === i) d.open = true; });
  drawRoutes(false);
  renderChips();
  // Alleen opnieuw inpassen als je echt een ander rondje kiest (niet bij elke tik in dezelfde kaart)
  if (map && layers[i] && ((changed && window.innerWidth <= 860) || !map.getBounds().contains(layers[i].getBounds()))) fitView(false);
}

function toGpx(r, name) {
  const wpts = ((r.plan && r.plan.marks) || []).flatMap((m) => [[pointAt(r, m.from), 'Start ' + m.label], [pointAt(r, m.to), 'Einde ' + m.label]])
    .map(([c, n]) => '  <wpt lat="' + c[1].toFixed(6) + '" lon="' + c[0].toFixed(6) + '"><name>' + esc(n) + '</name></wpt>\n').join('');
  const pts = r.coords.map((c) => '<trkpt lat="' + c[1].toFixed(6) + '" lon="' + c[0].toFixed(6) + '">' + (c[2] != null ? '<ele>' + c[2].toFixed(1) + '</ele>' : '') + '</trkpt>').join('\n      ');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Trainingsrondje (vanstarttotfinish.nl)" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>' + esc(name) + '</name><time>' + new Date().toISOString() + '</time></metadata>\n' + wpts + '  <trk>\n    <name>' + esc(name) + '</name>\n    <type>' + (state.training.sport === 'run' ? 'running' : 'cycling') + '</type>\n    <trkseg>\n      ' + pts + '\n    </trkseg>\n  </trk>\n</gpx>\n';
}

function downloadGpx(i) {
  const r = state.routes[i], t = state.training; rememberRide(r);
  const d = new Date(), stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const name = (r.end ? 'Route ' : 'Rondje ') + SPORTS[t.sport].label.toLowerCase() + ' ' + (r.distance / 1000).toFixed(1) + ' km';
  const blob = new Blob([toGpx(r, name)], { type: 'application/gpx+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (r.end ? 'route-' : 'rondje-') + stamp + '-' + 'ABC'[i].toLowerCase() + '.gpx';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// Gemeenschappelijke verwerking: context (weer), kenmerken, kiezen, advies en plan, tonen
async function processCandidates(cands, t, label, update) {
  if (!update) setStatus('Weer ophalen…');
  const ctx = await loadContext(cands, state.start);
  state.ctx = ctx;
  cands.forEach((r) => Enrichers.forEach((fn) => fn(r, t, ctx)));
  // Echte maaiveldhoogtes. Gaat het om hoogtemeters, dan vóór het kiezen voor alle rondjes; anders alleen voor de drie die je ziet.
  const mode = src().elevation === 'ors' ? 'auto' : src().elevation, redo = ['elevation', 'longestClimb'];
  const heights = async (list) => { await betterElevation(list); list.forEach((r) => Enrichers.filter((f) => redo.includes(f.name)).forEach((f) => f(r, t, ctx))); };
  if (mode === 'auto' && (t.hills !== 'any' || t.type === 'hills')) { if (!update) setStatus('Hoogtes ophalen…'); await heights(cands); }
  state.routes = scoreAndPick(cands, t);
  if (mode === 'auto') await heights(state.routes);
  if (mode === 'openmeteo') {
    setStatus('Hoogtes ophalen bij Open-Meteo…');
    const hn = ['elevation', 'longestClimb'];
    await Promise.all(state.routes.map((r) => refineElevation(r).then(() => Enrichers.filter((f) => hn.includes(f.name)).forEach((f) => f(r, t, ctx))).catch(() => {})));
  }
  state.routes.forEach((r) => { r.advice = advise(r, state.routes, t, ctx); r.plan = buildPlan(r, t, ctx); r.est = routeTime(r, t, ctx); });
  state.selected = 0;
  renderResults(true);
  setStatus(label + (ctx.failed.length ? ' Kon ' + ctx.failed.join(' en ') + ' nu niet ophalen' + '.' : ''));
  if (window.innerWidth <= 860 && !update) {
    // Telefoon: formulier inklappen tot één regel, dan naar de kaart
    $('#formCard').classList.add('collapsed'); $('#formSum').hidden = false;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
}

// Foutmelding met een knop om het opnieuw te proberen
function showError(e, retry) {
  const el = $('#status');
  el.textContent = (e && e.message) || 'Er ging iets mis.';
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'ghost retry'; b.textContent = 'Opnieuw proberen';
  b.addEventListener('click', retry);
  el.append(' ', b);
}

async function go() {
  const t = state.training;
  t.distanceKm = Math.max(1, parseFloat($('#distance').value) || 5);
  renderForm();
  if (!orsKey()) { $('#settings').showModal(); setStatus('Vul eerst je gratis OpenRouteService-sleutel in.'); return; }
  if (!state.start) { setStatus('Kies eerst een startpunt: tik op Mijn locatie of op de kaart.'); return; }
  if (isAB() && !state.end) { setStatus('Kies nog een eindpunt (B): zoek een adres of tik op "Kies op kaart" bij Eindpunt.'); return; }
  const ab = isAB() && haversine([state.start.lng, state.start.lat], [state.end.lng, state.end.lat]) > 300;
  const btn = $('#btnGo'); btn.disabled = true;
  const id = ++state.search, W = ab ? 'Routes' : 'Rondjes', w = W.toLowerCase();
  let first = null;                                  // de eerste goede routes, alvast getoond terwijl het zoeken doorgaat
  state.touched = false; moreBar('');
  try {
    setStatus(W + ' zoeken…');
    await setPlanWind(state.start); if (ab) planWind = null;   // van A naar B bepaalt de wind de richting niet, donker telt wel
    const prog = (n, m) => {
      if (id !== state.search) return;
      const txt = m ? n + ' van ' + m : '';
      setStatus(m ? W + ' zoeken… ' + txt : 'Gravelstroken in de buurt opzoeken…');
      if (first) moreBar('Dit zijn de eerste ' + w + '. Ik zoek nog even door… ' + txt);
    };
    const early = (list) => {
      if (first || id !== state.search) return;
      first = processCandidates(list, t, W + ' zoeken…').catch(() => {});
      moreBar('Dit zijn de eerste ' + w + '. Ik zoek nog even door…');
    };
    const cands = ab ? await getABCandidates(state.start, state.end, t, prog, early) : await getCandidates(state.start, t, prog, early);
    await first;
    if (id !== state.search) return;                 // intussen is de start, de finish of de tocht veranderd
    const label = cands.length + ' ' + w + ' bekeken, dit zijn de beste ' + Math.min(3, cands.length) + '.' +
      (isAB() && !ab ? ' A en B liggen vlak bij elkaar, dus het werden rondjes.' : '') + stripNote(cands, t);
    const signals = () => { if (prefs().signals) addSignals(state.routes, t, state.ctx); };
    const finish = async () => { moreBar(''); await processCandidates(cands, t, label, !!first); signals(); };
    if (first && state.touched) {
      // Er wordt al gekeken: niets onder je vingers verwisselen, maar betere routes aanbieden
      setStatus(label); signals();
      if (betterThan(cands, t)) moreBar('Er zijn betere ' + w + ' gevonden.', 'Toon ze', finish); else moreBar('');
    } else await finish();
  } catch (e) {
    moreBar(''); if (id === state.search) showError(e, go);
  } finally { btn.disabled = false; }
}
// Eerlijk melden of het zoeken langs goede wegen of gravelstroken is gelukt
function stripNote(cands, t) {
  if (t.sport === 'run') return '';
  const road = t.sport === 'road', n = cands.filter((r) => (road ? r.roadFinder : r.gravelFinder) != null).length, what = road ? 'rustige wegen' : 'gravelstroken';
  if (n) return ' Daarvan ' + n + ' langs ' + what + '.';
  const err = stripErr[stripKey(t)];
  return err ? ' De ' + what + ' uit OpenStreetMap waren nu niet op te halen (' + err + '). Probeer het straks nog eens.' : '';
}
// Zou de eindkeuze andere routes geven dan wat er nu staat?
function betterThan(cands, t) {
  const shown = state.routes, chosen = cands.slice();
  chosen.forEach((r) => { if (!shown.includes(r)) Enrichers.forEach((fn) => fn(r, t, state.ctx)); });
  return scoreAndPick(chosen, t).some((r) => !shown.includes(r));
}
// Balkje onder de kaart: het zoeken gaat nog door, of er zijn betere routes klaar
function moreBar(text, label, onClick) {
  const el = $('#moreBar'); el.hidden = !text; el.textContent = text;
  if (!label) return;
  const b = document.createElement('button'); b.type = 'button'; b.className = 'ghost'; b.textContent = label;
  b.addEventListener('click', onClick); el.append(b);
}
for (const s of ['#results', '#map', '#rchips']) $(s).addEventListener('pointerdown', () => { state.touched = true; });

// Gedeeld rondje: ?r=lat,lng,sport,lengte,seed,training,km — dezelfde aanvraag geeft hetzelfde rondje
function shareUrl(r) {
  const t = state.training;
  // ?r=lat,lng,sport,lengte,seed,training,km,planner  (+ &w=lat,lng;lat,lng voor heuvelrondjes langs tussenpunten)
  return location.origin + location.pathname + '?r=' + [state.start.lat.toFixed(5), state.start.lng.toFixed(5), r.sport || t.sport, r.ask, r.seed, t.type, t.distanceKm, r.src || 'ors'].join(',') +
    (r.via ? '&w=' + r.via.map((v) => v.lat + ',' + v.lng).join(';') : '') + (r.end ? '&e=' + r.end.lat.toFixed(5) + ',' + r.end.lng.toFixed(5) : '') + (r.opt ? '&o=' + r.opt : '');
}
async function openShared() {
  const m = new URLSearchParams(location.search).get('r');
  if (!m) return false;
  const [lat, lng, sport, ask, seed, type, km, srcName] = m.split(',');
  const w = new URLSearchParams(location.search).get('w');
  const via = w ? w.split(';').map((x) => x.split(',').map(Number)).filter((x) => x.length === 2 && !x.some(isNaN)).map(([la, ln]) => ({ lat: la, lng: ln })) : null;
  if (!SPORTS[sport] || isNaN(+lat) || isNaN(+lng)) return false;
  const e2 = (new URLSearchParams(location.search).get('e') || '').split(',').map(Number);
  const end = e2.length === 2 && !e2.some(isNaN) ? { lat: e2[0], lng: e2[1] } : null;
  state.training.trip = end ? 'ab' : 'loop';
  Object.assign(state.training, { sport, type: TYPES[type] ? type : 'easy', distanceKm: +km || Math.round(+ask / 100) / 10, source: 'formulier', title: '' });
  renderForm();
  setStart({ lat: +lat, lng: +lng }, 'Startpunt van het gedeelde rondje');
  if (end) setEnd(end, 'Eindpunt van de gedeelde route', true);
  const run = async () => {
    try {
      setStatus('Gedeeld rondje ophalen…');
      const r = await planOne(state.start, sport, +ask, isNaN(+seed) ? seed : +seed, via && via.length ? via : null, PLANNERS[srcName] ? srcName : 'ors', end, (new URLSearchParams(location.search).get('o') || '').replace(/[^a-z]/g, ''));
      await processCandidates([r], state.training, 'Dit is het rondje dat met je gedeeld is. Zoek gerust zelf nieuwe rondjes.');
    } catch (e) { showError(e, run); }
  };
  await run();
  return true;
}

/* ---------- Events ---------- */
document.querySelectorAll('.seg[data-key]').forEach((g) => g.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.training[g.dataset.key] = b.dataset.v;
  if (g.dataset.key === 'type' && b.dataset.v !== 'interval') state.training.intervals = null;
  if (g.dataset.key === 'type' && b.dataset.v === 'hills') state.training.hills = 'hilly';
  if (g.dataset.key === 'sport' && state.training.intervals) { state.training.intervals.target = ''; state.training.intervals.recovery = ''; }
  if (g.dataset.key === 'sport') {
    const d = state.training.distanceKm;
    if (b.dataset.v !== 'run' && d < 20) state.training.distanceKm = 50;
    if (b.dataset.v === 'run' && d > 42) state.training.distanceKm = 8;
  }
  state.training.source = 'formulier'; state.training.title = '';
  if (g.dataset.key === 'sport') prefetch(700);
  renderForm();
}));
$('#distance').addEventListener('input', () => { const v = parseFloat($('#distance').value); if (v > 0) { state.training.distanceKm = v; abHint(); } });
$('#distance').addEventListener('change', () => { state.training.distanceKm = parseFloat($('#distance').value) || state.training.distanceKm; renderForm(); prefetch(); });
$('#btnParse').addEventListener('click', () => {
  const txt = $('#freeText').value.trim(); if (!txt) return;
  const p = parseTrainingText(txt);
  if (!Object.keys(p).length) { setStatus('Kon daar geen training in herkennen. Probeer bijv. "10 km rustig" of "3x5 min interval".'); return; }
  applyTraining(p, 'tekst', txt); setStatus('');
});
$('#freeText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#btnParse').click(); } });
$('#icsFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const ev = parseIcs(await f.text());
  e.target.value = '';
  if (!ev) { setStatus('Geen training gevonden in deze agenda vanaf vandaag.'); return; }
  const p = parseTrainingText(ev.title + ' ' + ev.desc);
  const when = ev.date.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
  applyTraining(p, 'agenda', ev.title + ' (' + when + ')'); setStatus('');
});
['#ivReps', '#ivVal', '#ivUnit', '#ivRest', '#ivWarm', '#ivCool', '#ivTarget', '#ivRecovery'].forEach((id) => $(id).addEventListener('change', () => {
  const num = (id, min) => { const v = parseFloat($(id).value); return isNaN(v) ? null : Math.max(min, v); };
  state.training.intervals = { reps: num('#ivReps', 1) || 1, value: num('#ivVal', 0.1) || 1, unit: $('#ivUnit').value, rest: num('#ivRest', 0) ?? 0,
    warm: num('#ivWarm', 0) ?? 0, cool: num('#ivCool', 0) ?? 0, target: $('#ivTarget').value.trim(), recovery: $('#ivRecovery').value.trim() };
  renderForm();
  if (state.routes.length && state.ctx) { state.routes.forEach((r) => { r.plan = buildPlan(r, state.training, state.ctx); }); renderResults(); }
}));
$('#advFold').addEventListener('click', () => { setPref('show', !prefs().show); renderPrefs(); });
$('#useSignals').addEventListener('change', (e) => { setPref('signals', e.target.checked); if (e.target.checked && state.routes.length && state.ctx) addSignals(state.routes, state.training, state.ctx); });
document.querySelectorAll('[data-pref]').forEach((g) => g.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  setPref(g.dataset.pref, g.dataset.pref === 'candidates' ? +b.dataset.v : b.dataset.v); renderPrefs();
  if (g.dataset.pref === 'feel' && state.routes.length) renderResults();
}));
$('#startTime').addEventListener('change', (e) => { setPref('startTime', e.target.value); prefetch(); });
$('#btnNow').addEventListener('click', () => { setPref('startTime', ''); renderPrefs(); prefetch(); });
$('#variety').addEventListener('change', (e) => { setPref('variety', e.target.checked); if (!e.target.checked) Store.set('rides', []); });
$('#avoidRepeat').addEventListener('change', (e) => setPref('avoidRepeat', e.target.checked));
$('#btnEdit').addEventListener('click', () => { $('#formCard').classList.remove('collapsed'); $('#formSum').hidden = true; $('#formCard').scrollIntoView({ block: 'start' }); });
$('#routeFold').addEventListener('click', () => setRouteFold($('#routeFold').getAttribute('aria-expanded') !== 'true'));
$('#rchips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-chip]'); if (!b) return;
  const i = +b.dataset.chip; select(i);
  const card = document.querySelector('.rcard[data-i="' + i + '"]');
  if (card) card.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
});
const res = $('#results');
res.addEventListener('pointermove', (e) => { const svg = e.target.closest('.prof'); if (svg) profileHover(svg, e.clientX); });
res.addEventListener('pointerout', (e) => { const svg = e.target.closest('.prof'); if (svg && !svg.contains(e.relatedTarget)) profileLeave(svg); });
res.addEventListener('pointerover', (e) => { const c = e.target.closest('.rcard'); if (c && !c.contains(e.relatedTarget)) preview(+c.dataset.i); });
res.addEventListener('pointerout', (e) => { const c = e.target.closest('.rcard'); if (c && !c.contains(e.relatedTarget)) endPreview(); });
async function searchAddr(q, list, onPick) {
  if (!q) return;
  list.hidden = false; list.innerHTML = '<li class="mute" style="padding:10px 12px;font-size:14px">Zoeken…</li>';
  try {
    const c = map ? map.getCenter() : null;
    const u = 'https://photon.komoot.io/api/?limit=5&q=' + encodeURIComponent(q) + (c ? '&lat=' + c.lat.toFixed(3) + '&lon=' + c.lng.toFixed(3) : '');
    const res = await fetch(u); if (!res.ok) throw new Error();
    const f = (await res.json()).features || [];
    if (!f.length) { list.innerHTML = '<li class="mute" style="padding:10px 12px;font-size:14px">Niets gevonden. Probeer het met een plaatsnaam erbij.</li>'; return; }
    list.innerHTML = f.map((x, i) => {
      const p = x.properties, name = [p.name || [p.street, p.housenumber].filter(Boolean).join(' '), p.city || p.town || p.village, p.country].filter(Boolean).join(', ');
      return '<li><button type="button" data-k="' + i + '">' + esc(name) + '</button></li>';
    }).join('');
    list.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
      const x = f[+b.dataset.k], [lng, lat] = x.geometry.coordinates;
      onPick({ lat, lng }, b.textContent.split(',').slice(0, 2).join(','));
      list.hidden = true;
    }));
  } catch { list.innerHTML = '<li class="mute" style="padding:10px 12px;font-size:14px">Adres zoeken lukt nu niet. Tik op de kaart om een punt te kiezen.</li>'; }
}
$('#addrForm').addEventListener('submit', (e) => { e.preventDefault(); searchAddr($('#addr').value.trim(), $('#addrList'), (p, l) => { setStart(p, l); $('#addr').value = ''; }); });
$('#endForm').addEventListener('submit', (e) => { e.preventDefault(); searchAddr($('#endAddr').value.trim(), $('#endList'), (p, l) => { setEnd(p, l); $('#endAddr').value = ''; }); });
$('#btnPickEnd').addEventListener('click', () => {
  state.pickArmed = 'end'; $('#map').classList.add('picking');
  setStatus('Tik op de kaart om je eindpunt (B) te kiezen.');
  if (window.innerWidth <= 860) $('#map').scrollIntoView({ behavior: 'smooth', block: 'center' });
});
$('#btnSwap').addEventListener('click', () => {
  if (!state.start || !state.end) return;
  const a = state.start, b = state.end;
  setStart(b, 'Startpunt (was B)'); setEnd(a, 'Eindpunt (was A)');
});
document.querySelector('.seg[data-key="trip"]').addEventListener('click', () => setTimeout(() => {
  clearRoutes(isAB() ? 'Kies een eindpunt en tik op <b>Zoek routes</b>.' : 'Tik op <b>Zoek rondjes</b> voor rondjes vanaf je start.');
  updatePins(); renderForm();
}));
$('#btnPick').addEventListener('click', () => {
  state.pickArmed = true; $('#map').classList.add('picking');
  setStatus('Tik op de kaart om je startpunt te kiezen.');
  if (window.innerWidth <= 860) $('#map').scrollIntoView({ behavior: 'smooth', block: 'center' });
});
$('#btnLocate').addEventListener('click', locate);
$('#btnGo').addEventListener('click', go);
$('#results').addEventListener('click', (e) => {
  const g = e.target.closest('[data-gpx]'); if (g) { downloadGpx(+g.dataset.gpx); return; }
  const sh = e.target.closest('[data-share]');
  if (sh) {
    const r = state.routes[+sh.dataset.share], url = shareUrl(r); rememberRide(r);
    const text = 'Trainingsrondje: ' + (r.distance / 1000).toFixed(1).replace('.', ',') + ' km ' + SPORTS[r.sport || state.training.sport].label.toLowerCase() + ', ' + Math.round(r.ascent) + ' m klimmen';
    (async () => {
      try { if (navigator.share) { await navigator.share({ title: 'Trainingsrondje', text, url }); return; } } catch (err) { if (err && err.name === 'AbortError') return; }
      try { await navigator.clipboard.writeText(url); const old = sh.lastChild.textContent; sh.lastChild.textContent = 'Link gekopieerd!'; setTimeout(() => { sh.lastChild.textContent = old; }, 2500); }
      catch { window.prompt('Kopieer deze link:', url); }
    })();
    return;
  }
  const s = e.target.closest('[data-sel]'); if (s) { select(+s.dataset.sel); fitView(false); if (window.innerWidth < 1100) $('#map').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const c = e.target.closest('.rcard'); if (c) select(+c.dataset.i);
});
document.querySelectorAll('[data-proflink]').forEach((b) => b.addEventListener('click', async () => {
  const v = (id) => encodeURIComponent($(id).value.trim());
  const url = location.origin + location.pathname + '#profiel=' + v('#thrPace') + ',' + v('#ftp') + ',' + v('#kg');
  try { await navigator.clipboard.writeText(url); b.lastChild.textContent = 'Gekopieerd!'; }
  catch { window.prompt('Kopieer deze link:', url); }
  setTimeout(() => { b.lastChild.textContent = 'Kopieer profiel-link'; }, 2500);
}));
function showTab(id) {
  ['run', 'bike', 'src'].forEach((k) => { const on = k === id; $('#tab-' + k).setAttribute('aria-selected', String(on)); $('#tab-' + k).tabIndex = on ? 0 : -1; $('#pane-' + k).hidden = !on; });
}
['run', 'bike', 'src'].forEach((k, i, all) => $('#tab-' + k).addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  const n = all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]; showTab(n); $('#tab-' + n).focus();
}));
['run', 'bike', 'src'].forEach((k) => $('#tab-' + k).addEventListener('click', () => showTab(k)));
$('#btnSettings').addEventListener('click', () => {
  $('#orsKey').value = Store.get('orsKey', ''); $('#thrPace').value = Store.get('thrPace', ''); $('#ftp').value = Store.get('ftp', ''); $('#kg').value = Store.get('kg', ''); $('#cartoKey').value = Store.get('cartoKey', '');
  const sc = src(); $('#srcRouter').value = routerOf(); $('#ghKey').value = Store.get('ghKey', ''); $('#srcElevation').value = sc.elevation === 'ors' ? 'auto' : sc.elevation; $('#srcWeather').value = sc.weather; $('#srcMap').value = sc.map;
  showTab(state.training.sport === 'run' ? 'run' : 'bike');
  $('#settings').showModal();
});
$('#btnSave').addEventListener('click', () => {
  Store.set('orsKey', $('#orsKey').value.trim()); Store.set('thrPace', $('#thrPace').value.trim()); Store.set('ftp', $('#ftp').value.trim()); Store.set('kg', $('#kg').value.trim());
  const ck = $('#cartoKey').value.trim(), oldMap = src().map;
  Store.set('src', { router: $('#srcRouter').value, elevation: $('#srcElevation').value, weather: $('#srcWeather').value, map: $('#srcMap').value });
  Store.set('ghKey', $('#ghKey').value.trim());
  if (ck !== Store.get('cartoKey', '') || oldMap !== src().map) { Store.set('cartoKey', ck); if (window.__setTiles) window.__setTiles(); }
  pre.wxKey = ''; prefetch(0);
  if (state.routes.length) { state.routes.forEach((r) => { r.plan = buildPlan(r, state.training, state.ctx); }); renderResults(); }
  setStatus('Instellingen opgeslagen.');
});

// Testhaakjes (alleen voor ontwikkeling)
window.Rondje = { get map() { return map; }, routeTime, smoothProfile, weatherAdvice, prefs, buildPlan, bikeSpeed, runPace, parseTrainingText, parseIcs, Enrichers, scoreAndPick, advise, toGpx, state, renderResults, clusterPoints, headwindHalves };

if (Date.now() - (Store.get('betaClosed', 0) || 0) < 14 * 864e5) $('#betaBar').hidden = true;
$('#betaClose').addEventListener('click', () => { $('#betaBar').hidden = true; Store.set('betaClosed', Date.now()); });
if (window.__profileLoaded) setTimeout(() => setStatus('Je profiel (drempeltempo, FTP en gewicht) is geladen.'), 0);
renderForm();
renderPrefs();
setRouteFold(window.innerWidth > 600); // op de telefoon ingeklapt, met samenvatting
initMap();
openShared();
// iOS verandert de schermhoogte steeds als de adresbalk in- of uitschuift: kaartgrootte pas bijwerken als dat klaar is, zonder te zoomen
let resizeT; window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => map && map.invalidateSize({ pan: false, debounceMoveend: true }), 200); });

// Offline en sneller laden: service worker (alleen via https, zoals op GitHub Pages)
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
