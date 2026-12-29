import { supabase } from "@/integrations/supabase/client";

/**
 * Presupuesto CAPEX al que pertenecen las líneas elegidas, o null si ninguna es CAPEX.
 * Una Solicitud de OC hecha sobre líneas CAPEX siempre es CAPEX, sin importar el año que
 * se esté mirando ni lo que haya quedado seleccionado en el diálogo.
 */
export async function capexBudgetOfLines(lineIds: string[]): Promise<{ budgetId: string; year: number } | null> {
  if (lineIds.length === 0) return null;
  const { data, error } = await supabase
    .from("budget_lines")
    .select("id, budget_id, contract_budgets!inner(year, budget_type)")
    .in("id", lineIds)
    .eq("contract_budgets.budget_type", "capex");
  if (error) throw error;
  // La primera línea del requerimiento manda (es la de origen).
  const line = lineIds.map((id) => data?.find((l) => l.id === id)).find(Boolean);
  return line ? { budgetId: line.budget_id, year: (line.contract_budgets as { year: number }).year } : null;
}
