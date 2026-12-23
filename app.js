/**
 * app.js
 * Zentrale Tool-Registry, Navigation (Sidebar & Mobile Bottom-Nav),
 * Theme-Verwaltung und Service-Worker-Lifecycle (inkl. Update-Banner).
 */

import { renderBackupView } from './core/backup.js';
import {
  APP_VERSION,
  getBackupReminderStatus,
  getSettings,
  loadAppState,
  subscribeStorage,
  updateSettings,
} from './core/storage.js';
import { ICONS, escapeHtml, formatDateTime, showToast } from './core/ui.js';
import { schuettgutTool } from './tools/schuettgut.js';
import { verschnittTool } from './tools/verschnitt.js';

/**
 * Zentrale Tool-Registry:
 * Neue Module werden hier mit genau einem Eintrag ergänzt.
 * Erwartete Struktur je Tool:
 * { id, title, subtitle, iconSvg, render(container, ctx), exportKey }
 */
export const TOOL_REGISTRY = [
  verschnittTool,
  schuettgutTool,
];

let activeView = 'dashboard'; // 'dashboard' | 'backup' | 'tool:<id>'
let waitingWorker = null;
let offlineStatus = {
  state: 'loading', // 'ready' | 'loading' | 'unsupported'
  label: 'Lädt...',
  detail: 'Offline-Cache wird geprüft',
  cacheVersion: `kroska-tools-v${APP_VERSION}`,
};

// ============================================================================
// Theme-Steuerung (Dark Standard / Light für Sonne draußen)
// ============================================================================

function applyTheme(theme) {
  const resolved = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', resolved);

  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', resolved === 'light' ? '#eef1f4' : '#14171a');
  }

  const iconEl = document.getElementById('theme-toggle-icon');
  const labelEl = document.getElementById('theme-toggle-label');
  if (iconEl) {
    iconEl.innerHTML = resolved === 'dark' ? ICONS.sun : ICONS.moon;
  }
  if (labelEl) {
    labelEl.textContent = resolved === 'dark' ? 'Hell' : 'Dunkel';
  }
}

function setTheme(theme) {
  const resolved = theme === 'light' ? 'light' : 'dark';
  updateSettings({ theme: resolved });
  applyTheme(resolved);
}

// ============================================================================
// Navigation & Views
// ============================================================================

function renderNavigation() {
  const sidebarNav = document.getElementById('sidebar-nav');
  const bottomNav = document.getElementById('bottom-nav');
  const versionEl = document.getElementById('sidebar-version');
  const offlineDot = document.getElementById('sidebar-offline-indicator');

  const reminder = getBackupReminderStatus();
  const badgeMarkup = reminder.overdue
    ? '<span class="nav-badge-dot" title="Letztes Backup älter als 30 Tage"></span>'
    : '';

  if (versionEl) {
    versionEl.textContent = `v${APP_VERSION}`;
  }
  if (offlineDot) {
    offlineDot.className = `offline-dot ${offlineStatus.state}`;
    offlineDot.title = `${offlineStatus.label} – ${offlineStatus.detail}`;
  }

  if (sidebarNav) {
    sidebarNav.innerHTML = `
      <button type="button" class="nav-item ${activeView === 'dashboard' ? 'active' : ''}" data-nav="dashboard">
        ${ICONS.dashboard}
        <span>Übersicht</span>
      </button>
      <div class="nav-separator"></div>
      ${TOOL_REGISTRY.map(
        (tool) => `
        <button type="button" class="nav-item ${activeView === `tool:${tool.id}` ? 'active' : ''}" data-nav="tool:${escapeHtml(tool.id)}">
          ${tool.iconSvg}
          <span>${escapeHtml(tool.title)}</span>
        </button>
      `
      ).join('')}
      <div class="nav-separator"></div>
      <button type="button" class="nav-item ${activeView === 'backup' ? 'active' : ''}" data-nav="backup">
        ${ICONS.backup}
        <span>Backup &amp; Einstellungen</span>
        ${badgeMarkup}
      </button>
    `;

    sidebarNav.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => navigateTo(btn.getAttribute('data-nav')));
    });
  }

  if (bottomNav) {
    bottomNav.innerHTML = `
      <button type="button" class="bottom-nav-btn ${activeView === 'dashboard' ? 'active' : ''}" data-nav="dashboard">
        ${ICONS.dashboard}
        <span>Start</span>
      </button>
      ${TOOL_REGISTRY.map(
        (tool) => `
        <button type="button" class="bottom-nav-btn ${activeView === `tool:${tool.id}` ? 'active' : ''}" data-nav="tool:${escapeHtml(tool.id)}">
          ${tool.iconSvg}
          <span>${escapeHtml(tool.title.replace('rechner', ''))}</span>
        </button>
      `
      ).join('')}
      <button type="button" class="bottom-nav-btn ${activeView === 'backup' ? 'active' : ''}" data-nav="backup">
        ${ICONS.backup}
        <span>Backup</span>
        ${badgeMarkup}
      </button>
    `;

    bottomNav.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => navigateTo(btn.getAttribute('data-nav')));
    });
  }
}

