import type { BCInputs, BCResult } from "@/lib/businessCase/model";
import { breakEvenSummary, computeBreakEven } from "@/lib/businessCase/breakEven";
import { fmtMM, fmtPct } from "@/lib/businessCase/format";

/** Break even mensual de cada año (venta de un mes con EBITDA = 0) para la pestaña Supuestos del Business Case. */
export function BreakEvenCard({ inputs, result }: { inputs: BCInputs; result: BCResult }) {
  const breakEven = computeBreakEven(inputs, result);
  const sinVenta = breakEven.years.filter((y) => y.costosSinVenta >= 0.05);
  const labelCls = "pr-3 py-1 whitespace-nowrap text-muted-foreground";
  const cellCls = "px-3 py-1 text-right whitespace-nowrap";

  return (
    <div className="rounded-lg border p-3">
      <h3 className="text-sm font-semibold">Break even mensual</h3>
      <p className="text-xs text-muted-foreground">
        Cuánto hay que vender en un mes normal de operación para que el EBITDA de ese mes sea 0. {breakEvenSummary(breakEven)}
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="text-xs">
          <thead>
            <tr className="text-muted-foreground">
              <th></th>
              {breakEven.years.map((y) => <th key={y.year} className="px-3 font-normal text-right">Año {y.year}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr className="font-semibold">
              <td className="pr-3 py-1 whitespace-nowrap">Break even (MM/mes)</td>
              {breakEven.years.map((y) => (
                <td key={y.year} className={cellCls}>{y.breakEvenMes !== null ? `$${fmtMM(y.breakEvenMes)}` : "N/A"}</td>
              ))}
            </tr>
            <tr>
              <td className={labelCls}>Venta proyectada (MM/mes)</td>
              {breakEven.years.map((y) => (
                <td key={y.year} className={cellCls}>{y.mesesOperacion > 0 ? `$${fmtMM(y.ventaMes)}` : "—"}</td>
              ))}
            </tr>
            <tr>
              <td className={labelCls} title="Personal, ocupación, canon, fondo de promoción y gasto común">Costos fijos (MM/mes)</td>
              {breakEven.years.map((y) => (
                <td key={y.year} className={cellCls}>{y.mesesOperacion > 0 ? `$${fmtMM(y.costosFijosMes)}` : "—"}</td>
              ))}
            </tr>
            <tr>
              <td className={labelCls} title="Cuánto puede caer la venta proyectada antes de que el EBITDA sea 0. Negativo: falta venta para llegar al break even.">
                Holgura sobre la venta
              </td>
              {breakEven.years.map((y) => (
                <td key={y.year} className={`${cellCls} font-medium ${y.holgura === null ? "" : y.holgura >= 0 ? "text-green-700" : "text-red-600"}`}>
                  {y.holgura !== null ? fmtPct(y.holgura) : "—"}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">
        Break even = costos fijos del mes ÷ margen variable ({fmtPct(breakEven.margenVariable)} de la venta). Cada columna es el promedio mensual del año.
        {sinVenta.length > 0 &&
          ` No incluye lo que se paga antes de abrir, en meses sin venta: ${sinVenta.map((y) => `$${fmtMM(y.costosSinVenta)} MM en el Año ${y.year}`).join(", ")}.`}
      </p>
    </div>
  );
}
