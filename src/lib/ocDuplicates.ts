import { supabase } from "@/integrations/supabase/client";

/**
 * Regla de negocio: una OC (su N° de orden) NO puede cargarse dos o más veces.
 *
 * Una OC multilocal vive en varias filas de purchase_orders con el MISMO order_number, pero cada una
 * en un contrato DISTINTO. Dos filas con el mismo N° en el mismo contrato (o una OC "nueva" con un N°
 * que ya existe) es una carga duplicada: suma el monto dos veces y además hace que el dashboard la
 * muestre como "Multilocal". Esta comprobación se hace antes de crear/renombrar; la base de datos
 * tiene además un índice único (ver la migración 20261207120000) como última barrera.
 */

/** N° de OC tal como se guarda: sin espacios en los extremos. */
export const cleanOrderNumber = (value: string | null | undefined): string => (value ?? "").trim();

export const duplicateOrderMessage = (orderNumber: string): string =>
  `La OC ${cleanOrderNumber(orderNumber)} ya está cargada. Una OC no puede cargarse dos veces; si necesitas corregirla, edita la existente.`;

/**
 * ¿Ya existe una OC ACTIVA (no eliminada) con ese número? `excludeIds` deja fuera filas propias
 * (al editar). Si la consulta falla devuelve `null`: quien llama decide (se bloquea, por seguridad,
 * porque no se pudo comprobar).
 */
export async function findActiveOrdersByNumber(
  orderNumber: string,
  opts: { excludeIds?: string[] } = {},
): Promise<{ id: string; contract_id: string | null }[] | null> {
  const number = cleanOrderNumber(orderNumber);
  if (!number) return [];
  const { data, error } = await supabase
    .from("purchase_orders")
    .select("id, contract_id")
    .eq("order_number", number)
    .is("deleted_at", null);
  if (error) {
    console.error("No se pudo comprobar si la OC ya existe:", error);
    return null;
  }
  const exclude = new Set(opts.excludeIds ?? []);
  return (data || []).filter((o) => !exclude.has(o.id));
}

/**
 * Devuelve un mensaje de error si la OC ya está cargada (o no se pudo comprobar), o null si el
 * número está libre y se puede crear.
 */
export async function checkOrderNumberFree(
  orderNumber: string,
  opts: { excludeIds?: string[] } = {},
): Promise<string | null> {
  const found = await findActiveOrdersByNumber(orderNumber, opts);
  if (found === null) return "No se pudo verificar si la OC ya existe. Intenta de nuevo para no duplicarla.";
  return found.length > 0 ? duplicateOrderMessage(orderNumber) : null;
}

/**
 * ¿Ya hay una OC ACTIVA con este número en este local (contrato)? Se usa al restaurar una OC eliminada:
 * otras filas del mismo número en OTROS locales son normales (OC multilocal). Devuelve un mensaje si el
 * número ya está en el local (o no se pudo comprobar), o null si se puede restaurar.
 */
export async function checkOrderInLocalFree(
  orderNumber: string,
  contractId: string,
  opts: { excludeIds?: string[] } = {},
): Promise<string | null> {
  const found = await findActiveOrdersByNumber(orderNumber, opts);
  if (found === null) return "No se pudo verificar si la OC ya existe. Intenta de nuevo para no duplicarla.";
  return found.some((o) => o.contract_id === contractId) ? duplicateOrderMessage(orderNumber) : null;
}

/** Traduce el error del índice único de la base (23505) a un mensaje claro; null si es otro error. */
export function duplicateOrderErrorFrom(error: { code?: string; message?: string } | null | undefined, orderNumber: string): string | null {
  if (!error) return null;
  if (error.code === "23505" && /order_number|purchase_orders/i.test(error.message ?? "")) return duplicateOrderMessage(orderNumber);
  return null;
}
