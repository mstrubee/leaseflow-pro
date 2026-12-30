import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { fetchCoOrders } from "@/hooks/useContractCoOrders";
import type { CoOrder } from "@/lib/coOrders";
import { fetchCoUsageClp, fetchRequestLoads, type RequestLoad } from "@/lib/ocRequestLoads";

export interface CoContextContract {
  contractId: string;
  contractName: string;
  /** Pesos de la solicitud que corresponden a este contrato. */
  requestClp: number;
  orders: CoOrder[];
}

export interface RequestCoContext {
  request: {
    id: string;
    request_number: string;
    contract_id: string;
    budget_id: string | null;
    budget_line_id: string | null;
    line_name: string;
    description: string | null;
    amount_uf: number;
    amount_clp: number | null;
    uf_value_at_entry: number | null;
    input_currency: string | null;
    supplier_id: string | null;
    supplier_name: string | null;
    year: number;
    status: string;
  };
  isMultiContract: boolean;
  contracts: CoContextContract[];
  loads: RequestLoad[];
  /** Pesos ya cargados contra cada Orden CO. */
  usedByCo: Record<string, number>;
}

async function loadContext(requestId: string): Promise<RequestCoContext | null> {
  const { data: request, error } = await supabase.from("oc_requests").select("*").eq("id", requestId).single();
  if (error) throw error;
  // Las Órdenes CO son del CAPEX.
  if (request.status !== "pending" || request.opex_master_id) return null;
  if (request.budget_id) {
    const { data: budget, error: budgetError } = await supabase
      .from("contract_budgets").select("budget_type").eq("id", request.budget_id).maybeSingle();
    if (budgetError) throw budgetError;
    if (budget?.budget_type === "opex") return null;
  }

  const loads = await fetchRequestLoads([requestId]);
  if (loads === null) return null;

  const { data: allocations, error: allocError } = await supabase
    .from("oc_request_contract_allocations")
    .select("contract_id, amount_uf, amount_clp")
    .eq("oc_request_id", requestId);
  if (allocError) throw allocError;
  const ufAtEntry = request.uf_value_at_entry || 0;
  const shares = allocations?.length
    ? allocations.map((a) => ({
        contractId: a.contract_id,
        requestClp: Math.round(a.amount_clp ?? a.amount_uf * ufAtEntry),
      }))
    : [{ contractId: request.contract_id, requestClp: Math.round(request.amount_clp ?? request.amount_uf * ufAtEntry) }];

  const [names, ...orders] = await Promise.all([
    supabase.from("contracts").select("id, name").in("id", shares.map((s) => s.contractId)),
    ...shares.map((s) => fetchCoOrders(s.contractId)),
  ]);
  const nameById = new Map((names.data || []).map((c) => [c.id, c.name]));
  const contracts = shares.map((s, i) => ({
    ...s,
    contractName: nameById.get(s.contractId) || "Contrato",
    orders: orders[i],
  }));

  // Con una sola Orden CO no hay nada que elegir: rige el flujo de siempre.
  const coCount = contracts.reduce((sum, c) => sum + c.orders.length, 0);
  if (coCount < 2 && loads.length === 0) return null;

  return {
    request,
    isMultiContract: !!allocations?.length,
    contracts,
    loads,
    usedByCo: await fetchCoUsageClp(contracts.flatMap((c) => c.orders.map((o) => o.id))),
  };
}

/**
 * Decide cómo se carga la OC de una solicitud. `context` viene solo cuando hay que elegir Orden CO
 * (2 o más, o ya hay OC cargadas); null = flujo normal. Con `error` no se debe cargar nada.
 */
export function useRequestCoContext(requestId: string | null | undefined) {
  const [state, setState] = useState<{ id: string | null; context: RequestCoContext | null; error: string | null }>(
    { id: null, context: null, error: null },
  );

  const reload = useCallback(async () => {
    if (!requestId) {
      setState({ id: null, context: null, error: null });
      return;
    }
    try {
      setState({ id: requestId, context: await loadContext(requestId), error: null });
    } catch (error) {
      console.error("No se pudieron leer las Órdenes CO de la solicitud:", error);
      setState({ id: requestId, context: null, error: "No se pudieron leer las Órdenes CO. Cierra e intenta de nuevo." });
    }
  }, [requestId]);

  useEffect(() => {
    reload();
  }, [reload]);

  const current = state.id === (requestId ?? null);
  return {
    loading: !!requestId && !current,
    context: current ? state.context : null,
    error: current ? state.error : null,
    reload,
  };
}