function updateHeader(title, subtitle, showBack) {
  const titleEl = document.getElementById('header-title');
  const subtitleEl = document.getElementById('header-subtitle');
  const backBtn = document.getElementById('header-back-btn');

  if (titleEl) titleEl.textContent = title;
  if (subtitleEl) subtitleEl.textContent = subtitle;
  if (backBtn) backBtn.classList.toggle('hidden', !showBack);
}

function renderDashboard(container) {
  const settings = getSettings();
  const reminder = getBackupReminderStatus();

  container.innerHTML = `
    <div class="stack">
      ${
        reminder.overdue
          ? `
        <div class="alert alert-warning" role="alert">
          <div>
            <strong>Backup empfohlen:</strong> Seit dem letzten JSON-Export sind ${reminder.daysSinceExport} Tage vergangen.
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="dash-open-backup">Zum Backup</button>
        </div>
      `
          : ''
      }

      <div class="dashboard-hero">
        <div>
          <h2 style="margin:0;font-size:1.22rem;">Werkzeug-Übersicht</h2>
          <p class="card-subtitle">Alle Rechner arbeiten 100 % lokal und offline im Browser.</p>
        </div>
        <span class="badge ${offlineStatus.state === 'ready' ? 'badge-accent' : 'badge-warning'}">
          ${escapeHtml(offlineStatus.label)}
        </span>
      </div>

      <div class="tool-grid">
        ${TOOL_REGISTRY.map((tool) => {
          const summary =
            typeof tool.getSummaryBadge === 'function' ? tool.getSummaryBadge() : '';
          return `
            <button type="button" class="tool-card" data-open-tool="${escapeHtml(tool.id)}">
              <div class="tool-card-top">
                <div class="tool-icon-box">${tool.iconSvg}</div>
                <div>
                  <h3 class="tool-card-title">${escapeHtml(tool.title)}</h3>
                  <p class="tool-card-sub">${escapeHtml(tool.subtitle)}</p>
                </div>
              </div>
              <div class="tool-card-meta">
                <span>${escapeHtml(summary || 'Bereit')}</span>
              </div>
            </button>
          `;
        }).join('')}
      </div>

      <section class="card">
        <div class="card-header" style="margin-bottom:8px;">
          <div>
            <h3 class="card-title">Datensicherung &amp; Einstellungen</h3>
            <p class="card-subtitle">Letzter JSON-Export: ${escapeHtml(formatDateTime(settings.lastExportAt))}</p>
          </div>
          <button type="button" class="btn btn-sm" id="dash-backup-btn">Backup öffnen</button>
        </div>
      </section>
    </div>
  `;

  container.querySelectorAll('[data-open-tool]').forEach((card) => {
    card.addEventListener('click', () => {
      navigateTo(`tool:${card.getAttribute('data-open-tool')}`);
    });
  });

  container.querySelector('#dash-backup-btn')?.addEventListener('click', () => navigateTo('backup'));
  container.querySelector('#dash-open-backup')?.addEventListener('click', () => navigateTo('backup'));
}

function createAppContext() {
  return {
    navigateTo,
    applyTheme,
    setTheme,
    getOfflineStatus: () => ({ ...offlineStatus }),
    toolRegistry: TOOL_REGISTRY,
  };
}

export function navigateTo(view, { pushHash = true } = {}) {
  const container = document.getElementById('view-container');
  if (!container) return;

  activeView = view;
  const ctx = createAppContext();

  if (view === 'dashboard') {
    updateHeader('Kroska Tools', 'Werkstatt, Hof & Baustelle', false);
    renderDashboard(container);
  } else if (view === 'backup') {
    updateHeader('Backup & Einstellungen', 'Sicherung, Import & Offline-Status', true);
    renderBackupView(container, ctx);
  } else if (view.startsWith('tool:')) {
    const toolId = view.slice(5);
    const tool = TOOL_REGISTRY.find((t) => t.id === toolId);
    if (!tool) {
      navigateTo('dashboard', { pushHash });
      return;
    }
    updateHeader(tool.title, tool.subtitle, true);
    tool.render(container, ctx);
  } else {
    navigateTo('dashboard', { pushHash });
    return;
  }

  renderNavigation();
  window.scrollTo({ top: 0, behavior: 'instant' });

  if (pushHash) {
    const targetHash = `#${view}`;
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, '', targetHash);
    }
  }
}

