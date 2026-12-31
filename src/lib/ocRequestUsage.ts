import { supabase } from "@/integrations/supabase/client";
import { chunkArray } from "@/lib/supabasePaging";
import { scaleLineAmounts } from "@/lib/ocRequestLines";
import { fetchRequestLoads } from "@/lib/ocRequestLoads";

/** Estado de avance de una línea CAPEX con Solicitud de OC pendiente. Lo pone el sistema. */
export const OC_REQUESTED_STATUS = "OC Solicitada";

const normalize = (s: string) => s.trim().toLowerCase();
const round4 = (v: number) => Math.round(v * 10000) / 10000;

export interface PendingRequestRow {
  id: string;
  budget_line_id: string | null;
  amount_uf: number | null;
}

export interface RequestLineRow {
  oc_request_id: string;
  budget_line_id: string;
  amount_uf: number | null;
}

/** Lo que una solicitud pendiente ya tiene cargado en OC: total y por línea (UF). */
export interface LoadedUsage {
  totalUf: number;
  byLine: Record<string, number>;
}

/**
 * Descuenta de lo reservado lo que ya está en OC, para no restar dos veces. Primero en la misma
 * línea; lo que no calce (OC editada o sin líneas) se descuenta en proporción. El resultado suma
 * total de la solicitud − total cargado, nunca menos de 0.
 */
function subtractLoaded(entries: [string, number][], loaded: LoadedUsage): [string, number][] {
  let matched = 0;
  const left = { ...loaded.byLine };
  const rest = entries.map(([lineId, uf]): [string, number] => {
    const used = Math.min(uf, left[lineId] || 0);
    left[lineId] = (left[lineId] || 0) - used;
    matched += used;
    return [lineId, uf - used];
  });
  const restTotal = rest.reduce((sum, [, uf]) => sum + uf, 0);
  const unmatched = Math.max(0, loaded.totalUf - matched);
  const factor = restTotal > 0 ? Math.max(0, restTotal - unmatched) / restTotal : 0;
  return rest
    .map(([lineId, uf]): [string, number] => [lineId, round4(uf * factor)])
    .filter(([, uf]) => uf > 0);
}

/**
 * UF que cada línea tiene reservadas por Solicitudes de OC pendientes.
 *
 * Con filas en `oc_budget_lines` manda la tabla puente; si no, `budget_line_id` con el
 * total. Lo reservado suma siempre el total de la solicitud: se reparte en proporción a
 * la tabla puente, o en partes iguales si esta quedó en 0 (solicitudes antiguas).
 */
export function computeRequestUsage(
  requests: PendingRequestRow[],
  lineRows: RequestLineRow[],
  loadedByRequest: Record<string, LoadedUsage> = {},
): Record<string, number> {
  const rowsByRequest = new Map<string, RequestLineRow[]>();
  lineRows.forEach((r) => rowsByRequest.set(r.oc_request_id, [...(rowsByRequest.get(r.oc_request_id) ?? []), r]));

  const usage: Record<string, number> = {};
  const add = (lineId: string, uf: number) => {
    usage[lineId] = round4((usage[lineId] || 0) + uf);
  };

  requests.forEach((req) => {
    const rows = rowsByRequest.get(req.id);
    let entries: [string, number][] = [];
    if (rows?.length) {
      const amounts = scaleLineAmounts(rows.map((r) => ({ amountUf: r.amount_uf ?? 0 })), req.amount_uf ?? 0);
      entries = rows.map((r, i): [string, number] => [r.budget_line_id, amounts[i]]);
    } else if (req.budget_line_id) {
      entries = [[req.budget_line_id, req.amount_uf ?? 0]];
    }
    const loaded = loadedByRequest[req.id];
    (loaded ? subtractLoaded(entries, loaded) : entries).forEach(([lineId, uf]) => add(lineId, uf));
  });
  return usage;
}

/**
 * Reserva por línea de las Solicitudes pendientes, solo para las líneas pedidas.
 * `excludeRequestId`: la solicitud que se está editando, para que no se reste a sí misma.
 * Lanza si falla: sin este dato no se puede validar el disponible.
 */
