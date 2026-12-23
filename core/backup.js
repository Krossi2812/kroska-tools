/**
 * core/backup.js
 * JSON-Export, strikte Import-Validierung mit Bestätigungs-Modal,
 * Offline-Status-Anzeige, Beispieldaten und Reset.
 */

import {
  APP_ID,
  APP_VERSION,
  BACKUP_REMINDER_DAYS,
  SCHEMA_VERSION,
  getBackupReminderStatus,
  loadAppState,
  loadSampleData,
  resetAllData,
  saveAppState,
  updateSettings,
} from './storage.js';
import {
  escapeHtml,
  formatDateTime,
  showConfirm,
  showToast,
} from './ui.js';

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Erstellt das normierte JSON-Backup-Objekt.
 */
export function createBackupPayload() {
  const state = loadAppState();
  const exportedAt = new Date().toISOString();
  return {
    app: APP_ID,
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    settings: {
      ...state.settings,
      lastExportAt: exportedAt,
    },
    modules: JSON.parse(JSON.stringify(state.modules)),
  };
}

/**
 * Lädt das JSON-Backup als Datei kroska-tools-backup-YYYY-MM-DD.json herunter.
 */
export function downloadBackup() {
  const payload = createBackupPayload();
  const datePart = payload.exportedAt.slice(0, 10);
  const filename = `kroska-tools-backup-${datePart}.json`;

  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  updateSettings({ lastExportAt: payload.exportedAt });
  showToast(`Backup gespeichert (${filename}).`, 'success');
}

/**
 * Validiert eine importierte Backup-Datei strikt.
 * @param {unknown} data
 * @returns {{ valid: true, data: object } | { valid: false, error: string }}
 */
export function validateBackupObject(data) {
  if (!isPlainObject(data)) {
    return { valid: false, error: 'Die Datei enthält kein gültiges JSON-Objekt.' };
  }

  if (data.app !== APP_ID) {
    return {
      valid: false,
      error: `Ungültige App-Kennung ("${String(data.app ?? '')}"). Erwartet wird "${APP_ID}".`,
    };
  }

  if (
    typeof data.schemaVersion !== 'number' ||
    !Number.isInteger(data.schemaVersion) ||
    data.schemaVersion < 1 ||
    data.schemaVersion > SCHEMA_VERSION
  ) {
    return {
      valid: false,
      error: `Nicht unterstützte Schema-Version (${String(data.schemaVersion)}). Unterstützt: 1 bis ${SCHEMA_VERSION}.`,
    };
  }

  if (typeof data.exportedAt !== 'string' || Number.isNaN(Date.parse(data.exportedAt))) {
    return { valid: false, error: 'Ungültiges oder fehlendes Exportdatum ("exportedAt").' };
  }

  if (!isPlainObject(data.settings)) {
    return { valid: false, error: 'Bereich "settings" fehlt oder ist ungültig.' };
  }

  if (
    data.settings.theme !== undefined &&
    data.settings.theme !== 'dark' &&
    data.settings.theme !== 'light'
  ) {
    return { valid: false, error: 'Ungültiger Wert für "settings.theme".' };
  }

  if (!isPlainObject(data.modules)) {
    return { valid: false, error: 'Bereich "modules" fehlt oder ist ungültig.' };
  }

  // Modul 1: Verschnitt prüfen (falls vorhanden)
  if (data.modules.verschnitt !== undefined) {
    const v = data.modules.verschnitt;
    if (!isPlainObject(v)) {
      return { valid: false, error: 'Moduldaten "verschnitt" sind ungültig.' };
    }
    if (!Array.isArray(v.projects) || !Array.isArray(v.remnantStock)) {
      return {
        valid: false,
        error: 'Modul "verschnitt" muss gültige Listen für Projekte und Reststücke enthalten.',
      };
    }
    for (const p of v.projects) {
      if (
        !isPlainObject(p) ||
        typeof p.id !== 'string' ||
        typeof p.name !== 'string' ||
        !Array.isArray(p.materials) ||
        !Array.isArray(p.demands)
      ) {
        return {
          valid: false,
          error: 'Mindestens ein Verschnitt-Projekt im Backup hat ein ungültiges Format.',
        };
      }
    }
  }

  // Modul 2: Schüttgut prüfen (falls vorhanden)
  if (data.modules.schuettgut !== undefined) {
    const s = data.modules.schuettgut;
    if (!isPlainObject(s)) {
      return { valid: false, error: 'Moduldaten "schuettgut" sind ungültig.' };
    }
    if (
      !Array.isArray(s.presets) ||
      !Array.isArray(s.sections) ||
      !Array.isArray(s.history)
    ) {
      return {
        valid: false,
        error: 'Modul "schuettgut" muss gültige Listen für Presets, Abschnitte und Historie enthalten.',
      };
    }
    for (const preset of s.presets) {
      if (
        !isPlainObject(preset) ||
        typeof preset.id !== 'string' ||
        typeof preset.name !== 'string' ||
        typeof preset.density !== 'number' ||
        typeof preset.compaction !== 'number'
      ) {
        return {
          valid: false,
          error: 'Mindestens ein Material-Preset im Backup hat ein ungültiges Format.',
        };
      }
    }
  }

  return { valid: true, data };
}

