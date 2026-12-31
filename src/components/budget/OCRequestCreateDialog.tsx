import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { trySyncBudgetLineRequestStatus } from "@/lib/ocRequestUsage";
import { scaleLineAmounts } from "@/lib/ocRequestLines";
import { loadCapexLineUsage } from "./CentralizedOrderCreator";
import { capexBudgetOfLines } from "@/lib/capexBudgetOfLines";
import { SENT_TO_AUTHORIZATION_MESSAGE, isAwaitingAuthorization } from "@/lib/ocRequestAuthorization";
import { otherYearNotice } from "@/lib/budgetYearOptions";
import { withLiveLineAmounts } from "@/lib/budgetTotals";
import { BudgetYearSelect } from "./BudgetYearSelect";
import { enrichShareData } from "@/lib/shareDataEnrich";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { MultipleLinesSelector } from "./MultipleLinesSelector";
import { SupplierSelect } from "@/components/suppliers/SupplierSelect";
import { ShareOCRequestDialog } from "./ShareOCRequestDialog";
import { OCRequestShareData, buildShareLines, validatePaymentPlanTotal } from "@/lib/ocRequestShare";
import { useContractCoOrders } from "@/hooks/useContractCoOrders";
import { useCebeDistribution, useContractCebeSet } from "@/hooks/useCebeDistribution";
import { CebeDistributionEditor } from "./CebeDistributionEditor";
import { saveDistribution, syncPaymentSublines, allocationsToRows, type StoredAllocation } from "@/lib/cebeDistributionStore";
import { toShareRows, type DistRow } from "@/lib/cebeDistribution";
import { formatCoNumbers } from "@/lib/coOrders";
import { PaymentPlanEditor } from "./PaymentPlanEditor";
import { useCloseGuard } from "@/hooks/useCloseGuard";
import { PaymentPlanRow, paymentDecimals, paymentsToClp, resolvePaymentPlan } from "@/lib/paymentPlan";
import type { OCRequestQuotationRef } from "@/lib/ocRequestQuotation";
import type { parseOCRequestExcel } from "@/lib/generateOCRequestTemplate";

interface SelectedLine {
  lineId: string;
  lineName: string;
  amount: number;
  maxAmount: number;
}

/** Prellenado al convertir un Requerimiento de OC (oc_quotations) en
 *  Solicitud de OC: abre el diálogo de "Nueva Solicitud" con las
 *  líneas/monto/archivo/proveedor/plan de pagos del requerimiento ya cargados.
 *  Las líneas quedan fijas. */
export interface OCRequestPrefillDraft {
  quotationNumber: string;
  lines: { lineId: string; lineName: string; amountUf: number }[];
  totalAmountClp: number;
  fileUrl: string | null;
  fileName: string | null;
  /** Copia de la cotización en Supabase Storage (puede ser null si ya se purgó); se usa para
   *  incluirla en el ZIP que se descarga al compartir la solicitud. */
  storagePath?: string | null;
  supplierId: string | null;
  supplierName: string | null;
  paymentPlan: PaymentPlanRow[];
  /** Distribución por CEBE del requerimiento (local mixto); se hereda a la solicitud. */
  cebeDistribution?: StoredAllocation[];
}

type ParsedOCRequestExcel = Awaited<ReturnType<typeof parseOCRequestExcel>>;

/** Métodos que el padre puede invocar sobre el diálogo (botón "Nueva Solicitud"
 *  e importación desde Excel en OCRequestsList). */
export interface OCRequestCreateDialogHandle {
  openNew: () => Promise<void>;
  openFromImport: (parsed: ParsedOCRequestExcel) => Promise<void>;
}

interface OCRequestCreateDialogProps {
  contractId: string;
  contractName?: string;
  contractCebe?: string | null;
  year: number;
  ufValue: number;
  formatUF: (value: number) => string;
  formatCLP: (value: number) => string;
  prefillDraft?: OCRequestPrefillDraft | null;
  onPrefillConsumed?: () => void;
  /** Se invoca una vez creada la solicitud (el padre recarga sus datos). */
  onCreated?: () => void;
}

/**
 * Diálogo "Nueva Solicitud de OC" de un contrato (tipo/datos, líneas, plan de
 * pagos) más la ventana de compartir/PDF posterior. Extraído de
 * OCRequestsList para poder abrirlo también desde /purchase-orders al pasar un
 * Requerimiento de OC a Solicitud, sin duplicar la lógica de creación.
 */
