import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AdminConfig, BCInputs } from "@/lib/businessCase/model";
import { breakEvenSummary, computeBreakEven, type BreakEvenMonth, type BreakEvenYear } from "@/lib/businessCase/breakEven";
import { fmtMM, fmtPct } from "@/lib/businessCase/format";

type Figures = Pick<BreakEvenMonth, "breakEvenMes" | "ventaMes" | "costosFijosMes" | "holgura">;
interface Column { key: string; data: Figures; shaded?: boolean }

const SUMMARY_YEARS = 5; // años del Business Case oficial
const MONTHS = Array.from({ length: 12 }, (_, i) => i);

const ROWS: { label: string; title: string; highlight?: boolean; render: (d: Figures) => ReactNode }[] = [
  {
    label: "Break even (MM/mes)", highlight: true, title: "Venta del mes con la que la holgura es 0% (EBITDA = 0)",
    render: (d) => (d.breakEvenMes !== null ? `$${fmtMM(d.breakEvenMes)}` : "N/A"),
  },
  { label: "Venta proyectada (MM/mes)", title: "Venta del mes según Ventas y Supuestos de Crecimiento", render: (d) => `$${fmtMM(d.ventaMes)}` },
  { label: "Costos fijos (MM/mes)", title: "Personal, ocupación, canon, fondo de promoción y gasto común", render: (d) => `$${fmtMM(d.costosFijosMes)}` },
  {
    label: "Holgura sobre la venta", title: "Cuánto puede caer la venta proyectada antes de llegar al break even. Negativo: falta venta.",
    render: (d) => (d.holgura !== null ? <span className={`font-medium ${d.holgura >= 0 ? "text-green-700" : "text-red-600"}`}>{fmtPct(d.holgura)}</span> : "—"),
  },
];

const stickyCls = "sticky left-0 z-10 pr-2 py-1 text-left whitespace-nowrap";

