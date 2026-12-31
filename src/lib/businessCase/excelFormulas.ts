import type ExcelJS from "exceljs";
import type { BCInputs, BCResult } from "./model";
import { resolveOcupMesMM } from "./model";
import { rentMonthWeights, spread, sum } from "./monthly";

/**
 * Fórmulas vivas de Ocupación, Canon de Arriendo y Gasto Común + Fondo de
 * Promoción para el Excel del Business Case (hoja "Resumen business case",
 * filas 21, 22 y 23, columnas E..I = años 1..5).
 *
 * Antes esas 15 celdas se escribían como VALORES pegados (lo que calculaba la
 * app), así que al cambiar la UF, la superficie o los meses en la planilla no
 * pasaba nada. Ahora cada celda es una fórmula que lee un bloque de cálculo
 * visible en la hoja "Supuestos" (filas 6 a 15), con la misma lógica que
 * computeBC en model.ts:
 *
 *   Canon          = UF/mes promedio del año × meses de renta × UF promedio del año
 *   Gasto común    = (gasto común UF/mes + canon × % fondo promoción) × meses × UF prom.
 *                    (queda en la misma fila porque la plantilla no tiene fila de Fondo)
 *   Ocupación      = monto fijo MM/mes × meses de operación × (UF prom. año ÷ UF prom. año 1)
 *
 * Qué queda como dato de entrada (azul en la hoja) y por qué:
 *   · Canon UF/mes promedio de cada año: sale de los tramos de arriendo
 *     escalonado del contrato (resolveCanonTiers), que no caben en una fórmula
 *     simple. Si el canon es constante en los 5 años, se enlaza a Datos!E17
 *     (superficie × UF/m²) y queda 100% fórmula.
 *   · % Fondo de Promoción, ocupación MM/mes y meses de operación de los años
 *     2..5: vienen del contrato / de la ficha del Business Case.
 *
 * Todo lo demás (UF promedio, meses de renta del año 1, gasto común UF) es
 * fórmula y reacciona a la UF base, el crecimiento UF, las fechas, la
 * superficie y el UF/m² de la planilla.
 */

const YEAR_COLS_SUP = ["B", "C", "D", "E", "F"] as const; // Supuestos: años 1..5
const YEAR_COLS_RES = ["E", "F", "G", "H", "I"] as const; // Resumen: años 1..5
// UF de inicio de cada año en Supuestos fila 3 (B = UF base ... G = UF de inicio del año 6)
const UF_COLS = ["B", "C", "D", "E", "F", "G"] as const;

const INPUT_FONT: Partial<ExcelJS.Font> = { color: { argb: "FF0000FF" } };
const FMT_NUM = "#,##0.00";
const FMT_UF = "#,##0.00";
const FMT_PCT = "0.00%";