// ============================================================================
// Service Worker & Update-Workflow
// ============================================================================

function showUpdateBanner(worker) {
  waitingWorker = worker;
  const banner = document.getElementById('update-banner');
  if (banner) {
    banner.classList.remove('hidden');
  }
}

function queryServiceWorkerStatus(worker) {
  if (!worker) return;
  try {
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => {
      const info = event.data;
      if (info && info.cachedCount > 0) {
        offlineStatus = {
          state: 'ready',
          label: 'Offline bereit',
          detail: `${info.cachedCount} Dateien im Cache`,
          cacheVersion: info.cacheVersion,
        };
      } else {
        offlineStatus = {
          state: 'loading',
          label: 'Lädt...',
          detail: 'Cache wird aufgebaut',
          cacheVersion: info?.cacheVersion || `kroska-tools-v${APP_VERSION}`,
        };
      }
      renderNavigation();
      if (activeView === 'backup' || activeView === 'dashboard') {
        navigateTo(activeView, { pushHash: false });
      }
    };
    worker.postMessage({ type: 'GET_STATUS' }, [channel.port2]);
  } catch {
    // Fallback über Cache API
    checkCacheStorageFallback();
  }
}

async function checkCacheStorageFallback() {
  if (!('caches' in window)) return;
  try {
    const keys = await caches.keys();
    const match = keys.find((k) => k.startsWith('kroska-tools-'));
    if (match) {
      const cache = await caches.open(match);
      const entries = await cache.keys();
      if (entries.length > 0) {
        offlineStatus = {
          state: 'ready',
          label: 'Offline bereit',
          detail: `${entries.length} Dateien im Cache`,
          cacheVersion: match,
        };
        renderNavigation();
      }
    }
  } catch {
    // ignorieren
  }
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    offlineStatus = {
      state: 'unsupported',
      label: 'Nicht unterstützt',
      detail: 'Browser unterstützt keinen Service Worker',
      cacheVersion: `kroska-tools-v${APP_VERSION}`,
    };
    renderNavigation();
    return;
  }

  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { scope: './' });

    if (registration.waiting) {
      showUpdateBanner(registration.waiting);
    }

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;

      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed') {
          if (navigator.serviceWorker.controller) {
            showUpdateBanner(installing);
          } else {
            offlineStatus = {
              state: 'ready',
              label: 'Offline bereit',
              detail: 'Alle App-Dateien zwischengespeichert',
              cacheVersion: `kroska-tools-v${APP_VERSION}`,
            };
            renderNavigation();
            showToast('Kroska Tools ist jetzt offline bereit.', 'success');
          }
        }
      });
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    const readyReg = await navigator.serviceWorker.ready;
    if (readyReg.active) {
      queryServiceWorkerStatus(readyReg.active);
    } else {
      await checkCacheStorageFallback();
    }
  } catch (err) {
    console.warn('Service-Worker-Registrierung fehlgeschlagen:', err);
    offlineStatus = {
      state: 'loading',
      label: 'Nur über HTTP(S)',
      detail: 'Starte die App über einen lokalen Server (z. B. http.server)',
      cacheVersion: `kroska-tools-v${APP_VERSION}`,
    };
    renderNavigation();
  }
}

// ============================================================================
// Initialisierung
// ============================================================================

function initApp() {
  const state = loadAppState();
  applyTheme(state.settings.theme);

  document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
    const current = getSettings().theme;
    setTheme(current === 'dark' ? 'light' : 'dark');
    if (activeView === 'backup') {
      navigateTo('backup', { pushHash: false });
    }
  });

  document.getElementById('header-back-btn')?.addEventListener('click', () => {
    navigateTo('dashboard');
  });

  document.getElementById('update-apply-btn')?.addEventListener('click', () => {
    if (waitingWorker) {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  });

  // Navigation bei Storage-Änderungen (z. B. Backup-Badge) synchron halten
  subscribeStorage(() => {
    renderNavigation();
  });

  window.addEventListener('hashchange', () => {
    const hashView = window.location.hash.replace(/^#/, '') || 'dashboard';
    if (hashView !== activeView) {
      navigateTo(hashView, { pushHash: false });
    }
  });

  const initialView = window.location.hash.replace(/^#/, '') || 'dashboard';
  navigateTo(initialView, { pushHash: false });

  registerServiceWorker();
}

document.addEventListener('DOMContentLoaded', initApp);
