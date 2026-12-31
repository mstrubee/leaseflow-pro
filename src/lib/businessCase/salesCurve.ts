// ============================================================
// Curva mensual de ventas del Business Case. Única fuente de verdad de cuánto
// vende el local en cada mes desde la apertura: la usan computeBC (TIR/VAN),
// fullTermProjection (contrato completo) y, a través de ellos, break even y año
// de operación.
//
// "Venta (MM/mes)" es el PROMEDIO de cada año de operación. Sin base (caso
// histórico) la venta es pareja dentro de cada año. Con base (ventaBaseMes), el
// mes 1 vende exactamente la base y desde ahí sube mes a mes, de modo que cada
// año siga promediando su supuesto:
//   - en cada año la venta es una parábola que va del nivel con que parte ese año
//     al nivel con que parte el siguiente, y promedia el supuesto;
//   - esos niveles de partida se eligen para que el ritmo de crecimiento no
//     salte al cambiar de año (sistema tridiagonal).
// ============================================================
import type { BCInputs } from "./model";
import { sum } from "./monthly";

type SalesInputs = Pick<BCInputs, "ventaMes" | "ventaGrowthPct" | "ventaBaseMes">;

const DEFAULT_VENTAS = [60, 80, 90, 95, 99.75];
// Años con que se arma la curva. Fijo (y mayor que cualquier horizonte pedido)
// para que un mismo mes valga lo mismo en el modelo a 5 años y en el completo.
const CURVE_YEARS = 50;

/** Tasa con que siguen creciendo las ventas después del año 5 de operación. */
export const lastGrowthRate = (inputs: SalesInputs): number =>
  (inputs.ventaGrowthPct?.[inputs.ventaGrowthPct.length - 1] ?? 0) / 100;

/** Venta mensual promedio del año de operación `year` (0 = primeros 12 meses), sin escenario. */
function averageSales(inputs: SalesInputs, year: number): number {
  const v = inputs.ventaMes || [];
  const idx = Math.min(year, 4);
  return (v[idx] ?? DEFAULT_VENTAS[idx]) * Math.pow(1 + lastGrowthRate(inputs), Math.max(0, year - 4));
}

/** La base solo se aplica si es positiva y menor que el promedio del año 1 (si no, no hay desde dónde subir). */
export const hasSalesBase = (inputs: SalesInputs): boolean =>
  (inputs.ventaBaseMes || 0) > 0 && (inputs.ventaBaseMes || 0) < averageSales(inputs, 0);

const U = Array.from({ length: 12 }, (_, j) => j / 12); // avance del año al partir cada mes
const MEAN_U = sum(U) / 12;
const MEAN_U2 = sum(U.map((u) => u * u)) / 12;
const D = MEAN_U - MEAN_U2;

/** Niveles de partida de cada año: starts[0] = base, starts[k] = primer mes del año k. */
function yearStarts(base: number, avg: number[]): number[] {
  // Continuidad del ritmo entre el año k y el k+1:
  //   A·s[k-1] + B·s[k] + C·s[k+1] = avg[k-1] + avg[k]
  const A = 1 - MEAN_U2 - 2 * D;
  const B = 1 + 2 * D;
  const C = MEAN_U2;
  const n = avg.length;
  const last = avg[n - 1] + (avg[n - 1] - avg[n - 2]) / 2;
  const c: number[] = [0];
  const d: number[] = [base];
  for (let k = 1; k < n; k++) {
    const m = B - A * c[k - 1];
    c.push(C / m);
    d.push((avg[k - 1] + avg[k] - A * d[k - 1]) / m);
  }
  const s = Array<number>(n + 1).fill(last);
  for (let k = n - 1; k >= 0; k--) s[k] = d[k] - c[k] * s[k + 1];
  // Entre dos años que crecen, el nivel de partida queda siempre entre sus promedios
  for (let k = 1; k < n; k++) {
    const gap = avg[k] - avg[k - 1];
    if (gap > 0) s[k] = Math.min(avg[k] - 0.1 * gap, Math.max(avg[k - 1] + 0.1 * gap, s[k]));
  }
  return s;
}

/** 12 meses que parten en `start`, apuntan a `end` (primer mes del año siguiente) y promedian `avg`. */
function yearMonths(start: number, end: number, avg: number): number[] {
  const rise = end - start;
  const c1 = (avg - start - MEAN_U2 * rise) / D;
  const c2 = rise - c1;
  const siempreSube = c1 >= 0 && c1 + 2 * c2 >= 0;
  const target = rise > 0 ? (avg - start) / rise : 0;
  if (siempreSube || target <= 0 || target >= 11 / 12) return U.map((u) => start + c1 * u + c2 * u * u);
  // Base muy lejos del promedio: la parábola subiría de más y bajaría. Se usa
  // una potencia, que siempre sube, ajustando el exponente para dar el promedio.
  const mean = (p: number) => sum(U.map((u) => (u > 0 ? Math.pow(u, p) : 0))) / 12;
  let lo = 1e-6;
  let hi = 50;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (mean(mid) > target) lo = mid;
    else hi = mid;
  }
  return U.map((u) => start + rise * (u > 0 ? Math.pow(u, (lo + hi) / 2) : 0));
}

/** Venta de cada uno de los primeros `months` meses de operación (MM CLP/mes, sin escenario). */
export function monthlySales(inputs: SalesInputs, months: number): number[] {
  const avg = Array.from({ length: Math.max(CURVE_YEARS, Math.ceil(months / 12)) }, (_, k) => averageSales(inputs, k));
  if (!hasSalesBase(inputs)) return Array.from({ length: months }, (_, m) => avg[Math.floor(m / 12)]);
  const starts = yearStarts(inputs.ventaBaseMes as number, avg);
  return avg.slice(0, Math.ceil(months / 12)).flatMap((v, k) => yearMonths(starts[k], starts[k + 1], v)).slice(0, months);
}
