"""Nepdata voor de tests: routes, stoplichten, weer, adressen en kaarttegels.
Zo draaien de tests zonder echte API's (en zonder sleutels te verbruiken)."""
import json, math, random, time, re, urllib.parse

def fake_route(body):
    b = json.loads(body)
    lng, lat = b['coordinates'][0]
    if 'options' in b:
        L = b['options']['round_trip']['length']; seed = b['options']['round_trip']['seed']
    else:
        # route langs tussenpunten (heuvelzoeker): lengte ≈ omtrek × 1,3
        cs = b['coordinates']; L = 0
        for (x1, y1), (x2, y2) in zip(cs, cs[1:]):
            L += math.hypot((x2 - x1) * 111320 * math.cos(math.radians(y1)), (y2 - y1) * 110540)
        L *= 1.3; seed = 9
    rnd = random.Random(seed)
    # loop with radius so perimeter ~ L*rnd factor
    f = 0.85 + rnd.random() * 0.3
    R = L * f / (2 * math.pi)
    ang0 = rnd.random() * 6.28
    cx = lng + R * math.cos(ang0) / (111320 * math.cos(math.radians(lat)))
    cy = lat + R * math.sin(ang0) / 110540
    pts = []
    for i in range(121):
        a = ang0 + math.pi + i / 120 * 2 * math.pi
        x = cx + R * math.cos(a) / (111320 * math.cos(math.radians(lat))) * (1 + 0.15 * math.sin(3 * a + seed))
        y = cy + R * math.sin(a) / 110540
        ele = 10 + seed * 6 * (1 + math.sin(a * 2 + seed))
        pts.append([x, y, ele])
    pts[-1] = pts[0][:]
    # heen-en-weertje van ±2 punten bij index 30 (zoals ORS soms doet)
    spur = [[pts[30][0] + 0.0004, pts[30][1] + 0.0003, pts[30][2]], [pts[30][0] + 0.0008, pts[30][1] + 0.0006, pts[30][2]]]
    pts = pts[:31] + spur + [spur[0][:], pts[30][:]] + pts[31:]
    asc = sum(max(0, pts[i][2] - pts[i-1][2]) for i in range(1, len(pts)))
    dist = L * f
    paved = 0.95 - seed * 0.12
    return {"type": "FeatureCollection", "features": [{"type": "Feature", "geometry": {"type": "LineString", "coordinates": pts},
        "properties": {"ascent": asc, "descent": asc, "summary": {"distance": dist, "duration": dist / 3},
        "segments": [{"steps": [{"type": (k * 3 + seed) % 8, "way_points": [k * 4, k * 4 + 4], "instruction": "Sla af naar Teststraat " + str(k)} for k in range(31)]}],
        "extras": {"waytype": {"values": [[0, 50, 2], [50, 80, 3 if seed % 2 else 6], [80, 124, 2]]}, "green": {"values": [[0, 124, seed + 3]]}, "surface": {"values": [[0, 40, 3], [40, 70, 10], [70, 90, 0], [90, 124, 3]], "summary": [{"value": 3, "distance": dist * paved, "amount": paved * 100}, {"value": 10, "distance": dist * (1 - paved), "amount": (1 - paved) * 100}]}}}}]}



def dem_height(X, Y):
    """Hoogte (m) op Web Mercator-positie X, Y (0..1): heuvels van 80 m, ongeveer 3,5 km uit elkaar."""
    import numpy as np
    return 45 + 40 * np.sin(X * 2 * np.pi * 7000) * np.cos(Y * 2 * np.pi * 7000)


