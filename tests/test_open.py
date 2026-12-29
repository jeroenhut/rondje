"""Open bronnen: afgestelde BRouter voor alle sporten, hoogtetegels, alvast ophalen, intervallen, heuvels en variatie."""
import math, re
from conftest import open_app, search
from mocks import dem_height

HAREN = "{lat: 53.17, lng: 6.60}"


def _brouter(pg):
    urls = []
    pg.on('request', lambda q: urls.append(q.url) if 'brouter.de' in q.url else None)
    return urls


def test_hardlopen_via_brouter_met_groen(desktop):
    urls = _brouter(desktop)
    open_app(desktop)
    r = desktop.evaluate("""async () => { planWind = null; planDark = false; const t = { sport: 'run', distanceKm: 10, type: 'easy', hills: 'any', surface: 'any', character: 'auto' };
      const c = await getCandidates(%s, t, () => {}); c.forEach(q => Enrichers.forEach(f => f(q, t, {})));
      return c.map(q => [q.src, q.opt, q.green, q.noise, Math.round(q.distance / 1000)]); }""" % HAREN)
    br = [x for x in r if x[0] == 'brouter']
    assert len(br) >= 5, r
    assert all(u for u in urls) and all('profile=hiking-mountain' in u and 'profile:allow_steps=0' in u for u in urls)
    assert all('consider_forest=1' in u for u in urls) and len({x[1] for x in br}) >= 3, r
    assert all(x[2] is not None and 2 < x[2] < 10 and x[3] is not None for x in br), r


def test_hardlopen_in_het_donker_niet_het_bos_in(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => { const t = { sport: 'run', type: 'easy', hills: 'any', surface: 'any', character: 'auto' }; planDark = false; const dag = brOpts(t); planDark = true; const nacht = brOpts(t); planDark = false;
      const D = { sunrise: [100, 1000], sunset: [500, 1500] }; return { dag, nacht, d: [isDark(D, 50), isDark(D, 300), isDark(D, 700), isDark(null, 5)] }; }""")
    assert all('f' in x for x in r['dag']) and not any('f' in x or 't' in x for x in r['nacht'])
    assert r['d'] == [True, False, True, False]


def test_afstelling_per_sport_en_in_deellink(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => { const o = (t) => brOpts(Object.assign({ type: 'long', hills: 'any', character: 'auto' }, t)); planDark = false;
      state.start = %s; return { g: o({ sport: 'gravel' }), r: o({ sport: 'road' }), h: o({ sport: 'road', hills: 'hilly' }), q: o({ sport: 'road', character: 'quiet' }),
        link: shareUrl({ sport: 'gravel', ask: 1000, seed: 3, src: 'brouter', opt: 'ut' }) }; }""" % HAREN)
    assert all('u' in x for x in r['g']) and all('h' in x for x in r['h']) and all('x' in x for x in r['q'])
    assert r['link'].endswith('&o=ut')


def test_hoogtetegels_kloppen(desktop):
    open_app(desktop)
    pts = [[6.60, 53.17], [6.6431, 53.2012], [6.71, 53.09], [6.5551, 53.1555]]
    got = desktop.evaluate("(p) => demHeights(p)", pts)
    for (lng, lat), e in zip(pts, got):
        s = math.sin(math.radians(lat))
        true = float(dem_height((lng + 180) / 360, .5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)))
        assert abs(e - true) < 0.6, (e, true)


def test_routes_krijgen_maaiveldhoogte(desktop):
    open_app(desktop)
    search(desktop, '50 km racefiets rustig')
    assert desktop.evaluate("() => state.routes.every(r => r.dtm && r.rawProfile.length > 500)")
    desktop.route('**/tiles.mapterhorn.com/**', lambda x: x.abort())
    desktop.evaluate("() => demMem.clear()")
    desktop.click('#btnGo')
    desktop.wait_for_function("() => !document.querySelector('#btnGo').disabled", timeout=30000)
    assert desktop.evaluate("() => state.routes.length === 3 && state.routes.every(r => !r.dtm && r.ascent >= 0)")


def test_stroken_alvast_en_niet_dubbel(desktop):
    urls = []
    desktop.on('request', lambda q: urls.append(q.url) if 'interpreter' in q.url and 'geom' in q.url else None)
    open_app(desktop)
    desktop.evaluate("""() => { Object.assign(state.training, { sport: 'gravel', distanceKm: 50 }); setStart(%s, 'Test'); }""" % HAREN)
    desktop.wait_for_function("() => /Klaar: weer en gravelstroken/.test(document.querySelector('#prefetch').textContent)", timeout=15000)
    n = len(urls)
    r = desktop.evaluate("async () => { const g = gravelArea(state.start, null, 50), a = await Promise.all([gravelStrips(g), gravelStrips(g)]); return a[0] === a[1] && a[0].length; }")
    assert n >= 1 and len(urls) == n and r > 50


