# Architectuur

Trainingsrondje is een **statische website zonder eigen server**. Alles gebeurt in de browser van de gebruiker; externe diensten leveren de data. Dat houdt hosting gratis (GitHub Pages) en privacy eenvoudig: er wordt niets centraal opgeslagen.

## Bestanden en volgorde

De JavaScript-bestanden zijn gewone scripts die één globale scope delen. Ze worden in deze volgorde geladen (zie `index.html`) en die volgorde is belangrijk:

| Bestand | Rol |
|---|---|
| `js/basis.js` | Hulpfuncties (`$`, `esc`), opslag (`Store`: localStorage + cookie), voorkeuren (`prefs`, `src`), het trainingsobject (`state`) en training uit tekst of `.ics`. |
| `js/routes.js` | `orsRoundTrip`: één rondje bij openrouteservice; `trimSpurs`: heen-en-weertjes eruit; `getCandidates`: 5–8 kandidaten, bijgestuurd op afstand. |
| `js/data.js` | Context voor alle rondjes: weer (Open-Meteo, reserve MET Norway), stoplichten (Overpass, optioneel), vooraf ophalen zodra er een startpunt is, kleding en waarschuwingen. |
| `js/kenmerken.js` | `Enrichers`: functies die kenmerken op een rondje zetten (wegtype, wind per helft, afstand, ondergrond, gladgestreken hoogte, herhaling, stoplichten, rechte stukken, klim). |
| `js/keuze.js` | `Scorers` (gewicht hangt af van training en voorkeuren), `scoreAndPick` (beste drie die verschillen), `advise` (voor/nadelen), `buildPlan` (trainingsplan). |
| `js/ui.js` | Kaart (Leaflet), formulier, resultaten, hoogteprofiel, GPX, delen, instellingen, opstarten en de service worker. |

## Gegevensstroom

```
startpunt + training
   │
   ├─► vooraf: weer (en optioneel stoplichten) ophalen
   │
   ▼
getCandidates ──► orsRoundTrip ×5–8 ──► trimSpurs
   │
   ▼
loadContext (weer, stoplichten) ──► Enrichers (per rondje)
   │
   ▼
Scorers ──► scoreAndPick (3) ──► advise + buildPlan ──► renderResults (kaart, kaartjes)
```

## Uitbreiden

- **Nieuw kenmerk** (bijv. "aantal bruggen"): voeg een functie toe aan `Enrichers` in `js/kenmerken.js` die een veld op het rondje zet.
- **Meewegen in de keuze**: voeg een object toe aan `Scorers` in `js/keuze.js` met een `weight(t)` (0 = telt niet mee) en een `score(r, t, alle)` tussen 0 en 1.
- **Tonen**: voeg een regel toe in `advise` (voor/nadelen) of in de kaartjes in `js/ui.js`.
- **Andere databron**: zie hoe `fetchWeather` met een time-out terugvalt op `fetchMetNo`; volg dat patroon.

## Bekende beperkingen en volgende stappen

- **Sleutels in de code.** De sleutels voor openrouteservice en CARTO staan in `js/routes.js`. Netter is een kleine tussenserver (bijv. Cloudflare Worker) die de sleutels geheim houdt en het gebruik beperkt.
- **Eén routeplanner.** Valt openrouteservice uit, dan werkt het zoeken niet. Een tweede planner (bijv. GraphHopper) als reserve maakt het robuuster.
- **Geen modules.** Bewust: geen build-stap nodig. Bij verdere groei kan worden overgestapt op ES-modules (`<script type="module">`), ook zonder build-tools.
