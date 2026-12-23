import type { BCInputs, BCResult } from "./model";

// ============================================================
// Break even operacional MENSUAL del Business Case: venta de un mes con la que
// el EBITDA de ese mes es 0. Se deriva de lo que ya calcula computeBC (no se
// guarda ni participa de TIR/VAN).
//
//   Margen variable % = margen directo − otros costos dir. − costos variables
//                       − gastos generales − tecnología   (todo lo que es % de la venta)
//   Costos fijos/mes  = personal + publicidad + ocupación + canon + fondo promoción + gasto común
//   Break even/mes    = costos fijos/mes ÷ margen variable %
//
// Cada año trae el detalle de sus meses de operación (`months`) y sus cifras son
// el promedio de esos meses. Dentro de un año cambian el canon (tramos de
// arriendo, gracia) y la venta (año de vida del local); la UF es la promedio del
// año, igual que en computeBC.
//
// Lo que se paga en meses sin venta (personal contratado un mes antes de abrir,
// renta previa a la apertura) NO se reparte entre los meses de venta: eso inflaba
// el break even del año 1 por sobre el de los años siguientes. Va aparte, en
// costosSinVenta.
// ============================================================

interface BreakEvenFigures {
  costosFijosMes: number; // MM CLP/mes (positivo)
  ventaMes: number; // venta proyectada, MM CLP/mes (incluye escenario)
  breakEvenMes: number | null; // MM CLP/mes; null = no existe (sin meses de venta o margen variable ≤ 0)
  holgura: number | null; // cuánto puede caer la venta proyectada antes de EBITDA 0 (0,25 = 25%); negativo = falta venta
}

export interface BreakEvenMonth extends BreakEvenFigures {
  label: string; // "sep 27" (o "Mes 9" si el Business Case no tiene fecha de inicio)
}

export interface BreakEvenYear extends BreakEvenFigures {
  year: number; // 1..5
  mesesOperacion: number;
  months: BreakEvenMonth[]; // meses de operación del año, en orden
  costosSinVenta: number; // MM CLP del año pagados en meses en que el local aún no vende
  rentaSinVentaPct: number; // fracción de la renta del año (canon + fondo + gasto común) pagada antes de abrir
}

export interface BreakEvenResult {
  margenVariable: number; // fracción de la venta (0,45 = 45%)
  years: BreakEvenYear[];
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const sum = (arr: number[]) => arr.reduce((a, x) => a + x, 0);
/** Reparte `total` según los pesos (0 si no hay pesos). */
const spread = (total: number, weights: number[]) => {
  const w = sum(weights);
  return weights.map((x) => (w > 0 ? (total * x) / w : 0));
};

/** Renta (canon + fondo + gasto común) de cada mes calendario del año, ene..dic. Suma lo mismo que computeBC. */
function rentaPorMes(r: BCResult, year: number): number[] {
  const mesesRenta = r.mesesArr[year];
  const primerMes = 12 - Math.ceil(mesesRenta - 1e-9); // la renta corre hasta diciembre
  const ufPorMes = (r.canonTramos[year] || []).flatMap((t) => Array<number>(t.meses).fill(t.ufMes));
  const desfase = 12 - ufPorMes.length;
  // Fracción pagada de cada mes: solo el primero puede ser parcial
  const fraccion = MESES.map((_, m) => (m < primerMes ? 0 : m === primerMes ? mesesRenta - (11 - primerMes) : 1));
  const canon = spread(
    -(r.canonArr[year] + r.fondoPromocion[year]),
    fraccion.map((f, m) => f * (ufPorMes[Math.max(0, m - desfase)] ?? 0)),
  );
  const gastoComun = spread(-r.gastoComun[year], fraccion);
  return canon.map((c, m) => c + gastoComun[m]);
}

export function computeBreakEven(inputs: BCInputs, r: BCResult): BreakEvenResult {
  const margenVariable =
    ((inputs.margenDir || 0) - (inputs.otrosCostosDir || 0) - (inputs.costosVar || 0) - (inputs.gralPct || 0) - (inputs.tecPct || 0)) / 100;
  const figures = (costosFijosMes: number, ventaMes: number): BreakEvenFigures => {
    const breakEvenMes = margenVariable > 0 ? costosFijosMes / margenVariable : null;
    return { costosFijosMes, ventaMes, breakEvenMes, holgura: breakEvenMes !== null && ventaMes > 0 ? (ventaMes - breakEvenMes) / ventaMes : null };
  };

  const years = [1, 2, 3, 4, 5].map((year): BreakEvenYear => {
    const ventas = (r.ingresosTramos[year] || []).flatMap((t) => Array<number>(t.meses).fill(t.tasa * r.scenarioFactor));
    const mesesOperacion = ventas.length;
    const apertura = 12 - mesesOperacion; // primer mes con venta (0 = enero): se opera hasta diciembre

    const mesesPersonal = year === 1 ? r.mesesPersonal : 12;
    const personalMes = mesesPersonal > 0 ? -r.personal[year] / mesesPersonal : 0;
    const operacionMes = mesesOperacion > 0 ? -(r.publicidad[year] + r.ocupacion[year]) / mesesOperacion : 0;
    const renta = rentaPorMes(r, year);
    const rentaSinVenta = sum(renta.slice(0, apertura));
    const rentaTotal = sum(renta);

    const months = ventas.map((venta, i): BreakEvenMonth => {
      const m = apertura + i;
      const label = r.anoRenta > 0 ? `${MESES[m]} ${String(r.anoRenta + year - 1).slice(-2)}` : `Mes ${m + 1}`;
      return { label, ...figures(personalMes + operacionMes + renta[m], venta) };
    });

    return {
      year,
      mesesOperacion,
      months,
      costosSinVenta: personalMes * Math.max(0, mesesPersonal - mesesOperacion) + rentaSinVenta,
      rentaSinVentaPct: rentaTotal > 0 ? rentaSinVenta / rentaTotal : 0,
      ...(mesesOperacion > 0
        ? figures(sum(months.map((x) => x.costosFijosMes)) / mesesOperacion, sum(ventas) / mesesOperacion)
        : { costosFijosMes: 0, ventaMes: 0, breakEvenMes: null, holgura: null }),
    };
  });

  return { margenVariable, years };
}

/** Frase corta: en qué años la venta proyectada cubre (o no) el break even. */
export function breakEvenSummary({ margenVariable, years }: BreakEvenResult): string {
  if (margenVariable <= 0) return "Sin break even: los costos que dependen de la venta superan el margen directo.";
  const conVenta = years.filter((y) => y.breakEvenMes !== null);
  if (conVenta.length === 0) return "Sin meses de operación en el horizonte de 5 años.";
  const bajo = conVenta.filter((y) => y.ventaMes < (y.breakEvenMes as number));
  if (bajo.length === 0) return "La venta proyectada cubre el break even en todos los años con operación.";
  if (bajo.length === conVenta.length) return "La venta proyectada no alcanza el break even en ningún año.";
  return `La venta proyectada no alcanza el break even en: ${bajo.map((y) => `Año ${y.year}`).join(", ")}.`;
}