export async function loadPendingRequestUsage(
  lineIds: string[],
  excludeRequestId?: string | null,
): Promise<Record<string, number>> {
  const ids = [...new Set(lineIds.filter(Boolean))];
  if (ids.length === 0) return {};

  const requestIds = new Set<string>();
  for (const chunk of chunkArray(ids, 100)) {
    const [direct, junction] = await Promise.all([
      supabase.from("oc_requests").select("id").in("budget_line_id", chunk).eq("status", "pending"),
      supabase.from("oc_budget_lines").select("oc_request_id").in("budget_line_id", chunk),
    ]);
    if (direct.error) throw direct.error;
    if (junction.error) throw junction.error;
    (direct.data || []).forEach((r) => requestIds.add(r.id));
    (junction.data || []).forEach((r) => r.oc_request_id && requestIds.add(r.oc_request_id));
  }
  if (excludeRequestId) requestIds.delete(excludeRequestId);

  const requests: PendingRequestRow[] = [];
  const lineRows: RequestLineRow[] = [];
  for (const chunk of chunkArray([...requestIds], 100)) {
    const [reqs, rows] = await Promise.all([
      supabase.from("oc_requests").select("id, budget_line_id, amount_uf").in("id", chunk).eq("status", "pending"),
      supabase.from("oc_budget_lines").select("oc_request_id, budget_line_id, amount_uf").in("oc_request_id", chunk),
    ]);
    if (reqs.error) throw reqs.error;
    if (rows.error) throw rows.error;
    requests.push(...(reqs.data || []));
    lineRows.push(...((rows.data || []) as RequestLineRow[]));
  }

  const usage = computeRequestUsage(requests, lineRows, await loadedUsageOf(requests.map((r) => r.id)));
  return Object.fromEntries(ids.filter((id) => id in usage).map((id) => [id, usage[id]]));
}

/**
 * UF que CADA solicitud imputa a una línea, con las mismas reglas con que se descuenta del disponible.
 * No leer `oc_budget_lines.amount_uf` directo: en solicitudes antiguas quedó en 0.
 */
export async function loadRequestAmountsForLine(requestIds: string[], lineId: string): Promise<Record<string, number>> {
  if (requestIds.length === 0) return {};
  const [reqs, rows] = await Promise.all([
    supabase.from("oc_requests").select("id, budget_line_id, amount_uf, status").in("id", requestIds),
    supabase.from("oc_budget_lines").select("oc_request_id, budget_line_id, amount_uf").in("oc_request_id", requestIds),
  ]);
  if (reqs.error) throw reqs.error;
  if (rows.error) throw rows.error;
  const loaded = await loadedUsageOf((reqs.data || []).filter((r) => r.status === "pending").map((r) => r.id));
  const lineRows = (rows.data || []) as RequestLineRow[];
  return Object.fromEntries(
    (reqs.data || []).map((r) => [
      r.id,
      computeRequestUsage([r], lineRows.filter((x) => x.oc_request_id === r.id), loaded)[lineId] ?? 0,
    ]),
  );
}

/** Lo ya cargado en OC de cada solicitud (solo las que tienen alguna). */
async function loadedUsageOf(requestIds: string[]): Promise<Record<string, LoadedUsage>> {
  const loads = await fetchRequestLoads(requestIds);
  if (!loads?.length) return {};

  const requestOfOrder = new Map(loads.map((l) => [l.id, l.oc_request_id]));
  const result: Record<string, LoadedUsage> = {};
  loads.forEach((l) => {
    result[l.oc_request_id] ??= { totalUf: 0, byLine: {} };
    result[l.oc_request_id].totalUf += l.amount_uf || 0;
  });
  for (const chunk of chunkArray([...requestOfOrder.keys()], 100)) {
    const { data, error } = await supabase
      .from("purchase_order_budget_lines")
      .select("purchase_order_id, budget_line_id, amount_uf")
      .in("purchase_order_id", chunk);
    if (error) throw error;
    (data || []).forEach((row) => {
      const { byLine } = result[requestOfOrder.get(row.purchase_order_id) as string];
      byLine[row.budget_line_id] = (byLine[row.budget_line_id] || 0) + (row.amount_uf || 0);
    });
  }
  return result;
}

/** Líneas CAPEX de unas solicitudes. Se llama ANTES de eliminarlas o reasignarlas. */
export async function loadRequestLineIds(requestIds: string[]): Promise<string[]> {
  if (requestIds.length === 0) return [];
  const [direct, junction] = await Promise.all([
    supabase.from("oc_requests").select("budget_line_id").in("id", requestIds),
    supabase.from("oc_budget_lines").select("budget_line_id").in("oc_request_id", requestIds),
  ]);
  return [...new Set([...(direct.data || []), ...(junction.data || [])]
    .map((r) => r.budget_line_id)
    .filter((id): id is string => !!id))];
}