export function writeCanonGastosOcupacionFormulas(
  sup: ExcelJS.Worksheet,
  res: ExcelJS.Worksheet,
  inputs: BCInputs,
  r: BCResult,
): void {
  const f = (formula: string) => ({ formula }) as ExcelJS.CellFormulaValue;
  const setRow = (row: number, label: string, cells: (i: number, col: string) => ExcelJS.CellValue, fmt: string, isInput: (i: number) => boolean) => {
    sup.getCell(`A${row}`).value = label;
    YEAR_COLS_SUP.forEach((col, i) => {
      const c = sup.getCell(`${col}${row}`);
      c.value = cells(i, col);
      c.numFmt = fmt;
      if (isInput(i)) c.font = INPUT_FONT;
    });
  };

  // ── Encabezado del bloque ─────────────────────────────────────────────────
  sup.getCell("A6").value = "Cálculo Canon / Gasto común / Ocupación (alimenta 'Resumen business case' filas 21-23)";
  sup.getCell("A6").font = { bold: true };
  sup.getCell("A7").value = "Año del modelo  (azul = dato de entrada del contrato / Business Case)";
  YEAR_COLS_SUP.forEach((col, i) => {
    const c = sup.getCell(`${col}7`);
    c.value = i + 1;
    c.font = { bold: true };
    c.alignment = { horizontal: "right" };
  });

  // ── Fila 8: UF promedio del año (promedio geométrico de la UF de inicio y fin) ─
  setRow(8, "UF promedio del año", (i) => f(`SQRT(${UF_COLS[i]}3*${UF_COLS[i + 1]}3)`), FMT_UF, () => false);

  // ── Fila 9: meses de renta del año ────────────────────────────────────────
  // Año 1: desde el inicio de pago de canon (Datos!E21 = inicio + gracia) hasta
  // fin de año, prorrateando el primer mes por día. Años 2..5: 12.
  const e21 = "Datos!$E$21";
  setRow(
    9,
    "Meses de renta del año",
    (i) =>
      i === 0
        ? f(`MIN(12,(DAY(EOMONTH(${e21},0))-DAY(${e21})+1)/DAY(EOMONTH(${e21},0))+12-MONTH(${e21}))`)
        : 12,
    FMT_NUM,
    () => false,
  );

  // ── Fila 10: canon UF/mes promedio del año ────────────────────────────────
  const canonBase = Math.round((inputs.superficie || 0) * (inputs.ufM2 || 0) * 100) / 100;
  const canonConstante = r.canonUfPromedio.slice(1, 6).every((v) => Math.abs(v - canonBase) < 0.01);
  setRow(
    10,
    canonConstante ? "Canon UF/mes (= Datos!E17, sin escalonamiento)" : "Canon UF/mes promedio del año (tramos de arriendo escalonado)",
    (i) => (canonConstante ? f("Datos!$E$17") : +(r.canonUfPromedio[i + 1] ?? 0).toFixed(4)),
    FMT_UF,
    () => !canonConstante,
  );

  // ── Fila 11: % Fondo de Promoción (sobre el canon) ────────────────────────
  setRow(
    11,
    "Fondo de Promoción (% del canon)",
    (i) => (i === 0 ? +((inputs.fondoPromocionPct || 0) / 100).toFixed(6) : f("$B$11")),
    FMT_PCT,
    (i) => i === 0,
  );

  // ── Fila 12: gasto común UF/mes (UF/m² × superficie, Datos!E18) ───────────
  setRow(12, "Gasto común UF/mes (UF/m² × m²)", () => f("Datos!$E$18"), FMT_UF, () => false);

  // ── Fila 13: meses de operación del año ───────────────────────────────────
  // Año 1 = Datos!B21 (ya lo escribe el exportador). Años 2..5: los de la app.
  setRow(
    13,
    "Meses de operación del año",
    (i) =>
      i === 0
        ? f("Datos!$B$21")
        : +(r.ingresosTramos[i + 1] || []).reduce((a, t) => a + t.meses, 0).toFixed(4),
    FMT_NUM,
    (i) => i > 0,
  );

  // ── Fila 14-15: ocupación fija MM/mes, reajustada por UF desde el año 2 ───
  setRow(
    14,
    "Ocupación MM CLP/mes (año 1)",
    (i) => (i === 0 ? +resolveOcupMesMM(inputs).toFixed(4) : f("$B$14")),
    FMT_NUM,
    (i) => i === 0,
  );
  setRow(
    15,
    "Ocupación MM CLP/mes reajustada (× UF prom. año ÷ UF prom. año 1)",
    (i, col) => f(`B14*${col}8/$B$8`),
    "#,##0.0000",
    () => false,
  );
  sup.getColumn("A").width = Math.max(sup.getColumn("A").width ?? 0, 62);

  // ── Resumen business case: filas 21, 22, 23 ───────────────────────────────
  YEAR_COLS_RES.forEach((resCol, i) => {
    const s = YEAR_COLS_SUP[i];
    // Ocupación (sin Arriendo)
    res.getCell(`${resCol}21`).value = f(`-Supuestos!${s}15*Supuestos!${s}13`);
    // Canon de arriendo (MM CLP)
    res.getCell(`${resCol}22`).value = f(`-(Supuestos!${s}10*Supuestos!${s}9*Supuestos!${s}8)/1000000`);
    // Gasto común + Fondo de Promoción (MM CLP)
    res.getCell(`${resCol}23`).value = f(
      `-((Supuestos!${s}12+Supuestos!${s}10*Supuestos!${s}11)*Supuestos!${s}9*Supuestos!${s}8)/1000000`,
    );
  });

  // Fila 31 (N..R): % efectivo de ocupación sobre ingresos — informativo, ahora
  // calculado a partir de la fila 21 en vez de pegado.
  (["N", "O", "P", "Q", "R"] as const).forEach((pctCol, i) => {
    res.getCell(`${pctCol}31`).value = f(`IFERROR(${YEAR_COLS_RES[i]}21/${YEAR_COLS_RES[i]}$10,0)`);
  });

  // La plantilla no tiene fila de Fondo de Promoción: se agrupa con Gasto Común.
  if (r.fondoPromocion.some((x) => Math.abs(x) > 0)) res.getCell("C23").value = "Gasto común + Fondo Promoción";
}