export const OCRequestCreateDialog = forwardRef<OCRequestCreateDialogHandle, OCRequestCreateDialogProps>(function OCRequestCreateDialog({
  contractId,
  contractName = "",
  contractCebe = null,
  year: pageYear,
  ufValue,
  formatUF,
  formatCLP,
  prefillDraft,
  onPrefillConsumed,
  onCreated,
}, ref) {
  const { toast } = useToast();
  // Órdenes CO del contrato: se incluyen en las solicitudes de CAPEX
  const { orders: coOrders } = useContractCoOrders(contractId);
  const coNumbersLabel = formatCoNumbers(coOrders);
  // New request dialog state
  const [showNewRequestDialog, setShowNewRequestDialog] = useState(false);
  const [newRequestTab, setNewRequestTab] = useState("basic");
  // Año del presupuesto: parte en el de la pantalla y se puede cambiar dentro del formulario.
  const [year, setYear] = useState(pageYear);
  const [budgetType, setBudgetType] = useState<"capex" | "opex">("capex");
  const [availableBudgets, setAvailableBudgets] = useState<{ id: string; type: string; hasLines: boolean }[]>([]);
  const [selectedBudgetId, setSelectedBudgetId] = useState("");
  const [loadingBudgets, setLoadingBudgets] = useState(false);
  const [selectedLines, setSelectedLines] = useState<SelectedLine[]>([]);
  const [paymentPlan, setPaymentPlan] = useState<PaymentPlanRow[]>([]);
  const [newRequestForm, setNewRequestForm] = useState({
    description: "",
    amount: "",
    currency: "CLP" as "UF" | "CLP",
    supplier_id: null as string | null,
    supplier_name: null as string | null
  });
  // Al convertir una "OC Requerida" en Solicitud (ver OCRequiredList.tsx):
  // archivo a transferir y quotation_number de origen, para marcarlo
  // "Convertida" una vez creada la solicitud.
  const [prefillFile, setPrefillFile] = useState<{ url: string | null; name: string | null; storagePath: string | null }>({ url: null, name: null, storagePath: null });
  const [conversionQuotationNumber, setConversionQuotationNumber] = useState<string | null>(null);
  // Al convertir, las líneas quedan fijas a las que ya traía el requerimiento
  // -- no se puede agregar ni quitar ninguna (a diferencia de una solicitud
  // creada desde cero).
  const [linesLocked, setLinesLocked] = useState(false);
  const [creatingRequest, setCreatingRequest] = useState(false);
  const [shareData, setShareData] = useState<OCRequestShareData | null>(null);
  const [shareRequestId, setShareRequestId] = useState<string | undefined>(undefined);
  const [projectName, setProjectName] = useState(contractName);

  // Local mixto (2+ CEBE): el gasto se distribuye entre sus CEBE. Se detecta solo.
  const { cebes, isMixed: cebeMixed, loading: cebesLoading } = useContractCebeSet(contractId);
  const formTotalClp = (() => {
    const entered = parseFloat(newRequestForm.amount) || 0;
    const uf = ufValue > 0 ? ufValue : 38000;
    return newRequestForm.currency === "CLP" ? Math.round(entered) : Math.round(entered * uf);
  })();
  const dist = useCebeDistribution(cebeMixed ? cebes.map((c) => c.id) : [], formTotalClp);
  // Distribución heredada de un Requerimiento: se aplica cuando ya se conocen los CEBE y el monto.
  const [pendingPrefillDist, setPendingPrefillDist] = useState<DistRow[] | null>(null);
  useEffect(() => {
    if (pendingPrefillDist && cebeMixed && formTotalClp > 0) {
      dist.reset(pendingPrefillDist);
      setPendingPrefillDist(null);
    }
  }, [pendingPrefillDist, cebeMixed, formTotalClp, dist.reset]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load available budgets when opening new request dialog
  const handleOpenNewRequestDialog = async () => {
    setShowNewRequestDialog(true);
    setNewRequestTab("basic");
    setBudgetType("capex");
    setSelectedLines([]);
    setPaymentPlan([]);
    setNewRequestForm({ description: "", amount: "", currency: "CLP", supplier_id: null, supplier_name: null });
    setPrefillFile({ url: null, name: null, storagePath: null });
    setConversionQuotationNumber(null);
    setLinesLocked(false);
    setPendingPrefillDist(null);
    dist.reset();
    setYear(pageYear);
    await loadBudgets(pageYear);
  };

  /** Las líneas pertenecen a un año: al cambiarlo se vuelven a cargar y a elegir. */
  const changeYear = async (nextYear: number) => {
    setYear(nextYear);
    setSelectedLines([]);
    setSelectedBudgetId("");
    setBudgetType("capex");
    setNewRequestTab("basic");
    await loadBudgets(nextYear);
  };

  const loadBudgets = async (year: number) => {
    setLoadingBudgets(true);

    try {
      // Round 1 — all independent queries fire in parallel
      // Note: is_closed filter intentionally omitted so lines from closed budgets
      // remain accessible for OC request creation (budget closing ≠ line removal).
      const [
        contractResult,
        capexBudgetsResult,
        opexMasterResult,
        opexContractResult
      ] = await Promise.all([
        !projectName
          ? supabase.from("contracts").select("name").eq("id", contractId).single()
          : Promise.resolve(null),
        supabase.from("contract_budgets")
          .select("id")
          .eq("contract_id", contractId)
          .eq("year", year)
          .eq("budget_type", "capex"),
        supabase.from("opex_master_budget")
          .select("*", { count: "exact", head: true })
          .eq("year", year),
        supabase.from("contract_budgets")
          .select("id")
          .eq("contract_id", contractId)
          .eq("year", year)
          .eq("budget_type", "opex")
          .maybeSingle()
      ]);

      if (contractResult?.data) setProjectName((contractResult.data as any).name);

      const capexBudgets = capexBudgetsResult.data || [];
      const hasOpexMaster = (opexMasterResult.count || 0) > 0;
      const opexContractBudget = (opexContractResult as any)?.data ?? null;

      // Build the list of budget IDs to check for lines
      const countTargets: Array<{ id: string; type: "capex" | "opex" }> = [
        ...capexBudgets.map(b => ({ id: b.id, type: "capex" as const })),
        ...(opexContractBudget ? [{ id: opexContractBudget.id, type: "opex" as const }] : [])
      ];

      // Round 2 — line-count queries for all budgets in parallel (replaces the N+1 serial loop)
      const lineCounts = await Promise.all(
        countTargets.map(t =>
          supabase
            .from("budget_lines")
            .select("*", { count: "exact", head: true })
            .eq("budget_id", t.id)
            .eq("status", "autorizado")
        )
      );

      const budgetsWithLines: { id: string; type: string; hasLines: boolean }[] = [];
      countTargets.forEach((t, i) => {
        budgetsWithLines.push({ id: t.id, type: t.type, hasLines: (lineCounts[i].count || 0) > 0 });
      });

      // Fall back to centralised OPEX master when no contract-specific OPEX budget
      if (!opexContractBudget && hasOpexMaster) {
        budgetsWithLines.push({ id: "opex_master", type: "opex", hasLines: true });
      }

      setAvailableBudgets(budgetsWithLines);

      // Auto-select first available budget
      const firstWithLines = budgetsWithLines.find(b => b.hasLines);
      if (firstWithLines) {
        setBudgetType(firstWithLines.type as "capex" | "opex");
        setSelectedBudgetId(firstWithLines.id);
      }
    } catch (error) {
      console.error("Error loading budgets:", error);
    } finally {
      setLoadingBudgets(false);
    }
  };

  const handleBudgetTypeChange = (type: "capex" | "opex") => {
    setBudgetType(type);
    setSelectedLines([]);
    const budget = availableBudgets.find(b => b.type === type);
    setSelectedBudgetId(budget?.id || "");
  };

  // Llega un draft desde "Convertir a Solicitud" en OCRequiredList: abre el
  // diálogo de siempre y lo prellena por completo (líneas, monto, archivo,
  // proveedor y plan de pagos ya vienen del requerimiento) -- las líneas
  // quedan fijas, no se pueden agregar ni quitar.
  useEffect(() => {
    if (!prefillDraft) return;
    (async () => {
      await handleOpenNewRequestDialog();
      // Un requerimiento es siempre CAPEX: manda el presupuesto de sus líneas, no el
      // año que se esté mirando (que puede no tener CAPEX y dejaba OPEX seleccionado).
      try {
        const source = await capexBudgetOfLines(prefillDraft.lines.map((l) => l.lineId));
        if (source) {
          setAvailableBudgets((prev) => [
            { id: source.budgetId, type: "capex", hasLines: true },
            ...prev.filter((b) => b.type !== "capex"),
          ]);
          setBudgetType("capex");
          setSelectedBudgetId(source.budgetId);
          setYear(source.year);
        }
      } catch (error) {
        console.error("Error loading the requirement budget:", error);
      }
      setSelectedLines(
        prefillDraft.lines.map((l) => ({
          lineId: l.lineId,
          lineName: l.lineName,
          amount: l.amountUf,
          maxAmount: l.amountUf,
        }))
      );
      setNewRequestForm((prev) => ({
        ...prev,
        amount: String(Math.round(prefillDraft.totalAmountClp)),
        currency: "CLP",
        supplier_id: prefillDraft.supplierId,
        supplier_name: prefillDraft.supplierName,
      }));
      setPaymentPlan(prefillDraft.paymentPlan);
      setPendingPrefillDist(prefillDraft.cebeDistribution?.length ? allocationsToRows(prefillDraft.cebeDistribution) : null);
      setPrefillFile({ url: prefillDraft.fileUrl, name: prefillDraft.fileName, storagePath: prefillDraft.storagePath ?? null });
      setConversionQuotationNumber(prefillDraft.quotationNumber);
      setLinesLocked(true);
      onPrefillConsumed?.();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillDraft]);

  const generateRequestNumber = async (lineNames: string[]): Promise<{ number: string; correlative: number }> => {
    const today = new Date();
    const dateStr = today.toISOString().split('T')[0].replace(/-/g, '.');
    
    const { count } = await supabase
      .from("oc_requests")
      .select("*", { count: "exact", head: true })
      .eq("request_date", today.toISOString().split('T')[0]);
    
    const correlative = (count || 0) + 1;
    const correlativeStr = correlative.toString().padStart(3, '0');
    
    const cleanLineNames = lineNames.map(name => 
      name.replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ\s]/g, '').trim().replace(/\s+/g, '_')
    ).join('+').substring(0, 60);
    
    const cleanProjectName = projectName.replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ\s]/g, '').trim().replace(/\s+/g, '_').substring(0, 30);
    
    return { number: `${dateStr}_${correlativeStr}_${cleanLineNames}_${cleanProjectName}`, correlative };
  };

  const handleCreateNewRequest = async (): Promise<boolean> => {
    // Validate amount from form
    const enteredAmount = parseFloat(newRequestForm.amount) || 0;
    if (enteredAmount <= 0) {
      toast({ variant: "destructive", title: "Error", description: "Ingrese un monto válido" });
      return false;
    }

    // Supplier is required
    if (!newRequestForm.supplier_id) {
      toast({ variant: "destructive", title: "Error", description: "Seleccione un proveedor" });
      return false;
    }

    if (paymentPlan.length === 0) {
      toast({ variant: "destructive", title: "Error", description: "Debe agregar al menos un pago al plan de pagos" });
      return false;
    }

    const validLines = selectedLines.filter(l => l.lineId);
    if (validLines.length === 0) {
      toast({
        variant: "destructive",
        title: "Error",
        description: budgetType === "opex" ? "Seleccione al menos una categoría OPEX" : "Seleccione al menos una línea de imputación"
      });
      return false;
    }

    // Use provided UF value or fallback
    const currentUfValue = ufValue > 0 ? ufValue : 38000;
    
    // Convert amount based on currency and budget type
    // OPEX always works in CLP, CAPEX can be UF or CLP
    let totalAmountUf: number;
    let totalAmountClp: number;
    const inputCurrency = newRequestForm.currency;
    
    if (inputCurrency === "CLP") {
      totalAmountClp = Math.round(enteredAmount);
      totalAmountUf = Math.round((enteredAmount / currentUfValue) * 10000) / 10000;
    } else {
      // UF
      totalAmountUf = Math.round(enteredAmount * 10000) / 10000;
      totalAmountClp = Math.round(enteredAmount * currentUfValue);
    }

    // El plan de pagos debe sumar EXACTO el monto solicitado, no solo "no
    // superarlo": un plan incompleto dejaría un pago sin registrar. Cada pago es
    // monto o %, y el último es el saldo (ver lib/paymentPlan.ts), así que solo
    // falla si los pagos anteriores ya superan el total. Se convierte a CLP antes
    // de comparar — si la moneda es UF, comparar los montos crudos con una
    // tolerancia de "1 peso" habría sido inútil (1 UF son ~$38.000).
    const resolvedPlan = resolvePaymentPlan(paymentPlan, enteredAmount, paymentDecimals(inputCurrency));
    // Montos en pesos de cada pago; el último es el saldo también en pesos.
    const planClp = paymentsToClp(resolvedPlan, inputCurrency, currentUfValue, totalAmountClp);
    if (paymentPlan.length > 0) {
      const planError = validatePaymentPlanTotal(planClp, totalAmountClp);
      if (planError) {
        toast({ variant: "destructive", title: "Plan de pagos inconsistente", description: planError });
        return false;
      }
    }

    // Local mixto: la distribución del gasto por CEBE es obligatoria y debe sumar el total.
    if (cebesLoading) {
      toast({ variant: "destructive", title: "Espera un momento", description: "Aún se están cargando los CEBE del local." });
      return false;
    }
    if (cebeMixed && !dist.check.valid) {
      toast({ variant: "destructive", title: "Distribución por CEBE inválida", description: dist.check.errors[0] });
      setNewRequestTab("basic");
      return false;
    }

    const lineNames = validLines.map(l => l.lineName);
    const displayLineName = lineNames.join(' + ');

    // Cotización del Requerimiento de origen (flujo "Solicitar OC"): se captura aquí porque
    // prefillFile se limpia al terminar de crear la solicitud, antes de armar el PDF a compartir.
    const quotationRef: OCRequestQuotationRef | null =
      prefillFile.url || prefillFile.storagePath
        ? { fileName: prefillFile.name, storagePath: prefillFile.storagePath, driveUrl: prefillFile.url }
        : null;

    setCreatingRequest(true);
    try {
      // CAPEX: no se puede pedir más que lo disponible de las líneas (autorizado menos
      // OC y Solicitudes pendientes). Un requerimiento ya viene con su monto validado.
      // UF por línea para la tabla puente: el selector no pide montos por línea.
      let lineAmounts = validLines.map(l => l.amount);
      if (budgetType === "capex" && !linesLocked) {
        const lineIds = validLines.map(l => l.lineId);
        const [{ data: lineRows, error: linesError }, usage] = await Promise.all([
          supabase.from("budget_lines").select("id, amount_uf, budget_id").in("id", lineIds),
          loadCapexLineUsage(lineIds),
        ]);
        if (linesError) throw linesError;
        const liveRows = await withLiveLineAmounts(lineRows || [], ufValue);
        const availableByLine = new Map(liveRows.map(l => [l.id, Math.max(0, l.amount_uf - (usage[l.id] || 0))]));
        const available = [...availableByLine.values()].reduce((sum, v) => sum + v, 0);
        if (totalAmountUf > available + 0.01) {
          toast({
            variant: "destructive",
            title: "Monto excede disponible",
            description: `El monto supera el disponible de las líneas seleccionadas ($${Math.round(available * currentUfValue).toLocaleString("es-CL")}).`,
          });
          return false;
        }
        // En proporción al disponible de cada línea, para que ninguna quede sobregirada.
        lineAmounts = scaleLineAmounts(lineIds.map(id => ({ amountUf: availableByLine.get(id) ?? 0 })), totalAmountUf);
      }

      const { data: { user } } = await supabase.auth.getUser();
      const { number, correlative } = await generateRequestNumber(lineNames);

      // For OPEX master, budget_id is "opex_master" - we need to handle this
      const isOpexMaster = selectedBudgetId === "opex_master";
      
      // Con líneas CAPEX la solicitud es CAPEX, haya lo que haya seleccionado.
      const capexSource = await capexBudgetOfLines(validLines.map((l) => l.lineId));
      const toOpexMaster = isOpexMaster && !capexSource;

      // Create request
      const { data: requestData, error } = await supabase.from("oc_requests").insert({
        contract_id: contractId,
        budget_id: capexSource?.budgetId ?? (isOpexMaster ? null : selectedBudgetId),
        budget_line_id: validLines.length === 1 && !toOpexMaster ? validLines[0].lineId : null,
        opex_master_id: toOpexMaster && validLines.length === 1 ? validLines[0].lineId : null,
        request_number: number,
        correlative_of_day: correlative,
        request_date: new Date().toISOString().split('T')[0],
        line_name: displayLineName,
        project_name: projectName,
        description: newRequestForm.description,
        amount_uf: totalAmountUf,
        amount_clp: totalAmountClp,
        input_currency: inputCurrency,
        uf_value_at_entry: currentUfValue,
        supplier_id: newRequestForm.supplier_id,
        supplier_name: newRequestForm.supplier_name,
        year: capexSource?.year ?? year,
        status: "pending",
        created_by: user?.id,
        quotation_url: prefillFile.url,
        quotation_file_name: prefillFile.name,
        // Solo CAPEX lleva la(s) Orden(es) CO; solo se envía si existen
        ...(budgetType === "capex" && !isOpexMaster && coNumbersLabel
          ? { co_order_numbers: coNumbersLabel }
          : {}),
      }).select().single();

      if (error) throw error;

      // Viene de "Convertir a Solicitud" en OCRequiredList -- marca el
      // requerimiento de origen como convertido. Si esto falla la solicitud
      // igual queda creada, pero sin este vínculo no se podrá "Revertir" más
      // adelante -- de ahí que se registre y avise en vez de ignorarlo.
      if (requestData && conversionQuotationNumber) {
        const { error: linkError } = await supabase
          .from("oc_requests")
          .update({ source_quotation_number: conversionQuotationNumber } as any)
          .eq("id", requestData.id);
        if (linkError) {
          console.error("Error al vincular la solicitud con su Requerimiento de origen:", linkError);
          toast({
            variant: "destructive",
            title: "Solicitud creada con advertencia",
            description: "No se pudo vincular con el Requerimiento de OC de origen; no podrá revertirse más adelante.",
          });
        }
      }

      // Create budget line assignments
      if (requestData) {
        const lineAssignments = validLines.map((l, i) => ({
          oc_request_id: requestData.id,
          budget_line_id: l.lineId,
          amount_uf: lineAmounts[i]
        }));
        await supabase.from("oc_budget_lines").insert(lineAssignments);

        // Las líneas CAPEX quedan en "OC Solicitada".
        if (!toOpexMaster) await trySyncBudgetLineRequestStatus(validLines.map(l => l.lineId));

        // Create payment plans
        if (paymentPlan.length > 0) {
          const planEntries = paymentPlan
            .map((p, i) => ({ ...p, resolved: resolvedPlan.payments[i]?.amount ?? 0, clp: planClp[i] ?? 0 }))
            .filter(p => p.resolved > 0)
            .map((p, idx) => {
              const pAmount = p.resolved;
              const amountUf = inputCurrency === "CLP" && currentUfValue > 0
                ? Math.round((pAmount / currentUfValue) * 10000) / 10000
                : pAmount;
              const amountClp = p.clp;
              return {
                oc_request_id: requestData.id,
                payment_number: idx + 1,
                description: p.description || `Pago ${idx + 1}`,
                amount_uf: amountUf,
                amount_clp: amountClp,
                due_date: p.due_date || null,
                status: "pending"
              };
            });
          if (planEntries.length > 0) {
            await supabase.from("oc_payment_plans").insert(planEntries);
          }
        } else {
          // No payment plan defined - assume single payment with full amount
          await supabase.from("oc_payment_plans").insert({
            oc_request_id: requestData.id,
            payment_number: 1,
            description: "Pago único",
            amount_uf: totalAmountUf,
            amount_clp: totalAmountClp,
            due_date: null,
            status: "pending"
          });
        }
      }

      // Local mixto: guarda la distribución por CEBE y las sublíneas de cada pago del plan.
      if (requestData && cebeMixed) {
        try {
          const ref = { kind: "request" as const, contractId, id: requestData.id };
          await saveDistribution(ref, dist.rows, totalAmountClp);
          await syncPaymentSublines(ref, { ufValue: currentUfValue });
        } catch (distError) {
          console.error("Error al guardar la distribución por CEBE:", distError);
          toast({
            variant: "destructive",
            title: "Solicitud creada sin distribución por CEBE",
            description: "No se pudo guardar la distribución por CEBE. Ábrela y vuelve a ingresarla antes de continuar.",
          });
        }
      }

      const awaitingAuthorization = isAwaitingAuthorization(requestData);
      const yearNotice = otherYearNotice(capexSource?.year ?? year, pageYear);
      toast(awaitingAuthorization
        ? { title: "Solicitud enviada a autorización", description: `${SENT_TO_AUTHORIZATION_MESSAGE}${yearNotice}` }
        : { title: "Solicitud creada", description: `Solicitud creada exitosamente.${yearNotice}` });
      setShowNewRequestDialog(false);
      setPrefillFile({ url: null, name: null, storagePath: null });
      setConversionQuotationNumber(null);
      onCreated?.();
      if (awaitingAuthorization) return true;

      let supplierRut: string | null = null;
      if (newRequestForm.supplier_id) {
        const { data: supplierData } = await supabase
          .from("suppliers")
          .select("rut")
          .eq("id", newRequestForm.supplier_id)
          .single();
        supplierRut = supplierData?.rut || null;
      }

      setShareData(await enrichShareData({
        requestDate: new Date().toISOString().split("T")[0],
        currency: inputCurrency as "UF" | "CLP",
        contractNames: [contractName || ""].filter(Boolean),
        contractCebe,
        coOrderNumbers: budgetType === "capex" && !isOpexMaster ? coNumbersLabel : null,
        cebeDistribution: cebeMixed ? toShareRows(dist.rows, (id) => cebes.find((c) => c.id === id)?.label ?? "CEBE", totalAmountClp) : null,
        description: newRequestForm.description,
        lines: buildShareLines(validLines, {
          totalAmountClp,
          amountsInClp: selectedBudgetId === "opex_master",
          ufValue: currentUfValue,
        }),
        totalAmountClp,
        sequenceNumber: requestData?.sequence_number,
        requestId: requestData?.id,
        verificationCode: (requestData as any)?.verification_code,
        payments: paymentPlan
          .map((p, i) => ({ ...p, resolved: resolvedPlan.payments[i]?.amount ?? 0, clp: planClp[i] ?? 0 }))
          .filter((p) => p.resolved > 0)
          .map((p) => ({
            description: p.description || "Pago",
            amountClp: p.clp,
            dueDate: p.due_date || null,
          })),
        supplierName: newRequestForm.supplier_name,
        supplierRut,
        quotation: quotationRef,
      }, { ufValue: currentUfValue, contractId }));
      setShareRequestId(requestData?.id);
      return true;
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
      return false;
    } finally {
      setCreatingRequest(false);
    }
  };

  // totalSelected in same currency as form input
  const totalSelected = parseFloat(newRequestForm.amount) || 0;
  // Suma del plan ya resuelto (monto o %, último pago = saldo)
  const totalPlanned = resolvePaymentPlan(paymentPlan, totalSelected, paymentDecimals(newRequestForm.currency)).planned;

  const capexBudget = availableBudgets.find(b => b.type === "capex");
  const opexBudget = availableBudgets.find(b => b.type === "opex");

  useImperativeHandle(ref, () => ({
    openNew: handleOpenNewRequestDialog,
    openFromImport: async (parsed: ParsedOCRequestExcel) => {
      await handleOpenNewRequestDialog();
      setNewRequestForm(prev => ({
        ...prev,
        description: parsed.description || prev.description,
        amount: parsed.amount > 0 ? String(parsed.amount) : prev.amount,
        currency: parsed.currency as "UF" | "CLP",
        supplier_name: parsed.supplier_name || prev.supplier_name,
      }));
      if (parsed.paymentPlan.length > 0) {
        setPaymentPlan(parsed.paymentPlan.map(p => ({
          description: p.description,
          amount: p.amount > 0 ? String(p.amount) : "",
          due_date: p.due_date,
        })));
      }
    },
  }));

  const createDisabled =
    creatingRequest ||
    selectedLines.length === 0 ||
    availableBudgets.length === 0 ||
    !newRequestForm.amount ||
    parseFloat(newRequestForm.amount) <= 0 ||
    !newRequestForm.supplier_id ||
    paymentPlan.length === 0 ||
    Math.abs(totalPlanned - totalSelected) > 0.01 ||
    cebesLoading ||
    (cebeMixed && !dist.check.valid);

  // Una solicitud nueva siempre se considera con cambios sin guardar: nada se crea hasta pulsar "Guardar".
  // "Guardar" del aviso hace lo mismo que "Crear Solicitud" (con las mismas validaciones).
  const { requestClose, guard } = useCloseGuard({
    isDirty: showNewRequestDialog,
    onClose: () => setShowNewRequestDialog(false),
    onSave: async () => {
      if (createDisabled) {
        toast({ variant: "destructive", title: "Faltan datos", description: "Completa los datos de la solicitud para poder guardarla, o continúa editando." });
        return false;
      }
      return handleCreateNewRequest();
    },
  });

  return (
    <>
      {guard}
      {/* New Request Dialog */}
      <Dialog
        open={showNewRequestDialog}
        onOpenChange={(open) => {
          // Cualquier intento de cerrar (X, Escape, Cancelar) pregunta: guardar / seguir editando / salir sin guardar.
          // Un clic fuera de la ventana no la cierra.
          if (!open && !creatingRequest) requestClose();
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Nueva Solicitud de OC{contractName ? `, ${contractName}` : ""}</DialogTitle>
            <DialogDescription>
              Crear solicitud para el año {year}
            </DialogDescription>
            <BudgetYearSelect value={year} pageYear={pageYear} onChange={changeYear} disabled={linesLocked || loadingBudgets || creatingRequest} />
          </DialogHeader>

          {loadingBudgets ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : availableBudgets.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <p>No hay presupuestos disponibles para el año {year}.</p>
              <p className="text-sm mt-2">Cree un presupuesto CAPEX u OPEX primero.</p>
            </div>
          ) : (
            <Tabs value={newRequestTab} onValueChange={setNewRequestTab}>
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="basic">Tipo y Datos</TabsTrigger>
                <TabsTrigger value="lines" disabled={!selectedBudgetId}>
                  {budgetType === "opex" ? "Categoría OPEX" : "Líneas"}
                </TabsTrigger>
                <TabsTrigger value="payments" disabled={selectedLines.length === 0}>Pagos</TabsTrigger>
              </TabsList>

              <TabsContent value="basic" className="space-y-4 mt-4">
                {/* Budget Type Selection */}
                <div className="space-y-2">
                  <Label>Tipo de Presupuesto *</Label>
                  <div className="flex gap-4">
                    <Button
                      type="button"
                      variant={budgetType === "capex" ? "default" : "outline"}
                      onClick={() => handleBudgetTypeChange("capex")}
                      disabled={linesLocked || !capexBudget?.hasLines}
                      className="flex-1"
                    >
                      CAPEX
                      {capexBudget?.hasLines ? (
                        <Badge variant="secondary" className="ml-2 bg-green-100 text-green-700">Disponible</Badge>
                      ) : (
                        <Badge variant="secondary" className="ml-2">Sin líneas</Badge>
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant={budgetType === "opex" ? "default" : "outline"}
                      onClick={() => handleBudgetTypeChange("opex")}
                      disabled={linesLocked || !opexBudget?.hasLines}
                      className="flex-1"
                    >
                      OPEX
                      {opexBudget?.hasLines ? (
                        <Badge variant="secondary" className="ml-2 bg-green-100 text-green-700">Disponible</Badge>
                      ) : (
                        <Badge variant="secondary" className="ml-2">Sin líneas</Badge>
                      )}
                    </Button>
                  </div>
                </div>

                {/* Orden(es) CO del proyecto (solo CAPEX) */}
                {budgetType === "capex" && coNumbersLabel && (
                  <div className="space-y-1">
                    <Label>ORDEN CO</Label>
                    <Input value={coNumbersLabel} readOnly disabled />
                  </div>
                )}

                {/* Description */}
                <div className="space-y-2">
                  <Label>Titulo</Label>
                  <Textarea
                    value={newRequestForm.description}
                    onChange={(e) => setNewRequestForm(prev => ({ ...prev, description: e.target.value }))}
                    placeholder="Titulo"
                    rows={2}
                  />
                </div>

                {/* Amount + Currency */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>Monto *</Label>
                    <Input
                      type="number"
                      value={newRequestForm.amount}
                      onChange={(e) => setNewRequestForm(prev => ({ ...prev, amount: e.target.value }))}
                      placeholder="0.00"
                      min="0"
                      step="0.01"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Moneda</Label>
                    <Select 
                      value={newRequestForm.currency} 
                      onValueChange={(v: "UF" | "CLP") => setNewRequestForm(prev => ({ ...prev, currency: v }))}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="UF">UF</SelectItem>
                        <SelectItem value="CLP">$</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Show equivalent */}
                {parseFloat(newRequestForm.amount) > 0 && ufValue > 0 && (
                  <div className="text-xs text-muted-foreground space-y-0.5">
                    {newRequestForm.currency === "CLP" ? (
                      <>
                        <p className="font-medium text-foreground">$ {Math.round(parseFloat(newRequestForm.amount)).toLocaleString("es-CL")}</p>
                        <p>Equivalente: UF {(parseFloat(newRequestForm.amount) / ufValue).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                      </>
                    ) : (
                      <>
                        <p className="font-medium text-foreground">$ {Math.round(parseFloat(newRequestForm.amount) * ufValue).toLocaleString("es-CL")}</p>
                        <p>Ingresado: UF {parseFloat(newRequestForm.amount).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                      </>
                    )}
                  </div>
                )}

                {/* Supplier */}
                <div className="space-y-2">
                  <Label>Proveedor *</Label>
                  <SupplierSelect
                    value={newRequestForm.supplier_id}
                    supplierName={newRequestForm.supplier_name}
                    onChange={(id, name) => setNewRequestForm(prev => ({
                      ...prev,
                      supplier_id: id,
                      supplier_name: name
                    }))}
                  />
                </div>

                {cebeMixed && (
                  <CebeDistributionEditor
                    cebes={cebes}
                    rows={dist.rows}
                    totalClp={formTotalClp}
                    onEdit={dist.edit}
                    check={dist.check}
                  />
                )}

                {selectedBudgetId && (
                  <Button 
                    onClick={() => setNewRequestTab("lines")} 
                    className="w-full"
                  >
                    Continuar a Selección de Líneas
                  </Button>
                )}
              </TabsContent>

              <TabsContent value="lines" className="space-y-4 mt-4">
                {linesLocked ? (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      Estas líneas vienen del requerimiento de OC convertido y no se pueden modificar.
                    </p>
                    <div className="rounded-md border divide-y">
                      {selectedLines.map((l) => (
                        <div key={l.lineId} className="flex items-center justify-between px-3 py-2 text-sm">
                          <span className="truncate">{l.lineName}</span>
                          <span className="text-muted-foreground shrink-0">
                            UF {l.amount.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  selectedBudgetId && (
                    <MultipleLinesSelector
                      budgetId={selectedBudgetId}
                      selectedLines={selectedLines}
                      onSelectionChange={setSelectedLines}
                      formatUF={formatUF}
                      formatCLP={formatCLP}
                      year={year}
                      contractId={contractId}
                      ufValue={ufValue}
                    />
                  )
                )}

                {selectedLines.length > 0 && (
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setNewRequestTab("basic")}>
                      Atrás
                    </Button>
                    <Button onClick={() => setNewRequestTab("payments")} className="flex-1">
                      Continuar a Plan de Pagos
                    </Button>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="payments" className="space-y-4 mt-4">
                <PaymentPlanEditor
                  items={paymentPlan}
                  onChange={setPaymentPlan}
                  total={totalSelected}
                  currency={newRequestForm.currency}
                  ufValue={ufValue > 0 ? ufValue : undefined}
                  newItem={(i) => ({ description: `Pago ${i + 1}`, amount: "", percent: "", due_date: "", input_mode: "amount" })}
                  cebeBreakdown={cebeMixed ? { distribution: dist.rows, cebes, totalClp: formTotalClp } : undefined}
                />

                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setNewRequestTab("lines")}>
                    Atrás
                  </Button>
                </div>
              </TabsContent>
            </Tabs>
          )}

          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={requestClose} disabled={creatingRequest}>
              Cancelar
            </Button>
            <Button onClick={handleCreateNewRequest} disabled={createDisabled}>
              {creatingRequest && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Crear Solicitud
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ShareOCRequestDialog
        open={!!shareData}
        onOpenChange={(o) => { if (!o) setShareData(null); }}
        data={shareData}
        requestId={shareRequestId}
      />
    </>
  );
});