def handle_external(route, u):
    """Geeft True terug als dit verzoek is afgehandeld met nepdata."""
    if 'tiles.mapterhorn.com' in u:
        # hoogtetegel (terrarium, verliesvrij webp): golvend land dat over de tegelranden doorloopt
        import io
        import numpy as np
        from PIL import Image
        z, x, y = map(int, re.search(r'/(\d+)/(\d+)/(\d+)\.webp', u).groups())
        X = (x + (np.arange(512) + .5) / 512) / 2 ** z; Y = (y + (np.arange(512) + .5) / 512) / 2 ** z
        v = dem_height(X[None, :], Y[:, None]) + 32768
        px = np.stack([np.floor(v / 256), np.floor(v) % 256, np.floor((v % 1) * 256)], -1).astype('uint8')
        b = io.BytesIO(); Image.fromarray(px, 'RGB').save(b, 'WEBP', lossless=True, exact=True)
        route.fulfill(status=200, content_type='image/webp', body=b.getvalue())
        return True
    if 'open-meteo.com/v1/elevation' in u:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        lats = [float(x) for x in q['latitude'][0].split(',')]; lons = [float(x) for x in q['longitude'][0].split(',')]
        ele = [40 + 150 * max(0, math.sin(la * 300) * math.cos(lo * 200)) for la, lo in zip(lats, lons)]
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'elevation': ele}))
        return True
    if 'api.pdok.nl' in u:
        # wegenraster van 1 km: om en om verhard, half verhard en onverhard, plus een doodlopende gravelstrook en een voetpad
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        w, s, e, n = map(float, q['bbox'][0].split(','))
        fs = []
        def weg(i, a, b, v, h='gemengd verkeer', naam=None):
            pts = [[a[0] + (b[0] - a[0]) * k / 4, a[1] + (b[1] - a[1]) * k / 4] for k in range(5)]
            fs.append({'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': pts}, 'properties': {'lokaal_id': i, 'verhardingstype': v, 'hoofdverkeersgebruik': h, 'naam': naam, 'status': 'in gebruik'}})
        X, Y = 0.015, 0.009
        for i in range(math.floor(w / X), math.ceil(e / X) + 1):
            for j in range(math.floor(s / Y), math.ceil(n / Y) + 1):
                p = [i * X, j * Y]
                weg('h%d.%d' % (i, j), p, [p[0] + X, p[1]], ['verhard', 'half verhard', 'verhard', 'onverhard', 'verhard'][(i + 2 * j) % 5])
                weg('v%d.%d' % (i, j), p, [p[0], p[1] + Y], ['verhard', 'verhard', 'half verhard', 'verhard'][(3 * i + j) % 4])
                weg('d%d.%d' % (i, j), p, [p[0] + X / 2, p[1] + Y / 2], 'half verhard', naam='Doodlopend')
                weg('f%d.%d' % (i, j), p, [p[0] + X, p[1] + Y], 'half verhard', 'voetgangers')
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'type': 'FeatureCollection', 'features': fs, 'links': []}))
        return True
    if 'brouter.de' in u:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
        pts = [[float(x) for x in p.split(',')] for p in q['lonlats'][0].split('|')]
        if len(pts) == 1:
            body = {'coordinates': pts, 'options': {'round_trip': {'length': float(q['roundTripDistance'][0]) * 5.2, 'seed': int(q['direction'][0]) % 9 + 1}}}
        else:
            body = {'coordinates': pts}
        f = fake_route(json.dumps(body))['features'][0]
        coords = f['geometry']['coordinates']; pr = f['properties']
        hdr = ["Longitude", "Latitude", "Elevation", "Distance", "CostPerKm", "ElevCost", "TurnCost", "NodeCost", "InitialCost", "WayTags", "NodeTags", "Time", "Energy"]
        msgs = [hdr]
        for k in range(10, len(coords), 10):
            c = coords[k]
            tags = 'highway=track surface=gravel' if 40 <= k < 70 else 'highway=secondary surface=asphalt'
            # net als de echte server: de geschatte klassen staan er alleen als het profiel ernaar kijkt
            if 'consider_forest=1' in u or 'prefer_forests=1' in u: tags += ' estimated_forest_class=%d' % (6 if 40 <= k < 120 else 1)
            if 'consider_noise=1' in u and k >= 150: tags += ' estimated_noise_class=3'
            msgs.append([str(round(c[0] * 1e6)), str(round(c[1] * 1e6)), '5', '300', '1000', '0', '0', '0', '0', tags, '', '60', '100'])
        props = {'track-length': str(round(pr['summary']['distance'])), 'filtered ascend': str(round(pr['ascent'])), 'total-time': str(round(pr['summary']['duration'])),
                 'messages': msgs, 'voicehints': [[k * 4, [2, 5, 3, 6, 14][k % 5], 2, 100, 90] for k in range(1, 28)]}
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'type': 'FeatureCollection', 'features': [{'type': 'Feature', 'properties': props, 'geometry': {'type': 'LineString', 'coordinates': coords}}]}))
        return True
    if 'graphhopper.com' in u:
        b = json.loads(route.request.post_data)
        body = {'coordinates': [b['points'][0]], 'options': {'round_trip': {'length': b.get('round_trip.distance', 20000), 'seed': (b.get('round_trip.seed') or 7) % 9 + 1}}}
        f = fake_route(json.dumps(body))['features'][0]
        coords = f['geometry']['coordinates']; pr = f['properties']
        path = {'distance': pr['summary']['distance'], 'time': pr['summary']['duration'] * 1000, 'ascend': pr['ascent'], 'descend': pr['descent'],
                'points': {'type': 'LineString', 'coordinates': coords},
                'details': {'surface': [[0, 60, 'asphalt'], [60, 90, 'gravel'], [90, len(coords) - 1, 'asphalt']], 'road_class': [[0, 70, 'secondary'], [70, len(coords) - 1, 'cycleway']]},
                'instructions': [{'sign': (k % 5) - 2, 'interval': [k * 4, k * 4 + 4], 'text': 'Ga naar Graafweg ' + str(k)} for k in range(30)]}
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'paths': [path]}))
        return True
    if 'heigit' in u and 'directions' in u:
        route.fulfill(status=200, content_type='application/json', body=json.dumps(fake_route(route.request.post_data)))
        return True
    if 'overpass' in u and '"highway"="tertiary"' in urllib.parse.unquote_plus(u):
        # racefiets: wegenraster van 3 km; elke tertiary heeft een fietspad op 20 m ernaast; dorpswegen met 30 km/u
        q = urllib.parse.unquote_plus(u)
        s, w, n, e = map(float, re.search(r'\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)', q).groups())
        X, Y = 0.045, 0.027; els = []
        def rd(a, b, **tags):
            els.append({'type': 'way', 'id': len(els), 'tags': dict(surface='asphalt', **tags), 'geometry': [{'lon': a[0] + (b[0] - a[0]) * k / 4, 'lat': a[1] + (b[1] - a[1]) * k / 4} for k in range(5)]})
        for i in range(math.floor(w / X), math.ceil(e / X)):
            for j in range(math.floor(s / Y), math.ceil(n / Y)):
                p = [i * X, j * Y]
                if (i + j) % 2:
                    rd(p, [p[0] + X, p[1]], highway='tertiary', maxspeed='60'); rd([p[0], p[1] + 0.0002], [p[0] + X, p[1] + 0.0002], highway='cycleway')
                rd(p, [p[0], p[1] + Y], highway='unclassified', maxspeed='30' if (i + 2 * j) % 3 == 0 else '60')
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'elements': els}))
        return True
    if 'overpass' in u and 'out ids' in urllib.parse.unquote_plus(u):
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'elements': [{'type': 'way', 'id': k} for k in range(0, 400, 7)]}))
        return True
    if 'overpass' in u and 'fine_gravel' in urllib.parse.unquote_plus(u):
        # zelfde raster als bij PDOK: gravel met tag, veldwegen zonder tag (soms verhard volgens PDOK), en zand
        q = urllib.parse.unquote_plus(u)
        ring = list(map(float, re.search(r'poly:"([^"]+)"', q).group(1).split()))
        s, n, w, e = min(ring[::2]), max(ring[::2]), min(ring[1::2]), max(ring[1::2])
        X, Y = 0.015, 0.009; els = []
        def way(i, a, b, tags):
            els.append({'type': 'way', 'id': i, 'tags': dict(highway='track', **tags), 'geometry': [{'lon': a[0] + (b[0] - a[0]) * k / 4, 'lat': a[1] + (b[1] - a[1]) * k / 4} for k in range(5)]})
        for i in range(math.floor(w / X), math.ceil(e / X)):
            for j in range(math.floor(s / Y), math.ceil(n / Y)):
                p = [i * X, j * Y]; h = (i + 2 * j) % 5
                if h in (1, 3): way(len(els), p, [p[0] + X, p[1]], {'surface': 'gravel' if h == 1 else 'sand'})
                if (3 * i + j) % 4 in (2, 3): way(len(els), p, [p[0], p[1] + Y], {})
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'elements': els}))
        return True
    if 'overpass' in u and 'data=' in u:
        q = urllib.parse.unquote_plus(route.request.url.split('data=',1)[1])
        line = list(map(float, re.search(r'around:\d+,([-\d.,]+)\)', q).group(1).split(',')))
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'elements': [{'type': 'node', 'id': k, 'lat': line[2 * k], 'lon': line[2 * k + 1]} for k in range(5, 8)]}))
        return True
    if 'open-meteo' in u:
        now = int(time.time()) // 3600 * 3600
        hrs = [now + 3600 * k for k in range(-6, 48)]
        H = {'time': hrs, 'temperature_2m': [1.5 - 0.1 * k for k in range(len(hrs))], 'apparent_temperature': [-2.5 - 0.1 * k for k in range(len(hrs))],
             'precipitation_probability': [70 if 8 <= k <= 10 else 20 for k in range(len(hrs))], 'precipitation': [0.6 if k < 4 or 8 <= k <= 10 else 0 for k in range(len(hrs))],
             'weather_code': [61 if 8 <= k <= 10 else 3 for k in range(len(hrs))], 'wind_speed_10m': [22] * len(hrs), 'wind_direction_10m': [240] * len(hrs),
             'wind_gusts_10m': [38] * len(hrs), 'dew_point_2m': [0.5] * len(hrs), 'snowfall': [0] * len(hrs)}
        day0 = now - (now % 86400)
        D = {'time': [day0 + 86400 * k for k in range(-1, 3)], 'sunrise': [day0 + 86400 * k + 7 * 3600 for k in range(-1, 3)], 'sunset': [day0 + 86400 * k + 15 * 3600 for k in range(-1, 3)]}
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'utc_offset_seconds': 3600, 'current': {'wind_speed_10m': 22.5, 'wind_direction_10m': 240, 'wind_gusts_10m': 38, 'temperature_2m': 1.5, 'apparent_temperature': -2.5}, 'hourly': H, 'daily': D}))
        return True
    if 'photon.komoot' in u:
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'features': [{'geometry': {'coordinates': [6.566, 53.219]}, 'properties': {'name': 'Grote Markt', 'city': 'Groningen', 'country': 'Nederland'}}]}))
        return True
    if 'tile.openstreetmap' in u or 'cartocdn' in u:
        # grey tile
        route.fulfill(status=200, content_type='image/svg+xml', body='<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e8ebe4" stroke="#d5d9cf"/></svg>')
        return True
    return False