/** Fracción de la renta del año (canon + fondo + gasto común) que se paga en meses previos a la apertura. */
function rentaAntesDeAbrirPct(r: BCResult, year: number): number {
  const pesos = rentMonthWeights(r.mesesArr[year], (r.canonTramos[year] || []).flatMap((t) => Array<number>(t.meses).fill(t.ufMes)));
  const gastoComun = spread(-r.gastoComun[year], pesos.gastoComun);
  const renta = spread(-(r.canonArr[year] + r.fondoPromocion[year]), pesos.canon).map((c, m) => c + gastoComun[m]);
  const total = sum(renta);
  return total > 0 ? sum(renta.slice(0, 12 - r.ventasMes[year].length)) / total : 0;
}

/**
 * Break even mensual en la hoja "Supuestos" (filas 17 a 24): venta de un mes con
 * la que su EBITDA es 0, promedio de cada AÑO CALENDARIO. Fórmulas sobre las
 * filas del Resumen, con la misma definición que computeBreakEven (breakEven.ts);
 * la pantalla agrupa esos meses por año de operación. Único dato pegado (azul, fila 24): qué parte de la
 * renta del año se paga antes de abrir, que depende de los tramos del contrato.
 */
export function writeBreakEvenFormulas(sup: ExcelJS.Worksheet, r: BCResult): void {
  // Celda del Resumen para la columna/fila dada
  const res = (col: string, row: number) => `'Resumen business case'!${col}${row}`;
  // Meses de personal del año: el año 1 está en Resumen!A17; los demás, 12
  const mesesPersonal = (r: string) => (r === YEAR_COLS_RES[0] ? res("$A$", 17) : "12");
  const rows: { row: number; label: string; fmt: string; bold?: boolean; formula: (s: string, r: string) => string }[] = [
    {
      row: 18, label: "Margen variable (% de la venta)", fmt: FMT_PCT,
      formula: (_s, r) => `IFERROR((${res(r, 15)}+${res(r, 19)}+${res(r, 20)})/${res(r, 10)},0)`,
    },
    {
      row: 19, label: "Costos fijos (MM CLP/mes): personal, ocupación, canon, gasto común", fmt: FMT_NUM,
      formula: (s, r) =>
        `IF(${s}13>0,(-(${res(r, 17)}+${res(r, 18)}+${res(r, 21)}+${res(r, 22)}+${res(r, 23)})-${s}23)/${s}13,0)`,
    },
    {
      row: 20, label: "Break even (MM CLP/mes)", fmt: FMT_NUM, bold: true,
      formula: (s) => `IF(AND(${s}18>0,${s}13>0),${s}19/${s}18,"N/A")`,
    },
    {
      row: 21, label: "Venta proyectada (MM CLP/mes)", fmt: FMT_NUM,
      formula: (s, r) => `IF(${s}13>0,${res(r, 10)}/${s}13,0)`,
    },
    {
      row: 22, label: "Holgura sobre la venta (negativo = falta venta)", fmt: FMT_PCT,
      formula: (s) => `IFERROR((${s}21-${s}20)/${s}21,"N/A")`,
    },
    {
      row: 23, label: "Pagado antes de abrir, sin venta (MM CLP/año, no incluido arriba)", fmt: FMT_NUM,
      formula: (s, r) =>
        `-(${res(r, 17)}/${mesesPersonal(r)}*MAX(0,${mesesPersonal(r)}-${s}13)+(${res(r, 22)}+${res(r, 23)})*${s}24)`,
    },
  ];

  sup.getCell("A24").value = "Parte de la renta del año que se paga antes de abrir";
  YEAR_COLS_SUP.forEach((col, i) => {
    const c = sup.getCell(`${col}24`);
    c.value = rentaAntesDeAbrirPct(r, i + 1);
    c.numFmt = FMT_PCT;
    c.font = INPUT_FONT;
  });

  sup.getCell("A17").value = "Break even mensual por año calendario (venta con holgura 0% / EBITDA = 0)";
  sup.getCell("A17").font = { bold: true };
  for (const { row, label, fmt, bold, formula } of rows) {
    sup.getCell(`A${row}`).value = label;
    if (bold) sup.getCell(`A${row}`).font = { bold: true };
    YEAR_COLS_SUP.forEach((col, i) => {
      const c = sup.getCell(`${col}${row}`);
      c.value = { formula: formula(col, YEAR_COLS_RES[i]) } as ExcelJS.CellFormulaValue;
      c.numFmt = fmt;
      c.alignment = { horizontal: "right" };
      if (bold) c.font = { bold: true };
    });
  }
}
