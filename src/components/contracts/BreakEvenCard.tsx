import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BCInputs, BCResult } from "@/lib/businessCase/model";
import { breakEvenSummary, computeBreakEven, type BreakEvenMonth, type BreakEvenYear } from "@/lib/businessCase/breakEven";
import { fmtMM, fmtPct } from "@/lib/businessCase/format";

interface Column {
  key: string;
  isMonth: boolean;
  data: BreakEvenYear | BreakEvenMonth;
  hasSales: boolean;
}

/**
 * Break even mensual (venta de un mes con EBITDA = 0) para la pestaña Supuestos
 * del Business Case. Cada año muestra su promedio mensual y se expande en
 * columnas con el detalle de sus meses de operación.
 */
export function BreakEvenCard({ inputs, result }: { inputs: BCInputs; result: BCResult }) {
  const [expandedYears, setExpandedYears] = useState<number[]>([]);
  const breakEven = computeBreakEven(inputs, result);
  const sinVenta = breakEven.years.filter((y) => y.costosSinVenta >= 0.05);
  const expandable = breakEven.years.filter((y) => y.months.length > 0).map((y) => y.year);
  const allExpanded = expandable.length > 0 && expandable.every((y) => expandedYears.includes(y));
  // Año calendario, para no confundirlo con el año de operación de Ventas y Supuestos
  const yearTitle = (year: number) => (result.anoRenta > 0 ? String(result.anoRenta + year - 1) : `Año ${year}`);
  const toggle = (year: number) =>
    setExpandedYears((prev) => (prev.includes(year) ? prev.filter((y) => y !== year) : [...prev, year]));

  const columns = breakEven.years.flatMap((y): Column[] => [
    { key: `y${y.year}`, isMonth: false, data: y, hasSales: y.mesesOperacion > 0 },
    ...(expandedYears.includes(y.year)
      ? y.months.map((m, i) => ({ key: `y${y.year}m${i}`, isMonth: true, data: m, hasSales: true }))
      : []),
  ]);

  // Primera columna fija: con años abiertos la tabla se desplaza hacia el lado
  const labelCls = "sticky left-0 z-10 bg-background pr-3 py-1 whitespace-nowrap";
  const cellCls = (c: Column) => `px-3 py-1 text-right whitespace-nowrap ${c.isMonth ? "bg-muted/40 font-normal" : ""}`;
  const row = (label: string, render: (c: Column) => ReactNode, opts: { title?: string; bold?: boolean } = {}) => (
    <tr className={opts.bold ? "font-semibold" : ""}>
      <td className={`${labelCls} ${opts.bold ? "" : "text-muted-foreground"}`} title={opts.title}>{label}</td>
      {columns.map((c) => <td key={c.key} className={cellCls(c)}>{render(c)}</td>)}
    </tr>
  );

  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">Break even mensual</h3>
          <p className="text-xs text-muted-foreground">
            Cuánto hay que vender en un mes para que el EBITDA de ese mes sea 0. {breakEvenSummary(breakEven, yearTitle)}
          </p>
        </div>
        {expandable.length > 0 && (
          <Button size="sm" variant="outline" className="h-7 text-xs shrink-0" onClick={() => setExpandedYears(allExpanded ? [] : expandable)}>
            {allExpanded ? "Contraer meses" : "Ver todos los meses"}
          </Button>
        )}
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th className={labelCls}></th>
              {columns.map((c) => {
                if ("label" in c.data) return <th key={c.key} className={cellCls(c)}>{c.data.label}</th>;
                const { year } = c.data;
                const open = expandedYears.includes(year);
                return (
                  <th key={c.key} className={`${cellCls(c)} font-normal`}>
                    {c.hasSales ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-0.5 hover:text-foreground"
                        aria-expanded={open}
                        title={open ? "Ocultar los meses" : "Ver mes a mes"}
                        onClick={() => toggle(year)}
                      >
                        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}{yearTitle(year)}
                      </button>
                    ) : (
                      yearTitle(year)
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {row("Break even (MM/mes)", ({ data }) => (data.breakEvenMes !== null ? `$${fmtMM(data.breakEvenMes)}` : "N/A"), { bold: true })}
            {row("Venta proyectada (MM/mes)", ({ data, hasSales }) => (hasSales ? `$${fmtMM(data.ventaMes)}` : "—"))}
            {row("Costos fijos (MM/mes)", ({ data, hasSales }) => (hasSales ? `$${fmtMM(data.costosFijosMes)}` : "—"), {
              title: "Personal, ocupación, canon, fondo de promoción y gasto común",
            })}
            {row(
              "Holgura sobre la venta",
              ({ data }) =>
                data.holgura !== null ? (
                  <span className={`font-medium ${data.holgura >= 0 ? "text-green-700" : "text-red-600"}`}>{fmtPct(data.holgura)}</span>
                ) : (
                  "—"
                ),
              { title: "Cuánto puede caer la venta proyectada antes de que el EBITDA sea 0. Negativo: falta venta para llegar al break even." },
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">
        Break even = costos fijos del mes ÷ margen variable ({fmtPct(breakEven.margenVariable)} de la venta). Cada año calendario es el promedio de sus meses de operación; clic en el año para ver mes a mes.
        {sinVenta.length > 0 &&
          ` No incluye lo que se paga antes de abrir, en meses sin venta: ${sinVenta.map((y) => `$${fmtMM(y.costosSinVenta)} MM en ${yearTitle(y.year)}`).join(", ")}.`}
      </p>
    </div>
  );
}
