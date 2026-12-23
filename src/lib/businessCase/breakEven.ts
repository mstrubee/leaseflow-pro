import type { BCInputs, BCResult } from "./model";

// ============================================================
// Break even operacional MENSUAL del Business Case: venta de un mes normal de
// operación con la que el EBITDA de ese mes es 0. Se deriva de lo que ya calcula
// computeBC (no se guarda ni participa de TIR/VAN).
//
//   Margen variable % = margen directo − otros costos dir. − costos variables
//                       − gastos generales − tecnología   (todo lo que es % de la venta)
//   Costos fijos/mes  = personal + publicidad + ocupación + canon + fondo promoción + gasto común,
//                       cada uno dividido por SUS meses del año (personal, operación o renta)
//   Break even/mes    = costos fijos/mes ÷ margen variable %
//
// Los meses que se pagan sin vender (personal contratado un mes antes de abrir,
// renta previa a la apertura) NO se reparten entre los meses de venta: eso inflaba
// el break even del año 1 por sobre el de los años siguientes. Van aparte, en
// costosSinVenta.
// ============================================================

export interface BreakEvenYear {
  year: number; // 1..5
  mesesOperacion: number;
  costosFijosMes: number; // MM CLP de un mes normal de operación (positivo; promedio del año)
  costosSinVenta: number; // MM CLP del año pagados en meses en que el local aún no vende
  ventaMes: number; // venta proyectada, MM CLP/mes de operación (incluye escenario)
  breakEvenMes: number | null; // MM CLP/mes; null = no existe (sin meses de venta o margen variable ≤ 0)
  holgura: number | null; // cuánto puede caer la venta proyectada antes de EBITDA 0 (0,25 = 25%); negativo = falta venta
}

export interface BreakEvenResult {
  margenVariable: number; // fracción de la venta (0,45 = 45%)
  years: BreakEvenYear[];
}

export function computeBreakEven(inputs: BCInputs, r: BCResult): BreakEvenResult {
  const margenVariable =
    ((inputs.margenDir || 0) - (inputs.otrosCostosDir || 0) - (inputs.costosVar || 0) - (inputs.gralPct || 0) - (inputs.tecPct || 0)) / 100;

  const years = [1, 2, 3, 4, 5].map((year): BreakEvenYear => {
    const mesesOperacion = (r.ingresosTramos[year] || []).reduce((a, t) => a + t.meses, 0);
    const costos = [
      { total: -r.personal[year], meses: year === 1 ? r.mesesPersonal : 12 },
      { total: -(r.publicidad[year] + r.ocupacion[year]), meses: mesesOperacion },
      { total: -(r.canonArr[year] + r.fondoPromocion[year] + r.gastoComun[year]), meses: r.mesesArr[year] },
    ].map(({ total, meses }) => ({ mensual: meses > 0 ? total / meses : 0, meses }));
    const costosFijosMes = costos.reduce((a, c) => a + c.mensual, 0);
    const costosSinVenta = costos.reduce((a, c) => a + c.mensual * Math.max(0, c.meses - mesesOperacion), 0);

    const ventaMes = mesesOperacion > 0 ? r.ingresos[year] / mesesOperacion : 0;
    const breakEvenMes = mesesOperacion > 0 && margenVariable > 0 ? costosFijosMes / margenVariable : null;
    const holgura = breakEvenMes !== null && ventaMes > 0 ? (ventaMes - breakEvenMes) / ventaMes : null;
    return { year, mesesOperacion, costosFijosMes, costosSinVenta, ventaMes, breakEvenMes, holgura };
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
