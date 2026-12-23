# Kroska Tools

Eigenständige, 100 % offline-fähige Progressive Web App (PWA) für Werkstatt, Hof und Baustelle – gebaut mit reinem Vanilla HTML5, CSS3 und JavaScript (ES Modules) ohne Frameworks, Bundler oder externe CDNs.

## Enthaltene Module

1. **1D-Verschnitt- & Zuschnittrechner (`tools/verschnitt.js`)**
   - Projektverwaltung (anlegen, umbenennen, duplizieren, löschen) und projektübergreifendes Werkstatt-Lager für Reststücke.
   - Einheit umschaltbar (`mm` / `cm`), Sägeblattbreite (Kerf), Stirnanschnitt für neue Stangen, Mindestlänge für nutzbare Reststücke.
   - Deterministischer 1D-Bin-Packing-Solver (vergleicht First-Fit Decreasing & Best-Fit Decreasing mit Reststück-Priorität).
   - Maßstabsgetreuer SVG-Schnittplan, direkte Übernahme nutzbarer Reststücke ins Lager und Schwarz-Weiß-Druckansicht für A4.
2. **Schüttgut- & Fuhrenrechner (`tools/schuettgut.js`)**
   - Beliebig viele Flächenabschnitte (Rechteck, Kreis, direkte Fläche) mit einheitlicher oder individueller Einbaudicke.
   - 6 praxisnahe Material-Presets (Richtwerte, vollständig editierbar + eigene Presets speicherbar).
   - Sicherheitszuschlag, Anhänger-/Fahrzeugvergleich (Nutzlast & optionales Ladevolumen inkl. begrenzendem Faktor), BigBags, Sackware, Bestellnotiz-Export und Projekt-Historie.
3. **Backup & Einstellungen (`core/backup.js`, `core/storage.js`)**
   - Lokale Datenhaltung unter `kroska_tools_v1`.
   - JSON-Export (`kroska-tools-backup-JJJJ-MM-TT.json`), strikt validierter JSON-Import mit Vorschau-Modal, 30-Tage-Backup-Erinnerung, Dark-/Light-Mode, Beispieldaten und Reset.

---

## 1. Lokal starten & Offline-Test

Starte einen einfachen lokalen Webserver **direkt im Projektordner**:

```bash
cd Anti-Projekte/Kroska-Tools
python3 -m http.server 8080
```

Öffne anschließend im Browser: `http://localhost:8080`

**Offline-Funktion prüfen:**
1. App einmal vollständig laden und unter **Backup & Einstellungen** prüfen, ob der Offline-Cache-Status **„Offline bereit“** anzeigt.
2. Im Browser (DevTools → Tab *Network* → *Offline* anhaken) oder durch Stoppen des Python-Servers (`Strg+C`) die Verbindung trennen.
3. Seite neu laden – alle Ansichten, Berechnungen, Icons und lokale Daten funktionieren vollständig ohne Netzwerk.
4. Auf iOS (Safari): Seite über HTTPS (z. B. GitHub Pages, lokaler Reverse-Proxy oder internes Hosting) öffnen → **Teilen** → **Zum Home-Bildschirm**.

---

## 2. Vorgehen bei Updates

Damit installierte Browser und iOS-PWAs neue Dateien sauber aus dem Cache aktualisieren:

1. In `sw.js` die Konstante `CACHE_VERSION` hochzählen, z. B.:
   ```js
   const CACHE_VERSION = 'kroska-tools-v1.0.1';
   ```
2. Falls neue Dateien (z. B. ein neues Tool-Modul) dazugekommen sind, deren relativen Pfad (`./tools/...`) in `PRECACHE_ASSETS` in `sw.js` eintragen.
3. Optional in `core/storage.js` ebenfalls `APP_VERSION` auf `'1.0.1'` anpassen.
4. Beim nächsten Öffnen erkennt die App den neuen Service Worker automatisch und zeigt unten den Banner **„Neue Version verfügbar – Aktualisieren“** an. Ein Klick aktiviert die neue Version und lädt die App neu.

---

## 3. Neues Tool-Modul ergänzen (in 4 Schritten)

Dank der zentralen Tool-Registry in `app.js` lässt sich z. B. ein Modul 3 (`tools/mein_tool.js`) sauber nachrüsten:

1. **Neue Moduldatei anlegen:** Erstelle `tools/mein_tool.js` und exportiere ein Tool-Objekt mit diesen Feldern:
   ```js
   export const meinTool = {
     id: 'mein_tool',
     title: 'Mein Rechner',
     subtitle: 'Kurze Beschreibung',
     iconSvg: '<svg viewBox="0 0 24 24" ...></svg>',
     exportKey: 'mein_tool',
     render(container, ctx) {
       // Modul-UI in container rendern; Daten via getModuleData('mein_tool') / setModuleData('mein_tool', data)
     },
     getSummaryBadge() {
       return 'Bereit';
     },
   };
   ```
2. **In `app.js` registrieren:** Das neue Modul oben in `app.js` importieren und in das Array `TOOL_REGISTRY` eintragen. Dashboard, Sidebar und Mobile-Navigation übernehmen das Tool automatisch.
3. **Standarddaten & Backup prüfen (optional):** Falls das neue Modul eigene Standardwerte benötigt, diese in `core/storage.js` in `createDefaultAppState()` unter `modules.mein_tool` ergänzen – JSON-Export und -Import sichern `modules` automatisch vollständig mit.
4. **Offline-Cache aktualisieren:** `./tools/mein_tool.js` in `sw.js` zu `PRECACHE_ASSETS` hinzufügen und `CACHE_VERSION` hochzählen.
