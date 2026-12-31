// ============================================================
// Reparto mensual de las cifras anuales del Business Case. Lo comparten el
// break even mes a mes (breakEven.ts) y la vista por año de operación
// (operatingYears.ts): computeBC y fullTermProjection trabajan por año
// calendario, y ambas vistas necesitan saber qué pasa en cada mes.
// ============================================================
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export const sum = (arr: number[]): number => arr.reduce((a, x) => a + x, 0);

/** Reparte `total` según los pesos (0 si no hay pesos). */
export const spread = (total: number, weights: number[]): number[] => {
  const w = sum(weights);
  return weights.map((x) => (w > 0 ? (total * x) / w : 0));
};

/** "sep 27". `month` = meses desde enero de `anoBase` (12 = enero siguiente). Sin año base: "mes 9". */
export const monthLabel = (anoBase: number, month: number): string =>
  anoBase > 0 ? `${MESES[month % 12]} ${String(anoBase + Math.floor(month / 12)).slice(-2)}` : `mes ${month + 1}`;

/**
 * Pesos de cada mes calendario (ene..dic) para repartir la renta de un año, que
 * corre hasta diciembre: `gastoComun` según la fracción pagada del mes (solo el
 * primero puede ser parcial) y `canon` ponderando además el canon vigente.
 */
export function rentMonthWeights(mesesRenta: number, ufPorMes: number[]): { canon: number[]; gastoComun: number[] } {
  const primerMes = 12 - Math.ceil(mesesRenta - 1e-9);
  const desfase = 12 - ufPorMes.length;
  const gastoComun = MESES.map((_, m) => (m < primerMes ? 0 : m === primerMes ? mesesRenta - (11 - primerMes) : 1));
  return { gastoComun, canon: gastoComun.map((f, m) => f * (ufPorMes[Math.max(0, m - desfase)] ?? 0)) };
}