def test_intervalrondje_om_een_goed_stuk(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => { const S = %s, kx = 111320 * Math.cos(S.lat * Math.PI / 180), P = (x, y) => [S.lng + x / kx, S.lat + y / 110540, 0];
      // een kronkelig rondje met één recht stuk van 6 km, 1,5 km van de start
      const c = []; for (let i = 0; i < 15; i++) c.push(P(i * 100, (i %% 2) * 80)); for (let i = 0; i <= 60; i++) c.push(P(1500, i * 100)); for (let i = 59; i >= 0; i--) c.push(P(1200 * i / 60 + (i %% 2) * 150, i * 100));
      const r = { coords: c, distance: 15000, extras: {}, steps: [] }, t = { sport: 'run', type: 'interval', distanceKm: 16, intervals: { reps: 5, value: 1000, unit: 'm', rest: 2, warm: 12, cool: 10 } };
      const loops = intervalLoops(S, t, [r]), need = intervalNeeds(t), via = loops[0](), s = [S.lng, S.lat], q = [s, ...via.map(v => [v.lng, v.lat]), s];
      return { n: loops.length, need, x: via.slice(0, 3).map(v => (v.lng - S.lng) * kx), len: 1.3 * q.slice(1).reduce((a, p, i) => a + haversine(q[i], p), 0), blok: haversine(q[1], q[3]) }; }""".replace('%%', '%').replace('%s', HAREN))
    assert r['n'] >= 1 and all(abs(x - 1500) < 60 for x in r['x']), r
    assert r['blok'] > min(5400, r['need']['block'] * 0.85) and 12500 < r['len'] < 19500, r


def test_herhalingen_die_passen(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => { const t = { sport: 'run', type: 'interval', intervals: { reps: 4, value: 1000, unit: 'm', rest: 2, warm: 5 } };
      return [repsThatFit({ distance: 14000, segments: [{ from: 1500, to: 9500 }] }, t), repsThatFit({ distance: 14000, segments: [{ from: 1500, to: 3200 }] }, t), repsThatFit({ distance: 14000, segments: [{ from: 0, to: 600 }] }, t)]; }""")
    assert r[0] == 1 and 0 < r[1] < 1 and r[2] == 0, r


def test_heuvels_samen_met_goede_wegen(desktop):
    open_app(desktop)
    r = desktop.evaluate("""async () => { planWind = null; const S = %s, t = { sport: 'road', distanceKm: 70, type: 'long', hills: 'hilly', character: 'auto' };
      const spots = await hillSpots(S, 70000), cl = hillStrips(spots), list = await gravelStrips(gravelArea(S, null, 70, 'road'), 'road'), out = [];
      for (let v = 0; v < 4; v++) { const o = gravelTour(S, null, list.concat(cl), 70000, v, new Set(), t); out.push([o.strips.filter(s => s.k === 'h').length, o.strips.filter(s => s.k !== 'h').length, o.est / 1000]); }
      return { rise: spots.map(x => x.rise), out }; }""" % HAREN)
    print(r)
    assert sum(r['rise']) / len(r['rise']) > 35, r
    assert all(a >= 1 and b >= 1 and 55 < e < 85 for a, b, e in r['out']), r


def test_heuvels_van_a_naar_b(desktop):
    open_app(desktop)
    r = desktop.evaluate("""async () => { const c = await getABCandidates(%s, {lat: 53.02, lng: 6.62}, { sport: 'run', distanceKm: 30, type: 'hills', hills: 'hilly', character: 'auto', surface: 'any' }, () => {});
      return [c.filter(x => x.hillFinder).length, c.every(x => x.end)]; }""" % HAREN)
    assert r[0] >= 1 and r[1], r


def test_variatie_onthouden_en_wissen(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => { const mk = (y) => ({ coords: Array.from({ length: 100 }, (_, i) => [6.6 + i * 1e-3, 53.17 + y]), distance: 6600, score: 0 }), a = mk(0), b = mk(.05), kn = Enrichers.find(f => f.name === 'known');
      kn(a); const leeg = a.known; rememberRide(a); rememberRide(a); const n = Store.get('rides', []).length; kn(a); kn(b); const v = [a.known, b.known]; return { leeg, n, v }; }""")
    assert r['leeg'] is None and r['n'] == 1 and r['v'][0] == 1 and r['v'][1] == 0, r
    desktop.evaluate("() => { const e = document.querySelector('#variety'); e.checked = false; e.dispatchEvent(new Event('change')); }")
    assert desktop.evaluate("() => Store.get('rides', []).length") == 0
