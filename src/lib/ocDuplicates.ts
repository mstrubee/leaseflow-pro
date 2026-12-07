import { supabase } from "@/integrations/supabase/client";

/**
 * Regla de negocio: una OC NO puede cargarse dos o más veces en un mismo local con el mismo monto.
 *
 * - Una OC puede ser multilocal: varias filas de purchase_orders con el MISMO order_number, cada una en
 *   un contrato (local) distinto, incluso con el mismo monto en cada local.
 * - Un mismo local puede tener más de una línea de la misma OC siempre que los montos sean distintos.
 * - Lo que NO se permite: misma OC + mismo local + mismo monto (suma el monto dos veces).
 *
 * Esta comprobación se hace antes de crear/editar; la base de datos tiene además un índice único
 * (ver la migración 20261207120000) como última barrera. El monto se compara en CLP redondeado.
 */

/** N° de OC tal como se guarda: sin espacios en los extremos. */
export const cleanOrderNumber = (value: string | null | undefined): string => (value ?? "").trim();

/** Monto en CLP redondeado a peso (misma cifra que usa el índice único de la base). */
export const roundClp = (value: number | null | undefined): number => Math.round(Number(value) || 0);

/** Un local (contrato) con el monto en CLP con el que se quiere cargar la OC. */
export interface OrderEntry {
  contractId: string | null | undefined;
  amountClp: number | null | undefined;
}

export const duplicateOrderMessage = (orderNumber: string, amountClp?: number): string =>
  `La OC ${cleanOrderNumber(orderNumber)} ya está cargada en este local` +
  (amountClp != null ? ` con el mismo monto ($${roundClp(amountClp).toLocaleString("es-CL")})` : "") +
  `. Una OC puede estar en varios locales, pero no repetirse con el mismo monto en un mismo local; si necesitas corregirla, edita la existente.`;

/**
 * Devuelve un mensaje de error si alguno de los `entries` (local + monto) ya existe como OC ACTIVA
 * (no eliminada) con ese número, o si no se pudo comprobar; null si se puede crear.
 * `excludeIds` deja fuera filas propias (al editar). Entradas sin local se omiten (OC de servicio).
 */
export async function checkOrderRepeated(
  orderNumber: string,
  entries: OrderEntry[],
  opts: { excludeIds?: string[] } = {},
): Promise<string | null> {
  const number = cleanOrderNumber(orderNumber);
  const wanted = entries.filter((e) => !!e.contractId);
  if (!number || wanted.length === 0) return null;

  const { data, error } = await supabase
    .from("purchase_orders")
    .select("id, contract_id, amount_clp")
    .eq("order_number", number)
    .is("deleted_at", null);
  if (error) {
    console.error("No se pudo comprobar si la OC ya existe:", error);
    return "No se pudo verificar si la OC ya existe. Intenta de nuevo para no duplicarla.";
  }

  const exclude = new Set(opts.excludeIds ?? []);
  const existing = (data || []).filter((o) => !exclude.has(o.id));
  for (const entry of wanted) {
    const target = roundClp(entry.amountClp);
    if (existing.some((o) => o.contract_id === entry.contractId && roundClp(o.amount_clp) === target)) {
      return duplicateOrderMessage(number, target);
    }
  }
  return null;
}

/** Traduce el error del índice único de la base (23505) a un mensaje claro; null si es otro error. */
export function duplicateOrderErrorFrom(error: { code?: string; message?: string } | null | undefined, orderNumber: string): string | null {
  if (!error) return null;
  if (error.code === "23505" && /order_number|purchase_orders/i.test(error.message ?? "")) return duplicateOrderMessage(orderNumber);
  return null;
}
