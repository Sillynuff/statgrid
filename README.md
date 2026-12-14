# ⚡ Statgrid – bygg Norges kraftnett

Et 3D-strategispill på et heksagonalt brett om å bygge ut kraftsystemet i Norge, fra de første lyspærene i Kristiania i 1900 til et elektrifisert Norge i 2050.

## Kom i gang

```bash
npm install
npm run dev        # åpner på http://localhost:5173
npm run build      # produksjonsbygg i dist/ (statiske filer, kan legges på hvilken som helst webserver)
```

## Spillet

**Kampanje (5 kapitler)**, der nettet du bygger følger med videre:

| Kapittel | Periode | Tema |
|---|---|---|
| 1. Lyset kommer | 1900–1920 | Første kraftverk og 22 kV-linjer på Østlandet. Rjukan-kontrakten. Guidet opplæring. |
| 2. Industrieventyret | 1920–1950 | Smelteverk på Vestlandet, høyere spenning over lengre avstander. |
| 3. Samkjøringen | 1950–1980 | Ett nasjonalt nett fra Oslo til Tromsø, 300/420 kV, Sverige, stormer og N-1. |
| 4. Kraftmarkedet | 1980–2015 | HVDC-kabler, eksport og import, tørrår, gass og vind, kraft til sokkelen. |
| 5. Det grønne skiftet | 2015–2050 | Datasentre, batterifabrikker, havvind, energikrise og fornybarmål. |

Hvert kapittel har hovedmål og to stjernemål (1–3 ★). Du kan alltid prøve et kapittel på nytt eller fortsette likevel.

**Fri modus** lar deg velge startår (1900, 1950, 1990 eller 2020) og vanlig eller ubegrenset budsjett.

## Kraftsystemfaget i spillet

- **Balanse:** Produksjon må dekke forbruk hver uke. Underskudd gir strømbrudd, avbruddskostnad (KILE) og lavere omdømme.
- **Økonomisk lastfordeling:** En min-cost-flow-løser velger billigste produksjon innenfor linjekapasitetene, slik at flaskehalser oppstår naturlig.
- **Vannkraft:** Elvekraft bygges på elvene og følger vannføringen (vårflom, lite om vinteren). Magasinkraft lagrer vann og har en *vannverdi* som stiger når magasinet tømmes.
- **Spenningsnivåer:** 22 / 66 / 132 / 300 / 420 kV og HVDC. Høyere spenning gir mer kapasitet, lengre rekkevidde og lavere tap. Lange sjøstrekninger krever HVDC.
- **N-1:** Analysen sjekker om kundene fortsatt får strøm hvis en hvilken som helst linje faller ut (dimensjonerende vinterlast). Stormer slår ut linjer, og et masket nett tåler det.
- **Utenlandsforbindelser:** Sverige, Finland, Danmark, Nederland, Tyskland og Storbritannia har egne priser. Kraften flyter dit prisen er høyest.
- **Byggetid og vekst:** Forbruket vokser hvert år, og linjer og kraftverk tar tid å bygge. Planlegg i forkant.

Tallene er forenklet for spillbarhetens skyld, men proporsjonene og prinsippene følger virkeligheten.

## Kontroller

| | |
|---|---|
| Venstre-dra / WASD | Flytt kartet |
| Scroll | Zoom |
| Høyre-dra | Roter |
| `1`–`6` | Kraftverk (elv, magasin, vind, havvind, sol, gass) |
| `Z X C V B N` | Linjer (22, 66, 132, 300, 420 kV, HVDC) |
| `Mellomrom` | Pause/start · `+`/`-` endrer fart |
| `L` / `F` | Belastnings- og N-1-visning |
| `Esc` | Avbryt / meny · `H` hjelp |

Du kan bygge mens spillet står på pause. Når du trekker en linje og klikker på tomt land, settes det automatisk inn en transformatorstasjon, og linja fortsetter derfra.

## Kodestruktur

