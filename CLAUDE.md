# Dodo Budget

Budget-app zonder build-stap: gewone HTML, CSS en JavaScript. GitHub Pages zet `main` online, dus elke push naar `main` staat na een minuut live.

- `app.js`: gegevens, schermen en vensters. `sync.js`: account en samenvoegen (Firebase). `herkenning.js`: screenshots lezen. `talen.js`: vertalingen. `sw.js`: offline en "Delen" op Android.
- `icon.svg` is de bron van het logo; de drie `icon-*.png` zijn daarvan gemaakt.
- De scripts delen één globale scope en laden in deze volgorde: `talen.js`, `herkenning.js`, `app.js`, `sync.js`.
- Code en commentaar zijn in het Nederlands, de tekst in de app is in het Engels en gaat door `T()`, met de vertalingen in `talen.js`.

## Werkwijze

1. Begin altijd van de nieuwste `main` (`git pull`), nooit van een oude lokale kopie. Op 20 december 2026 overschreef een upload van oude bestanden zo het account, de sync en de animaties.
2. Bij een fout: schrijf eerst een test in `tests/app.test.js` die hem aantoont.
3. Draai `node --test` voor je pusht (vereist `playwright`). GitHub draait dezelfde tests na elke push; bij een rood kruisje mailt GitHub je.
4. Een nieuw bestand moet in `index.html` én in de lijst van `sw.js`. De test bewaakt dat voor scripts. De versie in `sw.js` hoef je niet te verhogen: de app haalt altijd eerst de nieuwste bestanden op.

## Niet breken

- Gegevens staan in `localStorage` onder `mijn-budget-v1`. Verander het formaat alleen via `schoon()`, dat ook oude back-ups omzet. Verhoog bij een nieuw veld `versie` in `leegData()`, anders wist een toestel met een oudere app dat veld bij het synchroniseren.
- Bedragen zijn hele centen, nooit kommagetallen.
- Een wijziging gaat via `bewaar()` of `metTerug()` (met Undo), anders wordt ze niet gesynchroniseerd.
- Alles wat een gebruiker typt gaat door `esc()` voor het in HTML komt.
