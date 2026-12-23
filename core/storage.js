/**
 * core/storage.js
 * Zentrale, versionierte Datenhaltung im localStorage unter dem Key "kroska_tools_v1".
 * Fängt QuotaExceededError und defektes JSON sauber ab.
 */

import { showToast } from './ui.js';

export const STORAGE_KEY = 'kroska_tools_v1';
export const APP_ID = 'kroska-tools';
export const APP_VERSION = '1.0.0';
export const SCHEMA_VERSION = 1;
export const BACKUP_REMINDER_DAYS = 30;

const listeners = new Set();

/**
 * Standard-Material-Presets für Modul 2 (Schüttgut).
 * Alle Werte sind Richtwerte und vollständig durch den Nutzer editierbar.
 */
export function getDefaultSchuettgutPresets() {
  return [
    {
      id: 'preset_schotter',
      name: 'Schotter / Mineralgemisch 0-32',
      density: 1.7,
      compaction: 1.25,
      isDefault: true,
    },
    {
      id: 'preset_splitt',
      name: 'Splitt 2-5 / 8-16 mm',
      density: 1.55,
      compaction: 1.18,
      isDefault: true,
    },
    {
      id: 'preset_kies',
      name: 'Kies / Rundkies',
      density: 1.6,
      compaction: 1.12,
      isDefault: true,
    },
    {
      id: 'preset_sand',
      name: 'Sand',
      density: 1.55,
      compaction: 1.2,
      isDefault: true,
    },
    {
      id: 'preset_mutterboden',
      name: 'Mutterboden / Humus',
      density: 1.3,
      compaction: 1.25,
      isDefault: true,
    },
    {
      id: 'preset_rindenmulch',
      name: 'Rindenmulch',
      density: 0.45,
      compaction: 1.2,
      isDefault: true,
    },
  ];
}

/**
 * Erzeugt den leeren, sauberen Grundzustand der App.
 */
export function createDefaultAppState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: {
      theme: 'dark',
      lastExportAt: null,
      lastPayloadKg: 950,
      lastVolumeM3: '',
    },
    modules: {
      verschnitt: {
        activeProjectId: 'proj_start',
        projects: [
          {
            id: 'proj_start',
            name: 'Neues Zuschnittprojekt',
            unit: 'mm',
            kerfMm: 3,
            trimStartMm: 10,
            minRemnantMm: 200,
            materials: [
              {
                id: 'mat_1',
                label: 'Handelslänge 6 m',
                lengthMm: 6000,
                quantity: 10,
                unlimited: true,
                isRemnant: false,
              },
            ],
            demands: [
              {
                id: 'dem_1',
                label: 'Position 1',
                lengthMm: 1200,
                quantity: 4,
              },
            ],
            updatedAt: new Date().toISOString(),
          },
        ],
        remnantStock: [],
      },
      schuettgut: {
        presets: getDefaultSchuettgutPresets(),
        selectedPresetId: 'preset_schotter',
        customDensity: 1.7,
        customCompaction: 1.25,
        uniformThickness: true,
        globalThicknessCm: 15,
        safetyPercent: 5,
        maxPayloadKg: 950,
        maxVolumeM3: '',
        bigBagM3: 1.0,
        bagKg: 25,
        projectNote: '',
        sections: [
          {
            id: 'sec_1',
            name: 'Fläche 1',
            shape: 'rect',
            lengthM: '',
            widthM: '',
            diameterM: '',
            areaM2: '',
            thicknessCm: 15,
          },
        ],
        history: [],
      },
    },
  };
}

/**
 * Erzeugt praxisnahe Beispieldaten für Werkstatt, Hof und Baustelle.
 */