```
src/
  main.ts              Oppstart, App (tittelskjerm, lagring, spillhendelser, hovedløkke)
  session.ts           Det som bare trengs i et spill (simulering + spill-UI). Lastes dynamisk.
  perf.ts              Tidsmålinger for oppstarten (legg til ?perf i adressen)
  audio.ts             Syntetiserte lydeffekter (WebAudio)
  data/geo.ts          Kystlinje, grenser, fjorder, byer, industri, utenlandsmarkeder, historikk
  world/               Uten three.js: projeksjon, heksagonmatematikk (hex.ts), støy, terrenggenerator
  sim/                 Uten three.js: simuleringen, kan kjøres i Node
    config.ts          Teknologikatalog (kraftverk, spenningsnivåer, kurver for forbruk/tilsig)
    flow.ts            Min-cost-flow-løser (markedsklarering med nettbegrensninger)
    game.ts            Spilltilstand, bygging, ukessimulering, økonomi, hendelser, N-1
    campaign.ts        Kapitler og mål
    tutorialMap.ts     Opplæringsbrettet (Kongsberg og Skien)
  render/              Three.js
    world.ts           Scene, kamera, byer, linjer, noder, båter og koblingen til spillet
    terrainMesh.ts     Heksagonbrikkene, elvebånd, vann og skum
    decor.ts           Trær, fjell, steiner, busker og åkre (instanser, trærne svaier)
    life.ts            Sauer, kyr, rein, folk og måker
    town.ts            Hus, tak, kirker, brygger og båter
    plants.ts          Kraftverk og stasjoner på sekskantsokler
    models.ts          Vindturbiner, industri, utenlandsforbindelser, master
  ui/                  HUD, verktøy, etiketter, menyer og opplæring
tests/                 Vitest: heksmatte, flytløser, spillregler, balanse og arkitekturregler
scripts/               Hjelpeverktøy: ASCII-kart, bot gjennom hele kampanjen, balanse, skjermbilder (Edge)
```

### Lasting

Bygget deles i tre filer:

| Fil | Innhold | Når |
|---|---|---|
| `three-*.js` | three.js (ca. 130 kB komprimert) | Ved oppstart. Endres sjelden, så den ligger i hurtigbufferen mellom oppdateringer. |
| `index-*.js` | Terreng, 3D-verden, meny | Ved oppstart |
| `session-*.js` | Simuleringen og spill-grensesnittet | I bakgrunnen mens menyen vises |

`npm run size` sjekker at første lasting holder seg under 200 kB og spillmotoren under 45 kB (gzip).

## Utvikling

```bash
npm run dev           # utviklingsserver på http://localhost:5173
npm test              # tester (vitest), under ett sekund
npm run test:watch    # tester som kjøres på nytt ved endringer
npm run typecheck     # typesjekk av src, tester og skript
npm run check         # alt som CI kjører: typesjekk, tester, bygg og størrelsesbudsjett
npm run sim:test      # seks år med Kristiania-nettet, skriver ut økonomi og forsyning
npm run sim:bot       # bot spiller hele kampanjen til 2050 (ytelse og kjørefeil)
npm run sim:balance   # kvalitet på byggeplasser per region
npm run map:ascii     # kartet som ASCII
npm run shot          # skjermbilder via Edge (krever at npm run dev kjører)
```

**CI:** Hver push og pull request kjører `npm run check` (`.github/workflows/ci.yml`). Push til `main` kjører den samme sjekken før publisering til GitHub Pages, så ingenting publiseres hvis noe feiler.

**Regler som testene passer på**

- `sim/`, `world/` og `data/` importerer aldri three.js, `render/` eller `ui/`. Simuleringen må kunne kjøres i Node (bot, tester, balanseskript).
- `main.ts` og menyen importerer ikke simuleringen direkte. Den hentes gjennom `loadSession()`, slik at tittelskjermen laster raskt.

**Konvensjoner**

- All tekst i spillet og kommentarer i koden er på norsk.
- Endrer du noe som gjør gamle lagringer ugyldige (for eksempel kartet), øker du versjonen i `SAVE_KEY` og `SNAP_KEY` i `main.ts`.
- Mye på kartet tegnes som instanser (én tegneoperasjon per type). Legg nye typer pynt eller figurer inn på samme måte i `decor.ts` eller `life.ts`.
- `?perf` i adressen skriver ut hvor lang tid hvert oppstartssteg tar.

Fremdrift lagres automatisk i nettleseren (localStorage).
