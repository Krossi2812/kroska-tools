/**
 * tools/schuettgut.js
 * Modul 2: Schüttgut- & Fuhrenrechner inkl. mehrerer Flächenabschnitte
 * (Rechteck, Kreis, direkte Fläche), editierbarer Material-Presets,
 * Fahrzeug-/BigBag-/Sackware-Vergleich, Bestellnotiz & Projekt-Historie.
 */

import {
  getDefaultSchuettgutPresets,
  getModuleData,
  setModuleData,
  updateSettings,
} from '../core/storage.js';
import {
  ICONS,
  copyToClipboard,
  escapeHtml,
  formatCompact,
  formatDateTime,
  formatInputNumber,
  formatNumber,
  generateId,
  parseLocaleNumber,
  showConfirm,
  showPromptModal,
  showToast,
} from '../core/ui.js';

const EXPORT_KEY = 'schuettgut';

const TOOL_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M3 18h18"></path>
  <path d="M5 18 9.5 9.5a2 2 0 0 1 3.4-.2l1.6 2.2 1.8-2.8a1.8 1.8 0 0 1 3.1.1L21 18"></path>
  <circle cx="9" cy="14" r="0.8" fill="currentColor"></circle>
  <circle cx="13" cy="15" r="0.8" fill="currentColor"></circle>
  <circle cx="16.5" cy="14.5" r="0.8" fill="currentColor"></circle>