/**
 * Erstellt eine Übersicht über den Inhalt eines validierten Backups.
 */
export function summarizeBackup(data) {
  const verschnitt = data.modules.verschnitt || { projects: [], remnantStock: [] };
  const schuettgut = data.modules.schuettgut || { presets: [], sections: [], history: [] };
  const customPresets = schuettgut.presets.filter((p) => !p.isDefault).length;

  return {
    exportedAt: formatDateTime(data.exportedAt),
    projectCount: verschnitt.projects.length,
    remnantCount: verschnitt.remnantStock.length,
    presetCount: schuettgut.presets.length,
    customPresetCount: customPresets,
    historyCount: schuettgut.history.length,
  };
}

/**
 * Rendert die Ansicht "Backup & Einstellungen".
 */
export function renderBackupView(container, ctx) {
  const state = loadAppState();
  const reminder = getBackupReminderStatus();
  const offline = ctx.getOfflineStatus();

  const verschnitt = state.modules.verschnitt;
  const schuettgut = state.modules.schuettgut;

  const statusBadgeClass =
    offline.state === 'ready'
      ? 'badge badge-accent'
      : offline.state === 'loading'
        ? 'badge badge-warning'
        : 'badge';

  container.innerHTML = `
    <div class="stack">
      ${
        reminder.overdue
          ? `
        <div class="alert alert-warning" role="alert">
          <div>
            <strong>Backup-Erinnerung:</strong> Dein letzter Export liegt ${reminder.daysSinceExport} Tage zurück (mehr als ${BACKUP_REMINDER_DAYS} Tage). Sichere deine Werkstattdaten am besten jetzt als JSON-Datei.
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="backup-alert-export-btn">Jetzt sichern</button>
        </div>
      `
          : ''
      }

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">System &amp; Offline-Status</h2>
            <p class="card-subtitle">Lokale PWA-Installation ohne Cloud-Zwang</p>
          </div>
          <span class="${statusBadgeClass}">${escapeHtml(offline.label)}</span>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">App-Version</span>
            <span class="kpi-value">v${escapeHtml(APP_VERSION)}</span>
            <span class="kpi-sub">${escapeHtml(offline.cacheVersion || 'Cache-Stand aktiv')}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Offline-Cache</span>
            <span class="kpi-value">${escapeHtml(offline.label)}</span>
            <span class="kpi-sub">${escapeHtml(offline.detail)}</span>
          </div>
          <div class="kpi-card ${reminder.overdue ? 'warning' : ''}">
            <span class="kpi-label">Letztes Backup</span>
            <span class="kpi-value" style="font-size:1.08rem;">${escapeHtml(formatDateTime(state.settings.lastExportAt))}</span>
            <span class="kpi-sub">${
              state.settings.lastExportAt
                ? reminder.overdue
                  ? `Vor ${reminder.daysSinceExport} Tagen (überfällig)`
                  : `Vor ${reminder.daysSinceExport} Tag(en)`
                : 'Noch keine Sicherung erstellt'
            }</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Gespeicherte Einträge</span>
            <span class="kpi-value">${verschnitt.projects.length + verschnitt.remnantStock.length + schuettgut.history.length}</span>
            <span class="kpi-sub">${verschnitt.projects.length} Projekte · ${verschnitt.remnantStock.length} Reststücke · ${schuettgut.history.length} Notizen</span>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">JSON-Backup (Export &amp; Import)</h2>
            <p class="card-subtitle">Sichert alle Projekte, Werkstatt-Reststücke, Material-Presets und Einstellungen in einer Datei</p>
          </div>
        </div>

        <div class="grid-2">
          <div class="item-card stack" style="gap:10px;">
            <div>
              <strong>Backup exportieren</strong>
              <p class="card-subtitle">Lädt eine vollständige Datei <code>kroska-tools-backup-JJJJ-MM-TT.json</code> herunter.</p>
            </div>
            <div>
              <button type="button" class="btn btn-primary" id="backup-export-btn">
                JSON-Backup herunterladen
              </button>
            </div>
          </div>

          <div class="item-card stack" style="gap:10px;">
            <div>
              <strong>Backup wiederherstellen</strong>
              <p class="card-subtitle">Prüft die Datei vorab und zeigt dir vor dem Überschreiben alle enthaltenen Einträge an.</p>
            </div>
            <div>
              <input type="file" id="backup-import-input" accept="application/json,.json" class="hidden">
              <button type="button" class="btn" id="backup-import-btn">
                JSON-Datei auswählen &amp; prüfen
              </button>
            </div>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Darstellung</h2>
            <p class="card-subtitle">Dunkel für die Werkstatt, Hell für direktes Sonnenlicht draußen</p>
          </div>
        </div>
        <div class="btn-row">
          <div class="segmented" role="group" aria-label="Farbschema wählen">
            <button type="button" data-set-theme="dark" class="${state.settings.theme === 'dark' ? 'active' : ''}">Dunkel (Werkstatt)</button>
            <button type="button" data-set-theme="light" class="${state.settings.theme === 'light' ? 'active' : ''}">Hell (Sonne)</button>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Datenverwaltung</h2>
            <p class="card-subtitle">Zum Testen mit Beispieldaten oder für einen sauberen Neustart</p>
          </div>
        </div>
        <div class="btn-row">
          <button type="button" class="btn" id="backup-sample-btn">Beispieldaten laden</button>
          <button type="button" class="btn btn-danger" id="backup-reset-btn">Alle Daten zurücksetzen</button>
        </div>
      </section>
    </div>
  `;

  const triggerExport = () => {
    downloadBackup();
    renderBackupView(container, ctx);
  };

  container.querySelector('#backup-export-btn')?.addEventListener('click', triggerExport);
  container.querySelector('#backup-alert-export-btn')?.addEventListener('click', triggerExport);

  const fileInput = container.querySelector('#backup-import-input');
  container.querySelector('#backup-import-btn')?.addEventListener('click', () => {
    fileInput.value = '';
    fileInput.click();
  });

  fileInput?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        showToast('Die ausgewählte Datei ist kein gültiges JSON.', 'error', 4500);
        return;
      }

      const check = validateBackupObject(parsed);
      if (!check.valid) {
        showToast(`Import abgelehnt: ${check.error}`, 'error', 5500);
        return;
      }

      const summary = summarizeBackup(check.data);
      const detailsHtml = `
        <ul class="modal-summary-list">
          <li><span>Exportdatum</span><strong>${escapeHtml(summary.exportedAt)}</strong></li>
          <li><span>Verschnitt-Projekte</span><strong>${summary.projectCount}</strong></li>
          <li><span>Werkstatt-Reststücke</span><strong>${summary.remnantCount}</strong></li>
          <li><span>Material-Presets (gesamt / eigene)</span><strong>${summary.presetCount} / ${summary.customPresetCount}</strong></li>
          <li><span>Schüttgut-Projektnotizen</span><strong>${summary.historyCount}</strong></li>
        </ul>
      `;

      const confirmed = await showConfirm({
        title: 'Backup importieren?',
        message: 'Bestehende lokale Daten werden durch den Inhalt dieser Sicherung überschrieben.',
        detailsHtml,
        confirmText: 'Importieren & überschreiben',
        cancelText: 'Abbrechen',
        danger: true,
      });

      if (!confirmed) return;

      const saveRes = saveAppState({
        schemaVersion: SCHEMA_VERSION,
        settings: check.data.settings,
        modules: check.data.modules,
      });

      if (saveRes.ok) {
        ctx.applyTheme(check.data.settings.theme === 'light' ? 'light' : 'dark');
        showToast('Backup erfolgreich importiert.', 'success');
        renderBackupView(container, ctx);
      }
    } catch (err) {
      console.error('Importfehler:', err);
      showToast('Die Datei konnte nicht gelesen werden.', 'error');
    }
  });

  container.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const theme = btn.getAttribute('data-set-theme');
      ctx.setTheme(theme);
      renderBackupView(container, ctx);
    });
  });

  container.querySelector('#backup-sample-btn')?.addEventListener('click', async () => {
    const ok = await showConfirm({
      title: 'Beispieldaten laden?',
      message:
        'Vorhandene Projekte, Reststücke und Schüttgut-Eingaben werden durch realistische Werkstatt-Beispiele ersetzt.',
      confirmText: 'Beispieldaten laden',
      cancelText: 'Abbrechen',
    });
    if (!ok) return;

    loadSampleData();
    showToast('Beispieldaten geladen.', 'success');
    renderBackupView(container, ctx);
  });

  container.querySelector('#backup-reset-btn')?.addEventListener('click', async () => {
    const ok = await showConfirm({
      title: 'Alle Daten zurücksetzen?',
      message:
        'Alle lokalen Projekte, Reststücke, eigenen Presets und Notizen werden unwiderruflich gelöscht. Erstelle vorher ggf. ein JSON-Backup.',
      confirmText: 'Alles löschen',
      cancelText: 'Abbrechen',
      danger: true,
    });
    if (!ok) return;

    resetAllData();
    showToast('Alle lokalen Daten wurden zurückgesetzt.', 'info');
    renderBackupView(container, ctx);
  });
}
