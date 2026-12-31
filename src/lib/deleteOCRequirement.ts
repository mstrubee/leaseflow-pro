import { supabase } from "@/integrations/supabase/client";
import { deleteDistribution } from "@/lib/cebeDistributionStore";

/** Estados de avance que pone un Requerimiento de OC ("Guardar" / "Guardar temporalmente"). */
const REQUIREMENT_STATUSES = ["oc requerida", "cotizado"];

/**
 * Elimina un Requerimiento de OC Pendiente y libera sus líneas CAPEX: vuelven a "Sin
 * Cotización" (o "Con OC" si ya tienen una), salvo las que sigan en otro requerimiento
 * pendiente. Lanza sin borrar nada si ya fue convertido o no se pueden liberar las líneas.
 */
export async function deleteOCRequirement(quotationNumber: string): Promise<void> {
  const { data: converted, error: convertedError } = await supabase
    .from("oc_requests")
    .select("id")
    .eq("source_quotation_number", quotationNumber)
    .limit(1);
  if (convertedError) throw convertedError;
  if (converted?.length) {
    throw new Error("Este requerimiento ya fue convertido en Solicitud de OC: no se puede eliminar.");
  }

  const { data: ownRows, error: ownError } = await supabase
    .from("oc_quotations")
    .select("budget_line_id")
    .eq("quotation_number", quotationNumber);
  if (ownError) throw ownError;
  const lineIds = [...new Set((ownRows || []).map((r) => r.budget_line_id))];
  if (lineIds.length === 0) return;

  const [linesRes, statusesRes, otherRes, ordersRes, junctionRes] = await Promise.all([
    supabase.from("budget_lines").select("id, progress_status_id").in("id", lineIds),
    supabase.from("budget_line_progress_statuses").select("id, name"),
    supabase.from("oc_quotations").select("budget_line_id, quotation_number").in("budget_line_id", lineIds)
      .neq("quotation_number", quotationNumber),
    supabase.from("purchase_orders").select("budget_line_id").in("budget_line_id", lineIds).is("deleted_at", null),
    supabase.from("purchase_order_budget_lines").select("budget_line_id, purchase_orders!inner(deleted_at)")
      .in("budget_line_id", lineIds).is("purchase_orders.deleted_at", null),
  ]);
  const failed = [linesRes, statusesRes, otherRes, ordersRes, junctionRes].find((r) => r.error);
  if (failed) throw failed.error;

  // Líneas retenidas por otro requerimiento que aún no se convierte.
  const otherNumbers = [...new Set((otherRes.data || []).map((r) => r.quotation_number))];
  const otherConverted = new Set<string>();
  if (otherNumbers.length > 0) {
    const { data, error } = await supabase
      .from("oc_requests")
      .select("source_quotation_number")
      .in("source_quotation_number", otherNumbers);
    if (error) throw error;
    (data || []).forEach((r) => r.source_quotation_number && otherConverted.add(r.source_quotation_number));
  }
  const held = new Set(
    (otherRes.data || []).filter((r) => !otherConverted.has(r.quotation_number)).map((r) => r.budget_line_id),
  );

  const statusName = new Map((statusesRes.data || []).map((s) => [s.id, s.name.trim().toLowerCase()]));
  const conOcId = (statusesRes.data || []).find((s) => s.name.trim().toLowerCase() === "con oc")?.id ?? null;
  const withOrder = new Set(
    [...(ordersRes.data || []), ...(junctionRes.data || [])].map((r) => r.budget_line_id),
  );
  const toRelease = (linesRes.data || []).filter(
    (l) => !held.has(l.id) && REQUIREMENT_STATUSES.includes(statusName.get(l.progress_status_id ?? "") ?? ""),
  );

  const restore = async () => {
    for (const line of toRelease) {
      await supabase.from("budget_lines").update({ progress_status_id: line.progress_status_id }).eq("id", line.id);
    }
  };

  // Primero se liberan las líneas: si no hay permiso, no se borra nada.
  const byTarget = new Map<string | null, string[]>();
  toRelease.forEach((l) => {
    const target = withOrder.has(l.id) ? conOcId : null;
    byTarget.set(target, [...(byTarget.get(target) ?? []), l.id]);
  });
  for (const [target, ids] of byTarget) {
    const { data, error } = await supabase
      .from("budget_lines")
      .update({ progress_status_id: target })
      .in("id", ids)
      .select("id");
    // RLS no devuelve error cuando bloquea un UPDATE: simplemente no afecta filas.
    if (error || (data?.length ?? 0) !== ids.length) {
      await restore();
      throw error ?? new Error("No tienes permiso para liberar las líneas CAPEX: no se eliminó nada.");
    }
  }

  const { data: deleted, error: deleteError } = await supabase
    .from("oc_quotations")
    .delete()
    .eq("quotation_number", quotationNumber)
    .select("id");
  if (deleteError || !deleted?.length) {
    await restore();
    throw deleteError ?? new Error("No tienes permiso para eliminar este requerimiento.");
  }

  // Plan de pagos y distribución por CEBE se atan por quotation_number (sin FK).
  const { error: plansError } = await supabase.from("oc_payment_plans").delete().eq("quotation_number", quotationNumber);
  if (plansError) console.error("No se pudo borrar el plan de pagos del requerimiento:", plansError);
  await deleteDistribution({ kind: "requirement", contractId: "", id: quotationNumber }).catch((e) =>
    console.error("No se pudo borrar la distribución por CEBE del requerimiento:", e),
  );
}
