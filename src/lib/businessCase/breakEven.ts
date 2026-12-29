import type { AdminConfig, BCInputs } from "./model";
import { computeOperatingYears } from "./operatingYears";

// ============================================================
// Break even operacional MENSUAL del Business Case: venta de un mes con la que
// el EBITDA de ese mes es 0, o sea, con la que la holgura sobre la venta es 0%.
// Se deriva de lo que ya calcula el modelo (no se guarda ni participa de TIR/VAN).
//
//   Margen variable % = margen directo − otros costos dir. − costos variables
//                       − gastos generales − tecnología   (todo lo que es % de la venta)
//   Costos fijos/mes  = personal + ocupación + canon + fondo promoción + gasto común
//   Break even/mes    = costos fijos/mes ÷ margen variable %
//   Holgura           = (venta proyectada − break even) ÷ venta proyectada
//
// Va por AÑO DE OPERACIÓN (Año 1 = primeros 12 meses desde la apertura), el mismo
// eje de Ventas y Supuestos de Crecimiento, y cubre todo el contrato. Cada año
// trae sus meses y sus cifras son el promedio de ellos. Lo que se paga antes de
// abrir no se reparte entre los meses de venta: va aparte, en costosPreApertura.
// La hoja Supuestos del Excel usa la misma definición por año calendario, porque
// se apoya en las filas del Resumen (writeBreakEvenFormulas).
// ============================================================

interface BreakEvenFigures {
  costosFijosMes: number; // MM CLP/mes (positivo)
  ventaMes: number; // venta proyectada, MM CLP/mes (incluye escenario)
  breakEvenMes: number | null; // MM CLP/mes; null = no existe (margen variable ≤ 0)
  holgura: number | null; // cuánto puede caer la venta proyectada antes de EBITDA 0 (0,25 = 25%); negativo = falta venta
}

export interface BreakEvenMonth extends BreakEvenFigures {
  label: string; // "sep 27" (o "mes 9" si el Business Case no tiene fecha de inicio)
}

export interface BreakEvenYear extends BreakEvenFigures {
  year: number;
  desde: string;
  hasta: string;
  months: BreakEvenMonth[]; // 12, salvo el último año si el contrato termina antes
}

export interface BreakEvenResult {
  margenVariable: number; // fracción de la venta (0,45 = 45%)
  years: BreakEvenYear[]; // todos los años de operación del contrato
  costosPreApertura: number; // MM CLP pagados antes de abrir, no incluidos en ningún año
}

export function computeBreakEven(inputs: BCInputs, admin: AdminConfig): BreakEvenResult {
  const margenVariable =
    ((inputs.margenDir || 0) - (inputs.otrosCostosDir || 0) - (inputs.costosVar || 0) - (inputs.gralPct || 0) - (inputs.tecPct || 0)) / 100;
  const figures = (costosFijosMes: number, ventaMes: number): BreakEvenFigures => {
    const breakEvenMes = margenVariable > 0 ? costosFijosMes / margenVariable : null;
    return { costosFijosMes, ventaMes, breakEvenMes, holgura: breakEvenMes !== null && ventaMes > 0 ? (ventaMes - breakEvenMes) / ventaMes : null };
  };

  const { years, costosPreApertura } = computeOperatingYears(inputs, admin);
  return {
    margenVariable,
    costosPreApertura,
    years: years.map((y) => ({
      year: y.year,
      desde: y.desde,
      hasta: y.hasta,
      months: y.months.map((m) => ({ label: m.label, ...figures(m.costosFijos, m.venta) })),
      ...figures(y.costosFijos / y.meses, y.ventaMensualPromedio),
    })),
  };
}

/** Frase corta: desde cuándo la venta proyectada supera el break even. */
export function breakEvenSummary({ margenVariable, years }: BreakEvenResult): string {
  if (margenVariable <= 0) return "No existe break even: los costos que dependen de la venta superan el margen directo.";
  const months = years.flatMap((y) => y.months);
  const falta = months.map((m) => m.breakEvenMes !== null && m.ventaMes < m.breakEvenMes);
  const ultimo = falta.lastIndexOf(true);
  if (ultimo < 0) return "La venta proyectada lo supera en todos los meses.";
  if (!falta.includes(false)) return "La venta proyectada no lo alcanza en ningún mes.";
  if (ultimo === months.length - 1) return `La venta proyectada no lo alcanza en ${falta.filter(Boolean).length} de los ${months.length} meses, incluido el último.`;
  return `La venta proyectada lo supera de forma estable desde el mes ${ultimo + 2} (${months[ultimo + 1].label}).`;
}
