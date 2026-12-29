# Trainingsrondje · van Start tot Finish

![Trainingsrondje](og-image.png)

**Een hardloop- of fietsrondje op maat van je training, vanaf waar je staat.**
Kies je sport, afstand en soort training. Trainingsrondje zoekt drie rondjes en laat per rondje zien hoe het past: hoogteprofiel, ondergrond, wind, afslagen, kledingadvies, een trainingsplan met tempo of vermogen per stuk, en een GPX-bestand voor je horloge of fietscomputer.

**Gebruiken:** [jeroenhut.github.io/rondje](https://jeroenhut.github.io/rondje/) (werkt op telefoon en computer, ook wereldwijd)

> **Bèta.** De app is nieuw en wordt in kleine stappen beter. Kijk je route altijd zelf na.

Trainingsrondje is een open source-project van [Van Start tot Finish](https://vanstarttotfinish.nl), het kanaal met parcoursverkenningen voor hardloopwedstrijden.

*English: Trainingsrondje plans running and cycling loops from your location, matched to your workout (easy run, intervals, long run, hill repeats). It shows elevation, surface, wind, turns, clothing advice, a pace/power plan and a GPX export. The interface is in Dutch; it works worldwide. Licensed GPL-3.0.*

---

## Van A naar B

Naast rondjes kan Trainingsrondje ook routes van A naar B plannen. Wil je verder dan de directe route, dan legt het tussenpunten links en rechts van de lijn A→B (een boog, een brede omweg of een slinger) en stelt de breedte van de omweg bij tot de route ongeveer de gevraagde lengte heeft.

## Wat het kan

| | |
|---|---|
| **Training kiezen** | Met knoppen of in gewone taal ("8 km, 3x5 min interval"), of uit je agenda (.ics). |
| **Startpunt** | Je GPS-locatie, een adres (wereldwijd) of een tik op de kaart. |
| **Drie rondjes** | Uit 5 of 8 kandidaten, gekozen op wat past bij je training. |
| **Soort route** | Snel (weinig afslagen en woonwijken), mooi & groen, of rustig. |
| **Per rondje** | Afstand, hoogtemeters (gladgestreken), hoogteprofiel met plek op de kaart, ondergrond langs de route, afslagen, voor- en nadelen. |
| **Trainingsplan** | Waar je je intervallen of heuvelherhalingen doet, met tempo of wattage aangepast voor wind en helling; warming-up, herstel en cooling-down. |
| **Weer** | Wind, temperatuur en kans op neerslag voor je vertrektijd; kledingadvies en waarschuwingen (gladheid, regen, onweer, hitte, donker). |
| **Meenemen** | GPX-download en een deel-link per rondje. |
| **Op je telefoon** | Zet de site op je beginscherm; werkt dan als app, ook met slecht bereik. |

Je instellingen (drempeltempo, FTP, gewicht) blijven op je eigen apparaat. Er is geen account en geen server.

## Hoe het werkt

1. **Rondjes maken.** Alle rondjes komen vooral van [BRouter](https://brouter.de), per sport en karakter afgesteld (`BR_OPT` in `js/routes.js`). [openrouteservice](https://openrouteservice.org) (HeiGIT) en [GraphHopper](https://www.graphhopper.com) leveren een enkel rondje ter vergelijking en nemen het over als BRouter uitvalt.
2. **Opschonen.** Korte heen-en-weertjes en mini-lusjes worden eruit geknipt; het hoogteprofiel wordt gladgestreken zodat ruis niet als klimmen telt.
3. **Beoordelen.** Elk rondje krijgt scores: afstand, hoogtemeters, ondergrond, afslagen, woonwijken, groen, rust, wind (eerst tegenwind), rechte stukken voor intervallen, de grootste klim. Hoe zwaar elk punt telt, hangt af van je training en voorkeuren.
4. **Kiezen.** De beste drie die genoeg van elkaar verschillen.
5. **Plannen.** Tempo of vermogen uit je drempeltempo of FTP, met een fietssnelheidsmodel (lucht- en rolweerstand) en vuistregels voor hardlopen in wind en op hellingen.

Meer uitleg staat op de [Over-pagina](https://jeroenhut.github.io/rondje/over.html) en in [docs/architectuur.md](docs/architectuur.md).

## Databronnen

| Bron | Waarvoor | Sleutel |
|---|---|---|
| [OpenStreetMap](https://www.openstreetmap.org) | Kaartdata, wegen, ondergrond | – |
| [openrouteservice](https://openrouteservice.org) (HeiGIT) | Rondjes, hoogte, wegkenmerken | ja, gratis |
| [BRouter](https://brouter.de) | Hoofdplanner voor racefiets, gravel en hardlopen | – |
| [GraphHopper](https://www.graphhopper.com) | Extra rondjes en reserve-routeplanner | ja, gratis |
| [OpenFreeMap](https://openfreemap.org) | Kaart (vector, via MapLibre; `js/kaart.js`) | – |
| [CARTO](https://carto.com/basemaps) | Reservekaart (daarna: OpenStreetMap) | ja, gratis |
| [Open-Meteo](https://open-meteo.com) | Weer per uur; hoogtekaart voor de heuvelzoeker; optioneel hoogte (Copernicus) | – |
| [MET Norway](https://api.met.no) | Reserve-weerbron | – |
| [Photon](https://photon.komoot.io) (komoot) | Adressen zoeken | – |
| [Mapterhorn](https://mapterhorn.com) | Maaiveldhoogtes, in Nederland uit het AHN (`js/hoogte.js`) | – |
| [PDOK TOP10NL](https://www.pdok.nl) | Controle of stroken echt gravel zijn (gravelzoeker, `js/gravel.js`) | – |
| [Overpass API](https://overpass-api.de) | Gravelstroken en rustige racefietswegen (`js/gravel.js`); stoplichten (optioneel, experimenteel) | – |
| [Leaflet](https://leafletjs.com) | Kaart in de browser | – |

## Zelf draaien

Het is een gewone statische website, zonder build-stap.

```bash
git clone https://github.com/jeroenhut/rondje.git
cd rondje
python3 -m http.server 8000
# open http://localhost:8000
```

Locatie en de offline-functie werken alleen via `https` of `localhost`.

**Eigen sleutels.** In `js/routes.js` staan ingebouwde sleutels voor openrouteservice, GraphHopper en CARTO. Ga je de app zelf hosten of veel gebruiken, maak dan je eigen gratis sleutels aan en vul die in (of in de app onder *Instellingen › Bronnen › Eigen API-sleutels*). Zie ook "Bekend en gepland" hieronder.

## Projectopbouw

```
index.html        de app (alleen HTML)
over.html         uitleg, bronnen, privacy
css/app.css       alle stijlen
js/basis.js       hulpfuncties, opslag, voorkeuren, training uit tekst/agenda
js/hoogte.js      maaiveldhoogtes uit hoogtetegels
js/routes.js      rondjes opvragen, afstellen en opschonen; klimmen en intervalstukken zoeken
js/gravel.js      gravelstroken en racefietswegen zoeken en combineren
js/data.js        weer, kleding, waarschuwingen, stoplichten, vooraf ophalen
js/kenmerken.js   kenmerken per rondje (hoogte, ondergrond, wind, afslagen …)
js/keuze.js       scores, kiezen, voor- en nadelen, trainingsplan
js/kaart.js       achtergrondkaart en reservekaarten
js/ui.js          kaart, formulier, resultaten, GPX, delen, opstarten
sw.js             service worker (offline, sneller laden)
assets/           logo van Van Start tot Finish
tests/            automatische tests met nepdata (Playwright + pytest)
docs/             achtergrond en architectuur
```

## Nieuwe versie uitbrengen

Verhoog na een wijziging het versienummer achter de css- en js-bestanden in `index.html` (`?v=…`) en `CACHE` in `sw.js`. Dan krijgen bezoekers meteen de nieuwe bestanden in plaats van een bewaarde oude versie.

## Testen

```bash
pip install -r tests/requirements.txt
python -m playwright install chromium
pytest tests
```

De tests gebruiken nepdata voor alle API's, dus ze verbruiken geen sleutels. Bij elke push draaien ze automatisch via GitHub Actions.

## Bijdragen

Ideeën, fouten of verbeteringen zijn welkom: open een [issue](https://github.com/jeroenhut/rondje/issues) of een pull request. Houd het graag eenvoudig: geen build-tools, geen frameworks, en draai de tests voordat je een pull request instuurt.

**Bekend en gepland**
- Sleutels uit de code halen via een kleine tussenserver (bijv. een Cloudflare Worker).
- Engelse versie van de interface.

## Licentie

[GNU General Public License v3.0](LICENSE) (GPL-3.0-or-later). Je mag de code gebruiken, aanpassen en delen; aangepaste versies die je verspreidt, moeten ook onder GPL-3.0 open source blijven.

Het logo van Van Start tot Finish (`assets/`) valt niet onder de GPL; alle rechten voorbehouden. Gebruik het niet in afgeleide versies.

Kaartdata © OpenStreetMap-bijdragers · routes © openrouteservice by HeiGIT · kaart © OpenFreeMap, OpenMapTiles en CARTO.
