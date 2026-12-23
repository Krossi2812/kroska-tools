/**
 * core/ui.js
 * Wiederverwendbare UI-Helfer: Toasts, In-App-Modals (kein alert/confirm/prompt),
 * Zahlen-Parsing (Komma & Punkt), Formatierung und sichere DOM-Helfer.
 */

let activeModalCleanup = null;

/**
 * HTML-Sonderzeichen sicher maskieren.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Erzeugt eine eindeutige lokale ID.
 * @param {string} prefix
 * @returns {string}
 */
export function generateId(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Parst eine Zahl mit Komma ODER Punkt als Dezimaltrennzeichen.
 * Beispiele: "12,5" -> 12.5 | "12.5" -> 12.5 | "1.250,5" -> 1250.5 | "1 200,5" -> 1200.5
 * Bei leerem oder ungültigem Text wird NaN zurückgegeben.
 * @param {string|number|null|undefined} raw
 * @returns {number}
 */
export function parseLocaleNumber(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : NaN;
  }
  if (raw === null || raw === undefined) return NaN;

  let text = String(raw).trim();
  if (!text) return NaN;

  // Leerzeichen und geschützte Leerzeichen entfernen
  text = text.replace(/[\s\u00A0']/g, '');

  const hasComma = text.includes(',');
  const hasDot = text.includes('.');

  if (hasComma && hasDot) {
    // Das zuletzt vorkommende Zeichen ist das Dezimaltrennzeichen
    const lastComma = text.lastIndexOf(',');
    const lastDot = text.lastIndexOf('.');
    if (lastComma > lastDot) {
      text = text.replace(/\./g, '').replace(',', '.');
    } else {
      text = text.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Mehrfache Kommas sind ungültig
    if ((text.match(/,/g) || []).length > 1) return NaN;
    text = text.replace(',', '.');
  } else if (hasDot) {
    if ((text.match(/\./g) || []).length > 1) return NaN;
  }

  if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(text)) {
    return NaN;
  }

  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : NaN;
}

/**
 * Formatiert eine Zahl im deutschen Format.
 * @param {number} value
 * @param {number} decimals
 * @returns {string}
 */
export function formatNumber(value, decimals = 2) {
  if (!Number.isFinite(value)) return '–';
  return new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

/**
 * Formatiert eine Zahl kompakt (ohne unnötige Nachkomma-Nullen).
 * @param {number} value
 * @param {number} maxDecimals
 * @returns {string}
 */
export function formatCompact(value, maxDecimals = 2) {
  if (!Number.isFinite(value)) return '–';
  return new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(value);
}

/**
 * Formatiert eine Zahl für Eingabefelder (mit Komma, ohne Tausenderpunkte).
 * @param {number|string} value
 * @param {number} maxDecimals
 * @returns {string}
 */
export function formatInputNumber(value, maxDecimals = 2) {
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (!Number.isFinite(value)) return '';
  const rounded = Number(value.toFixed(maxDecimals));
  return String(rounded).replace('.', ',');
}

/**
 * Formatiert einen ISO-Zeitstempel lesbar auf Deutsch.
 * @param {string|null|undefined} isoString
 * @returns {string}
 */
export function formatDateTime(isoString) {
  if (!isoString) return 'Noch nie';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Unbekannt';
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * Formatiert ein Datum kurz (TT.MM.JJJJ).
 * @param {string|null|undefined} isoString
 * @returns {string}
 */
export function formatDate(isoString) {
  if (!isoString) return '–';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '–';
  return new Intl.DateTimeFormat('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

/**
 * Kopiert Text in die Zwischenablage (inkl. Fallback für lokale/unsichere Kontexte).
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback unten nutzen
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Zeigt eine unaufdringliche Toast-Meldung oben rechts an.
 * @param {string} message
 * @param {'info'|'success'|'warning'|'error'} type
 * @param {number} durationMs
 */
export function showToast(message, type = 'info', durationMs = 3400) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  container.appendChild(toast);

  const remove = () => {
    if (toast.parentNode) {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.16s ease';
      setTimeout(() => toast.remove(), 180);
    }
  };

  toast.addEventListener('click', remove);
  window.setTimeout(remove, durationMs);
}

/**
 * Schließt ein eventuell offenes In-App-Modal.
 */
export function closeModal() {
  if (typeof activeModalCleanup === 'function') {
    const fn = activeModalCleanup;
    activeModalCleanup = null;
    fn();
  }
}

/**
 * Öffnet ein wiederverwendbares In-App-Modal.
 * @param {{
 *   title: string,
 *   bodyHtml?: string,
 *   bodyNode?: HTMLElement,
 *   actions: Array<{ label: string, variant?: 'primary'|'danger'|'default', onClick?: () => boolean|void|Promise<boolean|void> }>,
 *   onClose?: () => void
 * }} options
 */
export function showModal({ title, bodyHtml = '', bodyNode = null, actions = [], onClose = null }) {
  closeModal();

  const root = document.getElementById('modal-root');
  if (!root) return;

  root.innerHTML = '';
  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'active-modal-title');

  const header = document.createElement('div');
  header.className = 'modal-header';
  header.innerHTML = `
    <h2 class="modal-title" id="active-modal-title">${escapeHtml(title)}</h2>
    <button type="button" class="icon-btn btn-ghost btn-icon-only" aria-label="Schließen" data-modal-close>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <line x1="18" y1="6" x2="6" y2="18"></line>
        <line x1="6" y1="6" x2="18" y2="18"></line>
      </svg>
    </button>
  `;

  const body = document.createElement('div');
  body.className = 'modal-body';
  if (bodyNode) {
    body.appendChild(bodyNode);
  } else {
    body.innerHTML = bodyHtml;
  }

  const footer = document.createElement('div');
  footer.className = 'modal-actions';

  const cleanup = () => {
    document.removeEventListener('keydown', onKeyDown);
    root.classList.remove('open');
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML = '';
  };

  const handleDismiss = () => {
    activeModalCleanup = null;
    cleanup();
    if (typeof onClose === 'function') onClose();
  };

  actions.forEach((act) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    const variantClass =
      act.variant === 'primary'
        ? 'btn btn-primary'
        : act.variant === 'danger'
          ? 'btn btn-danger'
          : 'btn';
    btn.className = variantClass;
    btn.textContent = act.label;
    btn.addEventListener('click', async () => {
      if (typeof act.onClick === 'function') {
        const keepOpen = await act.onClick();
        if (keepOpen === false) return;
      }
      activeModalCleanup = null;
      cleanup();
    });
    footer.appendChild(btn);
  });

  dialog.appendChild(header);
  dialog.appendChild(body);
  if (actions.length > 0) {
    dialog.appendChild(footer);
  }

  root.appendChild(dialog);
  root.classList.add('open');
  root.setAttribute('aria-hidden', 'false');

  const closeBtn = header.querySelector('[data-modal-close]');
  if (closeBtn) closeBtn.addEventListener('click', handleDismiss);

  const onBackdropClick = (event) => {
    if (event.target === root) {
      handleDismiss();
    }
  };
  root.addEventListener('click', onBackdropClick);

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      handleDismiss();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  activeModalCleanup = () => {
    root.removeEventListener('click', onBackdropClick);
    cleanup();
  };

  // Fokus auf erstes Eingabefeld oder ersten Button setzen
  const focusTarget = dialog.querySelector('input, select, textarea, .btn-primary, .btn');
  if (focusTarget) {
    window.setTimeout(() => focusTarget.focus(), 10);
  }
}

/**
 * In-App-Bestätigungsdialog (Ersatz für window.confirm).
 * @param {{
 *   title: string,
 *   message: string,
 *   detailsHtml?: string,
 *   confirmText?: string,
 *   cancelText?: string,
 *   danger?: boolean
 * }} options
 * @returns {Promise<boolean>}
 */
export function showConfirm({
  title,
  message,
  detailsHtml = '',
  confirmText = 'Bestätigen',
  cancelText = 'Abbrechen',
  danger = false,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    showModal({
      title,
      bodyHtml: `<p style="margin:0;">${escapeHtml(message)}</p>${detailsHtml}`,
      actions: [
        {
          label: cancelText,
          variant: 'default',
          onClick: () => finish(false),
        },
        {
          label: confirmText,
          variant: danger ? 'danger' : 'primary',
          onClick: () => finish(true),
        },
      ],
      onClose: () => finish(false),
    });
  });
}

/**
 * In-App-Eingabedialog (Ersatz für window.prompt).
 * @param {{
 *   title: string,
 *   label: string,
 *   value?: string,
 *   placeholder?: string,
 *   confirmText?: string,
 *   validate?: (val: string) => string|null
 * }} options
 * @returns {Promise<string|null>}
 */
export function showPromptModal({
  title,
  label,
  value = '',
  placeholder = '',
  confirmText = 'Speichern',
  validate = null,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const wrap = document.createElement('div');
    wrap.className = 'field';
    wrap.innerHTML = `
      <label for="modal-prompt-input">${escapeHtml(label)}</label>
      <input
        id="modal-prompt-input"
        type="text"
        class="input"
        value="${escapeHtml(value)}"
        placeholder="${escapeHtml(placeholder)}"
      >
      <div class="row-error-text hidden" id="modal-prompt-error"></div>
    `;

    const input = wrap.querySelector('#modal-prompt-input');
    const errorEl = wrap.querySelector('#modal-prompt-error');

    const submit = () => {
      const trimmed = input.value.trim();
      const err =
        typeof validate === 'function'
          ? validate(trimmed)
          : trimmed.length === 0
            ? 'Bitte einen Namen eingeben.'
            : null;
      if (err) {
        errorEl.textContent = err;
        errorEl.classList.remove('hidden');
        input.classList.add('input-error');
        input.focus();
        return false;
      }
      finish(trimmed);
      return true;
    };

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (submit()) {
          closeModal();
        }
      }
    });

    showModal({
      title,
      bodyNode: wrap,
      actions: [
        {
          label: 'Abbrechen',
          variant: 'default',
          onClick: () => finish(null),
        },
        {
          label: confirmText,
          variant: 'primary',
          onClick: submit,
        },
      ],
      onClose: () => finish(null),
    });

    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 20);
  });
}

/**
 * Gemeinsame Inline-SVG-Icons für Navigation & Header.
 */
export const ICONS = {
  dashboard: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"></rect><rect x="14" y="3" width="7" height="7" rx="1.5"></rect><rect x="3" y="14" width="7" height="7" rx="1.5"></rect><rect x="14" y="14" width="7" height="7" rx="1.5"></rect></svg>`,
  backup: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"></path><path d="m7 10 5 5 5-5"></path><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"></path></svg>`,
  sun: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path></svg>`,
  moon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`,
  print: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>`,
  warehouse: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9 12 4l9 5v11H3V9Z"></path><path d="M8 20v-7h8v7"></path><path d="M8 16h8"></path></svg>`,
};