/** Las 4 filas de cifras, para las columnas dadas (null = celda vacía). */
function FigureRows({ columns, cellPx }: { columns: (Column | null)[]; cellPx: string }) {
  return (
    <>
      {ROWS.map((r) => (
        <tr key={r.label} className={r.highlight ? "bg-amber-100 text-amber-950 font-bold" : ""}>
          <td className={`${stickyCls} ${r.highlight ? "bg-amber-100 pl-1" : "bg-background pl-1 text-muted-foreground"}`} title={r.title}>{r.label}</td>
          {columns.map((c, i) => (
            <td key={c?.key ?? `vacio-${i}`} className={`${cellPx} py-1 text-right whitespace-nowrap ${c?.shaded && !r.highlight ? "bg-muted/40" : ""}`}>
              {c && r.render(c.data)}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** Todos los meses de todos los años del contrato, un bloque por año, sin desplazarse hacia el lado. */
function AllMonthsTable({ years }: { years: BreakEvenYear[] }) {
  return (
    <table className="w-full text-[11px]">
      {years.map((y) => (
        <tbody key={y.year}>
          <tr className="border-t">
            <th className={`${stickyCls} bg-background pl-1 pt-3`}>Año {y.year}</th>
            {MONTHS.map((i) => <th key={i} className="px-1 pt-3 pb-1 text-right font-normal whitespace-nowrap text-muted-foreground">{y.months[i]?.label}</th>)}
            <th className="px-1 pt-3 pb-1 text-right">Prom.</th>
          </tr>
          <FigureRows
            cellPx="px-1"
            columns={[
              ...MONTHS.map((i) => (y.months[i] ? { key: `m${i}`, data: y.months[i] } : null)),
              { key: "prom", data: y, shaded: true },
            ]}
          />
        </tbody>
      ))}
    </table>
  );
}

/** Promedio mensual de los primeros años; cada uno se expande en columnas con sus meses. */
function SummaryTable({ years }: { years: BreakEvenYear[] }) {
  const [expandedYears, setExpandedYears] = useState<number[]>([]);
  const toggle = (year: number) =>
    setExpandedYears((prev) => (prev.includes(year) ? prev.filter((y) => y !== year) : [...prev, year]));
  const visibleMonths = (y: BreakEvenYear) => (expandedYears.includes(y.year) ? y.months : []);

  return (
    <table className="text-xs">
      <thead>
        <tr className="text-muted-foreground align-top">
          <th className={`${stickyCls} bg-background`}></th>
          {years.flatMap((y) => {
            const open = expandedYears.includes(y.year);
            return [
              <th key={y.year} className="px-3 py-1 text-right font-normal whitespace-nowrap">
                <button
                  type="button"
                  className="inline-flex items-center gap-0.5 hover:text-foreground"
                  aria-expanded={open}
                  title={open ? "Ocultar los meses" : "Ver mes a mes"}
                  onClick={() => toggle(y.year)}
                >
                  {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}Año {y.year}
                </button>
                <div className="text-[9px]">{y.desde}–{y.hasta}</div>
              </th>,
              ...visibleMonths(y).map((m) => (
                <th key={`${y.year}-${m.label}`} className="px-3 py-1 text-right font-normal whitespace-nowrap bg-muted/40">{m.label}</th>
              )),
            ];
          })}
        </tr>
      </thead>
      <tbody>
        <FigureRows
          cellPx="px-3"
          columns={years.flatMap((y): Column[] => [
            { key: `y${y.year}`, data: y },
            ...visibleMonths(y).map((m, i) => ({ key: `y${y.year}m${i}`, data: m, shaded: true })),
          ])}
        />
      </tbody>
    </table>
  );
}

/**
 * Break even mensual (venta con holgura 0%) para la pestaña Supuestos del
 * Business Case, por año de operación. Destaca el del Año 1 y permite ver mes a
 * mes todo el contrato.
 */
export function BreakEvenCard({ inputs, config }: { inputs: BCInputs; config: AdminConfig }) {
  const [showAll, setShowAll] = useState(false);
  const breakEven = useMemo(() => computeBreakEven(inputs, config), [inputs, config]);
  const { years } = breakEven;
  const first = years[0];

  if (!first) {
    return (
      <div className="rounded-lg border p-3">
        <h3 className="text-sm font-semibold">Break even mensual</h3>
        <p className="text-xs text-muted-foreground">El local no tiene meses de operación dentro del contrato. Revisa la fecha de apertura.</p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="rounded-lg border-2 border-amber-400 bg-amber-100 px-4 py-2 text-amber-950">
          <div className="text-xs font-semibold">Break even — Año 1</div>
          <div className="whitespace-nowrap text-3xl font-bold leading-tight">
            {first.breakEvenMes !== null ? `$${fmtMM(first.breakEvenMes)}` : "N/A"}
            {first.breakEvenMes !== null && <span className="ml-1 text-sm font-semibold">MM/mes</span>}
          </div>
          <div className="text-[11px]">Holgura sobre la venta = 0%</div>
        </div>
        <div className="min-w-[14rem] flex-1">
          <h3 className="text-sm font-semibold">Break even mensual</h3>
          <p className="text-xs text-muted-foreground">
            Lo que hay que vender en un mes para no ganar ni perder (EBITDA = 0). {breakEvenSummary(breakEven)}
          </p>
        </div>
        <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Volver al resumen" : `Ver todos los meses (${years.length} ${years.length === 1 ? "año" : "años"})`}
        </Button>
      </div>
      <div className="mt-3 overflow-x-auto">
        {showAll ? <AllMonthsTable years={years} /> : <SummaryTable years={years.slice(0, SUMMARY_YEARS)} />}
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">
        Break even = costos fijos del mes ÷ margen variable ({fmtPct(breakEven.margenVariable)} de la venta). Año 1 = primeros 12 meses desde la apertura; cada año muestra el promedio de sus meses.
        {breakEven.costosPreApertura >= 0.05 && ` No incluye $${fmtMM(breakEven.costosPreApertura)} MM de arriendo y personal pagados antes de abrir.`}
      </p>
    </div>
  );
}