</svg>`;

// ============================================================================
// Berechnungslogik
// ============================================================================

function computeSectionMetrics(section, uniformThickness, globalThicknessCm) {
  const thicknessVal = parseLocaleNumber(uniformThickness ? globalThicknessCm : section.thicknessCm);
  const errors = [];
  let areaM2 = 0;

  if (section.shape === 'rect') {
    const l = parseLocaleNumber(section.lengthM);
    const w = parseLocaleNumber(section.widthM);
    if (!Number.isFinite(l) || l <= 0) errors.push('Länge > 0 angeben');
    if (!Number.isFinite(w) || w <= 0) errors.push('Breite > 0 angeben');
    if (errors.length === 0) areaM2 = l * w;
  } else if (section.shape === 'circle') {
    const d = parseLocaleNumber(section.diameterM);
    if (!Number.isFinite(d) || d <= 0) errors.push('Durchmesser > 0 angeben');
    if (errors.length === 0) {
      const r = d / 2;
      areaM2 = Math.PI * r * r;
    }
  } else {
    const a = parseLocaleNumber(section.areaM2);
    if (!Number.isFinite(a) || a <= 0) errors.push('Fläche > 0 angeben');
    if (errors.length === 0) areaM2 = a;
  }

  if (!Number.isFinite(thicknessVal) || thicknessVal <= 0) {
    errors.push('Einbaudicke > 0 cm angeben');
  }

  const compactedM3 = errors.length === 0 ? areaM2 * (thicknessVal / 100) : 0;

  return {
    valid: errors.length === 0,
    errors,
    areaM2,
    thicknessCm: thicknessVal,
    compactedM3,
  };
}

function calculateSchuettgut(data) {
  const globalErrors = [];
  const density = parseLocaleNumber(data.customDensity);
  const compaction = parseLocaleNumber(data.customCompaction);
  const safetyPercent = parseLocaleNumber(data.safetyPercent);
  const maxPayloadKg = parseLocaleNumber(data.maxPayloadKg);
  const hasVolumeLimit = String(data.maxVolumeM3 ?? '').trim() !== '';
  const maxVolumeM3 = hasVolumeLimit ? parseLocaleNumber(data.maxVolumeM3) : null;
  const bigBagM3 = parseLocaleNumber(data.bigBagM3);
  const bagKg = parseLocaleNumber(data.bagKg);

  if (!Number.isFinite(density) || density <= 0) {
    globalErrors.push('Schüttdichte (t/m³) muss größer als 0 sein.');
  }
  if (!Number.isFinite(compaction) || compaction <= 0) {
    globalErrors.push('Verdichtungsfaktor muss größer als 0 sein.');
  }
  if (!Number.isFinite(safetyPercent) || safetyPercent < 0) {
    globalErrors.push('Sicherheitszuschlag (%) darf nicht negativ sein.');
  }
  if (!Number.isFinite(maxPayloadKg) || maxPayloadKg <= 0) {
    globalErrors.push('Max. Nutzlast pro Fuhre (kg) muss größer als 0 sein.');
  }
  if (hasVolumeLimit && (!Number.isFinite(maxVolumeM3) || maxVolumeM3 <= 0)) {
    globalErrors.push('Ladevolumen (m³) muss leer bleiben oder größer als 0 sein.');
  }
  if (!Number.isFinite(bigBagM3) || bigBagM3 <= 0) {
    globalErrors.push('BigBag-Volumen (m³) muss größer als 0 sein.');
  }
  if (!Number.isFinite(bagKg) || bagKg <= 0) {
    globalErrors.push('Sackgewicht (kg) muss größer als 0 sein.');
  }

  const sectionResults = data.sections.map((sec) => ({
    id: sec.id,
    name: sec.name,
    ...computeSectionMetrics(sec, data.uniformThickness, data.globalThicknessCm),
  }));

  const validSections = sectionResults.filter((r) => r.valid);
  const invalidSections = sectionResults.filter((r) => !r.valid);

  const totalAreaM2 = validSections.reduce((s, r) => s + r.areaM2, 0);
  const compactedM3 = validSections.reduce((s, r) => s + r.compactedM3, 0);

  const ready = globalErrors.length === 0 && validSections.length > 0 && compactedM3 > 0;
  if (!ready) {
    return {
      ready: false,
      globalErrors,
      sectionResults,
      invalidSections,
      totalAreaM2,
      compactedM3,
    };
  }

  const looseBeforeSafetyM3 = compactedM3 * compaction;
  const looseM3 = looseBeforeSafetyM3 * (1 + safetyPercent / 100);
  const totalWeightT = looseM3 * density;
  const totalWeightKg = totalWeightT * 1000;

  // Fahrzeug-/Fuhrenberechnung
  const tripsByWeight = Math.ceil(totalWeightKg / maxPayloadKg);
  const tripsByVolume =
    hasVolumeLimit && maxVolumeM3 > 0 ? Math.ceil(looseM3 / maxVolumeM3) : 0;
  const trips = Math.max(tripsByWeight, tripsByVolume, 1);

  let limitingFactor = 'Gewicht (Volumen nicht begrenzt)';
  if (hasVolumeLimit && maxVolumeM3 > 0) {
    if (tripsByWeight > tripsByVolume) {
      limitingFactor = 'Gewicht (max. Nutzlast)';
    } else if (tripsByVolume > tripsByWeight) {
      limitingFactor = 'Ladevolumen (m³)';
    } else {
      limitingFactor = 'Gewicht & Ladevolumen gleich';
    }
  }

  const avgKgPerTrip = totalWeightKg / trips;
  const avgWeightUtilPct = (avgKgPerTrip / maxPayloadKg) * 100;
  const avgM3PerTrip = looseM3 / trips;
  const avgVolUtilPct =
    hasVolumeLimit && maxVolumeM3 > 0 ? (avgM3PerTrip / maxVolumeM3) * 100 : null;

  // Alternativen: BigBags & Sackware
  const bigBags = Math.ceil(looseM3 / bigBagM3);
  const bigBagWeightKg = bigBagM3 * density * 1000;
  const bags = Math.ceil(totalWeightKg / bagKg);

  return {
    ready: true,
    globalErrors,
    sectionResults,
    invalidSections,
    totalAreaM2,
    compactedM3,
    looseBeforeSafetyM3,
    looseM3,
    totalWeightT,
    totalWeightKg,
    trips,
    tripsByWeight,
    tripsByVolume,
    limitingFactor,
    avgKgPerTrip,
    avgWeightUtilPct,
    avgM3PerTrip,
    avgVolUtilPct,
    bigBags,
    bigBagWeightKg,
    bigBagM3,
    bags,
    bagKg,
    density,
    compaction,
    safetyPercent,
  };
}

function getSelectedPreset(data) {
  return (
    data.presets.find((p) => p.id === data.selectedPresetId) ||
    data.presets[0] ||
    getDefaultSchuettgutPresets()[0]
  );
}

// ============================================================================
// Render-Logik des Moduls
// ============================================================================

function renderSchuettgutTool(container) {
  const persist = (data) => {
    setModuleData(EXPORT_KEY, data);
    // Letzte Fahrzeug-Parameter auch in App-Einstellungen merken
    const payloadVal = parseLocaleNumber(data.maxPayloadKg);
    if (Number.isFinite(payloadVal) && payloadVal > 0) {
      updateSettings({
        lastPayloadKg: payloadVal,
        lastVolumeM3: data.maxVolumeM3 ?? '',
      });
    }
  };

  function renderFull() {
    const data = getModuleData(EXPORT_KEY);
    const activePreset = getSelectedPreset(data);

    container.innerHTML = `
      <div class="stack">
        <!-- Flächenabschnitte -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Flächenabschnitte</h2>
              <p class="card-subtitle">Mehrere Teilflächen kombinieren (z. B. Einfahrt + Seitenweg)</p>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="s-add-section">${ICONS.plus} Abschnitt hinzufügen</button>
          </div>

          <div class="grid-2" style="margin-bottom:14px;align-items:end;">
            <label class="checkbox-label">
              <input type="checkbox" id="s-uniform-thickness" ${data.uniformThickness ? 'checked' : ''}>
              <span>Einheitliche Einbaudicke für alle Abschnitte</span>
            </label>
            ${
              data.uniformThickness
                ? `
              <div class="field">
                <label for="s-global-thickness">Einbaudicke gesamt (cm)</label>
                <input id="s-global-thickness" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(data.globalThicknessCm, 1))}" placeholder="z. B. 15">
              </div>
            `
                : '<div></div>'
            }
          </div>

          <div class="item-card-list" id="s-sections-list">
            ${
              data.sections.length === 0
                ? `<div class="empty-state">Noch kein Flächenabschnitt vorhanden. Füge mindestens eine Fläche hinzu.</div>`
                : data.sections.map((sec, idx) => renderSectionCard(sec, idx, data.uniformThickness)).join('')
            }
          </div>
        </section>

        <!-- Material & Richtwerte -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Material &amp; Faktoren</h2>
              <p class="card-subtitle">Voreingestellte Zahlen sind Praxis-Richtwerte und jederzeit anpassbar</p>
            </div>
            <span class="badge badge-warning">Richtwert – anpassbar</span>
          </div>

          <div class="grid-3" style="align-items:end;">
            <div class="field">
              <label for="s-preset-select">Material-Preset</label>
              <select id="s-preset-select" class="select">
                ${data.presets
                  .map(
                    (p) =>
                      `<option value="${escapeHtml(p.id)}" ${p.id === activePreset.id ? 'selected' : ''}>${escapeHtml(p.name)}${p.isDefault ? ' (Richtwert)' : ' (Eigenes)'}</option>`
                  )
                  .join('')}
              </select>
            </div>

            <div class="field">
              <label for="s-density">Schüttdichte (t/m³)</label>
              <input id="s-density" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(data.customDensity, 2))}" placeholder="1,70">
              <span class="field-hint">Richtwert – anpassbar (z. B. feucht vs. trocken)</span>
            </div>

            <div class="field">
              <label for="s-compaction">Verdichtungsfaktor</label>
              <input id="s-compaction" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(data.customCompaction, 2))}" placeholder="1,25">
              <span class="field-hint">Verhältnis loses zu verdichtetem Volumen</span>
            </div>
          </div>

          <div class="btn-row" style="margin-top:12px;">
            <button type="button" class="btn btn-sm" id="s-preset-update">Werte im Preset speichern</button>
            <button type="button" class="btn btn-sm" id="s-preset-new">${ICONS.plus} Als neues Preset</button>
            ${
              !activePreset.isDefault
                ? `<button type="button" class="btn btn-danger btn-sm" id="s-preset-del">${ICONS.trash} Preset löschen</button>`
                : ''
            }
            <button type="button" class="btn btn-ghost btn-sm" id="s-presets-reset">Standard-Richtwerte zurücksetzen</button>
          </div>
        </section>

        <!-- Zuschlag & Transport / Verpackung -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Zuschlag, Fahrzeug &amp; Gebinde</h2>
              <p class="card-subtitle">Vergleich zwischen eigenen Anhänger-/LKW-Fuhren, BigBags und Sackware</p>
            </div>
          </div>

          <div class="grid-3">
            <div class="field">
              <label for="s-safety">Sicherheitszuschlag (%)</label>
              <input id="s-safety" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(data.safetyPercent, 1))}" placeholder="5">
              <span class="field-hint">Reserve für Unebenheiten / Randbereiche</span>
            </div>
            <div class="field">
              <label for="s-payload">Max. Nutzlast je Fuhre (kg)</label>
              <input id="s-payload" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(data.maxPayloadKg, 0))}" placeholder="950">
              <span class="field-hint">Zuladung Anhänger / Transporter</span>
            </div>
            <div class="field">
              <label for="s-maxvol">Max. Ladevolumen (m³, optional)</label>
              <input id="s-maxvol" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(data.maxVolumeM3, 2))}" placeholder="Leer = unbegrenzt">
              <span class="field-hint">Wichtig bei leichtem Material (z. B. Mulch)</span>
            </div>
          </div>

          <div class="grid-2" style="margin-top:12px;">
            <div class="field">
              <label for="s-bigbag">BigBag-Volumen (m³)</label>
              <div class="btn-row" style="flex-wrap:nowrap;">
                <input id="s-bigbag" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(data.bigBagM3, 2))}" placeholder="1,0">
                <button type="button" class="btn btn-sm" data-quick-bigbag="0.8">0,8</button>
                <button type="button" class="btn btn-sm" data-quick-bigbag="1">1,0</button>
              </div>
            </div>
            <div class="field">
              <label for="s-bagkg">Sackware-Gewicht (kg)</label>
              <div class="btn-row" style="flex-wrap:nowrap;">
                <input id="s-bagkg" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(data.bagKg, 1))}" placeholder="25">
                <button type="button" class="btn btn-sm" data-quick-bag="25">25 kg</button>
                <button type="button" class="btn btn-sm" data-quick-bag="40">40 kg</button>
              </div>
            </div>
          </div>
        </section>

        <!-- Ergebnis-Bereich -->
        <section id="s-results-root"></section>

        <!-- Projekt-Notizen / Historie -->
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Projekt-Notizen &amp; Historie</h2>
              <p class="card-subtitle">Speichere fertige Kalkulationen für Kunden, Baustellen oder Nachbestellungen</p>
            </div>
          </div>

          <div class="grid-2" style="align-items:end;margin-bottom:14px;">
            <div class="field">
              <label for="s-project-note">Projekt- / Baustellen-Notiz</label>
              <input id="s-project-note" type="text" class="input" value="${escapeHtml(data.projectNote || '')}" placeholder="z. B. Müller – Einfahrt & Seitenweg">
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-primary" id="s-save-history">In Historie speichern</button>
            </div>
          </div>

          <div id="s-history-list">
            ${renderHistoryList(data.history)}
          </div>
        </section>
      </div>
    `;

    bindStaticListeners();
    updateResults();
  }

  function renderSectionCard(sec, idx, uniformThickness) {
    const id = escapeHtml(sec.id);
    return `
      <div class="item-card" data-sec-card="${id}">
        <div class="section-row-head">
          <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:190px;">
            <input type="text" class="input" data-sec-field="name" data-id="${id}" value="${escapeHtml(sec.name)}" placeholder="Abschnitt ${idx + 1} (z. B. Einfahrt)">
          </div>
          <span class="section-metrics" data-sec-metric="${id}">–</span>
          <button type="button" class="btn btn-ghost btn-icon-only" data-sec-del="${id}" aria-label="Abschnitt löschen" title="Abschnitt entfernen">
            ${ICONS.trash}
          </button>
        </div>

        <div class="grid-4">
          <div class="field">
            <label>Form</label>
            <select class="select" data-sec-field="shape" data-id="${id}">
              <option value="rect" ${sec.shape === 'rect' ? 'selected' : ''}>Rechteck (L × B)</option>
              <option value="circle" ${sec.shape === 'circle' ? 'selected' : ''}>Kreis (Ø)</option>
              <option value="area" ${sec.shape === 'area' ? 'selected' : ''}>Direkte Fläche (m²)</option>
            </select>
          </div>

          ${
            sec.shape === 'rect'
              ? `
            <div class="field">
              <label>Länge (m)</label>
              <input type="text" inputmode="decimal" class="input input-num" data-sec-field="lengthM" data-id="${id}" value="${escapeHtml(formatInputNumber(sec.lengthM, 2))}" placeholder="0,00">
            </div>
            <div class="field">
              <label>Breite (m)</label>
              <input type="text" inputmode="decimal" class="input input-num" data-sec-field="widthM" data-id="${id}" value="${escapeHtml(formatInputNumber(sec.widthM, 2))}" placeholder="0,00">
            </div>
          `
              : sec.shape === 'circle'
                ? `
            <div class="field">
              <label>Durchmesser Ø (m)</label>
              <input type="text" inputmode="decimal" class="input input-num" data-sec-field="diameterM" data-id="${id}" value="${escapeHtml(formatInputNumber(sec.diameterM, 2))}" placeholder="0,00">
            </div>
          `
                : `
            <div class="field">
              <label>Fläche (m²)</label>
              <input type="text" inputmode="decimal" class="input input-num" data-sec-field="areaM2" data-id="${id}" value="${escapeHtml(formatInputNumber(sec.areaM2, 2))}" placeholder="0,00">
            </div>
          `
          }

          ${
            !uniformThickness
              ? `
            <div class="field">
              <label>Einbaudicke (cm)</label>
              <input type="text" inputmode="decimal" class="input input-num" data-sec-field="thicknessCm" data-id="${id}" value="${escapeHtml(formatInputNumber(sec.thicknessCm, 1))}" placeholder="15">
            </div>
          `
              : ''
          }
        </div>
        <div class="row-error-text hidden" data-sec-err="${id}"></div>
      </div>
    `;
  }

  function renderHistoryList(history) {
    if (!history || history.length === 0) {
      return `<div class="empty-state">Noch keine gespeicherten Projekt-Notizen vorhanden.</div>`;
    }

    return `
      <div class="item-card-list">
        ${history
          .map(
            (item) => `
          <div class="history-item">
            <div>
              <strong>${escapeHtml(item.note || 'Ohne Bezeichnung')}</strong>
              <span class="badge" style="margin-left:6px;">${escapeHtml(item.materialName)}</span>
              <div class="history-meta">
                ${escapeHtml(formatDateTime(item.createdAt))} ·
                ${escapeHtml(formatNumber(item.totalAreaM2, 2))} m² ·
                ca. ${escapeHtml(formatNumber(item.looseM3, 2))} m³ lose ·
                ca. ${escapeHtml(formatNumber(item.weightT, 2))} t ·
                ${item.trips} Fuhre(n)
              </div>
            </div>
            <div class="btn-row">
              ${
                item.snapshot
                  ? `<button type="button" class="btn btn-sm" data-hist-load="${escapeHtml(item.id)}">Laden</button>`
                  : ''
              }
              <button type="button" class="btn btn-ghost btn-icon-only" data-hist-del="${escapeHtml(item.id)}" aria-label="Notiz löschen" title="Eintrag löschen">
                ${ICONS.trash}
              </button>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  function updateResults() {
    const data = getModuleData(EXPORT_KEY);
    const preset = getSelectedPreset(data);
    const calc = calculateSchuettgut(data);

    // Pro-Abschnitt Live-Kennzahlen & Validierungsstatus aktualisieren
    calc.sectionResults.forEach((sr) => {
      const card = container.querySelector(`[data-sec-card="${CSS.escape(sr.id)}"]`);
      const metric = container.querySelector(`[data-sec-metric="${CSS.escape(sr.id)}"]`);
      const errEl = container.querySelector(`[data-sec-err="${CSS.escape(sr.id)}"]`);

      if (metric) {
        metric.textContent = sr.valid
          ? `${formatNumber(sr.areaM2, 2)} m² · ${formatNumber(sr.compactedM3, 2)} m³`
          : 'Unvollständig';
      }
      if (card) {
        card.classList.toggle('row-invalid', !sr.valid && data.sections.length > 0);
      }
      if (errEl) {
        if (!sr.valid) {
          errEl.textContent = sr.errors.join(' · ');
          errEl.classList.remove('hidden');
        } else {
          errEl.textContent = '';
          errEl.classList.add('hidden');
        }
      }
    });

    const root = container.querySelector('#s-results-root');
    if (!root) return;

    if (!calc.ready) {
      root.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Berechnungsergebnis</h2>
          </div>
          ${
            calc.globalErrors.length > 0
              ? `
            <div class="alert alert-danger" role="alert">
              <div>
                <strong>Parameter prüfen:</strong>
                <ul style="margin:6px 0 0 18px;padding:0;">
                  ${calc.globalErrors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}
                </ul>
              </div>
            </div>
          `
              : `<div class="empty-state">Gib mindestens einen vollständigen Flächenabschnitt (z. B. Länge, Breite &amp; Einbaudicke) ein, um Bedarf und Fuhren zu berechnen.</div>`
          }
        </div>
      `;
      return;
    }

    const volUtilText =
      calc.avgVolUtilPct !== null
        ? ` · ${formatNumber(calc.avgM3PerTrip, 2)} m³ (${formatNumber(calc.avgVolUtilPct, 0)} % Vol.)`
        : '';

    root.innerHTML = `
      <div class="card stack">
        <div class="card-header">
          <div>
            <h2 class="card-title">Bedarf &amp; Transport-Übersicht</h2>
            <p class="card-subtitle">
              Material: <strong>${escapeHtml(preset.name)}</strong> (Dichte ${escapeHtml(formatNumber(calc.density, 2))} t/m³ · Verdichtung ${escapeHtml(formatNumber(calc.compaction, 2))} · +${escapeHtml(formatCompact(calc.safetyPercent, 1))} % Reserve)
            </p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="s-copy-order">${ICONS.copy} Als Bestellnotiz kopieren</button>
        </div>

        ${
          calc.invalidSections.length > 0
            ? `<div class="alert alert-warning">Hinweis: ${calc.invalidSections.length} unvollständige(r) Flächenabschnitt(e) wurden noch nicht mitgezählt.</div>`
            : ''
        }

        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Gesamtfläche</span>
            <span class="kpi-value">${escapeHtml(formatNumber(calc.totalAreaM2, 2))} m²</span>
            <span class="kpi-sub">${calc.sectionResults.filter((s) => s.valid).length} Abschnitt(e)</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Einbauvolumen (verdichtet)</span>
            <span class="kpi-value">${escapeHtml(formatNumber(calc.compactedM3, 2))} m³</span>
            <span class="kpi-sub">Netto-Einbaumaß</span>
          </div>
          <div class="kpi-card accent">
            <span class="kpi-label">Bestellvolumen (lose)</span>
            <span class="kpi-value">${escapeHtml(formatNumber(calc.looseM3, 2))} m³</span>
            <span class="kpi-sub">inkl. Verdichtung &amp; +${escapeHtml(formatCompact(calc.safetyPercent, 1))} % Zuschlag</span>
          </div>
          <div class="kpi-card accent">
            <span class="kpi-label">Geschätztes Gewicht</span>
            <span class="kpi-value">${escapeHtml(formatNumber(calc.totalWeightT, 2))} t</span>
            <span class="kpi-sub">ca. ${escapeHtml(formatNumber(calc.totalWeightKg, 0))} kg (Richtwert)</span>
          </div>
        </div>

        <div class="grid-3">
          <div class="kpi-card">
            <span class="kpi-label">Fuhren (Anhänger / Fahrzeug)</span>
            <span class="kpi-value">${calc.trips} Fuhre${calc.trips === 1 ? '' : 'n'}</span>
            <span class="kpi-sub">Ø ${escapeHtml(formatNumber(calc.avgKgPerTrip, 0))} kg (${escapeHtml(formatNumber(calc.avgWeightUtilPct, 0))} % Nutzlast)${escapeHtml(volUtilText)}</span>
            <span class="kpi-sub" style="margin-top:4px;"><strong>Begrenzend:</strong> ${escapeHtml(calc.limitingFactor)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Alternative: BigBags (${escapeHtml(formatCompact(calc.bigBagM3, 2))} m³)</span>
            <span class="kpi-value">${calc.bigBags} BigBag${calc.bigBags === 1 ? '' : 's'}</span>
            <span class="kpi-sub">ca. ${escapeHtml(formatNumber(calc.bigBagWeightKg, 0))} kg pro vollem BigBag</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Alternative: Sackware (${escapeHtml(formatCompact(calc.bagKg, 1))} kg)</span>
            <span class="kpi-value">${calc.bags} Säcke</span>
            <span class="kpi-sub">Gesamtgewicht ca. ${escapeHtml(formatNumber(calc.bags * calc.bagKg, 0))} kg</span>
          </div>
        </div>
      </div>
    `;

    // Als Bestellnotiz kopieren
    root.querySelector('#s-copy-order')?.addEventListener('click', async () => {
      const noteTitle = data.projectNote?.trim() ? `Projekt: ${data.projectNote.trim()}\n` : '';
      const orderText = [
        'Bestellnotiz Schüttgut (Kroska Tools)',
        noteTitle.trimEnd(),
        `Material: ${preset.name}`,
        `Fläche: ${formatNumber(calc.totalAreaM2, 2)} m² (Einbauvolumen verdichtet: ${formatNumber(calc.compactedM3, 2)} m³)`,
        `Bestellmenge lose (inkl. Verdichtung & ${formatCompact(calc.safetyPercent, 1)} % Reserve): ca. ${formatNumber(calc.looseM3, 2)} m³`,
        `Geschätztes Gewicht: ca. ${formatNumber(calc.totalWeightT, 2)} t (${formatNumber(calc.totalWeightKg, 0)} kg)`,
        `Transport: ${calc.trips} Fuhre(n) [begrenzend: ${calc.limitingFactor}] oder ${calc.bigBags} BigBag(s) à ${formatCompact(calc.bigBagM3, 2)} m³`,
        'Hinweis: Alle Dichte- und Verdichtungsangaben sind unverbindliche Richtwerte.',
      ]
        .filter(Boolean)
        .join('\n');

      const ok = await copyToClipboard(orderText);
      if (ok) {
        showToast('Bestellnotiz in die Zwischenablage kopiert.', 'success');
      } else {
        showToast('Kopieren fehlgeschlagen – Zwischenablage nicht verfügbar.', 'error');
      }
    });
  }

  function bindHistoryListeners() {
    container.querySelectorAll('[data-hist-load]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-hist-load');
        const data = getModuleData(EXPORT_KEY);
        const entry = data.history.find((h) => h.id === id);
        if (!entry || !entry.snapshot) return;

        const ok = await showConfirm({
          title: 'Gespeicherte Berechnung laden?',
          message: `Die aktuellen Flächenabschnitte und Materialwerte werden durch "${entry.note || 'Eintrag'}" ersetzt.`,
          confirmText: 'Laden',
        });
        if (!ok) return;

        const snap = JSON.parse(JSON.stringify(entry.snapshot));
        const restored = {
          ...data,
          ...snap,
          presets: data.presets,
          history: data.history,
        };
        persist(restored);
        showToast('Projekt-Notiz wiederhergestellt.', 'success');
        renderFull();
      });
    });

    container.querySelectorAll('[data-hist-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-hist-del');
        const data = getModuleData(EXPORT_KEY);
        const entry = data.history.find((h) => h.id === id);
        if (!entry) return;

        const ok = await showConfirm({
          title: 'Eintrag aus Historie löschen?',
          message: `"${entry.note || 'Ohne Bezeichnung'}" wirklich entfernen?`,
          confirmText: 'Löschen',
          danger: true,
        });
        if (!ok) return;

        data.history = data.history.filter((h) => h.id !== id);
        persist(data);
        const histEl = container.querySelector('#s-history-list');
        if (histEl) {
          histEl.innerHTML = renderHistoryList(data.history);
          bindHistoryListeners();
        }
        showToast('Historie-Eintrag gelöscht.', 'info');
      });
    });
  }

  function bindStaticListeners() {
    // Abschnitt hinzufügen
    container.querySelector('#s-add-section')?.addEventListener('click', () => {
      const data = getModuleData(EXPORT_KEY);
      data.sections.push({
        id: generateId('sec'),
        name: `Fläche ${data.sections.length + 1}`,
        shape: 'rect',
        lengthM: '',
        widthM: '',
        diameterM: '',
        areaM2: '',
        thicknessCm: data.globalThicknessCm || 15,
      });
      persist(data);
      renderFull();
    });

    // Einheitliche Dicke umschalten
    container.querySelector('#s-uniform-thickness')?.addEventListener('change', (e) => {
      const data = getModuleData(EXPORT_KEY);
      data.uniformThickness = e.target.checked;
      if (!data.uniformThickness) {
        data.sections.forEach((s) => {
          if (s.thicknessCm === '' || s.thicknessCm === undefined) {
            s.thicknessCm = data.globalThicknessCm;
          }
        });
      }
      persist(data);
      renderFull();
    });

    // Globale Dicke
    container.querySelector('#s-global-thickness')?.addEventListener('input', (e) => {
      const data = getModuleData(EXPORT_KEY);
      data.globalThicknessCm = e.target.value;
      persist(data);
      updateResults();
    });

    // Abschnitt-Eingaben
    container.querySelectorAll('[data-sec-field]').forEach((el) => {
      const field = el.getAttribute('data-sec-field');
      const id = el.getAttribute('data-id');
      const eventName = el.tagName === 'SELECT' ? 'change' : 'input';

      el.addEventListener(eventName, (e) => {
        const data = getModuleData(EXPORT_KEY);
        const sec = data.sections.find((s) => s.id === id);
        if (!sec) return;
        sec[field] = e.target.value;
        persist(data);
        if (field === 'shape') {
          renderFull();
        } else {
          updateResults();
        }
      });
    });

    // Abschnitt löschen
    container.querySelectorAll('[data-sec-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sec-del');
        const data = getModuleData(EXPORT_KEY);
        data.sections = data.sections.filter((s) => s.id !== id);
        persist(data);
        renderFull();
      });
    });

    // Preset auswählen
    container.querySelector('#s-preset-select')?.addEventListener('change', (e) => {
      const data = getModuleData(EXPORT_KEY);
      data.selectedPresetId = e.target.value;
      const preset = getSelectedPreset(data);
      data.customDensity = preset.density;
      data.customCompaction = preset.compaction;
      persist(data);
      renderFull();
    });

    // Werte im aktuellen Preset speichern
    container.querySelector('#s-preset-update')?.addEventListener('click', () => {
      const data = getModuleData(EXPORT_KEY);
      const preset = getSelectedPreset(data);
      const d = parseLocaleNumber(data.customDensity);
      const c = parseLocaleNumber(data.customCompaction);
      if (!Number.isFinite(d) || d <= 0 || !Number.isFinite(c) || c <= 0) {
        showToast('Bitte gültige positive Werte für Schüttdichte und Verdichtung eingeben.', 'error');
        return;
      }
      preset.density = d;
      preset.compaction = c;
      persist(data);
      showToast(`Preset "${preset.name}" aktualisiert.`, 'success');
    });

    // Neues eigenes Preset speichern
    container.querySelector('#s-preset-new')?.addEventListener('click', async () => {
      const data = getModuleData(EXPORT_KEY);
      const d = parseLocaleNumber(data.customDensity);
      const c = parseLocaleNumber(data.customCompaction);
      if (!Number.isFinite(d) || d <= 0 || !Number.isFinite(c) || c <= 0) {
        showToast('Bitte zuerst gültige positive Werte für Dichte und Verdichtung eingeben.', 'error');
        return;
      }

      const name = await showPromptModal({
        title: 'Neues Material-Preset',
        label: 'Materialbezeichnung',
        placeholder: 'z. B. Recycling-Schotter 0-45',
        confirmText: 'Preset speichern',
      });
      if (!name) return;

      const nextPreset = {
        id: generateId('preset'),
        name,
        density: d,
        compaction: c,
        isDefault: false,
      };
      data.presets.push(nextPreset);
      data.selectedPresetId = nextPreset.id;
      persist(data);
      showToast(`Neues Preset "${name}" gespeichert.`, 'success');
      renderFull();
    });

    // Eigenes Preset löschen
    container.querySelector('#s-preset-del')?.addEventListener('click', async () => {
      const data = getModuleData(EXPORT_KEY);
      const preset = getSelectedPreset(data);
      if (preset.isDefault) return;

      const ok = await showConfirm({
        title: 'Eigenes Preset löschen?',
        message: `Soll das Material-Preset "${preset.name}" entfernt werden?`,
        confirmText: 'Löschen',
        danger: true,
      });
      if (!ok) return;

      data.presets = data.presets.filter((p) => p.id !== preset.id);
      const fallback = data.presets[0] || getDefaultSchuettgutPresets()[0];
      data.selectedPresetId = fallback.id;
      data.customDensity = fallback.density;
      data.customCompaction = fallback.compaction;
      persist(data);
      showToast('Material-Preset gelöscht.', 'info');
      renderFull();
    });

    // Standard-Presets zurücksetzen (eigene bleiben erhalten)
    container.querySelector('#s-presets-reset')?.addEventListener('click', async () => {
      const ok = await showConfirm({
        title: 'Standard-Richtwerte zurücksetzen?',
        message:
          'Die 6 voreingestellten Standard-Materialien werden auf ihre Ausgangs-Richtwerte zurückgesetzt. Eigene Presets bleiben erhalten.',
        confirmText: 'Zurücksetzen',
      });
      if (!ok) return;

      const data = getModuleData(EXPORT_KEY);
      const customPresets = data.presets.filter((p) => !p.isDefault);
      data.presets = [...getDefaultSchuettgutPresets(), ...customPresets];
      const active = getSelectedPreset(data);
      data.selectedPresetId = active.id;
      data.customDensity = active.density;
      data.customCompaction = active.compaction;
      persist(data);
      showToast('Standard-Richtwerte wiederhergestellt.', 'success');
      renderFull();
    });

    // Live-Parameter-Inputs (ohne Fokusverlust)
    const bindField = (selector, key) => {
      container.querySelector(selector)?.addEventListener('input', (e) => {
        const data = getModuleData(EXPORT_KEY);
        data[key] = e.target.value;
        persist(data);
        updateResults();
      });
    };

    bindField('#s-density', 'customDensity');
    bindField('#s-compaction', 'customCompaction');
    bindField('#s-safety', 'safetyPercent');
    bindField('#s-payload', 'maxPayloadKg');
    bindField('#s-maxvol', 'maxVolumeM3');
    bindField('#s-bigbag', 'bigBagM3');
    bindField('#s-bagkg', 'bagKg');
    bindField('#s-project-note', 'projectNote');

    // Schnellwahl-Buttons für BigBag & Sackware
    container.querySelectorAll('[data-quick-bigbag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.getAttribute('data-quick-bigbag'));
        const data = getModuleData(EXPORT_KEY);
        data.bigBagM3 = val;
        persist(data);
        const inp = container.querySelector('#s-bigbag');
        if (inp) inp.value = formatInputNumber(val, 2);
        updateResults();
      });
    });

    container.querySelectorAll('[data-quick-bag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.getAttribute('data-quick-bag'));
        const data = getModuleData(EXPORT_KEY);
        data.bagKg = val;
        persist(data);
        const inp = container.querySelector('#s-bagkg');
        if (inp) inp.value = formatInputNumber(val, 1);
        updateResults();
      });
    });

    // In Historie speichern
    container.querySelector('#s-save-history')?.addEventListener('click', () => {
      const data = getModuleData(EXPORT_KEY);
      const calc = calculateSchuettgut(data);
      if (!calc.ready) {
        showToast('Bitte zuerst eine vollständige Berechnung ausfüllen.', 'warning');
        return;
      }

      const preset = getSelectedPreset(data);
      const note = data.projectNote?.trim() || `${preset.name} (${formatNumber(calc.totalAreaM2, 1)} m²)`;

      const entry = {
        id: generateId('hist'),
        createdAt: new Date().toISOString(),
        note,
        materialName: preset.name,
        totalAreaM2: calc.totalAreaM2,
        compactedM3: calc.compactedM3,
        looseM3: calc.looseM3,
        weightT: calc.totalWeightT,
        trips: calc.trips,
        snapshot: {
          selectedPresetId: data.selectedPresetId,
          customDensity: data.customDensity,
          customCompaction: data.customCompaction,
          uniformThickness: data.uniformThickness,
          globalThicknessCm: data.globalThicknessCm,
          safetyPercent: data.safetyPercent,
          maxPayloadKg: data.maxPayloadKg,
          maxVolumeM3: data.maxVolumeM3,
          bigBagM3: data.bigBagM3,
          bagKg: data.bagKg,
          projectNote: note,
          sections: JSON.parse(JSON.stringify(data.sections)),
        },
      };

      data.history.unshift(entry);
      if (data.history.length > 40) {
        data.history = data.history.slice(0, 40);
      }
      persist(data);

      const histEl = container.querySelector('#s-history-list');
      if (histEl) {
        histEl.innerHTML = renderHistoryList(data.history);
        bindHistoryListeners();
      }
      showToast(`"${note}" in der Historie gespeichert.`, 'success');
    });

    bindHistoryListeners();
  }

  renderFull();
}

export const schuettgutTool = {
  id: 'schuettgut',
  title: 'Schüttgutrechner',
  subtitle: 'Volumen, Gewicht, Fuhren & BigBags',
  iconSvg: TOOL_ICON_SVG,
  exportKey: EXPORT_KEY,
  render: renderSchuettgutTool,
  getSummaryBadge() {
    const data = getModuleData(EXPORT_KEY);
    return `${data.presets?.length || 0} Material-Presets · ${data.history?.length || 0} Notizen`;
  },
};
