// ============================================================
// Business Case Financiero — proyección a toda la duración del contrato,
// SOLO para visualización (botón "Ver negocio completo" en Ventas y
// Supuestos de Crecimiento). No se guarda ni se usa para TIR/VAN oficial
// del Business Case (esos siguen siendo a 5 años, ver computeBC en
// model.ts) — es una extensión de las mismas fórmulas a N años, en un
// archivo aparte para no arriesgar el motor de 5 años ya validado.
// ============================================================
import { calcIRR, calcNPV, depreciationSchedule, resolveCanonTiers, resolveOcupMesMM, type AdminConfig, type BCInputs } from "./model";
import { sum } from "./monthly";

export const FULL_TERM_MAX_YEARS = 40;

function round(v: number, d = 2): number {
  const p = Math.pow(10, d);
  return Math.round((Number.isFinite(v) ? v : 0) * p) / p;
}

// Igual que calcUF en model.ts, pero a N años — más allá del año 5 repite
// la última tasa de UF cargada (no hay un input propio para años futuros).
function calcUFExtended(base: number, rates: number[], years: number): { starts: number[]; avgs: number[] } {
  const starts = [base];
  const avgs: number[] = [];
  for (let i = 0; i < years; i++) {
    const r = (rates[Math.min(i, rates.length - 1)] ?? 0) / 100;
    avgs.push(starts[i] * Math.sqrt(1 + r));
    starts.push(starts[i] * (1 + r));
  }
  return { starts: starts.slice(0, years), avgs };
}

export interface FullTermYear {
  year: number;
  mesesOperacion: number; // meses de venta del año (12, salvo año 1 parcial)
  ventasMes: number[]; // venta de cada mes de operación del año, con escenario (suma = ingresos)
  vidaInicio: number; // meses de operación acumulados al empezar el año
  mesesPersonal: number; // meses de personal del año (12, salvo año 1)
  canonUfMeses: number[]; // canon UF vigente en cada mes de renta del año
  mesesRenta: number; // meses de renta del año (12, salvo año 1 parcial) — puede diferir de mesesOperacion si apertura ≠ inicio+gracia
  ventaMensualPromedio: number; // ingresos / mesesOperacion (MM CLP/mes)
  ingresos: number;
  margenCtrib: number;
  personal: number;
  gastosGral: number;
  tecnologia: number;
  ocupacion: number;
  canonArr: number;
  fondoPromocion: number;
  gastoComun: number;
  canonUfM2: number;
  ebitda: number;
  ebitdaPct: number;
  arriendoPct: number;
  depreciacion: number;
  ebit: number;
  impuesto: number;
  udi: number;
  flujoOp: number;
  flujoAcumulado: number;
}

export interface FullTermProjection {
  anoRenta: number; // año calendario del "Año 1" (inicio + gracia); 0 si no hay fecha de inicio
  totalYears: number;
  years: FullTermYear[]; // 1..totalYears (sin año 0)
  totalCapex: number;
  fisica: number; // CAPEX depreciable (excluye inventario y garantía)
  tir: number | null;
  van: number;
  paybackAnio: number;
}

/** Duración del contrato en años enteros (5 si no está cargada). */
export const contractYears = (inputs: BCInputs): number =>
  Math.min(FULL_TERM_MAX_YEARS, Math.max(1, Math.round(inputs.durContratoAnios || 5)));

/**
 * Extiende las mismas fórmulas de computeBC a toda la duración del contrato
 * (inputs.durContratoAnios), en vez de los 5 años fijos del Business Case.
 * Ventas: después del año 5 de operación del local siguen creciendo a la
 * última tasa de "Crec. Ventas %" cargada. UF: después del año 5 repite la
 * última tasa de "Crec. UF anual %" cargada.
 * `totalYears` permite pedir más años calendario que el contrato (lo usa
 * operatingYears.ts, cuyo último año termina en el año calendario siguiente).
 */
