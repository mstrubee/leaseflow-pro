import { supabase } from "@/integrations/supabase/client";
import { deleteDistribution, syncPaymentSublines } from "@/lib/cebeDistributionStore";

/**
 * Autorización de Solicitudes de OC OPEX. Las reglas viven en la base (trigger
 * guard_oc_request_authorization): toda OPEX nueva nace "pending", solo el admin la
 * autoriza u observa, y un cambio de monto o proveedor la devuelve a "pending".
 * Las CAPEX siempre son "approved" (su autorización es sobre la línea de presupuesto).
 *
 * Una OPEX aprobada queda en "Aprobadas" hasta que alguien usa "Solicitar OC" (oc_requested_at);
 * recién entonces pasa a "Solicitudes de OC", y eso no se puede reversar.
 */
export type OCRequestAuthorizationStatus = "pending" | "observed" | "approved";

interface AuthorizationFields {
  authorization_status?: string | null;
  authorized_at?: string | null;
  opex_master_id?: string | null;
  budget_id?: string | null;
  oc_requested_at?: string | null;
  status?: string | null;
}

/** Sin columna (base sin la migración) se considera aprobada, como funcionaba antes. */
export const authorizationStatusOf = (r: AuthorizationFields | null | undefined): OCRequestAuthorizationStatus =>
  (r?.authorization_status as OCRequestAuthorizationStatus) || "approved";

export const isAwaitingAuthorization = (r: AuthorizationFields | null | undefined) =>
  authorizationStatusOf(r) !== "approved";

/** Aprobada y sin "Solicitar OC". Sin columna (base sin la migración) se considera ya solicitada. */
export const isAwaitingIssue = (r: AuthorizationFields | null | undefined) =>
  !!r && r.oc_requested_at === null && r.status !== "converted" && authorizationStatusOf(r) === "approved";

/** Todavía no llegó a "Solicitudes de OC": vive en "Solicita Autorización". */
export const isInAuthorizationStage = (r: AuthorizationFields | null | undefined) =>
  isAwaitingAuthorization(r) || isAwaitingIssue(r);

export const AWAITING_ISSUE_LABEL = "Aprobada: falta Solicitar OC";

export const AUTHORIZATION_LABEL: Record<OCRequestAuthorizationStatus, string> = {
  pending: "Pendiente de autorización",
  observed: "Observada",
  approved: "Autorizada",
};

export const SENT_TO_AUTHORIZATION_MESSAGE =
  'Quedó en "Solicita Autorización > OPEX". Cuando un administrador la apruebe, aparecerá en "Aprobadas" con el botón "Solicitar OC".';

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

/** Registra "Solicitar OC": solo una vez y solo sobre una solicitud aprobada (la base lo valida). */
export async function markOCRequestIssued(requestId: string) {
  const { data, error } = await supabase
    .from("oc_requests")
    .update({ oc_requested_at: new Date().toISOString() } as never)
    .eq("id", requestId)
    .eq("authorization_status" as never, "approved")
    .is("oc_requested_at" as never, null)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("La solicitud cambió mientras tanto, o no tienes permiso para solicitarla.");
}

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
