// ============================================================
// Business Case por AÑO DE OPERACIÓN: Año 1 = primeros 12 meses desde la
// apertura, Año 2 = los 12 siguientes, etc. Es el mismo eje de "Venta (MM/mes)"
// en Ventas y Supuestos de Crecimiento, así que las ventas calzan con el
// supuesto de cada columna.
//
// computeBC y fullTermProjection trabajan por AÑO CALENDARIO (TIR, VAN,
// impuestos y flujo siguen ahí): si el local no abre en enero, un año
// calendario mezcla dos años de operación. Acá se reagrupan esos mismos meses,
// sin recalcular nada, por eso solo llega hasta EBITDA. SOLO visualización.
// ============================================================
import { computeFullTermProjection, contractYears } from "./fullTermProjection";
import { monthLabel, rentMonthWeights, spread, sum } from "./monthly";
import type { AdminConfig, BCInputs } from "./model";

export interface OperatingYearMonth {
  label: string; // "sep 27"
  venta: number;
  costosFijos: number; // personal, ocupación y arriendo (positivo)
}

export interface OperatingYear {
  year: number;
  meses: number; // 12, salvo el último si el contrato termina antes
  desde: string; // "sep 27"
  hasta: string; // "ago 28"
  ventaMensualPromedio: number;
  ingresos: number;
  margenCtrib: number;
  canonArr: number;
  ebitda: number;
  ebitdaPct: number;
  costosFijos: number; // MM CLP del año (positivo): personal, ocupación y arriendo
  months: OperatingYearMonth[];
  arriendoPct: number; // canon + fondo promoción + gasto común, sobre ventas de los mismos meses
}

export interface OperatingProjection {
  years: OperatingYear[];
  costosPreApertura: number; // MM CLP (positivo) de renta y personal pagados antes de abrir; no están en ningún año
}

interface OperatingMonth { month: number; venta: number; margenCtrib: number; canon: number; arriendo: number; costosFijos: number; ebitda: number }

// Holgura de años calendario para cubrir los años de operación pedidos: el
// último termina en el año siguiente y la apertura puede ser posterior al
// primer año de renta.
const EXTRA_CALENDAR_YEARS = 6;

/**
 * @param nYears años de operación a devolver. Sin este valor, todos los que
 * caben hasta el término del contrato (el último puede quedar incompleto).
 */
export function computeOperatingYears(inputs: BCInputs, admin: AdminConfig, nYears?: number): OperatingProjection {
  const contract = contractYears(inputs);
  const base = computeFullTermProjection(inputs, admin, (nYears ?? contract) + EXTRA_CALENDAR_YEARS);
  const firstYear = base.years.findIndex((y) => y.mesesOperacion > 0);
  if (firstYear < 0) return { years: [], costosPreApertura: 0 };

  // Término del contrato, en meses desde enero del primer año calendario
  const inicio = new Date(`${inputs.inicio}T00:00:00`);
  const finContrato = Number.isNaN(inicio.getTime())
    ? contract * 12
    : (inicio.getFullYear() + contract - base.anoRenta) * 12 + inicio.getMonth();

  const months: OperatingMonth[] = [];
  let costosPreApertura = 0;
  base.years.forEach((y, idx) => {
    const apertura = 12 - y.mesesOperacion; // primer mes con venta (0 = enero): se opera hasta diciembre
    const pesos = rentMonthWeights(y.mesesRenta, y.canonUfMeses);
    const canon = spread(y.canonArr, pesos.canon);
    const otraRenta = spread(y.fondoPromocion, pesos.canon).map((f, m) => f + spread(y.gastoComun, pesos.gastoComun)[m]);
    const personalMes = y.mesesPersonal > 0 ? y.personal / y.mesesPersonal : 0;
    const ocupacionMes = y.mesesOperacion > 0 ? y.ocupacion / y.mesesOperacion : 0;
    const contribucion = y.ingresos > 0 ? y.margenCtrib / y.ingresos : 0;
    const gastosPct = y.ingresos > 0 ? (y.gastosGral + y.tecnologia) / y.ingresos : 0;

    if (idx <= firstYear) {
      const personalPrevio = personalMes * Math.max(0, y.mesesPersonal - y.mesesOperacion);
      costosPreApertura -= personalPrevio + sum(canon.slice(0, apertura)) + sum(otraRenta.slice(0, apertura));
    }
    y.ventasMes.forEach((venta, i) => {
      const m = apertura + i;
      const arriendo = canon[m] + otraRenta[m];
      const costosFijos = -(personalMes + ocupacionMes + arriendo);
      months.push({
        month: idx * 12 + m,
        venta,
        margenCtrib: venta * contribucion,
        canon: canon[m],
        arriendo,
        costosFijos,
        ebitda: venta * (contribucion + gastosPct) - costosFijos,
      });
    });
  });

  const visibles = nYears !== undefined ? months.slice(0, nYears * 12) : months.filter((x) => x.month < finContrato);
  const years: OperatingYear[] = [];
  for (let i = 0; i < visibles.length; i += 12) {
    const group = visibles.slice(i, i + 12);
    const total = (key: keyof OperatingMonth) => sum(group.map((x) => x[key]));
    const ingresos = total("venta");
    const ebitda = total("ebitda");
    years.push({
      year: i / 12 + 1,
      meses: group.length,
      desde: monthLabel(base.anoRenta, group[0].month),
      hasta: monthLabel(base.anoRenta, group[group.length - 1].month),
      ventaMensualPromedio: ingresos / group.length,
      ingresos,
      margenCtrib: total("margenCtrib"),
      canonArr: total("canon"),
      costosFijos: total("costosFijos"),
      months: group.map((x) => ({ label: monthLabel(base.anoRenta, x.month), venta: x.venta, costosFijos: x.costosFijos })),
      ebitda,
      ebitdaPct: ingresos > 0 ? ebitda / ingresos : 0,
      arriendoPct: ingresos > 0 ? -total("arriendo") / ingresos : 0,
    });
  }
  return { years, costosPreApertura };
}
