import { supabase } from "@/integrations/supabase/client";
import { loadLeafLineLiveAmountsUf } from "@/lib/budgetTotals";
import { clearLineRejections } from "@/lib/budgetLineRejection";
import { fetchAllPages } from "@/lib/supabasePaging";

/**
 * "Solicita Autorización" en una sola lista, para la vista de celular (/autorizar).
 * Mismo criterio que la pestaña de /purchase-orders: líneas de presupuesto en
 * "solicita_autorizar" (u observadas) y Solicitudes de OC OPEX sin autorizar.
 */
export interface AuthorizationItem {
  /** Id de la línea de presupuesto o de la solicitud de OC, según `source`. */
  id: string;
  source: "line" | "request";
  kind: "capex" | "opex";
  status: "pending" | "observed";
  title: string;
  category: string | null;
  contractId: string;
  localName: string;
  amountUf: number;
  amountClp: number;
  year: number;
  date: string | null;
  supplierName: string | null;
  projectName: string | null;
  note: string | null;
  notedAt: string | null;
  createdBy: string | null;
  /** Reparto entre locales (solo solicitudes multi-contrato). */
  allocations: { contractName: string; amountClp: number }[];
  quotation: { name: string | null; storagePath: string | null; url: string | null } | null;
}

export interface LocalOption {
  id: string;
  name: string;
}

async function readAll(build: Parameters<typeof fetchAllPages>[0]) {
  const { data, error } = await fetchAllPages(build);
  if (error) throw error;
  return data;
}

export async function loadPendingAuthorizations(ufValue: number) {
  const lineQuery = () =>
    supabase.from("budget_lines").select("*, contract_budgets!inner(contract_id, year, budget_type)").is("deleted_at", null);

  const [pendingLines, observedLines, requests, contracts] = await Promise.all([
    readAll((from, to) => lineQuery().eq("status", "solicita_autorizar").order("id").range(from, to)),
    readAll((from, to) =>
      lineQuery().eq("status", "no_autorizado").not("rejected_at", "is", null).order("id").range(from, to)
    ),
    readAll((from, to) =>
      supabase
        .from("oc_requests")
        .select("*")
        .neq("authorization_status", "approved")
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to)
    ),
    readAll((from, to) =>
      supabase.from("contracts").select("id, name").is("deleted_at", null).order("name").order("id").range(from, to)
    ),
  ]);

  const lines = [...pendingLines, ...observedLines];
  const [liveAmounts, allocations] = await Promise.all([
    loadLeafLineLiveAmountsUf([...new Set(lines.map((l) => l.budget_id as string))], ufValue),
    requests.length === 0
      ? Promise.resolve([])
      : readAll((from, to) =>
          supabase
            .from("oc_request_contract_allocations")
            .select("oc_request_id, amount_clp, contracts(name)")
            .in("oc_request_id", requests.map((r) => r.id))
            .order("id")
            .range(from, to)
        ),
  ]);

  const localName = (id: string) => contracts.find((c) => c.id === id)?.name || "Sin local";

  const lineItems: AuthorizationItem[] = lines.map((l) => {
    const amountUf = liveAmounts.get(l.id) ?? l.amount_uf ?? 0;
    const observed = l.status === "no_autorizado";
    return {
      id: l.id,
      source: "line",
      kind: l.contract_budgets?.budget_type === "opex" ? "opex" : "capex",
      status: observed ? "observed" : "pending",
      title: l.name,
      category: null,
      contractId: l.contract_budgets?.contract_id,
      localName: localName(l.contract_budgets?.contract_id),
      amountUf,
      amountClp: Math.round(amountUf * ufValue),
      year: l.contract_budgets?.year,
      date: null,
      supplierName: l.supplier_name ?? null,
      projectName: null,
      note: observed ? l.rejection_note ?? null : null,
      notedAt: observed ? l.rejected_at ?? null : null,
      createdBy: null,
      allocations: [],
      quotation:
        l.quotation_storage_path || l.quotation_file_url
          ? { name: l.quotation_file_name, storagePath: l.quotation_storage_path, url: l.quotation_file_url }
          : null,
    };
  });

  const requestItems: AuthorizationItem[] = requests.map((r) => ({
    id: r.id,
    source: "request",
    kind: "opex",
    status: r.authorization_status === "observed" ? "observed" : "pending",
    title: r.description || r.request_number,
    category: r.line_name,
    contractId: r.contract_id,
    localName: localName(r.contract_id),
    amountUf: r.amount_uf ?? 0,
    amountClp: r.amount_clp || Math.round((r.amount_uf ?? 0) * ufValue),
    year: r.year,
    date: r.request_date,
    supplierName: r.supplier_name,
    projectName: r.project_name,
    note: r.observation_note ?? null,
    notedAt: r.observed_at ?? null,
    createdBy: r.created_by,
    allocations: allocations
      .filter((a) => a.oc_request_id === r.id)
      .map((a) => ({ contractName: a.contracts?.name || "Sin nombre", amountClp: a.amount_clp || 0 })),
    quotation: r.quotation_url ? { name: r.quotation_file_name, storagePath: null, url: r.quotation_url } : null,
  }));

  // Una línea de valor 0 no se puede autorizar (misma regla que el escritorio).
  const items = [...requestItems, ...lineItems.filter((l) => l.status === "observed" || Math.abs(l.amountUf) > 0.0001)];
  return { items, locals: contracts as LocalOption[] };
}

/** Igual que "Autorizar" sobre una línea en el escritorio. */
export async function approveBudgetLine(lineId: string) {
  const { data, error } = await supabase
    .from("budget_lines")
    .update({ status: "autorizado" })
    .eq("id", lineId)
    .select("id");
  if (error) throw error;
  // RLS no devuelve error cuando bloquea un UPDATE: simplemente no afecta filas.
  if (!data?.length) throw new Error("No tienes permiso para autorizar esta línea.");
  await clearLineRejections([lineId]);
}
