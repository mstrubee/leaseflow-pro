import type { BCInputs, BCResult } from "./model";

// ============================================================
// Break even operacional del Business Case: venta con la que el EBITDA del año
// es exactamente 0. Se deriva de lo que ya calcula computeBC (no se guarda ni
// participa de TIR/VAN).
//
//   Margen variable % = margen directo − otros costos dir. − costos variables
//                       − gastos generales − tecnología   (todo lo que es % de la venta)
//   Costos fijos      = personal + publicidad + ocupación + canon + fondo promoción + gasto común
//   Break even        = costos fijos ÷ margen variable %  (÷ meses de operación → MM/mes)
//
// El año 1 suele ser parcial: sus costos fijos incluyen el mes de personal previo
// a la apertura y se reparten solo entre los meses en que el local vende.
// ============================================================

export interface BreakEvenYear {
  year: number; // 1..5
  mesesOperacion: number;
  costosFijos: number; // MM CLP del año (positivo)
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
    const costosFijos = -(
      r.personal[year] + r.publicidad[year] + r.ocupacion[year] + r.canonArr[year] + r.fondoPromocion[year] + r.gastoComun[year]
    );
    const ventaMes = mesesOperacion > 0 ? r.ingresos[year] / mesesOperacion : 0;
    const breakEvenMes = mesesOperacion > 0 && margenVariable > 0 ? costosFijos / margenVariable / mesesOperacion : null;
    const holgura = breakEvenMes !== null && ventaMes > 0 ? (ventaMes - breakEvenMes) / ventaMes : null;
    return { year, mesesOperacion, costosFijos, ventaMes, breakEvenMes, holgura };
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