/** Id del estado "OC Solicitada"; lo crea la primera vez si nadie lo configuró. */
async function requestedStatusId(statuses: { id: string; name: string }[]): Promise<string | null> {
  const found = statuses.find((s) => normalize(s.name) === normalize(OC_REQUESTED_STATUS));
  if (found) return found.id;
  const { data, error } = await supabase
    .from("budget_line_progress_statuses" as never)
    .insert({ name: OC_REQUESTED_STATUS, color: "purple", is_selectable: false, display_order: 90 } as never)
    .select("id")
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

/**
 * Deja el estado de avance de las líneas acorde a sus Solicitudes de OC:
 * con solicitud pendiente → "OC Solicitada"; si estaba en "OC Solicitada" y ya no tiene
 * ninguna → "Con OC", "OC Requerida" (si queda un requerimiento) o "Sin estado".
 *
 * `onlyEmpty`: solo completa líneas "Sin estado" (reparación de datos antiguos al abrir
 * un presupuesto, sin pisar estados puestos a mano).
 *
 * @returns cuántas líneas cambiaron. Lanza si falta permiso para editarlas (salvo con
 * `onlyEmpty`, que es una reparación silenciosa).
 */
export async function syncBudgetLineRequestStatus(
  lineIds: string[],
  { onlyEmpty = false }: { onlyEmpty?: boolean } = {},
): Promise<number> {
  const ids = [...new Set(lineIds.filter(Boolean))];
  if (ids.length === 0) return 0;

  const usage = await loadPendingRequestUsage(ids);
  const { data: statusData, error: statusError } = await supabase
    .from("budget_line_progress_statuses" as never)
    .select("id, name");
  if (statusError) throw statusError;
  const statuses = (statusData || []) as unknown as { id: string; name: string }[];
  const idOf = (name: string) => statuses.find((s) => normalize(s.name) === normalize(name))?.id ?? null;

  const lines: { id: string; progress_status_id: string | null }[] = [];
  for (const chunk of chunkArray(ids, 100)) {
    const { data, error } = await supabase
      .from("budget_lines")
      .select("id, progress_status_id" as "*")
      .in("id", chunk);
    if (error) throw error;
    lines.push(...((data || []) as unknown as typeof lines));
  }

  const requestedId = lines.some((l) => usage[l.id] !== undefined)
    ? await requestedStatusId(statuses)
    : idOf(OC_REQUESTED_STATUS);
  if (!requestedId) return 0;

  const toRequest = lines.filter(
    (l) => usage[l.id] !== undefined && l.progress_status_id !== requestedId && (!onlyEmpty || !l.progress_status_id),
  ).map((l) => l.id);
  const toRelease = onlyEmpty
    ? []
    : lines.filter((l) => usage[l.id] === undefined && l.progress_status_id === requestedId).map((l) => l.id);

  const byTarget = new Map<string | null, string[]>();
  const assign = (target: string | null, lineId: string) => byTarget.set(target, [...(byTarget.get(target) ?? []), lineId]);
  toRequest.forEach((id) => assign(requestedId, id));

  if (toRelease.length > 0) {
    const [orders, junction, quotations] = await Promise.all([
      supabase.from("purchase_orders").select("budget_line_id").in("budget_line_id", toRelease).is("deleted_at", null),
      supabase.from("purchase_order_budget_lines").select("budget_line_id, purchase_orders!inner(deleted_at)")
        .in("budget_line_id", toRelease).is("purchase_orders.deleted_at", null),
      supabase.from("oc_quotations" as never).select("budget_line_id").in("budget_line_id", toRelease),
    ]);
    const failed = [orders, junction, quotations].find((r) => r.error);
    if (failed) throw failed.error;
    const withOrder = new Set([...(orders.data || []), ...(junction.data || [])].map((r) => r.budget_line_id));
    const withQuotation = new Set(
      ((quotations.data || []) as unknown as { budget_line_id: string }[]).map((r) => r.budget_line_id),
    );
    toRelease.forEach((id) => assign(
      withOrder.has(id) ? idOf("con oc") : withQuotation.has(id) ? idOf("oc requerida") : null,
      id,
    ));
  }

  let changed = 0;
  for (const [target, targetIds] of byTarget) {
    // RLS no devuelve error cuando bloquea un UPDATE: se cuentan las filas afectadas.
    const { data, error } = await supabase
      .from("budget_lines")
      .update({ progress_status_id: target } as never)
      .in("id", targetIds)
      .select("id");
    if (error) throw error;
    changed += data?.length ?? 0;
    if (!onlyEmpty && (data?.length ?? 0) !== targetIds.length) {
      throw new Error("Sin permiso para cambiar el estado de las líneas CAPEX");
    }
  }
  return changed;
}

/**
 * Igual que la anterior para usar después de una operación que YA quedó guardada: un
 * fallo aquí no debe hacer creer que no se guardó, así que solo devuelve false.
 */
export async function trySyncBudgetLineRequestStatus(lineIds: string[]): Promise<boolean> {
  try {
    await syncBudgetLineRequestStatus(lineIds);
    return true;
  } catch (error) {
    console.error("No se pudo actualizar el estado 'OC Solicitada' de las líneas:", error);
    return false;
  }
}
