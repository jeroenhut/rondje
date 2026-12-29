/* Trainingsrondje · js/basis.js
   Basis: hulpfuncties, opslag (localStorage + cookie), voorkeuren, trainingsobject en trainingsbronnen (tekst, .ics).
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */


/* =========================================================
   Rondje – fase 1
   Opbouw (zodat latere fases er makkelijk bij kunnen):
   1. Store        – instellingen op dit apparaat
   2. Training     – één trainingsobject, uit formulier, tekst of agenda
   3. Sources      – bronnen die een training aanleveren (tekst, .ics; later: agenda-koppeling, intervals.icu)
   4. Router       – vraagt kandidaat-rondjes op bij OpenRouteService
   5. Enrichers    – voegen info toe aan een route (fase 1: ondergrond, hoogte; fase 2: stoplichten, wind)
   6. Scorers      – geven een score per route, passend bij de training
   7. Advisors     – schrijven voor/nadelen; Planner (fase 3) maakt het trainingsplan: plek, tempo/vermogen, wind
   8. UI + GPX
   ========================================================= */

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- 1. Store ---------- */
// Profielwaarden staan dubbel: in localStorage én als cookie (1 jaar), zodat ze blijven staan als de browser één van de twee opruimt.
const COOKIE_KEYS = new Set(['thrPace', 'ftp', 'kg', 'src', 'prefs']);
const cookieGet = (k) => { const m = document.cookie.match(new RegExp('(?:^|; )rondje_' + k + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; };
const cookieSet = (k, v) => { try { document.cookie = 'rondje_' + k + '=' + encodeURIComponent(v) + '; max-age=31536000; path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch {} };
const Store = {
  get(k, d) {
    let v = null;
    try { v = localStorage.getItem('rondje.' + k); } catch {}
    if (v === null && COOKIE_KEYS.has(k)) { v = cookieGet(k); if (v !== null) try { localStorage.setItem('rondje.' + k, v); } catch {} }
    if (v === null) return d;
    try { return JSON.parse(v); } catch { return d; }
  },
  set(k, v) {
    const j = JSON.stringify(v);
    try { localStorage.setItem('rondje.' + k, j); } catch {}
    if (COOKIE_KEYS.has(k)) cookieSet(k, j);
  }
};
// Vraag de browser om de opslag niet automatisch op te ruimen (waar ondersteund)
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch {}
// Profiel-link: #profiel=4:30,265,78 zet drempeltempo, FTP en gewicht in één keer
(() => {
  const m = location.hash.match(/^#profiel=([^,]*),([^,]*),([^,&]*)/);
  if (!m) return;
  const [, p, f, k] = m.map(decodeURIComponent);
  if (p) Store.set('thrPace', p); if (f) Store.set('ftp', f); if (k) Store.set('kg', k);
  history.replaceState(null, '', location.pathname + location.search);
  window.__profileLoaded = true;
})();

/* ---------- 1b. Geavanceerde opties ---------- */
const PREF_DEFAULT = { show: false, signals: false, windStart: 'head', startTime: '', feel: 'normal', candidates: 5, avoidRepeat: false, variety: true };
// Gekozen databronnen (tabblad Bronnen in Instellingen)
const SRC_DEFAULT = { map: 'ofm', weather: 'auto', elevation: 'auto', router: 'auto' };
const src = () => Object.assign({}, SRC_DEFAULT, Store.get('src', {}));
// Dec 2026: OpenFreeMap is de standaardkaart. 'carto' was toen de oude standaard en geen bewuste keuze: één keer omzetten.
if (!Store.get('mapOfm', false)) { const s = Store.get('src', null); if (s && s.map === 'carto') Store.set('src', Object.assign({}, s, { map: 'ofm' })); Store.set('mapOfm', true); }
const prefs = () => Object.assign({}, PREF_DEFAULT, Store.get('prefs', {}));
const setPref = (k, v) => { const p = prefs(); p[k] = v; Store.set('prefs', p); };

/* ---------- 2. Training ---------- */
const state = {
  training: Object.assign({ sport: 'run', distanceKm: 8, type: 'easy', hills: 'any', surface: 'any', character: 'auto', trip: 'loop', intervals: null, source: 'formulier', title: '' }, Store.get('lastTraining', {})),
  start: null,
  end: Store.get('lastEnd', null),
  routes: [],
  selected: 0,
  search: 0,          // nummer van de lopende zoekactie
  touched: false      // heeft iemand de eerste routes al aangeraakt?
};

const SPORTS = {
  run:    { label: 'Hardlopen', profile: 'foot-walking',     points: 3 },
  road:   { label: 'Racefiets', profile: 'cycling-road',     points: 4 },
  gravel: { label: 'Gravel',    profile: 'cycling-regular',  points: 4 }
};
const TYPES = { easy: 'Rustig', interval: 'Interval', long: 'Duur', hills: 'Klimmen' };

/* ---------- 3. Sources ---------- */
// Tekst → gedeeltelijk trainingsobject. Werkt voor eigen invoer én agenda-omschrijvingen.
function parseTrainingText(txt) {
  const t = (txt || '').toLowerCase().replace(/×/g, 'x').replace(',', '.');
  const out = {};
  if (/gravel/.test(t)) out.sport = 'gravel';
  else if (/fiets|wieler|ride|bike|racefiets|\bfts\b/.test(t)) out.sport = /onverhard|mtb/.test(t) ? 'gravel' : 'road';
  else if (/hardl|loop|run|jog|\btempo/.test(t)) out.sport = 'run';
  // Grootste km-getal is de totale afstand (zo telt "3x1 km" niet als afstand)
  const kms = [...t.matchAll(/(\d+(?:\.\d+)?)\s*(km|kilometer)/g)].map((m) => parseFloat(m[1]));
  if (kms.length && Math.max(...kms) >= 2) out.distanceKm = Math.max(...kms);
  const iv = t.match(/(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*(min|minuten|m\b|sec|s\b|km|m)?/);
  if (iv) {
    const unit = iv[3] || 'min';
    out.type = 'interval';
    out.intervals = { reps: +iv[1], value: +iv[2], unit: /^s/.test(unit) ? 'sec' : unit === 'km' ? 'km' : unit === 'm' && +iv[2] >= 100 ? 'm' : 'min' };
  } else if (/interval|fartlek|tempo/.test(t)) out.type = 'interval';
  else if (/heuvel|klim|hill|berg/.test(t)) { out.type = 'hills'; out.hills = 'hilly'; }
  else if (/duur|lang|long|lsd/.test(t)) out.type = 'long';
  else if (/rustig|herstel|easy|recovery/.test(t)) out.type = 'easy';
  if (/vlak|flat/.test(t)) out.hills = 'flat';
  if (/onverhard|gravel|bos|trail|unpaved/.test(t)) out.surface = 'unpaved';
  else if (/verhard|asfalt|paved/.test(t)) out.surface = 'paved';
  return out;
}

// .ics → trainingen van vandaag (of de eerstvolgende). Google Agenda, Outlook, intervals.icu en TrainingPeaks kunnen .ics exporteren.
function parseIcs(text) {
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const events = [];
  for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const get = (k) => { const m = block.match(new RegExp('^' + k + '(?:;[^:]*)?:(.*)$', 'm')); return m ? m[1].replace(/\\n/g, ' ').replace(/\\,/g, ',').trim() : ''; };
    const ds = get('DTSTART'); if (!ds) continue;
    const d = new Date(+ds.slice(0, 4), +ds.slice(4, 6) - 1, +ds.slice(6, 8));
    events.push({ date: d, title: get('SUMMARY'), desc: get('DESCRIPTION') });
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const sporty = events.filter((e) => Object.keys(parseTrainingText(e.title + ' ' + e.desc)).length);
  const upcoming = sporty.filter((e) => e.date >= today).sort((a, b) => a.date - b.date);
  return upcoming[0] || null;
}

function applyTraining(partial, source, title) {
  Object.assign(state.training, partial, { source, title: title || '' });
  if (partial.type && partial.type !== 'interval' && !partial.intervals) state.training.intervals = null;
  if (partial.type === 'hills' && !partial.hills) state.training.hills = 'hilly';
  renderForm();
  prefetch();
}
