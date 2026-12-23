/**
 * tools/verschnitt.js
 * Modul 1: 1D-Verschnitt- & Zuschnittrechner inkl. Projektverwaltung,
 * Werkstatt-Lager (Reststücke), deterministischem FFD/BFD-Solver,
 * SVG-Schnittplan und A4-Druckansicht.
 */

import { getModuleData, setModuleData } from '../core/storage.js';
import {
  ICONS,
  escapeHtml,
  formatCompact,
  formatDate,
  formatInputNumber,
  formatNumber,
  generateId,
  parseLocaleNumber,
  showConfirm,
  showPromptModal,
  showToast,
} from '../core/ui.js';

const EXPORT_KEY = 'verschnitt';

const TOOL_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <rect x="3" y="4" width="18" height="5" rx="1"></rect>
  <line x1="9" y1="4" x2="9" y2="9"></line>
  <line x1="15" y1="4" x2="15" y2="9"></line>
  <rect x="3" y="13" width="18" height="7" rx="1"></rect>
  <line x1="12" y1="13" x2="12" y2="20"></line>
  <path d="M16 13v7" stroke-dasharray="2 2"></path>
</svg>`;

const PIECE_COLORS = [
  'var(--svg-piece-1)',
  'var(--svg-piece-2)',
  'var(--svg-piece-3)',
  'var(--svg-piece-4)',
  'var(--svg-piece-5)',
  'var(--svg-piece-6)',
];

// ============================================================================
// Einheiten-Helfer (intern immer mm)
// ============================================================================

function toDisplayLength(mm, unit) {
  if (!Number.isFinite(mm)) return '';
  return unit === 'cm' ? mm / 10 : mm;
}

function fromDisplayLength(val, unit) {
  if (!Number.isFinite(val)) return NaN;
  return unit === 'cm' ? val * 10 : val;
}

function formatLen(mm, unit) {
  if (!Number.isFinite(mm)) return '–';
  if (unit === 'cm') {
    return `${formatCompact(mm / 10, 1)} cm`;
  }
  return `${formatCompact(mm, 1)} mm`;
}

function formatMeters(mm) {
  if (!Number.isFinite(mm)) return '–';
  return `${formatNumber(mm / 1000, 2)} m`;
}

function getActiveProject(data) {
  if (!Array.isArray(data.projects) || data.projects.length === 0) {
    const fallback = createEmptyProject('Neues Zuschnittprojekt');
    data.projects = [fallback];
    data.activeProjectId = fallback.id;
  }
  let project = data.projects.find((p) => p.id === data.activeProjectId);
  if (!project) {
    project = data.projects[0];
    data.activeProjectId = project.id;
  }
  return project;
}

function createEmptyProject(name) {
  return {
    id: generateId('proj'),
    name,
    unit: 'mm',
    kerfMm: 3,
    trimStartMm: 10,
    minRemnantMm: 200,
    materials: [
      {
        id: generateId('mat'),
        label: 'Handelslänge 6 m',
        lengthMm: 6000,
        quantity: 10,
        unlimited: true,
        isRemnant: false,
      },
    ],
    demands: [
      {
        id: generateId('dem'),
        label: 'Position 1',
        lengthMm: 1200,
        quantity: 2,
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// Plausibilitätsprüfung & Deterministischer 1D-Bin-Packing-Solver
// ============================================================================

function validateProject(project) {
  const errors = [];
  const invalidMaterialIds = new Set();
  const invalidDemandIds = new Set();
  const rowErrors = new Map();

  const kerfMm = Number(project.kerfMm);
  const trimStartMm = Number(project.trimStartMm);
  const minRemnantMm = Number(project.minRemnantMm);

  if (!Number.isFinite(kerfMm) || kerfMm < 0) {
    errors.push('Sägeblattbreite (Kerf) muss 0 oder größer sein.');
  }
  if (!Number.isFinite(trimStartMm) || trimStartMm < 0) {
    errors.push('End-/Stirnanschnitt muss 0 oder größer sein.');
  }
  if (!Number.isFinite(minRemnantMm) || minRemnantMm < 0) {
    errors.push('Mindestlänge für Reststücke muss 0 oder größer sein.');
  }

  if (!project.materials.length) {
    errors.push('Bitte mindestens ein verfügbares Material anlegen.');
  }
  if (!project.demands.length) {
    errors.push('Bitte mindestens eine Zuschnitt-Position anlegen.');
  }

  let maxUsableBarMm = 0;

  project.materials.forEach((m, idx) => {
    const msgs = [];
    const len = Number(m.lengthMm);
    const qty = Number(m.quantity);

    if (!Number.isFinite(len) || len <= 0) {
      msgs.push('Länge muss > 0 sein.');
    }
    if (!m.unlimited && (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0)) {
      msgs.push('Anzahl muss eine ganze Zahl > 0 sein.');
    }

    const trim = m.isRemnant ? 0 : Math.max(0, Number.isFinite(trimStartMm) ? trimStartMm : 0);
    const usable = len - trim;
    if (Number.isFinite(len) && len > 0 && usable <= 0) {
      msgs.push('Länge ist kleiner oder gleich dem Stirnanschnitt.');
    } else if (Number.isFinite(usable) && usable > maxUsableBarMm) {
      maxUsableBarMm = usable;
    }

    if (msgs.length > 0) {
      invalidMaterialIds.add(m.id);
      rowErrors.set(m.id, msgs.join(' '));
      errors.push(`Material Zeile ${idx + 1}: ${msgs.join(' ')}`);
    }
  });

  project.demands.forEach((d, idx) => {
    const msgs = [];
    const len = Number(d.lengthMm);
    const qty = Number(d.quantity);

    if (!Number.isFinite(len) || len <= 0) {
      msgs.push('Benötigte Länge muss > 0 sein.');
    }
    if (!Number.isFinite(qty) || !Number.isInteger(qty) || qty <= 0) {
      msgs.push('Stückzahl muss eine ganze Zahl > 0 sein.');
    }
    if (Number.isFinite(len) && len > 0 && maxUsableBarMm > 0 && len > maxUsableBarMm) {
      msgs.push(
        `Länger als größte nutzbare Stange (${formatLen(maxUsableBarMm, project.unit)} inkl. Anschnitt).`
      );
    }

    if (msgs.length > 0) {
      invalidDemandIds.add(d.id);
      rowErrors.set(d.id, msgs.join(' '));
      errors.push(`Bedarf Zeile ${idx + 1}: ${msgs.join(' ')}`);
    }
  });

  return {
    valid: errors.length === 0,
    errors,
    invalidMaterialIds,
    invalidDemandIds,
    rowErrors,
  };
}

/**
 * Berechnet die verbleibende Nutzlänge einer Stange nach Platzierung eines neuen Teils.
 * k Teile benötigen exakt (k - 1) Trennschnitte zwischen den Teilen.
 * Gibt null zurück, wenn das Teil nicht mehr auf die Stange passt.
 */
function simulateBarFit(bar, pieceLengthMm, kerfMm) {
  const nextCount = bar.pieces.length + 1;
  const nextPiecesSum = bar.piecesSumMm + pieceLengthMm;
  const internalKerfs = (nextCount - 1) * kerfMm;
  const neededMm = nextPiecesSum + internalKerfs;

  if (neededMm > bar.usableLengthMm + 1e-6) {
    return null;
  }
  return Math.max(0, bar.usableLengthMm - neededMm);
}

/**
 * Finalisiert eine belegte Stange inkl. exakter Berechnung des letzten Trennschnitts
 * und der verbleibenden Restlänge.
 */
function finalizeBar(bar, kerfMm, minRemnantMm) {
  const k = bar.pieces.length;
  const piecesSumMm = bar.pieces.reduce((sum, p) => sum + p.lengthMm, 0);
  const internalKerfMm = k > 1 ? (k - 1) * kerfMm : 0;
  const usedBeforeTailMm = piecesSumMm + internalKerfMm;
  const rawLeftoverMm = Math.max(0, bar.usableLengthMm - usedBeforeTailMm);

  // Wenn nach dem letzten Stück noch Material übrig ist, braucht es 1 Trennschnitt (Kerf)
  let tailKerfMm = 0;
  let remainingMm = 0;
  if (rawLeftoverMm > 1e-6) {
    tailKerfMm = Math.min(kerfMm, rawLeftoverMm);
    remainingMm = Math.max(0, rawLeftoverMm - kerfMm);
  }

  // Auf 0,1 mm genau runden gegen Gleitkomma-Artefakte
  remainingMm = Math.round(remainingMm * 10) / 10;
  tailKerfMm = Math.round(tailKerfMm * 10) / 10;

  const isReusableRemnant = remainingMm >= minRemnantMm && remainingMm > 0;
  const reusableRemnantMm = isReusableRemnant ? remainingMm : 0;
  const unusableOffcutMm = isReusableRemnant ? 0 : remainingMm;
  const totalKerfMm = internalKerfMm + tailKerfMm;
  const wasteMm = bar.trimMm + totalKerfMm + unusableOffcutMm;

  return {
    ...bar,
    piecesSumMm,
    internalKerfMm,
    tailKerfMm,
    totalKerfMm,
    remainingMm,
    isReusableRemnant,
    reusableRemnantMm,
    unusableOffcutMm,
    wasteMm,
  };
}

/**
 * Führt eine einzelne deterministische Pack-Strategie aus.
 * @param {'FFD'|'BFD'} fitMode
 * @param {'smallest-fit'|'largest'} openOrder
 */
function runPackingStrategy(items, materials, params, fitMode, openOrder) {
  const { kerfMm, trimStartMm, minRemnantMm } = params;

  // Verfügbare Pools nach Reststück-Priorität trennen
  const pool = materials.map((m) => ({
    sourceId: m.id,
    label: m.label?.trim() || (m.isRemnant ? 'Reststück' : 'Stange'),
    lengthMm: Number(m.lengthMm),
    trimMm: m.isRemnant ? 0 : trimStartMm,
    usableLengthMm: Number(m.lengthMm) - (m.isRemnant ? 0 : trimStartMm),
    isRemnant: Boolean(m.isRemnant),
    unlimited: Boolean(m.unlimited),
    remainingQty: m.unlimited ? Infinity : Number(m.quantity),
  }));

  const openBars = [];
  const unplaced = [];

  const openNewBar = (pieceLengthMm) => {
    const pickFromGroup = (group) => {
      const candidates = group.filter(
        (m) => m.remainingQty > 0 && m.usableLengthMm + 1e-6 >= pieceLengthMm
      );
      if (!candidates.length) return null;

      candidates.sort((a, b) => {
        if (openOrder === 'smallest-fit') {
          if (a.usableLengthMm !== b.usableLengthMm) return a.usableLengthMm - b.usableLengthMm;
        } else {
          if (a.usableLengthMm !== b.usableLengthMm) return b.usableLengthMm - a.usableLengthMm;
        }
        return a.label.localeCompare(b.label, 'de');
      });
      return candidates[0];
    };

    // 1. Priorität: Reststücke, 2. Priorität: Neue Stangen
    const remnants = pool.filter((m) => m.isRemnant);
    const freshBars = pool.filter((m) => !m.isRemnant);
    const chosen = pickFromGroup(remnants) || pickFromGroup(freshBars);
    if (!chosen) return null;

    if (!chosen.unlimited) {
      chosen.remainingQty -= 1;
    }

    const bar = {
      barId: generateId('bar'),
      sourceId: chosen.sourceId,
      label: chosen.label,
      lengthMm: chosen.lengthMm,
      trimMm: chosen.trimMm,
      usableLengthMm: chosen.usableLengthMm,
      isRemnant: chosen.isRemnant,
      pieces: [],
      piecesSumMm: 0,
    };
    openBars.push(bar);
    return bar;
  };

  for (const piece of items) {
    let targetBar = null;

    if (fitMode === 'FFD') {
      // First-Fit: Zuerst geöffnete Reststücke, dann geöffnete neue Stangen prüfen
      const ordered = [
        ...openBars.filter((b) => b.isRemnant),
        ...openBars.filter((b) => !b.isRemnant),
      ];
      for (const bar of ordered) {
        if (simulateBarFit(bar, piece.lengthMm, kerfMm) !== null) {
          targetBar = bar;
          break;
        }
      }
    } else {
      // Best-Fit: Stange mit dem kleinsten verbleibenden Rest nach Schnitt
      let bestSlack = Infinity;
      for (const bar of openBars) {
        const slack = simulateBarFit(bar, piece.lengthMm, kerfMm);
        if (slack === null) continue;
        const isBetter =
          slack < bestSlack - 1e-6 ||
          (Math.abs(slack - bestSlack) <= 1e-6 &&
            targetBar &&
            bar.isRemnant &&
            !targetBar.isRemnant);
        if (isBetter) {
          bestSlack = slack;
          targetBar = bar;
        }
      }
    }

    if (!targetBar) {
      targetBar = openNewBar(piece.lengthMm);
    }

    if (!targetBar) {
      unplaced.push(piece);
      continue;
    }

    targetBar.pieces.push(piece);
    targetBar.piecesSumMm += piece.lengthMm;
  }

  const finalizedBars = openBars.map((b) => finalizeBar(b, kerfMm, minRemnantMm));

  // Stangen übersichtlich sortieren: Reststücke zuerst, dann neue Stangen absteigend nach Auslastung
  finalizedBars.sort((a, b) => {
    if (a.isRemnant !== b.isRemnant) return a.isRemnant ? -1 : 1;
    return b.lengthMm - a.lengthMm || b.piecesSumMm - a.piecesSumMm;
  });

  const totalBarLengthMm = finalizedBars.reduce((s, b) => s + b.lengthMm, 0);
  const newBarLengthMm = finalizedBars
    .filter((b) => !b.isRemnant)
    .reduce((s, b) => s + b.lengthMm, 0);
  const totalUsedPiecesMm = finalizedBars.reduce((s, b) => s + b.piecesSumMm, 0);
  const totalWasteMm = finalizedBars.reduce((s, b) => s + b.wasteMm, 0);
  const totalReusableRemnantMm = finalizedBars.reduce((s, b) => s + b.reusableRemnantMm, 0);
  const totalKerfMm = finalizedBars.reduce((s, b) => s + b.totalKerfMm, 0);
  const totalTrimMm = finalizedBars.reduce((s, b) => s + b.trimMm, 0);
  const remnantBarsCount = finalizedBars.filter((b) => b.isRemnant).length;
  const newBarsCount = finalizedBars.length - remnantBarsCount;

  return {
    strategyName:
      fitMode === 'BFD' ? 'Best-Fit Decreasing (BFD)' : 'First-Fit Decreasing (FFD)',
    fitMode,
    openOrder,
    complete: unplaced.length === 0,
    unplaced,
    bars: finalizedBars,
    stats: {
      totalBars: finalizedBars.length,
      remnantBarsCount,
      newBarsCount,
      totalBarLengthMm,
      newBarLengthMm,
      totalUsedPiecesMm,
      totalWasteMm,
      totalReusableRemnantMm,
      totalKerfMm,
      totalTrimMm,
      wastePercent: totalBarLengthMm > 0 ? (totalWasteMm / totalBarLengthMm) * 100 : 0,
    },
  };
}

/**
 * Vergleicht FFD und BFD (jeweils mit Reststück-Priorität) und wählt das
 * deterministisch beste Ergebnis mit geringerem Verschnitt & Materialverbrauch.
 */
function solveCuttingPlan(project) {
  const expandedItems = [];
  const colorMap = new Map();
  let colorIdx = 0;

  project.demands.forEach((d, idx) => {
    const label = d.label?.trim() || `Pos. ${idx + 1}`;
    const colorKey = `${label}|${d.lengthMm}`;
    if (!colorMap.has(colorKey)) {
      colorMap.set(colorKey, PIECE_COLORS[colorIdx % PIECE_COLORS.length]);
      colorIdx += 1;
    }
    const color = colorMap.get(colorKey);
    const qty = Number(d.quantity);
    const lengthMm = Number(d.lengthMm);

    for (let i = 0; i < qty; i += 1) {
      expandedItems.push({
        demandId: d.id,
        label,
        lengthMm,
        color,
      });
    }
  });

  // Absteigend nach Länge sortieren (deterministisch)
  expandedItems.sort((a, b) => {
    if (b.lengthMm !== a.lengthMm) return b.lengthMm - a.lengthMm;
    return a.label.localeCompare(b.label, 'de');
  });

  const params = {
    kerfMm: Number(project.kerfMm),
    trimStartMm: Number(project.trimStartMm),
    minRemnantMm: Number(project.minRemnantMm),
  };

  const candidates = [
    runPackingStrategy(expandedItems, project.materials, params, 'FFD', 'smallest-fit'),
    runPackingStrategy(expandedItems, project.materials, params, 'BFD', 'smallest-fit'),
    runPackingStrategy(expandedItems, project.materials, params, 'FFD', 'largest'),
    runPackingStrategy(expandedItems, project.materials, params, 'BFD', 'largest'),
  ];

  // Deterministische Bewertung: vollständig -> minimaler Verschnitt -> wenig Neulängen -> wenig Stangen
  candidates.sort((a, b) => {
    if (a.complete !== b.complete) return a.complete ? -1 : 1;
    if (a.unplaced.length !== b.unplaced.length) return a.unplaced.length - b.unplaced.length;
    if (Math.abs(a.stats.totalWasteMm - b.stats.totalWasteMm) > 0.5) {
      return a.stats.totalWasteMm - b.stats.totalWasteMm;
    }
    if (Math.abs(a.stats.newBarLengthMm - b.stats.newBarLengthMm) > 0.5) {
      return a.stats.newBarLengthMm - b.stats.newBarLengthMm;
    }
    if (a.stats.totalBars !== b.stats.totalBars) {
      return a.stats.totalBars - b.stats.totalBars;
    }
    return b.stats.totalReusableRemnantMm - a.stats.totalReusableRemnantMm;
  });

  return candidates[0];
}

// ============================================================================
// SVG-Schnittplan-Erzeugung
// ============================================================================

function renderBarSvg(bar, barIndex, unit, kerfMm) {
  const width = 1000;
  const height = 66;
  const totalLen = bar.lengthMm;
  const scale = width / totalLen;

  const segments = [];
  let cursorMm = 0;

  // 1. Stirnanschnitt (nur bei neuen Stangen > 0)
  if (bar.trimMm > 0) {
    const w = Math.max(bar.trimMm * scale, 4);
    segments.push({
      type: 'trim',
      x: 0,
      w,
      label: 'Stirnanschnitt',
      lengthMm: bar.trimMm,
      detail: `Stirnanschnitt: ${formatLen(bar.trimMm, unit)}`,
    });
    cursorMm += bar.trimMm;
  }

  // 2. Zuschnittstücke + Kerf-Striche
  bar.pieces.forEach((piece, pIdx) => {
    const x = cursorMm * scale;
    const w = piece.lengthMm * scale;
    segments.push({
      type: 'piece',
      x,
      w,
      label: piece.label,
      lengthMm: piece.lengthMm,
      color: piece.color,
      detail: `${piece.label}: ${formatLen(piece.lengthMm, unit)}`,
    });
    cursorMm += piece.lengthMm;

    const isLast = pIdx === bar.pieces.length - 1;
    const hasKerfAfter = !isLast || bar.tailKerfMm > 0;
    const kerfWidthMm = !isLast ? kerfMm : bar.tailKerfMm;

    if (hasKerfAfter && kerfWidthMm > 0) {
      const kx = cursorMm * scale;
      const kw = Math.max(kerfWidthMm * scale, 2.2);
      segments.push({
        type: 'kerf',
        x: kx,
        w: kw,
        label: 'Sägeschnitt',
        lengthMm: kerfWidthMm,
        detail: `Sägeschnitt (Kerf): ${formatLen(kerfWidthMm, unit)}`,
      });
      cursorMm += kerfWidthMm;
    }
  });

  // 3. Verbleibendes Reststück oder Abfall
  if (bar.remainingMm > 0) {
    const x = cursorMm * scale;
    const w = Math.max(width - x, 2);
    if (bar.isReusableRemnant) {
      segments.push({
        type: 'remnant',
        x,
        w,
        label: 'Reststück',
        lengthMm: bar.remainingMm,
        detail: `Nutzbares Reststück: ${formatLen(bar.remainingMm, unit)}`,
      });
    } else {
      segments.push({
        type: 'waste',
        x,
        w,
        label: 'Abfall',
        lengthMm: bar.remainingMm,
        detail: `Abfall (< Mindestlänge): ${formatLen(bar.remainingMm, unit)}`,
      });
    }
  }

  const patternId = `hatch-waste-${barIndex}`;
  const svgParts = [
    `<svg class="cut-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Schnittplan Stange ${barIndex + 1}">`,
    `<defs>
      <pattern id="${patternId}" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="10" stroke="var(--svg-waste-stroke)" stroke-width="2.5" stroke-opacity="0.55"></line>
      </pattern>
    </defs>`,
  ];

  segments.forEach((seg, sIdx) => {
    const safeDetail = escapeHtml(seg.detail);
    if (seg.type === 'trim') {
      svgParts.push(
        `<g class="cut-seg" data-bar-idx="${barIndex}" data-seg-detail="${safeDetail}">
          <rect class="cut-seg-trim" x="${seg.x.toFixed(2)}" y="2" width="${seg.w.toFixed(2)}" height="${height - 4}" fill="var(--svg-trim)"></rect>
          <title>${safeDetail}</title>
        </g>`
      );
    } else if (seg.type === 'kerf') {
      svgParts.push(
        `<g class="cut-seg" data-bar-idx="${barIndex}" data-seg-detail="${safeDetail}">
          <rect class="cut-seg-kerf" x="${seg.x.toFixed(2)}" y="0" width="${seg.w.toFixed(2)}" height="${height}" fill="var(--svg-kerf)"></rect>
          <title>${safeDetail}</title>
        </g>`
      );
    } else if (seg.type === 'piece') {
      const cx = seg.x + seg.w / 2;
      const lenText = formatLen(seg.lengthMm, unit);
      let textMarkup = '';
      if (seg.w >= 96) {
        const shortLabel = seg.label.length > 16 ? `${seg.label.slice(0, 15)}…` : seg.label;
        textMarkup = `
          <text x="${cx.toFixed(1)}" y="27" text-anchor="middle" fill="var(--svg-text)" font-size="13" font-weight="700">${escapeHtml(shortLabel)}</text>
          <text x="${cx.toFixed(1)}" y="47" text-anchor="middle" fill="var(--svg-text)" font-size="12" opacity="0.92">${escapeHtml(lenText)}</text>
        `;
      } else if (seg.w >= 46) {
        textMarkup = `
          <text x="${cx.toFixed(1)}" y="38" text-anchor="middle" fill="var(--svg-text)" font-size="11.5" font-weight="700">${escapeHtml(formatCompact(toDisplayLength(seg.lengthMm, unit), 1))}</text>
        `;
      }
      svgParts.push(
        `<g class="cut-seg" data-bar-idx="${barIndex}" data-seg-detail="${safeDetail}" data-seg-idx="${sIdx}">
          <rect class="cut-seg-piece" x="${seg.x.toFixed(2)}" y="2" width="${Math.max(seg.w, 1.5).toFixed(2)}" height="${height - 4}" rx="3" fill="${seg.color}" stroke="rgba(0,0,0,0.28)" stroke-width="1"></rect>
          ${textMarkup}
          <title>${safeDetail}</title>
        </g>`
      );
    } else if (seg.type === 'remnant') {
      const cx = seg.x + seg.w / 2;
      const lenText = formatLen(seg.lengthMm, unit);
      const labelHtml =
        seg.w >= 88
          ? `<text x="${cx.toFixed(1)}" y="27" text-anchor="middle" fill="var(--text)" font-size="12.5" font-weight="700">Reststück</text>
             <text x="${cx.toFixed(1)}" y="47" text-anchor="middle" fill="var(--text)" font-size="12">${escapeHtml(lenText)}</text>`
          : seg.w >= 44
            ? `<text x="${cx.toFixed(1)}" y="38" text-anchor="middle" fill="var(--text)" font-size="11" font-weight="700">${escapeHtml(formatCompact(toDisplayLength(seg.lengthMm, unit), 1))}</text>`
            : '';

      svgParts.push(
        `<g class="cut-seg" data-bar-idx="${barIndex}" data-seg-detail="${safeDetail}">
          <rect class="cut-seg-remnant" x="${seg.x.toFixed(2)}" y="3" width="${Math.max(seg.w - 2, 2).toFixed(2)}" height="${height - 6}" rx="3" fill="var(--svg-remnant)" stroke="var(--svg-remnant-stroke)" stroke-width="2" stroke-dasharray="6 4"></rect>
          ${labelHtml}
          <title>${safeDetail}</title>
        </g>`
      );
    } else if (seg.type === 'waste') {
      const cx = seg.x + seg.w / 2;
      const lenText = formatLen(seg.lengthMm, unit);
      const labelHtml =
        seg.w >= 74
          ? `<text x="${cx.toFixed(1)}" y="38" text-anchor="middle" fill="var(--text)" font-size="11.5" font-weight="700">${escapeHtml(lenText)}</text>`
          : '';
      svgParts.push(
        `<g class="cut-seg" data-bar-idx="${barIndex}" data-seg-detail="${safeDetail}">
          <rect class="cut-seg-waste" x="${seg.x.toFixed(2)}" y="3" width="${Math.max(seg.w - 1, 2).toFixed(2)}" height="${height - 6}" rx="2" fill="var(--svg-waste)" stroke="var(--svg-waste-stroke)" stroke-width="1.2"></rect>
          <rect x="${seg.x.toFixed(2)}" y="3" width="${Math.max(seg.w - 1, 2).toFixed(2)}" height="${height - 6}" rx="2" fill="url(#${patternId})"></rect>
          ${labelHtml}
          <title>${safeDetail}</title>
        </g>`
      );
    }
  });

  svgParts.push('</svg>');
  return svgParts.join('');
}

// ============================================================================
// Render-Logik des Moduls
// ============================================================================

function renderVerschnittTool(container) {
  const transferredBarKeys = new Set();

  const persist = (data) => {
    const active = getActiveProject(data);
    active.updatedAt = new Date().toISOString();
    setModuleData(EXPORT_KEY, data);
  };

  function renderFull() {
    const data = getModuleData(EXPORT_KEY);
    const project = getActiveProject(data);
    const unit = project.unit === 'cm' ? 'cm' : 'mm';

    container.innerHTML = `
      <div class="stack">
        <!-- Projektverwaltung -->
        <section class="card no-print">
          <div class="card-header">
            <div>
              <h2 class="card-title">Projekt &amp; Einheit</h2>
              <p class="card-subtitle">Mehrere Zuschnittprojekte lokal verwalten</p>
            </div>
            <div class="segmented" role="group" aria-label="Einheit wählen">
              <button type="button" data-unit="mm" class="${unit === 'mm' ? 'active' : ''}">mm</button>
              <button type="button" data-unit="cm" class="${unit === 'cm' ? 'active' : ''}">cm</button>
            </div>
          </div>

          <div class="grid-2" style="align-items:end;">
            <div class="field">
              <label for="v-project-select">Aktives Projekt</label>
              <select id="v-project-select" class="select">
                ${data.projects
                  .map(
                    (p) =>
                      `<option value="${escapeHtml(p.id)}" ${p.id === project.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-primary btn-sm" id="v-proj-new">${ICONS.plus} Neu</button>
              <button type="button" class="btn btn-sm" id="v-proj-rename">Umbenennen</button>
              <button type="button" class="btn btn-sm" id="v-proj-dup">${ICONS.copy} Duplizieren</button>
              <button type="button" class="btn btn-danger btn-sm" id="v-proj-del" ${data.projects.length <= 1 ? 'disabled' : ''}>${ICONS.trash} Löschen</button>
            </div>
          </div>
        </section>

        <!-- Schnittparameter -->
        <section class="card no-print">
          <div class="card-header">
            <div>
              <h2 class="card-title">Schnittparameter</h2>
              <p class="card-subtitle">Intern wird immer millimetergenau gerechnet (Komma &amp; Punkt erlaubt)</p>
            </div>
          </div>
          <div class="grid-3">
            <div class="field">
              <label for="v-kerf">Sägeblattbreite / Kerf (${unit})</label>
              <input id="v-kerf" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(toDisplayLength(project.kerfMm, unit), 2))}">
              <span class="field-hint">Wird zwischen je zwei Teilen abgezogen</span>
            </div>
            <div class="field">
              <label for="v-trim">Stirnanschnitt je neue Stange (${unit})</label>
              <input id="v-trim" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(toDisplayLength(project.trimStartMm, unit), 2))}">
              <span class="field-hint">Nur bei neuen Stangen (0 für keinen Beschnitt)</span>
            </div>
            <div class="field">
              <label for="v-min-remnant">Mindestlänge nutzbares Reststück (${unit})</label>
              <input id="v-min-remnant" type="text" inputmode="decimal" class="input input-num" value="${escapeHtml(formatInputNumber(toDisplayLength(project.minRemnantMm, unit), 2))}">
              <span class="field-hint">Kürzere Reste zählen als Abfall</span>
            </div>
          </div>
        </section>

        <!-- Verfügbares Material -->
        <section class="card no-print">
          <div class="card-header">
            <div>
              <h2 class="card-title">Verfügbares Material</h2>
              <p class="card-subtitle">Reststücke werden bei der Optimierung bevorzugt zuerst verbraucht</p>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="v-add-material">${ICONS.plus} Material hinzufügen</button>
          </div>
          <div id="v-materials-wrap">
            ${renderMaterialsTable(project, unit)}
          </div>
        </section>

        <!-- Zuschnitt-Bedarf -->
        <section class="card no-print">
          <div class="card-header">
            <div>
              <h2 class="card-title">Zuschnitt-Bedarf</h2>
              <p class="card-subtitle">Alle benötigten Positionen, Längen und Stückzahlen</p>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="v-add-demand">${ICONS.plus} Position hinzufügen</button>
          </div>
          <div id="v-demands-wrap">
            ${renderDemandsTable(project, unit)}
          </div>
        </section>

        <!-- Ergebnis & Schnittplan -->
        <section id="v-results-root"></section>

        <!-- Werkstatt-Lager (Reststück-Liste über Projekte hinweg) -->
        <section class="card no-print">
          <div class="card-header">
            <div>
              <h2 class="card-title">${ICONS.warehouse} Werkstatt-Lager (Reststücke)</h2>
              <p class="card-subtitle">Gespeicherte Reststücke zur Wiederverwendung in allen Projekten</p>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-sm" id="v-stock-add">${ICONS.plus} Reststück eintragen</button>
            </div>
          </div>
          <div id="v-stock-wrap">
            ${renderRemnantStock(data.remnantStock, unit)}
          </div>
        </section>
      </div>
    `;

    bindStaticListeners();
    updateResults();
  }

  function renderMaterialsTable(project, unit) {
    if (!project.materials.length) {
      return `<div class="empty-state">Noch kein Material hinterlegt. Füge eine Handelslänge oder ein Reststück hinzu.</div>`;
    }

    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th style="min-width:170px;">Bezeichnung / Material</th>
              <th style="width:125px;">Länge (${unit})</th>
              <th style="width:95px;">Anzahl</th>
              <th style="width:120px;">Unbegrenzt</th>
              <th style="width:145px;">Reststück zuerst</th>
              <th style="width:52px;"></th>
            </tr>
          </thead>
          <tbody>
            ${project.materials
              .map(
                (m) => `
              <tr data-mat-row="${escapeHtml(m.id)}">
                <td>
                  <input type="text" class="input" data-mat-field="label" data-id="${escapeHtml(m.id)}" value="${escapeHtml(m.label)}" placeholder="z. B. KVH 60x120">
                  <div class="row-error-text hidden" data-row-err="${escapeHtml(m.id)}"></div>
                </td>
                <td>
                  <input type="text" inputmode="decimal" class="input input-num" data-mat-field="length" data-id="${escapeHtml(m.id)}" value="${escapeHtml(formatInputNumber(toDisplayLength(m.lengthMm, unit), 2))}" placeholder="${unit === 'cm' ? '600' : '6000'}">
                </td>
                <td>
                  <input type="text" inputmode="numeric" class="input input-num" data-mat-field="quantity" data-id="${escapeHtml(m.id)}" value="${m.unlimited ? '' : escapeHtml(String(m.quantity ?? ''))}" placeholder="${m.unlimited ? '∞' : '1'}" ${m.unlimited ? 'disabled' : ''}>
                </td>
                <td>
                  <label class="checkbox-label">
                    <input type="checkbox" data-mat-field="unlimited" data-id="${escapeHtml(m.id)}" ${m.unlimited ? 'checked' : ''}>
                    <span>∞</span>
                  </label>
                </td>
                <td>
                  <label class="checkbox-label">
                    <input type="checkbox" data-mat-field="isRemnant" data-id="${escapeHtml(m.id)}" ${m.isRemnant ? 'checked' : ''}>
                    <span>Reststück</span>
                  </label>
                </td>
                <td>
                  <button type="button" class="btn btn-ghost btn-icon-only" data-mat-del="${escapeHtml(m.id)}" aria-label="Material entfernen" title="Zeile löschen">
                    ${ICONS.trash}
                  </button>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderDemandsTable(project, unit) {
    if (!project.demands.length) {
      return `<div class="empty-state">Noch kein Zuschnitt-Bedarf eingetragen. Füge mindestens eine Position hinzu.</div>`;
    }

    return `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th style="min-width:190px;">Bezeichnung / Position</th>
              <th style="width:140px;">Länge (${unit})</th>
              <th style="width:110px;">Stückzahl</th>
              <th style="width:52px;"></th>
            </tr>
          </thead>
          <tbody>
            ${project.demands
              .map(
                (d) => `
              <tr data-dem-row="${escapeHtml(d.id)}">
                <td>
                  <input type="text" class="input" data-dem-field="label" data-id="${escapeHtml(d.id)}" value="${escapeHtml(d.label)}" placeholder="z. B. Sparren A">
                  <div class="row-error-text hidden" data-row-err="${escapeHtml(d.id)}"></div>
                </td>
                <td>
                  <input type="text" inputmode="decimal" class="input input-num" data-dem-field="length" data-id="${escapeHtml(d.id)}" value="${escapeHtml(formatInputNumber(toDisplayLength(d.lengthMm, unit), 2))}" placeholder="${unit === 'cm' ? '120' : '1200'}">
                </td>
                <td>
                  <input type="text" inputmode="numeric" class="input input-num" data-dem-field="quantity" data-id="${escapeHtml(d.id)}" value="${escapeHtml(String(d.quantity ?? ''))}" placeholder="1">
                </td>
                <td>
                  <button type="button" class="btn btn-ghost btn-icon-only" data-dem-del="${escapeHtml(d.id)}" aria-label="Position entfernen" title="Zeile löschen">
                    ${ICONS.trash}
                  </button>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderRemnantStock(stock, unit) {
    if (!stock || stock.length === 0) {
      return `<div class="empty-state">Das Werkstatt-Lager ist aktuell leer. Nutzbare Reststücke aus einem Schnittplan kannst du direkt hier übernehmen.</div>`;
    }

    return `
      <div class="item-card-list">
        ${stock
          .map(
            (item) => `
          <div class="history-item">
            <div>
              <strong>${escapeHtml(item.label || 'Reststück')}</strong>
              <span class="badge badge-accent" style="margin-left:6px;">${escapeHtml(formatLen(item.lengthMm, unit))}</span>
              <span class="badge" style="margin-left:4px;">${item.quantity} Stk.</span>
              <div class="history-meta">Eingelagert: ${escapeHtml(formatDate(item.addedAt))}</div>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-primary btn-sm" data-stock-use="${escapeHtml(item.id)}">Ins Projekt</button>
              <button type="button" class="btn btn-ghost btn-icon-only" data-stock-del="${escapeHtml(item.id)}" aria-label="Aus Lager löschen" title="Aus Lager löschen">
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

  function applyRowValidationHighlights(validation) {
    container.querySelectorAll('tr[data-mat-row], tr[data-dem-row]').forEach((tr) => {
      const id = tr.getAttribute('data-mat-row') || tr.getAttribute('data-dem-row');
      const isBad = validation.invalidMaterialIds.has(id) || validation.invalidDemandIds.has(id);
      tr.classList.toggle('row-invalid', isBad);
      const errEl = tr.querySelector(`[data-row-err="${CSS.escape(id)}"]`);
      if (errEl) {
        if (isBad) {
          errEl.textContent = validation.rowErrors.get(id) || 'Ungültige Eingabe';
          errEl.classList.remove('hidden');
        } else {
          errEl.textContent = '';
          errEl.classList.add('hidden');
        }
      }
    });
  }

  function updateResults() {
    const data = getModuleData(EXPORT_KEY);
    const project = getActiveProject(data);
    const unit = project.unit === 'cm' ? 'cm' : 'mm';
    const root = container.querySelector('#v-results-root');
    if (!root) return;

    const validation = validateProject(project);
    applyRowValidationHighlights(validation);

    if (!validation.valid) {
      root.innerHTML = `
        <div class="card no-print">
          <div class="alert alert-danger" role="alert">
            <div>
              <strong>Eingaben prüfen:</strong>
              <ul style="margin:6px 0 0 18px;padding:0;">
                ${validation.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}
              </ul>
            </div>
          </div>
        </div>
      `;
      return;
    }

    const plan = solveCuttingPlan(project);
    const { stats } = plan;

    if (!plan.complete) {
      root.innerHTML = `
        <div class="card no-print">
          <div class="alert alert-danger" role="alert">
            <div>
              <strong>Nicht genügend Material verfügbar:</strong>
              ${plan.unplaced.length} Zuschnitt-Teil(e) konnten nicht untergebracht werden (z. B. ${escapeHtml(plan.unplaced[0].label)} mit ${escapeHtml(formatLen(plan.unplaced[0].lengthMm, unit))}). Erhöhe die Stangenanzahl oder markiere eine Handelslänge als „Unbegrenzt“.
            </div>
          </div>
        </div>
      `;
      return;
    }

    const barBreakdown =
      stats.remnantBarsCount > 0 && stats.newBarsCount > 0
        ? `${stats.remnantBarsCount} Reststück(e) + ${stats.newBarsCount} neue Stange(n)`
        : stats.remnantBarsCount > 0
          ? `Nur Reststücke (${stats.remnantBarsCount})`
          : `${stats.newBarsCount} neue Stange(n)`;

    root.innerHTML = `
      <div class="card stack">
        <!-- Druckkopf nur für A4-Ausdruck -->
        <div class="print-only print-header">
          <h2>Schnittplan: ${escapeHtml(project.name)}</h2>
          <p>
            Erstellt am ${escapeHtml(formatDate(new Date().toISOString()))} ·
            Sägeblatt: ${escapeHtml(formatLen(project.kerfMm, unit))} ·
            Stirnanschnitt (Neu): ${escapeHtml(formatLen(project.trimStartMm, unit))} ·
            Reststück ab: ${escapeHtml(formatLen(project.minRemnantMm, unit))}
          </p>
        </div>

        <div class="card-header">
          <div>
            <h2 class="card-title">Optimierter Schnittplan</h2>
            <p class="card-subtitle">Beste Strategie: ${escapeHtml(plan.strategyName)} · ${escapeHtml(barBreakdown)}</p>
          </div>
          <button type="button" class="btn btn-sm no-print" id="v-print-btn">${ICONS.print} Drucken (A4)</button>
        </div>

        <!-- Kennzahlen-Karten -->
        <div class="kpi-grid">
          <div class="kpi-card accent">
            <span class="kpi-label">Benötigte Stangen</span>
            <span class="kpi-value">${stats.totalBars}</span>
            <span class="kpi-sub">${escapeHtml(barBreakdown)}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Genutzte Nutzlänge</span>
            <span class="kpi-value">${escapeHtml(formatMeters(stats.totalUsedPiecesMm))}</span>
            <span class="kpi-sub">aus ${escapeHtml(formatMeters(stats.totalBarLengthMm))} Gesamtmaterial</span>
          </div>
          <div class="kpi-card ${stats.wastePercent > 15 ? 'warning' : ''}">
            <span class="kpi-label">Verschnitt (Abfall + Kerf)</span>
            <span class="kpi-value">${escapeHtml(formatMeters(stats.totalWasteMm))}</span>
            <span class="kpi-sub">${escapeHtml(formatNumber(stats.wastePercent, 1))} % (Schnittfuge: ${escapeHtml(formatLen(stats.totalKerfMm, unit))})</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Wiederverwendbare Reste</span>
            <span class="kpi-value">${escapeHtml(formatMeters(stats.totalReusableRemnantMm))}</span>
            <span class="kpi-sub">≥ ${escapeHtml(formatLen(project.minRemnantMm, unit))}</span>
          </div>
        </div>

        <!-- Legende -->
        <div class="cut-legend">
          <span class="legend-item"><span class="legend-swatch" style="background:var(--svg-piece-1);"></span> Zuschnitt</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--svg-remnant);border-color:var(--svg-remnant-stroke);"></span> Nutzbares Reststück</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--svg-waste);border-color:var(--svg-waste-stroke);"></span> Abfall</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--svg-trim);"></span> Stirnanschnitt</span>
          <span class="legend-item"><span class="legend-swatch" style="background:var(--svg-kerf);"></span> Sägeschnitt (Kerf)</span>
        </div>

        <!-- Einzelne Stangen -->
        <div class="stack">
          ${plan.bars
            .map((bar, idx) => {
              const barKey = `${project.id}|${bar.label}|${bar.lengthMm}|${bar.remainingMm}|${idx}`;
              const alreadyAdded = transferredBarKeys.has(barKey);
              return `
                <article class="cut-bar-card">
                  <div class="cut-bar-header">
                    <div class="cut-bar-title">
                      <span>Stange #${idx + 1}: ${escapeHtml(bar.label)}</span>
                      <span class="badge">${escapeHtml(formatLen(bar.lengthMm, unit))}</span>
                      ${bar.isRemnant ? '<span class="badge badge-accent">Reststück</span>' : '<span class="badge">Neu</span>'}
                    </div>
                    <div class="btn-row">
                      ${
                        bar.isReusableRemnant
                          ? `<button
                               type="button"
                               class="btn btn-sm no-print ${alreadyAdded ? '' : 'btn-primary'}"
                               data-transfer-remnant="${escapeHtml(barKey)}"
                               data-rem-label="${escapeHtml(bar.label)}"
                               data-rem-len="${bar.remainingMm}"
                             >
                               ${alreadyAdded ? 'Übernommen ✓' : 'Ins Lager übernehmen'}
                             </button>`
                          : ''
                      }
                    </div>
                  </div>

                  <div class="cut-svg-wrap">
                    ${renderBarSvg(bar, idx, unit, Number(project.kerfMm))}
                  </div>

                  <div class="cut-detail-bar no-print" data-bar-detail="${idx}">
                    <span>Tippe auf ein Segment für genaue Maße (besonders hilfreich bei schmalen Teilen).</span>
                    <span>
                      ${
                        bar.isReusableRemnant
                          ? `Reststück: <strong>${escapeHtml(formatLen(bar.remainingMm, unit))}</strong>`
                          : bar.remainingMm > 0
                            ? `Abfall: <strong>${escapeHtml(formatLen(bar.remainingMm, unit))}</strong>`
                            : 'Exakte Ausnutzung (0 Rest)'
                      }
                    </span>
                  </div>

                  <div class="cut-pieces-summary">
                    ${bar.pieces
                      .map(
                        (p) =>
                          `<span class="piece-chip">${escapeHtml(p.label)}: <strong>${escapeHtml(formatLen(p.lengthMm, unit))}</strong></span>`
                      )
                      .join('')}
                    ${
                      bar.isReusableRemnant
                        ? `<span class="piece-chip">Reststück: <strong>${escapeHtml(formatLen(bar.remainingMm, unit))}</strong></span>`
                        : bar.remainingMm > 0
                          ? `<span class="piece-chip">Abfall: <strong>${escapeHtml(formatLen(bar.remainingMm, unit))}</strong></span>`
                          : ''
                    }
                  </div>
                </article>
              `;
            })
            .join('')}
        </div>
      </div>
    `;

    // Drucken-Button
    root.querySelector('#v-print-btn')?.addEventListener('click', () => {
      window.print();
    });

    // Klick/Tap auf SVG-Segmente für Detailanzeige bei schmalen Stücken
    root.querySelectorAll('.cut-seg').forEach((segEl) => {
      segEl.addEventListener('click', () => {
        const barIdx = segEl.getAttribute('data-bar-idx');
        const detail = segEl.getAttribute('data-seg-detail');
        const box = root.querySelector(`[data-bar-detail="${barIdx}"] span`);
        if (box && detail) {
          box.innerHTML = `<strong>Ausgewählt:</strong> ${escapeHtml(detail)}`;
        }
      });
    });

    // "Ins Lager übernehmen" mit Duplikatschutz
    root.querySelectorAll('[data-transfer-remnant]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-transfer-remnant');
        const label = btn.getAttribute('data-rem-label') || 'Reststück';
        const lengthMm = Number(btn.getAttribute('data-rem-len'));

        if (transferredBarKeys.has(key)) {
          showToast('Dieses Reststück wurde bereits ins Werkstatt-Lager übernommen.', 'warning');
          return;
        }

        const currentData = getModuleData(EXPORT_KEY);
        const existing = currentData.remnantStock.find(
          (item) =>
            item.label.trim().toLowerCase() === label.trim().toLowerCase() &&
            Math.abs(item.lengthMm - lengthMm) < 0.5
        );

        if (existing) {
          existing.quantity += 1;
          existing.addedAt = new Date().toISOString();
          showToast(
            `Reststück vorhanden – Bestand im Lager auf ${existing.quantity} Stk. erhöht (${formatLen(lengthMm, unit)}).`,
            'success'
          );
        } else {
          currentData.remnantStock.unshift({
            id: generateId('stock'),
            label,
            lengthMm,
            quantity: 1,
            addedAt: new Date().toISOString(),
          });
          showToast(
            `Reststück "${label}" (${formatLen(lengthMm, unit)}) ins Werkstatt-Lager übernommen.`,
            'success'
          );
        }

        transferredBarKeys.add(key);
        persist(currentData);

        btn.textContent = 'Übernommen ✓';
        btn.classList.remove('btn-primary');

        // Lager-Liste live aktualisieren
        const stockWrap = container.querySelector('#v-stock-wrap');
        if (stockWrap) {
          stockWrap.innerHTML = renderRemnantStock(currentData.remnantStock, unit);
          bindStockListeners();
        }
      });
    });
  }

  function bindStockListeners() {
    container.querySelectorAll('[data-stock-use]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const stockId = btn.getAttribute('data-stock-use');
        const data = getModuleData(EXPORT_KEY);
        const project = getActiveProject(data);
        const stockItem = data.remnantStock.find((s) => s.id === stockId);
        if (!stockItem) return;

        // Prüfen, ob schon im Projekt vorhanden
        const existingMat = project.materials.find(
          (m) =>
            m.isRemnant &&
            m.label.trim().toLowerCase() === stockItem.label.trim().toLowerCase() &&
            Math.abs(Number(m.lengthMm) - stockItem.lengthMm) < 0.5
        );

        if (existingMat) {
          existingMat.quantity = Number(existingMat.quantity || 0) + stockItem.quantity;
          existingMat.unlimited = false;
          showToast(`Reststück-Anzahl im Projekt aktualisiert (${existingMat.quantity} Stk.).`, 'info');
        } else {
          project.materials.unshift({
            id: generateId('mat'),
            label: stockItem.label,
            lengthMm: stockItem.lengthMm,
            quantity: stockItem.quantity,
            unlimited: false,
            isRemnant: true,
          });
          showToast(`Lager-Reststück "${stockItem.label}" ins Projekt übernommen.`, 'success');
        }

        persist(data);
        renderFull();
      });
    });

    container.querySelectorAll('[data-stock-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const stockId = btn.getAttribute('data-stock-del');
        const data = getModuleData(EXPORT_KEY);
        const item = data.remnantStock.find((s) => s.id === stockId);
        if (!item) return;

        const ok = await showConfirm({
          title: 'Reststück aus Lager entfernen?',
          message: `"${item.label}" (${formatLen(item.lengthMm, getActiveProject(data).unit)}, ${item.quantity} Stk.) wirklich aus dem Werkstatt-Lager löschen?`,
          confirmText: 'Löschen',
          danger: true,
        });
        if (!ok) return;

        data.remnantStock = data.remnantStock.filter((s) => s.id !== stockId);
        persist(data);
        const stockWrap = container.querySelector('#v-stock-wrap');
        if (stockWrap) {
          stockWrap.innerHTML = renderRemnantStock(data.remnantStock, getActiveProject(data).unit);
          bindStockListeners();
        }
        showToast('Reststück aus Lager entfernt.', 'info');
      });
    });
  }

  function bindStaticListeners() {
    // Einheit mm / cm umschalten
    container.querySelectorAll('[data-unit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextUnit = btn.getAttribute('data-unit');
        const data = getModuleData(EXPORT_KEY);
        const project = getActiveProject(data);
        if (project.unit === nextUnit) return;
        project.unit = nextUnit;
        persist(data);
        renderFull();
      });
    });

    // Projekt wechseln
    container.querySelector('#v-project-select')?.addEventListener('change', (e) => {
      const data = getModuleData(EXPORT_KEY);
      data.activeProjectId = e.target.value;
      persist(data);
      renderFull();
    });

    // Neues Projekt
    container.querySelector('#v-proj-new')?.addEventListener('click', async () => {
      const name = await showPromptModal({
        title: 'Neues Zuschnittprojekt',
        label: 'Projektname',
        placeholder: 'z. B. Regal Werkstatt',
        confirmText: 'Anlegen',
      });
      if (!name) return;

      const data = getModuleData(EXPORT_KEY);
      const proj = createEmptyProject(name);
      data.projects.push(proj);
      data.activeProjectId = proj.id;
      persist(data);
      showToast(`Projekt "${name}" angelegt.`, 'success');
      renderFull();
    });

    // Projekt umbenennen
    container.querySelector('#v-proj-rename')?.addEventListener('click', async () => {
      const data = getModuleData(EXPORT_KEY);
      const project = getActiveProject(data);
      const name = await showPromptModal({
        title: 'Projekt umbenennen',
        label: 'Neuer Projektname',
        value: project.name,
        confirmText: 'Umbenennen',
      });
      if (!name) return;

      project.name = name;
      persist(data);
      showToast('Projekt umbenannt.', 'success');
      renderFull();
    });

    // Projekt duplizieren
    container.querySelector('#v-proj-dup')?.addEventListener('click', () => {
      const data = getModuleData(EXPORT_KEY);
      const project = getActiveProject(data);
      const copy = JSON.parse(JSON.stringify(project));
      copy.id = generateId('proj');
      copy.name = `${project.name} (Kopie)`;
      copy.materials.forEach((m) => (m.id = generateId('mat')));
      copy.demands.forEach((d) => (d.id = generateId('dem')));
      data.projects.push(copy);
      data.activeProjectId = copy.id;
      persist(data);
      showToast(`Projekt dupliziert: "${copy.name}".`, 'success');
      renderFull();
    });

    // Projekt löschen
    container.querySelector('#v-proj-del')?.addEventListener('click', async () => {
      const data = getModuleData(EXPORT_KEY);
      if (data.projects.length <= 1) return;
      const project = getActiveProject(data);
      const ok = await showConfirm({
        title: 'Projekt löschen?',
        message: `Soll das Zuschnittprojekt "${project.name}" dauerhaft gelöscht werden?`,
        confirmText: 'Löschen',
        danger: true,
      });
      if (!ok) return;

      data.projects = data.projects.filter((p) => p.id !== project.id);
      data.activeProjectId = data.projects[0].id;
      persist(data);
      showToast('Projekt gelöscht.', 'info');
      renderFull();
    });

    // Schnittparameter (live ohne Fokusverlust)
    const bindParamInput = (selector, prop) => {
      container.querySelector(selector)?.addEventListener('input', (e) => {
        const data = getModuleData(EXPORT_KEY);
        const project = getActiveProject(data);
        const parsed = parseLocaleNumber(e.target.value);
        const mmVal = fromDisplayLength(parsed, project.unit);
        project[prop] = mmVal;
        e.target.classList.toggle('input-error', !Number.isFinite(mmVal) || mmVal < 0);
        persist(data);
        updateResults();
      });
    };

    bindParamInput('#v-kerf', 'kerfMm');
    bindParamInput('#v-trim', 'trimStartMm');
    bindParamInput('#v-min-remnant', 'minRemnantMm');

    // Material hinzufügen
    container.querySelector('#v-add-material')?.addEventListener('click', () => {
      const data = getModuleData(EXPORT_KEY);
      const project = getActiveProject(data);
      project.materials.push({
        id: generateId('mat'),
        label: `Stange ${project.materials.length + 1}`,
        lengthMm: 6000,
        quantity: 5,
        unlimited: false,
        isRemnant: false,
      });
      persist(data);
      renderFull();
    });

    // Bedarf hinzufügen
    container.querySelector('#v-add-demand')?.addEventListener('click', () => {
      const data = getModuleData(EXPORT_KEY);
      const project = getActiveProject(data);
      project.demands.push({
        id: generateId('dem'),
        label: `Position ${project.demands.length + 1}`,
        lengthMm: 1000,
        quantity: 1,
      });
      persist(data);
      renderFull();
    });

    // Material-Eingaben
    container.querySelectorAll('[data-mat-field]').forEach((el) => {
      const field = el.getAttribute('data-mat-field');
      const id = el.getAttribute('data-id');
      const eventName = el.type === 'checkbox' ? 'change' : 'input';

      el.addEventListener(eventName, (e) => {
        const data = getModuleData(EXPORT_KEY);
        const project = getActiveProject(data);
        const mat = project.materials.find((m) => m.id === id);
        if (!mat) return;

        if (field === 'label') {
          mat.label = e.target.value;
        } else if (field === 'length') {
          mat.lengthMm = fromDisplayLength(parseLocaleNumber(e.target.value), project.unit);
        } else if (field === 'quantity') {
          mat.quantity = parseLocaleNumber(e.target.value);
        } else if (field === 'unlimited') {
          mat.unlimited = e.target.checked;
          if (!mat.unlimited && (!Number.isFinite(mat.quantity) || mat.quantity <= 0)) {
            mat.quantity = 1;
          }
          persist(data);
          renderFull();
          return;
        } else if (field === 'isRemnant') {
          mat.isRemnant = e.target.checked;
        }

        persist(data);
        updateResults();
      });
    });

    // Material löschen
    container.querySelectorAll('[data-mat-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-mat-del');
        const data = getModuleData(EXPORT_KEY);
        const project = getActiveProject(data);
        project.materials = project.materials.filter((m) => m.id !== id);
        persist(data);
        renderFull();
      });
    });

    // Bedarf-Eingaben
    container.querySelectorAll('[data-dem-field]').forEach((el) => {
      const field = el.getAttribute('data-dem-field');
      const id = el.getAttribute('data-id');

      el.addEventListener('input', (e) => {
        const data = getModuleData(EXPORT_KEY);
        const project = getActiveProject(data);
        const dem = project.demands.find((d) => d.id === id);
        if (!dem) return;

        if (field === 'label') {
          dem.label = e.target.value;
        } else if (field === 'length') {
          dem.lengthMm = fromDisplayLength(parseLocaleNumber(e.target.value), project.unit);
        } else if (field === 'quantity') {
          dem.quantity = parseLocaleNumber(e.target.value);
        }

        persist(data);
        updateResults();
      });
    });

    // Bedarf löschen
    container.querySelectorAll('[data-dem-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-dem-del');
        const data = getModuleData(EXPORT_KEY);
        const project = getActiveProject(data);
        project.demands = project.demands.filter((d) => d.id !== id);
        persist(data);
        renderFull();
      });
    });

    // Reststück manuell ins Werkstatt-Lager eintragen
    container.querySelector('#v-stock-add')?.addEventListener('click', async () => {
      const data = getModuleData(EXPORT_KEY);
      const unit = getActiveProject(data).unit;

      const label = await showPromptModal({
        title: 'Reststück ins Werkstatt-Lager',
        label: 'Material / Bezeichnung',
        placeholder: 'z. B. KVH 60x120 oder Alu-Profil',
        confirmText: 'Weiter',
      });
      if (!label) return;

      const lenText = await showPromptModal({
        title: 'Reststück-Länge',
        label: `Länge in ${unit} (Komma oder Punkt)`,
        placeholder: unit === 'cm' ? '145' : '1450',
        confirmText: 'Speichern',
        validate: (val) => {
          const num = parseLocaleNumber(val);
          return !Number.isFinite(num) || num <= 0 ? 'Bitte eine positive Zahl eingeben.' : null;
        },
      });
      if (!lenText) return;

      const lengthMm = fromDisplayLength(parseLocaleNumber(lenText), unit);
      data.remnantStock.unshift({
        id: generateId('stock'),
        label,
        lengthMm,
        quantity: 1,
        addedAt: new Date().toISOString(),
      });
      persist(data);
      showToast(`Reststück "${label}" (${formatLen(lengthMm, unit)}) eingelagert.`, 'success');
      renderFull();
    });

    bindStockListeners();
  }

  renderFull();
}

export const verschnittTool = {
  id: 'verschnitt',
  title: 'Verschnittrechner',
  subtitle: '1D-Zuschnitt, Reststücke & Schnittplan',
  iconSvg: TOOL_ICON_SVG,
  exportKey: EXPORT_KEY,
  render: renderVerschnittTool,
  getSummaryBadge() {
    const data = getModuleData(EXPORT_KEY);
    return `${data.projects?.length || 0} Projekte · ${data.remnantStock?.length || 0} Lager-Reste`;
  },
};