export function createSampleAppState(currentSettings = {}) {
  const now = new Date().toISOString();
  const base = createDefaultAppState();
  return {
    schemaVersion: SCHEMA_VERSION,
    settings: {
      ...base.settings,
      theme: currentSettings.theme === 'light' ? 'light' : 'dark',
      lastExportAt: currentSettings.lastExportAt || null,
      lastPayloadKg: 950,
      lastVolumeM3: 1.2,
    },
    modules: {
      verschnitt: {
        activeProjectId: 'proj_carport',
        projects: [
          {
            id: 'proj_carport',
            name: 'Carport – Sparren & Kopfbänder',
            unit: 'mm',
            kerfMm: 3,
            trimStartMm: 10,
            minRemnantMm: 250,
            materials: [
              {
                id: 'mat_rem_1',
                label: 'Lager-Rest KVH 60x120',
                lengthMm: 2450,
                quantity: 2,
                unlimited: false,
                isRemnant: true,
              },
              {
                id: 'mat_new_1',
                label: 'KVH 60x120 (5 m Stange)',
                lengthMm: 5000,
                quantity: 12,
                unlimited: true,
                isRemnant: false,
              },
            ],
            demands: [
              { id: 'dem_c1', label: 'Sparren lang', lengthMm: 3180, quantity: 4 },
              { id: 'dem_c2', label: 'Kopfband 45°', lengthMm: 820, quantity: 6 },
              { id: 'dem_c3', label: 'Riegel seitlich', lengthMm: 1460, quantity: 3 },
              { id: 'dem_c4', label: 'Distanzstück', lengthMm: 440, quantity: 4 },
            ],
            updatedAt: now,
          },
          {
            id: 'proj_werkbank',
            name: 'Werkbank – Stahlrahmen 40x40',
            unit: 'mm',
            kerfMm: 2,
            trimStartMm: 5,
            minRemnantMm: 200,
            materials: [
              {
                id: 'mat_w1',
                label: 'Vierkantrohr 40x40x3 (6 m)',
                lengthMm: 6000,
                quantity: 5,
                unlimited: true,
                isRemnant: false,
              },
            ],
            demands: [
              { id: 'dem_w1', label: 'Längsholm', lengthMm: 1920, quantity: 4 },
              { id: 'dem_w2', label: 'Querstrebe', lengthMm: 720, quantity: 6 },
              { id: 'dem_w3', label: 'Tischbein', lengthMm: 860, quantity: 4 },
            ],
            updatedAt: now,
          },
        ],
        remnantStock: [
          {
            id: 'stock_1',
            label: 'KVH 60x120',
            lengthMm: 1640,
            quantity: 2,
            addedAt: now,
          },
          {
            id: 'stock_2',
            label: 'Vierkantrohr 40x40x3',
            lengthMm: 1180,
            quantity: 1,
            addedAt: now,
          },
        ],
      },
      schuettgut: {
        presets: getDefaultSchuettgutPresets(),
        selectedPresetId: 'preset_schotter',
        customDensity: 1.7,
        customCompaction: 1.25,
        uniformThickness: false,
        globalThicknessCm: 20,
        safetyPercent: 5,
        maxPayloadKg: 950,
        maxVolumeM3: 1.2,
        bigBagM3: 1.0,
        bagKg: 25,
        projectNote: 'Hof-Einfahrt & Seitenweg (Tragschicht)',
        sections: [
          {
            id: 'sec_s1',
            name: 'Einfahrt Hauptfläche',
            shape: 'rect',
            lengthM: 8.5,
            widthM: 3.2,
            diameterM: '',
            areaM2: '',
            thicknessCm: 20,
          },
          {
            id: 'sec_s2',
            name: 'Seitenweg zur Werkstatt',
            shape: 'rect',
            lengthM: 6.0,
            widthM: 1.2,
            diameterM: '',
            areaM2: '',
            thicknessCm: 12,
          },
          {
            id: 'sec_s3',
            name: 'Feuerstelle (Kreis)',
            shape: 'circle',
            lengthM: '',
            widthM: '',
            diameterM: 2.6,
            areaM2: '',
            thicknessCm: 10,
          },
        ],
        history: [
          {
            id: 'hist_sample_1',
            createdAt: now,
            note: 'Terrasse Splittbett (Beispiel)',
            materialName: 'Splitt 2-5 / 8-16 mm',
            totalAreaM2: 24.0,
            compactedM3: 1.2,
            looseM3: 1.49,
            weightT: 2.31,
            trips: 3,
            snapshot: null,
          },
        ],
      },
    },
  };
}

function deepMergeWithDefaults(raw) {
  const defaults = createDefaultAppState();
  if (!raw || typeof raw !== 'object') return defaults;

  const mergedSettings = {
    ...defaults.settings,
    ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}),
  };

  const mergedModules = {
    ...defaults.modules,
    ...(raw.modules && typeof raw.modules === 'object' ? raw.modules : {}),
  };

  // Sicherstellen, dass Standard-Strukturen der beiden Kernmodule intakt sind
  if (!mergedModules.verschnitt || typeof mergedModules.verschnitt !== 'object') {
    mergedModules.verschnitt = defaults.modules.verschnitt;
  } else {
    mergedModules.verschnitt = {
      ...defaults.modules.verschnitt,
      ...mergedModules.verschnitt,
      projects: Array.isArray(mergedModules.verschnitt.projects)
        ? mergedModules.verschnitt.projects
        : defaults.modules.verschnitt.projects,
      remnantStock: Array.isArray(mergedModules.verschnitt.remnantStock)
        ? mergedModules.verschnitt.remnantStock
        : [],
    };
  }

  if (!mergedModules.schuettgut || typeof mergedModules.schuettgut !== 'object') {
    mergedModules.schuettgut = defaults.modules.schuettgut;
  } else {
    const rawPresets = Array.isArray(mergedModules.schuettgut.presets) &&
      mergedModules.schuettgut.presets.length > 0
      ? mergedModules.schuettgut.presets
      : getDefaultSchuettgutPresets();

    mergedModules.schuettgut = {
      ...defaults.modules.schuettgut,
      ...mergedModules.schuettgut,
      presets: rawPresets,
      sections: Array.isArray(mergedModules.schuettgut.sections)
        ? mergedModules.schuettgut.sections
        : defaults.modules.schuettgut.sections,
      history: Array.isArray(mergedModules.schuettgut.history)
        ? mergedModules.schuettgut.history
        : [],
    };
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    settings: mergedSettings,
    modules: mergedModules,
  };
}

