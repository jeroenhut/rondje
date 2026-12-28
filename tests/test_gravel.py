from conftest import open_app, search

HAREN = "{lat: 53.17, lng: 6.60}"


def test_stroken_en_route(desktop):
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      const S = %s, list = mergeStrips(await top10Strips(gravelArea(S, null, 40))), t0 = performance.now(), out = [];
      for (const km of [30, 50, 150]) for (let v = 0; v < 2; v++) {
        const x = gravelTour(S, null, list, km * 1000, v, new Set());
        const g = x.strips.filter(s => s.k === 'g').reduce((a, s) => a + s.len, 0), s = x.strips.filter(s => s.k === 's').reduce((a, s) => a + s.len, 0);
        out.push({ km, est: x.est / 1000, n: x.via.length, g: g / 1000, s: s / 1000, dood: x.strips.some(q => q.n === 'Doodlopend') });
      }
      return { n: list.length, names: list.filter(s => s.n === 'Doodlopend').every(s => s.a || s.b), out, ms: performance.now() - t0 };
    }""" % HAREN)
    print(r)
    assert r['n'] > 50 and r['names'], r
    for x in r['out']:
        assert x['est'] <= x['km'] * 1.06 and x['n'] <= 90 and not x['dood'], x
        assert x['g'] > x['s'], x
        assert x['est'] > x['km'] * 0.85, x


def test_strook_vult_onbekende_ondergrond_aan(desktop):
    desktop.route('**/api/interpreter**', lambda x: x.abort())
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      const S = %s, list = await gravelStrips(gravelArea(S, null, 16)), g = list.find(s => s.k === 'g'), z = list.find(s => s.k === 's');
      const mid = (s) => { const a = s.c[1], b = s.c[2]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
      return [stripAt(mid(g)), stripAt(mid(z)), stripAt([6.6071, 53.1702])];
    }""" % HAREN)
    assert r[:2] == ['g', 's'], r


def test_gravel_telt_zwaarder_dan_zand_en_zand_zwaarder_dan_asfalt(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => { const sc = Scorers.find(s => s.name === 'ondergrond'), t = { sport: 'gravel' };
      return [[5000, 0], [0, 5000], [0, 0]].map(([g, s]) => sc.score({ gravelM: g, softM: s, distance: 10000 }, t)); }""")
    assert r[0] > r[1] > r[2] == 0, r


def test_zoeken_met_gravel(phone):
    urls = []
    phone.on('request', lambda q: urls.append(q.url) if 'brouter.de' in q.url else None)
    open_app(phone)
    search(phone, '50 km gravel rustig')
    via = [u for u in urls if 'engineMode' not in u]
    assert len(via) >= 6 and all('profile=gravel' in u for u in via), urls
    assert 'km gravel' in phone.locator('.rcard').first.inner_text()


def test_pdok_uit_valt_terug(desktop):
    desktop.route('**/api.pdok.nl/**', lambda x: x.abort())
    desktop.route('**/api/interpreter**', lambda x: x.abort())
    open_app(desktop)
    search(desktop, '50 km gravel rustig')
    assert desktop.locator('.rcard').count() == 3


def test_getrapt_zoeken_vraagt_weinig_op(desktop):
    """OSM eerst voor het hele gebied; daarna alleen kleine controles bij het Kadaster, geen hele kaartvakjes."""
    urls = []
    desktop.on('request', lambda q: urls.append(q.url))
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      const S = %s, t0 = performance.now(), list = await gravelStrips(gravelArea(S, null, 100)), far = [];
      const before = list.filter(s => s.k === 'u').length;
      const tours = [0, 1, 2, 3].map(v => gravelTour(S, null, list, 100000, v, new Set()));
      for (const t of tours) far.push(Math.max(...t.strips.map(s => haversine(stripPoint(s, .5), [S.lng, S.lat]))) / 1000);
      const plan = performance.now() - t0;
      const rs = await gravelRoutes(S, null, { sport: 'gravel', distanceKm: 100 }, 4, () => {});
      return { n: list.length, before, far, est: tours.map(t => t.est / 1000), plan, ms: performance.now() - t0, paved: list.filter(s => s.k === 'p').length, checked: list.filter(s => s.checked).length, rs: rs.length };
    }""" % HAREN)
    print(r)
    pdok = [u for u in urls if 'pdok' in u]
    assert r['before'] > 100 and r['paved'] > 0 and r['rs'] == 4, r
    assert 0 < len(pdok) <= 96 and all('limit=50' in u for u in pdok), len(pdok)
    assert r['far'][1] > r['far'][0], r
    assert all(85 < x < 106 for x in r['est']), r


