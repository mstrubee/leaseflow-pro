import { supabase } from "@/integrations/supabase/client";
import { deleteDistribution, syncPaymentSublines } from "@/lib/cebeDistributionStore";

/**
 * Autorización de Solicitudes de OC OPEX. Las reglas viven en la base (trigger
 * guard_oc_request_authorization): toda OPEX nueva nace "pending", solo el admin la
 * autoriza u observa, y un cambio de monto o proveedor la devuelve a "pending".
 * Las CAPEX siempre son "approved" (su autorización es sobre la línea de presupuesto).
 */
export type OCRequestAuthorizationStatus = "pending" | "observed" | "approved";

interface AuthorizationFields {
  authorization_status?: string | null;
  authorized_at?: string | null;
  opex_master_id?: string | null;
  budget_id?: string | null;
}

/** Sin columna (base sin la migración) se considera aprobada, como funcionaba antes. */
export const authorizationStatusOf = (r: AuthorizationFields | null | undefined): OCRequestAuthorizationStatus =>
  (r?.authorization_status as OCRequestAuthorizationStatus) || "approved";

export const isAwaitingAuthorization = (r: AuthorizationFields | null | undefined) =>
  authorizationStatusOf(r) !== "approved";

export const AUTHORIZATION_LABEL: Record<OCRequestAuthorizationStatus, string> = {
  pending: "Pendiente de autorización",
  observed: "Observada",
  approved: "Autorizada",
};

export const SENT_TO_AUTHORIZATION_MESSAGE =
  'Quedó en "Solicita Autorización > OPEX". Podrás descargar el formato cuando un administrador la apruebe.';

/** Solicitud OPEX (vs. CAPEX) para separar las subsecciones de /purchase-orders. */
export const isOpexOCRequest = (r: AuthorizationFields, opexBudgetIds: ReadonlySet<string>) =>
  !!r.opex_master_id ||
  (!!r.budget_id && opexBudgetIds.has(r.budget_id)) ||
  !!r.authorized_at ||
  isAwaitingAuthorization(r);

async function updateRequest(requestId: string, values: Record<string, unknown>) {
  const { data, error } = await supabase
    .from("oc_requests")
    .update(values as never)
    .eq("id", requestId)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  // RLS no devuelve error cuando bloquea un UPDATE: simplemente no afecta filas.
  if (!data) throw new Error("No tienes permiso para modificar esta solicitud.");
  return data;
}

export const observeOCRequest = (requestId: string, note: string) =>
  updateRequest(requestId, { authorization_status: "observed", observation_note: note.trim() || null });

export const resubmitOCRequest = (requestId: string) =>
  updateRequest(requestId, { authorization_status: "pending" });

/**
 * Autoriza confirmando el local. Si el admin lo cambia, se descarta lo que era propio
 * del local anterior: la distribución por CEBE (se vuelve a pedir al cargar la OC) y
 * los FORMs de mantención asignados.
 */
export async function approveOCRequest(
  requestId: string,
  newLocal?: { contractId: string; contractName: string; previousContractName: string; projectName: string },
) {
  const values: Record<string, unknown> = { authorization_status: "approved" };
  if (newLocal) {
    values.contract_id = newLocal.contractId;
    if (newLocal.projectName === newLocal.previousContractName) values.project_name = newLocal.contractName;
  }
  const updated = await updateRequest(requestId, values);

  if (newLocal) {
    const ref = { kind: "request" as const, contractId: newLocal.contractId, id: requestId };
    await deleteDistribution(ref);
    await syncPaymentSublines(ref);
    const { error } = await supabase
      .from("oc_request_forms")
      .delete()
      .eq("oc_request_id", requestId)
      .not("maintenance_form_id", "is", null);
    if (error) throw error;
  }
  return updated;
}