let cachedState = null;

/**
 * Lädt den vollständigen App-Zustand sicher aus dem localStorage.
 */
export function loadAppState() {
  if (cachedState) return cachedState;

  try {
    const rawText = window.localStorage.getItem(STORAGE_KEY);
    if (!rawText) {
      cachedState = createDefaultAppState();
      return cachedState;
    }
    const parsed = JSON.parse(rawText);
    cachedState = deepMergeWithDefaults(parsed);
    return cachedState;
  } catch (err) {
    console.error('Fehler beim Laden aus localStorage:', err);
    showToast(
      'Gespeicherte Daten waren beschädigt und wurden mit Standardwerten geladen.',
      'warning',
      5000
    );
    cachedState = createDefaultAppState();
    return cachedState;
  }
}

/**
 * Speichert den vollständigen App-Zustand im localStorage.
 * @param {object} nextState
 * @returns {{ ok: boolean, error?: string }}
 */
export function saveAppState(nextState) {
  const normalized = deepMergeWithDefaults(nextState);
  cachedState = normalized;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    notifyListeners();
    return { ok: true };
  } catch (err) {
    const isQuota =
      err &&
      (err.name === 'QuotaExceededError' ||
        err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        err.code === 22);

    if (isQuota) {
      showToast(
        'Speicherplatz im Browser voll (QuotaExceededError). Bitte Backup exportieren und alte Einträge löschen.',
        'error',
        6000
      );
      return { ok: false, error: 'quota' };
    }

    console.error('Speicherfehler:', err);
    showToast('Daten konnten nicht lokal gespeichert werden.', 'error', 4500);
    return { ok: false, error: 'unknown' };
  }
}

export function getSettings() {
  return loadAppState().settings;
}

export function updateSettings(partial) {
  const state = loadAppState();
  state.settings = {
    ...state.settings,
    ...partial,
  };
  return saveAppState(state);
}

/**
 * Liest Moduldaten über den Registry-exportKey.
 * @param {string} exportKey
 * @param {object} fallback
 */
export function getModuleData(exportKey, fallback = {}) {
  const state = loadAppState();
  if (!state.modules[exportKey] || typeof state.modules[exportKey] !== 'object') {
    state.modules[exportKey] = structuredCloneSafe(fallback);
  }
  return state.modules[exportKey];
}

/**
 * Speichert Moduldaten über den Registry-exportKey.
 * @param {string} exportKey
 * @param {object} data
 */
export function setModuleData(exportKey, data) {
  const state = loadAppState();
  state.modules[exportKey] = data;
  return saveAppState(state);
}

/**
 * Setzt alle Daten auf den Auslieferungszustand zurück (Theme bleibt erhalten).
 */
export function resetAllData() {
  const currentTheme = getSettings().theme;
  const fresh = createDefaultAppState();
  fresh.settings.theme = currentTheme;
  return saveAppState(fresh);
}

/**
 * Lädt Beispieldaten für alle Module.
 */
export function loadSampleData() {
  const sample = createSampleAppState(getSettings());
  return saveAppState(sample);
}

/**
 * Prüft, ob das letzte Backup älter als 30 Tage ist.
 * @returns {{ overdue: boolean, daysSinceExport: number|null }}
 */
export function getBackupReminderStatus() {
  const { lastExportAt } = getSettings();
  if (!lastExportAt) {
    return { overdue: false, daysSinceExport: null };
  }
  const ts = Date.parse(lastExportAt);
  if (Number.isNaN(ts)) {
    return { overdue: false, daysSinceExport: null };
  }
  const diffDays = Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24));
  return {
    overdue: diffDays >= BACKUP_REMINDER_DAYS,
    daysSinceExport: diffDays,
  };
}

/**
 * Abonniert Änderungen am zentralen Speicher.
 * @param {() => void} fn
 * @returns {() => void}
 */
export function subscribeStorage(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyListeners() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch (err) {
      console.error('Storage-Listener-Fehler:', err);
    }
  });
}

function structuredCloneSafe(obj) {
  return JSON.parse(JSON.stringify(obj));
}