export function computeFullTermProjection(inputs: BCInputs, admin: AdminConfig, totalYears = contractYears(inputs)): FullTermProjection {
  const superficie = inputs.superficie || 0;
  const ufBase = inputs.ufBase || 39485.65;
  const { starts, avgs } = calcUFExtended(ufBase, inputs.ufRates, totalYears);
  const gracia = inputs.graciaMeses || 0;

  const canonTiers = resolveCanonTiers(inputs);
  const canonUfForLeaseMonth = (leaseMonth: number): number => {
    const mesAbsoluto = leaseMonth + gracia;
    let v = canonTiers[0]?.totalUf ?? 0;
    for (const t of canonTiers) {
      if (t.fromMonth > mesAbsoluto) break;
      v = t.totalUf;
    }
    return v;
  };

  const mesesHastaFinDeAno = (iso: string): number => {
    const d = new Date(iso + "T00:00:00");
    if (Number.isNaN(d.getTime())) return 12;
    return Math.min(12, Math.max(0, 12 - d.getMonth()));
  };
  const mesesProporcionalesHastaFinDeAno = (iso: string): number => {
    const d = new Date(iso + "T00:00:00");
    if (Number.isNaN(d.getTime())) return 12;
    const mes = d.getMonth();
    const dia = d.getDate();
    const diasDelMes = new Date(d.getFullYear(), mes + 1, 0).getDate();
    const fraccionPrimerMes = Math.max(0, Math.min(1, (diasDelMes - dia + 1) / diasDelMes));
    const mesesCompletosRestantes = Math.max(0, 11 - mes);
    return Math.min(12, fraccionPrimerMes + mesesCompletosRestantes);
  };

  let dtCanonIso = inputs.inicio || "";
  if (inputs.inicio) {
    const dtCanon = new Date(inputs.inicio + "T00:00:00");
    dtCanon.setMonth(dtCanon.getMonth() + gracia);
    dtCanonIso = dtCanon.toISOString().slice(0, 10);
  }
  const mesesY1 = dtCanonIso ? mesesProporcionalesHastaFinDeAno(dtCanonIso) : 3;
  const mesesArr = [0, mesesY1, ...Array(Math.max(0, totalYears - 1)).fill(12)];

  const aperturaIso = inputs.apertura || dtCanonIso;
  const anoRenta = dtCanonIso ? new Date(dtCanonIso + "T00:00:00").getFullYear() : 0;
  const dApertura = new Date(aperturaIso + "T00:00:00");
  const anoApertura = Number.isNaN(dApertura.getTime()) ? anoRenta : dApertura.getFullYear();
  const mesesOperArr = [0];
  for (let i = 1; i <= totalYears; i++) {
    const anoCalendario = anoRenta + i - 1;
    mesesOperArr.push(anoCalendario < anoApertura ? 0 : anoCalendario > anoApertura ? 12 : mesesHastaFinDeAno(aperturaIso));
  }
  const mesesPersonal = Math.min(12, mesesOperArr[1] + 1);

  const lineas = (admin.invLineas[inputs.categoria] || admin.invLineas["Nuevo"]).filter((l) => l.activo);
  const ov = inputs.invOverrides || {};
  const garantiaUF = canonUfForLeaseMonth(1);
  let totalCapex = 0;
  let fisica = 0;
  for (const l of lineas) {
    let monto = 0;
    if (l.metodo === "uf_m2") monto = round((superficie * l.valor * ufBase) / 1e6, 2);
    else if (l.metodo === "auto") monto = round((garantiaUF * ufBase) / 1e6, 2);
    else monto = l.valor;
    if (ov[l.id] !== undefined) monto = ov[l.id];
    totalCapex += monto;
    if (l.id !== "inv" && l.id !== "gar") fisica += monto;
  }

  const gcomUF = inputs.gastoComunUf || 0;
  const fondoPromPct = (inputs.fondoPromocionPct || 0) / 100;

  let mesRentaCursor = 0;
  const canonUfMeses: number[][] = [];
  const canonUfPromedioArr = mesesArr.map((m, i) => {
    canonUfMeses.push([]);
    if (i === 0 || m <= 0) return 0;
    const mesesEnteros = Math.max(1, Math.round(m));
    for (let k = 1; k <= mesesEnteros; k++) canonUfMeses[i].push(canonUfForLeaseMonth(mesRentaCursor + k));
    mesRentaCursor += mesesEnteros;
    return sum(canonUfMeses[i]) / mesesEnteros;
  });
  const canonArr = canonUfPromedioArr.map((c, i) => (i === 0 ? 0 : round((-c * mesesArr[i] * avgs[i - 1]) / 1e6, 4)));
  const fondoPromocion = canonUfPromedioArr.map((c, i) => (i === 0 ? 0 : round((-c * fondoPromPct * mesesArr[i] * avgs[i - 1]) / 1e6, 4)));
  const gastoComun = mesesArr.map((m, i) => (i === 0 ? 0 : round((-gcomUF * superficie * m * avgs[i - 1]) / 1e6, 4)));

  const sf = inputs.scenario === "opt" ? 1.1 : inputs.scenario === "cons" ? 0.85 : 1.0;
  const v = inputs.ventaMes || [];
  const ventaVida = [v[0] ?? 60, v[1] ?? 80, v[2] ?? 90, v[3] ?? 95, v[4] ?? 99.75];
  // Venta mensual por AÑO DE OPERACIÓN (idx 0 = primeros 12 meses desde la
  // apertura). Años 1-5: el supuesto cargado, idéntico a computeBC. Después no
  // se congela: sigue creciendo a la última tasa de maduración cargada
  // ("Crec. Ventas %" del año 5, 3% por defecto). El crecimiento va por año de
  // operación, no calendario: si se aplicara sobre las ventas del año calendario
  // 5, que puede mezclar los años de operación 4 y 5, quedaría corto de ahí en
  // adelante.
  const lastGrowthRate = (inputs.ventaGrowthPct?.[inputs.ventaGrowthPct.length - 1] ?? 0) / 100;
  const tasaVida = (idx: number) => ventaVida[Math.min(idx, 4)] * Math.pow(1 + lastGrowthRate, Math.max(0, idx - 4));
  let vidaAcumulada = 0;
  const vidaInicio = [0];
  const ventasMes: number[][] = [[]];
  const ingresos = [0];
  for (let i = 1; i <= totalYears; i++) {
    const inicioAno = vidaAcumulada;
    const meses = Array.from({ length: mesesOperArr[i] }, (_, k) => tasaVida(Math.floor((inicioAno + k) / 12)) * sf);
    vidaInicio.push(inicioAno);
    ventasMes.push(meses);
    ingresos.push(round(sum(meses), 2));
    vidaAcumulada += meses.length;
  }

  const mDir = (inputs.margenDir || 0) / 100;
  const oDir = (inputs.otrosCostosDir || 0) / 100;
  const cVar = (inputs.costosVar || 0) / 100;
  const costoVentas = ingresos.map((x) => round(-x * (1 - mDir), 2));
  const otrosCostos = ingresos.map((x) => round(-x * oDir, 2));
  const costosVarArr = ingresos.map((x) => round(-x * cVar, 2));
  const margenCtrib = ingresos.map((x, i) => round(x + costoVentas[i] + otrosCostos[i] + costosVarArr[i], 2));

  const personalMensual = ((inputs.personalY1 || 0) * (inputs.costoPersonaMM || 0)) / 12;
  const personal = [0, -round(personalMensual * mesesPersonal, 2)];
  for (let i = 2; i <= totalYears; i++) {
    const ufPrev = starts[i - 2] || 0;
    const ufCur = starts[i - 1] || 0;
    const varUf = ufCur ? (ufCur - ufPrev) / ufCur : 0;
    personal.push(-round(personalMensual * 12 * (1 + varUf), 2));
  }
  const gralPct = (inputs.gralPct || 0) / 100;
  const tecPct = (inputs.tecPct || 0) / 100;
  const publicidad = ingresos.map(() => 0);
  const gastosGral = ingresos.map((x) => round(-Math.abs(x) * gralPct, 2));
  const tecnologia = ingresos.map((x) => round(-Math.abs(x) * tecPct, 2));
  // Mismo criterio que computeBC: monto fijo por mes de operación, reajustado
  // por la UF promedio del año relativa al año 1 (no crece con las ventas).
  const ocupMesMM = resolveOcupMesMM(inputs);
  const ocupacion = ingresos.map((_, i) =>
    i === 0 ? 0 : round(-ocupMesMM * mesesOperArr[i] * (avgs[0] ? avgs[i - 1] / avgs[0] : 1), 2),
  );

  // Mismo calendario de depreciación que computeBC (depreciationSchedule): solo
  // durante deprAnos años, no durante todo el contrato.
  const deprSched = depreciationSchedule(fisica, inputs.deprAnos || 1, totalYears);
  const depreciacion = deprSched.map((d) => (d === 0 ? 0 : -d));

  const gavs = ingresos.map((_, i) =>
    round(personal[i] + publicidad[i] + gastosGral[i] + tecnologia[i] + ocupacion[i] + canonArr[i] + fondoPromocion[i] + gastoComun[i], 2),
  );
  const ebitda = ingresos.map((_, i) => round(margenCtrib[i] + gavs[i], 2));
  const ebit = ebitda.map((x, i) => round(x + depreciacion[i], 2));
  const taxRate = (inputs.taxRate || 0) / 100;
  const impuesto = ebit.map((x) => round(-x * taxRate, 2));
  const udi = ebit.map((x) => round(x * (1 - taxRate), 2));

  const flujoOp = udi.map((x, i) => (i === 0 ? -totalCapex : round(x + deprSched[i], 2)));
  const payback = [flujoOp[0]];
  for (let i = 1; i <= totalYears; i++) payback.push(round(payback[i - 1] + flujoOp[i], 2));

  const tir = calcIRR(flujoOp);
  const van = round(calcNPV(flujoOp, (inputs.waccRate || 0) / 100), 1);
  const paybackAnio = payback.findIndex((x) => x >= 0);

  const years: FullTermYear[] = [];
  for (let i = 1; i <= totalYears; i++) {
    const arriendoTotal = Math.abs(canonArr[i]) + Math.abs(fondoPromocion[i]) + Math.abs(gastoComun[i]);
    years.push({
      year: i,
      mesesOperacion: mesesOperArr[i],
      ventasMes: ventasMes[i],
      vidaInicio: vidaInicio[i],
      mesesPersonal: i === 1 ? mesesPersonal : 12,
      canonUfMeses: canonUfMeses[i],
      mesesRenta: mesesArr[i],
      ventaMensualPromedio: mesesOperArr[i] > 0 ? ingresos[i] / mesesOperArr[i] : 0,
      ingresos: ingresos[i],
      margenCtrib: margenCtrib[i],
      personal: personal[i],
      gastosGral: gastosGral[i],
      tecnologia: tecnologia[i],
      ocupacion: ocupacion[i],
      canonArr: canonArr[i],
      fondoPromocion: fondoPromocion[i],
      gastoComun: gastoComun[i],
      canonUfM2: superficie > 0 ? canonUfPromedioArr[i] / superficie : 0,
      ebitda: ebitda[i],
      ebitdaPct: ingresos[i] ? ebitda[i] / ingresos[i] : 0,
      arriendoPct: ingresos[i] ? arriendoTotal / ingresos[i] : 0,
      depreciacion: depreciacion[i],
      ebit: ebit[i],
      impuesto: impuesto[i],
      udi: udi[i],
      flujoOp: flujoOp[i],
      flujoAcumulado: payback[i],
    });
  }

  return { anoRenta, totalYears, years, totalCapex, fisica, tir, van, paybackAnio };
}
