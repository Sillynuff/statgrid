// Enkle tidsmålinger for oppstarten. Legg til ?perf i adressen for å få en tabell i konsollen.
const enabled = typeof location !== 'undefined' && /[?&]perf\b/.test(location.search);
let last = typeof performance !== 'undefined' ? performance.now() : 0;
const rows: { steg: string; ms: number; totalt: number }[] = [];

/** Marker at et steg er ferdig (tiden måles fra forrige markering) */
export function mark(step: string) {
  const now = performance.now();
  rows.push({ steg: step, ms: Math.round(now - last), totalt: Math.round(now) });
  last = now;
}

/** Skriv ut alle målingene (bare med ?perf) og gjør dem tilgjengelige for testskript */
export function report() {
  (globalThis as any).__statgridPerf = rows;
  if (enabled) console.table(rows);
}
