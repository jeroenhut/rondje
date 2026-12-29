# Architectuur

Trainingsrondje is een **statische website zonder eigen server**. Alles gebeurt in de browser van de gebruiker; externe diensten leveren de data. Dat houdt hosting gratis (GitHub Pages) en privacy eenvoudig: er wordt niets centraal opgeslagen.

## Bestanden en volgorde

De JavaScript-bestanden zijn gewone scripts die één globale scope delen. Ze worden in deze volgorde geladen (zie `index.html`) en die volgorde is belangrijk:

| Bestand | Rol |
|---|---|
| `js/basis.js` | Hulpfuncties (`$`, `esc`), opslag (`Store`: localStorage + cookie), voorkeuren (`prefs`, `src`), het trainingsobject (`state`) en training uit tekst of `.ics`. |
| `js/hoogte.js` | Maaiveldhoogtes uit Mapterhorn-tegels (terrarium-codering, uitgelezen via een canvas), met Open-Meteo als reserve. |
| `js/routes.js` | Planners: `brouterRoute` (hoofdplanner, per sport en karakter afgesteld met `BR_OPT`/`brOpts`), `orsRoundTrip` en GraphHopper als aanvulling en reserve; `trimSpurs`: heen-en-weertjes eruit; `hillSpots`/`hillCombos`: klimmen zoeken en combineren; `intervalLoops`: rondje om een goed intervalstuk; `getCandidates` (rondjes) en `getABCandidates` (van A naar B). |
| `js/gravel.js` | Stroken zoeken en combineren: gravel (OpenStreetMap, gecontroleerd met TOP10NL) en rustige of doorgaande racefietswegen. `gravelTour` en `roadRing` kiezen de volgorde; klimmen doen mee als strook van het type `h`. |
| `js/data.js` | Context voor alle rondjes: weer (Open-Meteo, reserve MET Norway), wind en donker vóór het plannen (`setPlanWind`), stoplichten (Overpass, optioneel), vooraf ophalen van weer en stroken zodra er een startpunt is, kleding en waarschuwingen. |
| `js/kenmerken.js` | `Enrichers`: functies die kenmerken op een rondje zetten (wegtype, wind per helft, afstand, ondergrond, gladgestreken hoogte, herhaling, stoplichten, rechte stukken, klim, bekende wegen). `rememberRide`: gereden rondjes onthouden op het apparaat. |
| `js/keuze.js` | `Scorers` (gewicht hangt af van training en voorkeuren), `scoreAndPick` (beste drie die verschillen), `advise` (voor/nadelen), `buildPlan` (trainingsplan). |
| `js/kaart.js` | `baseMap`: achtergrondkaart OpenFreeMap (MapLibre als laag onder Leaflet, pas geladen als het nodig is), aangepast met `tuneStyle`; reserve: CARTO, dan OpenStreetMap. |
| `js/ui.js` | Kaart (Leaflet), formulier, resultaten, hoogteprofiel, GPX, delen, instellingen, opstarten en de service worker. |

## Gegevensstroom

```
startpunt + training
   │
   ├─► vooraf: weer, en bij gravel of racefiets alvast de stroken ophalen
   │
   ▼
getCandidates / getABCandidates
   ├─► gewone rondjes (BRouter, plus één of twee van ORS/GraphHopper)
   ├─► langs stroken en klimmen (gravel.js, hillSpots)
   └─► intervallen: tweede ronde om het beste stuk (intervalLoops)
   │        └─► eerste goede routes meteen op het scherm
   ▼
Enrichers (per route) ──► scoreAndPick ──► betterElevation (Mapterhorn) ──► opnieuw kiezen
   │
   ▼
advise + buildPlan ──► renderResults (kaart, kaartjes) ──► stoplichten, alleen langs de gekozen routes
```

## Uitbreiden

- **Nieuw kenmerk** (bijv. "aantal bruggen"): voeg een functie toe aan `Enrichers` in `js/kenmerken.js` die een veld op het rondje zet.
- **Meewegen in de keuze**: voeg een object toe aan `Scorers` in `js/keuze.js` met een `weight(t)` (0 = telt niet mee) en een `score(r, t, alle)` tussen 0 en 1.
- **Tonen**: voeg een regel toe in `advise` (voor/nadelen) of in de kaartjes in `js/ui.js`.
- **Andere databron**: zie hoe `fetchWeather` met een time-out terugvalt op `fetchMetNo`; volg dat patroon.

## Bekende beperkingen en volgende stappen

- **Sleutels in de code.** De sleutels voor openrouteservice, GraphHopper en CARTO staan in `js/routes.js`. BRouter en Mapterhorn hebben geen sleutel nodig, dus de eerste twee zijn alleen nog aanvulling en reserve. CARTO is sinds OpenFreeMap alleen nog reservekaart. Een tussenserver is de andere optie.
- **Openbare servers.** BRouter en Overpass draaien op vrijwilligerswerk met beperkte capaciteit. Houd het aantal verzoeken per zoekopdracht laag en hergebruik antwoorden (`stripWait`, `demMem`).
- **Geen modules.** Bewust: geen build-stap nodig. Bij verdere groei kan worden overgestapt op ES-modules (`<script type="module">`), ook zonder build-tools.
