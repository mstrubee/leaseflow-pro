import { supabase } from "@/integrations/supabase/client";
import { chunkArray } from "@/lib/supabasePaging";
import { fetchCoOrders } from "@/hooks/useContractCoOrders";

// OC cargadas a una Solicitud de OC. Una solicitud puede recibir varias, cada una asociada a una
// Orden CO (purchase_orders.oc_request_id / co_order_id / co_number).

/** Una OC activa cargada a una solicitud. */
export interface RequestLoad {
  id: string;
  oc_request_id: string;
  contract_id: string;
  co_order_id: string | null;
  co_number: string | null;
  order_number: string;
  amount_uf: number;
  amount_clp: number;
}

/** La base todavía no tiene las columnas nuevas (migración sin aplicar). */
const isMissingColumn = (error: { code?: string } | null) =>
  error?.code === "42703" || error?.code === "PGRST204";

/**
 * OC activas cargadas a las solicitudes pedidas. Devuelve null si la base todavía no tiene las
 * columnas (todo sigue funcionando como antes). Lanza ante cualquier otro error: sin este dato se
 * reservaría o cargaría de más.
 */
export async function fetchRequestLoads(requestIds: string[]): Promise<RequestLoad[] | null> {
  const loads: RequestLoad[] = [];
  for (const chunk of chunkArray([...new Set(requestIds.filter(Boolean))], 100)) {
    const { data, error } = await supabase
      .from("purchase_orders")
      .select("id, oc_request_id, contract_id, co_order_id, co_number, order_number, amount_uf, amount_clp")
      .in("oc_request_id", chunk)
      .is("deleted_at", null)
      .order("created_at", { ascending: true });
    if (isMissingColumn(error)) return null;
    if (error) throw error;
    loads.push(...((data || []) as RequestLoad[]));
  }
  return loads;
}

/** Pesos ya cargados contra cada Orden CO (todas las OC activas, de cualquier solicitud). */
export async function fetchCoUsageClp(coOrderIds: string[]): Promise<Record<string, number>> {
  const usage: Record<string, number> = {};
  if (coOrderIds.length === 0) return usage;
  const { data, error } = await supabase
    .from("purchase_orders")
    .select("co_order_id, amount_clp")
    .in("co_order_id", coOrderIds)
    .is("deleted_at", null);
  if (error) throw error;
  (data || []).forEach((o) => {
    if (o.co_order_id) usage[o.co_order_id] = (usage[o.co_order_id] || 0) + (o.amount_clp || 0);
  });
  return usage;
}

/**
 * ¿Las OC cargadas ya cubren lo solicitado? Se tolera 1 peso por OC, que es lo que puede
 * desviar el redondeo al repartir.
 */
export const isRequestCovered = (requestClp: number, loadedClp: number, loadCount: number): boolean =>
  loadCount > 0 && loadedClp >= Math.round(requestClp) - loadCount;

/**
 * Guarda en una OC recién creada de qué solicitud viene y, si el contrato tiene exactamente UNA
 * Orden CO (CAPEX), a cuál se carga. Con 2 o más se elige a mano (LoadOCByCoDialog).
 * No lanza: la OC ya está creada y este dato no puede hacer fallar la conversión.
 */
export async function tryLinkPurchaseOrderToRequest(
  purchaseOrderId: string,
  requestId: string,
  contractId: string,
  isOpex: boolean,
): Promise<void> {
  try {
    const orders = isOpex ? [] : await fetchCoOrders(contractId);
    const only = orders.length === 1 ? orders[0] : null;
    const { error } = await supabase
      .from("purchase_orders")
      .update({ oc_request_id: requestId, ...(only && { co_order_id: only.id, co_number: only.co_number }) })
      .eq("id", purchaseOrderId);
    if (error && !isMissingColumn(error)) throw error;
  } catch (error) {
    console.error("No se pudo vincular la OC con su solicitud / Orden CO:", error);
  }
}
