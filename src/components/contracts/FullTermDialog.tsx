import { useMemo, useState } from "react";
import {
  ResponsiveContainer, BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip as RTooltip, Legend, CartesianGrid,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Card, Kpi } from "@/components/contracts/bcCards";
import { fmtMM, fmtPct } from "@/lib/businessCase/format";
import { computeFullTermProjection } from "@/lib/businessCase/fullTermProjection";
import { computeOperatingYears } from "@/lib/businessCase/operatingYears";
import type { AdminConfig, BCInputs } from "@/lib/businessCase/model";

type YearView = "operacion" | "calendario";

interface Row {
  title: string;
  sub: string;
  ventaMensualPromedio: number;
  ingresos: number;
  margenCtrib: number;
  canonArr: number;
  ebitda: number;
  ebitdaPct: number;
  arriendoPct: number;
}

const METRIC = "border-b border-gray-50 text-[10px] text-muted-foreground italic";
const PLAIN = "border-b border-gray-50";
const BOLD = "border-b border-gray-50 font-semibold";

function DetailRow({ label, vals, className }: { label: string; vals: string[]; className: string }) {
  return (
    <tr className={className}>
      <td className="sticky left-0 bg-background text-left py-1 pr-3">{label}</td>
      {vals.map((v, i) => <td key={i} className="text-right px-2">{v}</td>)}
    </tr>
  );
}

