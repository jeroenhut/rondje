from conftest import open_app, search

HAREN = "{lat: 53.17, lng: 6.60}"


def test_stroken_en_route(desktop):
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      const S = %s, list = await gravelStrips(S, 12500), t0 = performance.now(), out = [];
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
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      const S = %s, list = await gravelStrips(S, 5000), g = list.find(s => s.k === 'g'), z = list.find(s => s.k === 's');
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
