// Størrelse på grensesnittet. Alt i stilarket er i rem, så skriftstørrelsen på rotelementet skalerer
// hele grensesnittet: større skjermer får større tekst, og spilleren kan justere selv.

export const TEXT_SIZES = [
  { id: 'small', label: 'Liten', mult: 0.92 },
  { id: 'normal', label: 'Normal', mult: 1.08 },
  { id: 'large', label: 'Stor', mult: 1.24 },
  { id: 'xlarge', label: 'Ekstra stor', mult: 1.4 },
] as const;
export type TextSize = (typeof TEXT_SIZES)[number]['id'];

const KEY = 'statgrid-textsize';
let pref: TextSize = 'normal';

export function textSize(): TextSize { return pref; }

/** Skalering ut fra skjermen: rundt 1 ved 1600 × 900, litt mindre på små skjermer. På store skjermer
 *  vokser den bare to tredjedeler så fort som skjermen (et vindu på 1300 px i høyden gir ca. 1,3). */
function screenScale(): number {
  const raw = Math.min(window.innerWidth / 1600, window.innerHeight / 900);
  const s = raw > 1 ? 1 + (raw - 1) * 0.67 : raw;
  return Math.min(1.5, Math.max(0.85, s));
}

function apply() {
  const mult = TEXT_SIZES.find((t) => t.id === pref)?.mult ?? 1;
  document.documentElement.style.fontSize = `${(16 * screenScale() * mult).toFixed(2)}px`;
}

export function setTextSize(t: TextSize) {
  pref = t;
  try { localStorage.setItem(KEY, t); } catch { /* ignorer */ }
  apply();
  window.dispatchEvent(new Event('resize')); // la paneler og etiketter plassere seg på nytt
}

/** Hvor mange piksler 1 rem er nå (for plassering i kode) */
export function rem(): number { return parseFloat(document.documentElement.style.fontSize) || 16; }

export function initScale() {
  try { const v = localStorage.getItem(KEY) as TextSize | null; if (v && TEXT_SIZES.some((t) => t.id === v)) pref = v; } catch { /* ignorer */ }
  apply();
  window.addEventListener('resize', apply);
}
