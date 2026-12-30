import { supabase } from "@/integrations/supabase/client";
import { saveDistribution } from "@/lib/cebeDistributionStore";
import type { DistRow } from "@/lib/cebeDistribution";
import { syncBudgetLineOcStatus } from "@/lib/budgetLineOcStatus";
import { checkOrderNumberFree, cleanOrderNumber } from "@/lib/ocDuplicates";
import { insertPurchaseOrderLines, loadOCRequestLineAllocations, scaleLineAmounts } from "@/lib/ocRequestLines";
import { isRequestCovered, type RequestLoad } from "@/lib/ocRequestLoads";
import { loadRequestLineIds, trySyncBudgetLineRequestStatus } from "@/lib/ocRequestUsage";
import { uploadFileToMultipleContracts } from "@/lib/repositoryBackup";
import type { RequestCoContext } from "@/hooks/useRequestCoContext";

export interface NewRequestLoad {
  contractId: string;
  coOrder: { id: string; co_number: string } | null;
  orderNumber: string;
  amountClp: number;
  file: File;
  supplierId: string | null;
  supplierName: string | null;
  /** Distribución por CEBE de la OC (local mixto); null si no aplica. */
  distribution: DistRow[] | null;
  /** UF del día, para solicitudes antiguas sin UF guardada. */
  ufValue: number;
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;
export const loadedClpOf = (loads: RequestLoad[]) => loads.reduce((sum, l) => sum + (l.amount_clp || 0), 0);
export const requestClpOf = (context: RequestCoContext) => context.contracts.reduce((sum, c) => sum + c.requestClp, 0);

/** Marca la solicitud como convertida (ya no habrá más OC) y libera lo que seguía reservado. */
export async function closeRequest(requestId: string, lastOrderId: string): Promise<void> {
  const lineIds = await loadRequestLineIds([requestId]);
  // `.select("id")`: si RLS filtra la fila no hay error, solo 0 filas.
  const { data, error } = await supabase
    .from("oc_requests")
    .update({ status: "converted", purchase_order_id: lastOrderId })
    .eq("id", requestId)
    .select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("No tienes permiso para marcar la solicitud como convertida. Avísale al administrador.");
  await trySyncBudgetLineRequestStatus(lineIds);
}

/**
 * Crea UNA de las OC de una solicitud, cargada a una Orden CO. La solicitud queda pendiente hasta
 * que las OC cubran lo solicitado. `warnings` son fallos posteriores a la creación de la OC: no se
 * lanzan para que el usuario no la vuelva a cargar.
 */
export async function createRequestLoad(
  context: RequestCoContext,
  load: NewRequestLoad,
): Promise<{ closed: boolean; remainingClp: number; warnings: string[] }> {
  const { request, isMultiContract, loads } = context;
  const orderNumber = cleanOrderNumber(load.orderNumber);

  // Una OC multilocal comparte número entre locales: las de esta solicitud en OTRO local no estorban.
  const duplicate = await checkOrderNumberFree(orderNumber, {
    excludeIds: loads.filter((l) => l.contract_id !== load.contractId).map((l) => l.id),
  });
  if (duplicate) throw new Error(duplicate);

  const upload = await uploadFileToMultipleContracts(load.file, [load.contractId], orderNumber);
  if (!upload.primaryUrl) throw new Error(upload.failed[0]?.error || "No se pudo subir el archivo PDF de la OC");

  const allLines = await loadOCRequestLineAllocations(request);
  const lines = allLines.filter((l) => l.contractId === load.contractId);

  const totalClp = requestClpOf(context);
  const loadedClp = loadedClpOf(loads);
  const loadedUf = loads.reduce((sum, l) => sum + (l.amount_uf || 0), 0);
  // La OC que completa el total toma el resto exacto en UF, sin arrastrar redondeos.
  const amountUf = load.amountClp === totalClp - loadedClp
    ? round4(Math.max(0, request.amount_uf - loadedUf))
    : round4(load.amountClp / (request.uf_value_at_entry || load.ufValue));

  const { data: order, error } = await supabase
    .from("purchase_orders")
    .insert({
      contract_id: load.contractId,
      budget_id: lines[0]?.budgetId ?? (allLines.length === 0 ? request.budget_id : null),
      ...(lines.length > 0 && { budget_line_id: lines[0].lineId, budget_classification: "CAPEX" as const }),
      order_number: orderNumber,
      supplier_id: load.supplierId,
      supplier_name: load.supplierName,
      description: request.description,
      amount_uf: amountUf,
      amount_clp: load.amountClp,
      input_currency: "CLP",
      uf_value_at_entry: request.uf_value_at_entry || load.ufValue,
      year: request.year,
      status: "abierta",
      attachment_url: upload.primaryUrl,
      is_multi_contract: isMultiContract,
      oc_request_id: request.id,
      co_order_id: load.coOrder?.id ?? null,
      co_number: load.coOrder?.co_number ?? null,
    })
    .select("id")
    .single();
  if (error) throw error;

  const warnings: string[] = [];
  const attempt = async (message: string, action: () => PromiseLike<unknown>) => {
    try {
      await action();
    } catch (e) {
      console.error(message, e);
      warnings.push(message);
    }
  };

  await attempt("La OC quedó sin sus líneas de presupuesto.", () =>
    insertPurchaseOrderLines(order.id, lines, scaleLineAmounts(lines, amountUf)));
  if (isMultiContract) {
    await attempt("La OC quedó sin su asignación por contrato.", async () => {
      const { error: allocError } = await supabase.from("purchase_order_contract_allocations").insert({
        purchase_order_id: order.id,
        contract_id: load.contractId,
        amount_uf: amountUf,
        amount_clp: load.amountClp,
      });
      if (allocError) throw allocError;
    });
  }
  if (load.distribution) {
    await attempt("La OC quedó sin distribución por CEBE.", () =>
      saveDistribution({ kind: "order", contractId: load.contractId, id: order.id }, load.distribution as DistRow[], load.amountClp));
  }
  if (lines.length > 0) {
    await attempt("No se actualizó el estado de las líneas.", () =>
      syncBudgetLineOcStatus({ addedLineIds: lines.map((l) => l.lineId) }));
  }

  const remainingClp = totalClp - loadedClp - load.amountClp;
  let closed = isRequestCovered(totalClp, loadedClp + load.amountClp, loads.length + 1);
  if (closed) {
    try {
      await closeRequest(request.id, order.id);
    } catch (e) {
      closed = false;
      warnings.push(e instanceof Error ? e.message : "No se pudo cerrar la solicitud.");
    }
  } else {
    await trySyncBudgetLineRequestStatus(allLines.map((l) => l.lineId));
  }
  return { closed, remainingClp, warnings };
}