/** "Ver negocio completo": el Business Case extendido a toda la duración del contrato. Solo visualización. */
export function FullTermDialog({ inputs, config, onClose }: { inputs: BCInputs; config: AdminConfig; onClose: () => void }) {
  const [view, setView] = useState<YearView>("operacion");
  const full = useMemo(() => computeFullTermProjection(inputs, config), [inputs, config]);
  const operating = useMemo(() => computeOperatingYears(inputs, config), [inputs, config]);
  const isOperating = view === "operacion";
  const calendarTitle = (year: number) => (full.anoRenta > 0 ? String(full.anoRenta + year - 1) : `Año ${year}`);

  const rows: Row[] = isOperating
    ? operating.years.map((y) => ({ ...y, title: `Año ${y.year}`, sub: `${y.desde}–${y.hasta}${y.meses < 12 ? ` (${y.meses} m)` : ""}` }))
    : full.years.map((y) => ({ ...y, title: calendarTitle(y.year), sub: y.mesesOperacion < 12 ? `${y.mesesOperacion} m de venta` : "" }));

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-6xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Negocio completo — {full.totalYears} años (solo visualización)</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 min-w-0">
          <p className="text-xs text-muted-foreground">
            Extiende los mismos supuestos del Business Case (ventas, costos, escalonamiento de renta) a toda la
            duración del contrato, en vez de los 5 años de Proyecciones/Retorno. Después del año 5 de operación del
            local, la venta sigue creciendo a la última tasa de maduración cargada (Crec. Ventas % del año 5,
            {" "}{fmtMM(inputs.ventaGrowthPct?.[4] ?? 0, 1)}%); la UF sigue creciendo a la última tasa
            cargada. No se guarda ni reemplaza el Business Case oficial a 5 años.
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Kpi label="Inversión (MM)" value={`$${fmtMM(full.totalCapex)}`} />
            <Kpi label={`TIR (${full.totalYears} años)`} value={full.tir != null ? fmtPct(full.tir) : "N/A"} good={full.tir != null && full.tir > (inputs.waccRate || 0) / 100} />
            <Kpi label="VAN (MM CLP)" value={`$${fmtMM(full.van)}`} good={full.van > 0} />
            <Kpi label="Payback" value={full.paybackAnio > 0 ? calendarTitle(full.paybackAnio) : `>${full.totalYears} años`} />
          </div>
          <div className="space-y-1">
            <ToggleGroup type="single" size="sm" variant="outline" className="justify-start" value={view} onValueChange={(v) => { if (v) setView(v as YearView); }}>
              <ToggleGroupItem value="operacion" className="text-xs">Año de operación</ToggleGroupItem>
              <ToggleGroupItem value="calendario" className="text-xs">Año calendario</ToggleGroupItem>
            </ToggleGroup>
            <p className="text-xs text-muted-foreground">
              {isOperating
                ? "Año 1 = primeros 12 meses desde la apertura, igual que la venta en Ventas y Supuestos de Crecimiento."
                : "De enero a diciembre. Si el local no abre en enero, un mismo año mezcla meses de dos años de operación. TIR, VAN y payback se calculan así."}
              {isOperating && operating.costosPreApertura >= 0.05 &&
                ` No incluye $${fmtMM(operating.costosPreApertura)} MM de arriendo y personal pagados antes de abrir.`}
            </p>
          </div>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">El local no tiene meses de operación dentro del contrato. Revisa la fecha de apertura.</p>
          ) : (
            <>
              <Card title="Ventas vs EBITDA" sub="MM CLP por año">
                <div style={{ height: 260 }}>
                  <ResponsiveContainer>
                    <BarChart data={rows.map((y) => ({ name: y.title, Ventas: +y.ingresos.toFixed(2), EBITDA: +y.ebitda.toFixed(2) }))}>
                      <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" fontSize={10} /><YAxis fontSize={11} />
                      <RTooltip /><Legend />
                      <Bar dataKey="Ventas" fill="#3b82f6" /><Bar dataKey="EBITDA" fill="#10b981" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <Card title="EBITDA % vs Arriendo/Vta %" sub="Sobre ventas, por año">
                <div style={{ height: 240 }}>
                  <ResponsiveContainer>
                    <LineChart data={rows.map((y) => ({ name: y.title, "EBITDA %": +(y.ebitdaPct * 100).toFixed(1), "Arriendo %": +(y.arriendoPct * 100).toFixed(1) }))}>
                      <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" fontSize={10} /><YAxis fontSize={11} unit="%" />
                      <RTooltip /><Legend />
                      <Line type="monotone" dataKey="EBITDA %" stroke="#10b981" strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="Arriendo %" stroke="#f59e0b" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>
              <Card title={isOperating ? "Detalle por año de operación" : "Detalle por año calendario"} sub="MM CLP">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs whitespace-nowrap">
                    <thead><tr className="text-right text-muted-foreground border-b align-top">
                      <th className="sticky left-0 bg-background text-left py-1">Línea</th>
                      {rows.map((y) => (
                        <th key={y.title} className="px-2 pb-1">{y.title}{y.sub && <div className="text-[9px] font-normal">{y.sub}</div>}</th>
                      ))}
                    </tr></thead>
                    <tbody>
                      <DetailRow label="Venta mensual promedio" className={METRIC} vals={rows.map((y) => fmtMM(y.ventaMensualPromedio, 1))} />
                      <DetailRow label="% incremental (venta mensual)" className={METRIC} vals={rows.map((y, i) => {
                        const prev = i > 0 ? rows[i - 1].ventaMensualPromedio : 0;
                        return prev > 0 ? fmtPct(y.ventaMensualPromedio / prev - 1) : "—";
                      })} />
                      <DetailRow label="Ventas" className={BOLD} vals={rows.map((y) => fmtMM(y.ingresos))} />
                      <DetailRow label="Margen Contribución" className={PLAIN} vals={rows.map((y) => fmtMM(y.margenCtrib))} />
                      <DetailRow label="Canon Arriendo" className={PLAIN} vals={rows.map((y) => fmtMM(y.canonArr))} />
                      <DetailRow label="EBITDA" className={BOLD} vals={rows.map((y) => fmtMM(y.ebitda))} />
                      <DetailRow label="% EBITDA / Ventas" className={METRIC} vals={rows.map((y) => fmtPct(y.ebitdaPct))} />
                      <DetailRow label="Arriendo / Vta %" className="border-b border-gray-50 text-[10px] text-amber-600 font-medium" vals={rows.map((y) => fmtPct(y.arriendoPct))} />
                      {!isOperating && (
                        <>
                          <DetailRow label="EBIT" className={PLAIN} vals={full.years.map((y) => fmtMM(y.ebit))} />
                          <DetailRow label="UDI" className={PLAIN} vals={full.years.map((y) => fmtMM(y.udi))} />
                          <DetailRow label="Flujo acumulado" className="" vals={full.years.map((y) => fmtMM(y.flujoAcumulado))} />
                        </>
                      )}
                    </tbody>
                  </table>
                </div>
                {isOperating && (
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    EBIT, UDI y flujo acumulado se ven en Año calendario, porque impuestos y depreciación se calculan de enero a diciembre.
                  </p>
                )}
              </Card>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cerrar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