def test_strook_die_niet_te_rijden_is_valt_af(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => {
      const s = { c: [[6.6, 53.1], [6.61, 53.1]], len: 668 };
      return [covers({ coords: [[6.59, 53.1], [6.62, 53.1]] }, s), covers({ coords: [[6.59, 53.101], [6.62, 53.101]] }, s)];
    }""")
    assert r == [True, False]


def test_gebied_van_a_naar_b(desktop):
    """Ellips om A en B: alles erin is haalbaar binnen de afstand, en A en B liggen er altijd in."""
    open_app(desktop)
    r = desktop.evaluate("""() => {
      const A = {lat: 53.17, lng: 6.60}, out = [];
      for (const [B, km] of [[{lat: 53.14, lng: 6.82}, 50], [{lat: 52.52, lng: 6.09}, 110], [{lat: 53.0, lng: 6.56}, 20]]) {
        const g = gravelArea(A, B, km), a = [A.lng, A.lat], b = [B.lng, B.lat];
        out.push({ km, a: g.a, b: g.b, ends: inArea(g, a) && inArea(g, b), max: Math.max(...areaRing(g).map(p => haversine(a, p) + haversine(p, b))) * 1.3 / 1000 });
      }
      return out;
    }""")
    print(r)
    assert all(x['ends'] for x in r), r
    assert r[0]['max'] < 51 and r[1]['a'] * r[1]['b'] <= 28000 ** 2 * 1.01, r


def test_a_naar_b_gravel(desktop):
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      const A = {lat: 53.17, lng: 6.60}, B = {lat: 53.14, lng: 6.82}, g = gravelArea(A, B, 50), list = await gravelStrips(g), out = [];
      for (let v = 0; v < 4; v++) {
        const x = gravelTour(A, B, list, 50000, v, new Set()), side = x.strips.map(s => areaXY(g, stripPoint(s, .5))[1]);
        out.push({ est: x.est / 1000, zij: side.reduce((p, q) => p + q, 0) / side.length / 1000, van: haversine([A.lng, A.lat], [x.via[0].lng, x.via[0].lat]), tot: haversine([B.lng, B.lat], [x.via.at(-1).lng, x.via.at(-1).lat]) });
      }
      const c = await getABCandidates(A, B, { sport: 'gravel', distanceKm: 50 }, () => {}), d = await getABCandidates(A, B, { sport: 'gravel', distanceKm: 10 }, () => {});
      return { out, n: [c, d].map(l => l.filter(q => q.gravelFinder !== undefined).length) , ends: c.every(q => q.end) };
    }""")
    print(r)
    assert all(42 < x['est'] < 53 for x in r['out']), r
    assert r['out'][1]['zij'] * r['out'][3]['zij'] < 0, r
    assert r['n'][1] > 0 and r['ends'], r


def test_racefiets_lange_rustige_wegen(desktop):
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      const S = %s, t = { sport: 'road', distanceKm: 80, type: 'long', character: 'auto' }, list = await gravelStrips(gravelArea(S, null, 80, 'road'), 'road'), t0 = performance.now(), out = [];
      for (let v = 0; v < 4; v++) {
        const x = gravelTour(S, null, list, 80000, v, new Set(), t); let par = 0;
        x.strips.forEach((a, i) => x.strips.forEach((b, j) => { if (i < j && lineDist(stripPoint(a, .5), b.c) < 300) par++; }));
        out.push({ est: x.est / 1000, n: x.strips.length, via: x.via.length, km: x.strips.reduce((p, s) => p + s.len, 0) / 1000, slow: x.strips.filter(s => s.q < .6).length, par });
      }
      const kinds = [{ highway: 'tertiary', maxspeed: '60', surface: 'asphalt' }, { highway: 'unclassified', maxspeed: '30', surface: 'asphalt' }, { highway: 'tertiary', maxspeed: '80', surface: 'asphalt' }].map(roadQuality);
      return { n: list.length, out, kinds, ms: performance.now() - t0 };
    }""" % HAREN)
    print(r)
    assert r['kinds'][0] > r['kinds'][2] > r['kinds'][1], r
    for x in r['out']:
        assert 66 < x['est'] < 84 and x['par'] == 0 and x['via'] <= 48, r
        assert x['km'] > 35 and x['slow'] <= x['n'] / 3, r


def test_racefiets_zoeken_en_terugval(desktop):
    urls = []
    desktop.on('request', lambda q: urls.append(q.url) if 'brouter.de' in q.url else None)
    open_app(desktop)
    search(desktop, '60 km racefiets duurrit')
    assert len([u for u in urls if 'engineMode' not in u]) >= 5
    assert 'langs rustige wegen' in desktop.text_content('#status')
    assert desktop.evaluate("() => state.routes.every(r => r.flow >= 0)")
    desktop.route('**/api/interpreter**', lambda x: x.abort())
    desktop.evaluate("() => { delete stripMem.road; }")
    urls.clear()
    desktop.click('#btnGo')
    desktop.wait_for_function("() => !document.querySelector('#btnGo').disabled", timeout=30000)
    assert desktop.locator('.rcard').count() == 3 and all('engineMode' in u for u in urls), urls
    assert 'niet op te halen' in desktop.text_content('#status')


def test_racefiets_a_naar_b_met_omweg(desktop):
    open_app(desktop)
    r = desktop.evaluate("""async () => { const c = await getABCandidates(%s, {lat: 53.0, lng: 6.55}, { sport: 'road', distanceKm: 60, type: 'long', character: 'auto' }, () => {});
      return [c.filter(x => x.roadFinder !== undefined).length, c.every(x => x.end)]; }""" % HAREN)
    assert r[0] >= 1 and r[1], r


def test_racefiets_niet_over_gravel(desktop):
    """Uit de praktijk: rondje B had 6,3 km gravel voor een racefiets."""
    open_app(desktop)
    r = desktop.evaluate("""() => {
      const mk = (id, g, x0) => { const c = []; for (let i = 0; i < 400; i++) c.push([x0 + i * 1e-3, 53]); return { id, gravelM: g, softM: 0, distance: 79000, ascent: 60, coords: c, surface: { unpaved: g / 79000, paved: 1 - g / 79000 }, repeatShare: 0, stretch: { len: 5000 }, turnsPerKm: 1, street: 0, mainRoad: .4, cycleway: .4, offroad: 0, bigRoad: 0, flow: id === 2 ? .9 : .6 }; };
      return scoreAndPick([mk(1, 0, 6), mk(2, 6300, 7), mk(3, 0, 8), mk(4, 200, 9)], { sport: 'road', distanceKm: 80, type: 'long', hills: 'hilly' }).map(q => q.id).sort();
    }""")
    assert r == [1, 3, 4], r
