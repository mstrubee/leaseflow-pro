import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/integrations/supabase/client";
import { loadCapexLineUsage } from "./CentralizedOrderCreator";
import { loadPendingRequestUsage, loadRequestAmountsForLine, syncBudgetLineRequestStatus } from "@/lib/ocRequestUsage";
import { useCapexLineSelection } from "@/contexts/CapexLineSelectionContext";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { checkOrderNumberFree } from "@/lib/ocDuplicates";
import { Badge } from "@/components/ui/badge";
import { Loader2, Lock, AlertTriangle, RefreshCw, ChevronsUpDown, ChevronsDownUp, Download, Move, X, Search, Trash2, Eye, EyeOff, Snowflake, CheckSquare, Clock } from "lucide-react";
import * as XLSX from "xlsx";
import { OpexConsumptionPieChart } from "./OpexConsumptionPieChart";
import { useToast } from "@/hooks/use-toast";
import { BudgetLineTree, BudgetLineTreeWithDrag, BudgetLine, calculateAuthorizedTotal, calculateGrandTotal, calculateUnauthorizedTotal, calculateLineLiveAmount, getUnauthorizedLines, getAllDescendantIds, hasDescendants } from "./BudgetLineTree";
import { BudgetSemaphore } from "./BudgetSemaphore";
import { useBudgetContext } from "./BudgetContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { BudgetTemplateSelector, updateBudgetTemplatePreservingValues, getCurrentTemplateId } from "./BudgetTemplateSelector";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { OCRequestDialog } from "./OCRequestDialog";
import { QuotationsManager } from "./QuotationsManager";
import { CapexOCRequiredDialog } from "./CapexOCRequiredDialog";
import { EditOCRequiredDialog } from "./EditOCRequiredDialog";
import { CotizadoUploadDialog } from "./CotizadoUploadDialog";
import { SolicitaAutorizarDialog } from "./SolicitaAutorizarDialog";
import { loadOCRequiredGroupForLine, type OCRequiredGroup } from "@/lib/ocRequiredGroups";
import { BudgetTrashPanel } from "./BudgetTrashPanel";
import { MoveLinesDialog } from "./MoveLinesDialog";
import { useAuth } from "@/hooks/useAuth";
import { useContractCoOrders } from "@/hooks/useContractCoOrders";
import { useCebeDistribution, useContractCebeSet } from "@/hooks/useCebeDistribution";
import { CebeDistributionEditor } from "./CebeDistributionEditor";
import { saveDistribution } from "@/lib/cebeDistributionStore";
import { formatCoNumbers, getEffectiveFrozen } from "@/lib/coOrders";

interface Budget {
  id: string;
  contract_id: string | null;
  service_contract_id?: string | null;
  year: number;
  budget_type: string;
  amount_uf: number;
  is_closed: boolean;
  closed_at: string | null;
  // Monto aprobado por directorio (referencial). Si está, se muestra junto al total.
  // El monto congelado se maneja en PESOS; la UF es solo un dato informativo.
  frozen_amount_clp?: number | null;
  frozen_amount_uf?: number | null;
  frozen_at?: string | null;
  frozen_by?: string | null;
}

interface BudgetModuleProps {
  contractId?: string;
  serviceContractId?: string;
  contractName?: string;
  contractCebe?: string | null;
  budgetType: "capex" | "opex";
  title: string;
  selectedYear: number;
  ocTotal?: number;
  ocTotalClp?: number;
  onRefresh?: () => void;
  superficieEdificada?: number;
  readOnly?: boolean;
}

export const BudgetModule = ({ contractId, serviceContractId, contractName = "", contractCebe, budgetType, title, selectedYear, ocTotal = 0, ocTotalClp = 0, onRefresh, superficieEdificada = 0, readOnly: forceReadOnly = false }: BudgetModuleProps) => {
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [lines, setLines] = useState<BudgetLine[]>([]);
  const [templatePricesMap, setTemplatePricesMap] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  // Movidos acá arriba (antes vivían más abajo, junto al resto de hooks de
  // contexto) porque handleFinishCapexLineSelection/handleEditOcRequired los
  // usan en su arreglo de dependencias de useCallback -- ese arreglo se evalúa
  // de inmediato durante el render (no es parte del cuerpo de la función), así
  // que referenciarlos antes de su declaración original tiraba
  // "ReferenceError: Cannot access before initialization" en producción.
  const { toast } = useToast();
  const { formatUF, formatCLP, convertUFToPesos, ufValue } = useBudgetContext();

  // "Ver Ppto/OC/Factura": líneas CAPEX con cotización/OC/factura asociada
  const [linesWithDetails, setLinesWithDetails] = useState<Set<string>>(new Set());

  // Diálogo de cotización al marcar una línea CAPEX como "OC Requerida"
  const [ocRequiredPrompt, setOcRequiredPrompt] = useState<{ lineId: string; lineName: string; lineAmountUf: number; lineCurrency: "UF" | "CLP"; lineStatus: string; newStatusId: string; supplierId: string | null; supplierName: string | null; initialFile: File | null } | null>(null);

  // Diálogo liviano de subida de cotización al marcar una línea CAPEX como "Cotizado"
  const [cotizadoPrompt, setCotizadoPrompt] = useState<{
    lineId: string;
    lineName: string;
    lineAmountUf: number;
    lineCurrency: "UF" | "CLP";
    lineStatus: string;
    newStatusId: string;
    supplierId: string | null;
    supplierName: string | null;
    existingFileUrl: string | null;
    existingFileName: string | null;
    existingStoragePath: string | null;
  } | null>(null);

  // Diálogo de cotización al marcar una línea (CAPEX u OPEX) como "Solicita
  // Autorizar" -- pide el archivo del presupuesto antes de aplicar el
  // cambio, igual que "OC Requerida"; también permite elegir otras líneas
  // para que tomen el mismo estado + archivo al terminar.
  const [solicitaAutorizarPrompt, setSolicitaAutorizarPrompt] = useState<{
    lineId: string;
    lineName: string;
    lineAmountUf: number;
    lineStatus: string;
  } | null>(null);

  // Editar un requerimiento "OC Requerida" ya creado, directamente desde el
  // badge del árbol (ver onEditOcRequired más abajo) -- mismo diálogo que usa
  // la sección "OC Requeridas" (pestaña "Órdenes de Compra"), sin pasar por ahí.
  const [editOcRequiredGroup, setEditOcRequiredGroup] = useState<OCRequiredGroup | null>(null);
  const [loadingEditOcRequired, setLoadingEditOcRequired] = useState(false);

  // Update template state
  const [showUpdateTemplateDialog, setShowUpdateTemplateDialog] = useState(false);
  const [showUpdateTemplateConfirm, setShowUpdateTemplateConfirm] = useState(false);
  const [updateTemplateId, setUpdateTemplateId] = useState("");
  const [updatingTemplate, setUpdatingTemplate] = useState(false);
  
  // State propagation dialog
  const [showStatePropagation, setShowStatePropagation] = useState(false);
  const [pendingStatusChange, setPendingStatusChange] = useState<{ id: string; newStatus: "autorizado" | "no_autorizado" | "solicita_autorizar"; hasChildren: boolean } | null>(null);

  // Bulk-move (line selection) state -- también se reutiliza para "OC
  // Requerida" > seleccionar líneas adicionales (selectionPurpose distingue
  // qué hacer al confirmar).
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectionPurpose, setSelectionPurpose] = useState<"move" | "capexOc" | "solicitaAutorizar" | null>(null);
  // Ambas reutilizan la misma selección de líneas en la página -- difieren en
  // que "capexOc" restringe a líneas "Autorizado" (se va a pedir una OC
  // contra presupuesto ya aprobado) y "solicitaAutorizar" no (son justo las
  // líneas sin autorizar las que se quiere pedir autorización).
  const inCapexLineSelectionMode = selectionPurpose === "capexOc" || selectionPurpose === "solicitaAutorizar";
  const [selectedLineIds, setSelectedLineIds] = useState<Set<string>>(new Set());
  const [showMoveDialog, setShowMoveDialog] = useState(false);
  const { setActive: setCapexLineSelectionActive } = useCapexLineSelection();

  // Líneas adicionales elegidas para "OC Requerida" -- additionalLinesVersion
  // se incrementa cada vez que el usuario termina de seleccionar (incluso si
  // no eligió ninguna), para que el diálogo sepa que debe avanzar al resumen.
  const [capexAdditionalLines, setCapexAdditionalLines] = useState<{ id: string; name: string; amount_uf: number; status: string }[]>([]);
  const [capexAdditionalLinesVersion, setCapexAdditionalLinesVersion] = useState(0);

  // Ocultar líneas con monto 0
  const [hideZeroLines, setHideZeroLines] = useState(false);
  // Mostrar solo líneas "No Autorizado" con valor > 0 (para ubicar rápido lo que
  // hace subir el badge "No Autorizado" de una línea madre, p. ej. adicionales
  // pendientes que quedan anidados y son fáciles de pasar por alto).
  const [showOnlyUnauthorized, setShowOnlyUnauthorized] = useState(false);
  // Mostrar solo líneas "Solicita Autorizar" (pendientes de aprobar). Solo admin.
  // Es excluyente con "Solo No Autorizado": un mismo nodo no puede tener ambos
  // estados, así que activar los dos a la vez dejaría el árbol siempre vacío.
  const [showOnlyPending, setShowOnlyPending] = useState(false);

  // Congelar monto (aprobado por directorio)
  const [showFreezeDialog, setShowFreezeDialog] = useState(false);
  const [freezeValue, setFreezeValue] = useState("");
  const [freezing, setFreezing] = useState(false);

  const handleToggleSelectLine = useCallback((id: string) => {
    setSelectedLineIds((prev) => {
      const next = new Set(prev);

      // Mapas plano id->parent e id->hijos del árbol actual.
      const parentOf = new Map<string, string | null>();
      const childrenOf = new Map<string, string[]>();
      const walk = (arr: BudgetLine[], parentId: string | null) => arr.forEach((l) => {
        parentOf.set(l.id, parentId);
        if (l.children?.length) {
          childrenOf.set(l.id, l.children.map((c) => c.id));
          walk(l.children, l.id);
        }
      });
      walk(lines, null);

      const willSelect = !prev.has(id);

      // 1) Cascada hacia abajo: la línea y TODOS sus descendientes toman el nuevo estado.
      const downward = [id, ...getAllDescendantIds(lines, id)];
      for (const d of downward) {
        if (willSelect) next.add(d); else next.delete(d);
      }

      // 2) Recalcular ancestros de abajo hacia arriba: un padre queda marcado solo si
      //    TODOS sus hijos están marcados; si falta al menos uno, se desmarca. Así el
      //    estado del padre siempre refleja el de sus descendientes (simétrico).
      let cursor = parentOf.get(id) ?? null;
      while (cursor) {
        const kids = childrenOf.get(cursor) ?? [];
        const allSelected = kids.length > 0 && kids.every((k) => next.has(k));
        if (allSelected) next.add(cursor); else next.delete(cursor);
        cursor = parentOf.get(cursor) ?? null;
      }

      return next;
    });
  }, [lines]);

  const handleExitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedLineIds(new Set());
    setSelectionPurpose(null);
    setCapexLineSelectionActive(false);
  }, [setCapexLineSelectionActive]);

  const handleConfirmMove = useCallback(async (targetParentId: string | null) => {
    const ids = Array.from(selectedLineIds);
    console.log("[MOVE] Starting move", { ids, targetParentId });
    if (ids.length === 0) {
      toast({ variant: "destructive", title: "Sin selección", description: "No hay líneas seleccionadas para mover." });
      return;
    }
    try {
      // Fetch full snapshots of the lines being moved so we can leave a "ghost"
      // placeholder at each original position pointing to the moved line.
      const { data: originalLines, error: fetchError } = await supabase
        .from("budget_lines")
        .select("*")
        .in("id", ids);
      if (fetchError) throw fetchError;
      console.log("[MOVE] Fetched originals", originalLines?.length);

      const userId = (await supabase.auth.getUser()).data.user?.id ?? null;
      const movedAt = new Date().toISOString();

      // 0) If destination is a leaf with its own monetary value (qty * unit_price > 0
      //    or stored amount_uf > 0) and currently has NO real children, the act of
      //    parenting another line under it would re-interpret its `quantity` as a
      //    multiplier over the children subtotal — silently inflating the budget.
      //    To preserve the destination's original value, clone it as a self-child
      //    first, then neutralize the parent (qty=1, unit_price=0, amount_uf=0).
      if (targetParentId) {
        const { data: destRow, error: destErr } = await supabase
          .from("budget_lines")
          .select("*")
          .eq("id", targetParentId)
          .maybeSingle();
        if (destErr) throw destErr;
        if (destRow) {
          const { data: existingChildren } = await supabase
            .from("budget_lines")
            .select("id, display_order")
            .eq("parent_id", targetParentId)
            .is("deleted_at", null);
          const realChildren = (existingChildren || []).filter((c: any) => !ids.includes(c.id));
          const qty = Number(destRow.quantity) || 0;
          const price = Number(destRow.unit_price) || 0;
          const amt = Number(destRow.amount_uf) || 0;
          const hasOwnValue = (qty > 0 && price > 0) || amt > 0;
          if (realChildren.length === 0 && hasOwnValue) {
            const clonePayload: any = {
              budget_id: destRow.budget_id,
              parent_id: destRow.id,
              name: destRow.name,
              description: destRow.description,
              amount_uf: destRow.amount_uf,
              status: destRow.status,
              display_order: 0,
              quantity: destRow.quantity,
              unit_type: destRow.unit_type,
              currency: destRow.currency,
              unit_price: destRow.unit_price,
              template_line_id: destRow.template_line_id,
              supplier_id: destRow.supplier_id,
              supplier_name: destRow.supplier_name,
              category_id: destRow.category_id,
              progress_status_id: destRow.progress_status_id,
            };
            const { error: cloneErr } = await supabase.from("budget_lines").insert(clonePayload);
            if (cloneErr) throw cloneErr;
            // Neutralize the destination so its own qty/price stop multiplying children
            const { error: neutErr } = await supabase
              .from("budget_lines")
              .update({ quantity: 1, unit_price: 0, amount_uf: 0, template_line_id: null, supplier_id: null, supplier_name: null })
              .eq("id", destRow.id);
            if (neutErr) throw neutErr;
            console.log("[MOVE] Destination leaf cloned + neutralized to preserve original value");
          }
        }
      }

      // 1) Update the real lines: change parent_id + record move metadata.
      const { data: updated, error: updErr } = await supabase
        .from("budget_lines")
        .update({ parent_id: targetParentId, moved_at: movedAt, moved_by: userId })
        .in("id", ids)
        .select("id");
      if (updErr) throw updErr;
      console.log("[MOVE] Updated rows", updated?.length);
      if (!updated || updated.length === 0) {
        throw new Error("No se actualizó ninguna línea (posible problema de permisos).");
      }

      // 2) Insert ghost placeholders at the original parents — non-counting markers.
      const ghostRows = (originalLines || []).map((orig: any) => ({
        budget_id: orig.budget_id,
        parent_id: orig.parent_id, // original location
        name: orig.name,
        description: orig.description,
        amount_uf: 0,
        status: orig.status,
        display_order: orig.display_order,
        is_ghost: true,
        moved_to_line_id: orig.id,
        moved_at: movedAt,
        moved_by: userId,
      }));
      if (ghostRows.length > 0) {
        const { data: ghostData, error: ghostErr } = await supabase
          .from("budget_lines")
          .insert(ghostRows)
          .select("id");
        if (ghostErr) {
          console.error("[MOVE] Ghost insert failed", ghostErr);
          throw ghostErr;
        }
        console.log("[MOVE] Inserted ghosts", ghostData?.length);
      }

      toast({ title: "Líneas movidas", description: `Se movieron ${ids.length} línea(s) y se dejó marca en su posición original.` });
      handleExitSelectionMode();
      // Auto-expand the destination parent so the new child is visible to all users
      if (targetParentId) {
        setCollapsedIds((prev) => {
          if (!prev.has(targetParentId)) return prev;
          const next = new Set(prev);
          next.delete(targetParentId);
          return next;
        });
      }
      const budget = budgets.find((b) => b.year === selectedYear);
      if (budget) await loadLines(budget.id);
      onRefresh?.();
    } catch (err: any) {
      console.error("[MOVE] Failed", err);
      toast({ variant: "destructive", title: "Error al mover", description: err?.message || "No se pudieron mover las líneas." });
    }
  }, [selectedLineIds, budgets, selectedYear, onRefresh, handleExitSelectionMode]);


  
  // OC Dialog state
  const [showOCDialog, setShowOCDialog] = useState(false);
  const [ocBudgetLineId, setOcBudgetLineId] = useState("");
  const [ocLineName, setOcLineName] = useState("");
  const [ocLineAvailable, setOcLineAvailable] = useState(0);
  const [ocLineBudget, setOcLineBudget] = useState(0);
  const [loadingLineAvailable, setLoadingLineAvailable] = useState(false);
  const [ocForm, setOcForm] = useState({
    order_number: "",
    supplier_name: "",
    description: "",
    amount: "",
    currency: "UF"
  });
  const [creatingOC, setCreatingOC] = useState(false);

  // Invoice Dialog state  
  const [showInvoiceDialog, setShowInvoiceDialog] = useState(false);
  const [invoiceBudgetLineId, setInvoiceBudgetLineId] = useState("");
  const [invoiceLineName, setInvoiceLineName] = useState("");
  const [lineOCs, setLineOCs] = useState<{ id: string; order_number: string; supplier_name: string | null; amount_uf: number; amount_clp?: number | null }[]>([]);
  const [loadingLineOCs, setLoadingLineOCs] = useState(false);
  const [invoiceForm, setInvoiceForm] = useState({
    invoice_number: "",
    invoice_date: new Date().toISOString().split('T')[0],
    amount: "",
    currency: "UF",
    purchase_order_id: ""
  });
  const [creatingInvoice, setCreatingInvoice] = useState(false);

  // Line Details Dialog state
  const [showLineDetailsDialog, setShowLineDetailsDialog] = useState(false);
  const [lineDetailsId, setLineDetailsId] = useState("");
  const [lineDetailsName, setLineDetailsName] = useState("");
  const [lineDetailsOCs, setLineDetailsOCs] = useState<{
    id: string;
    order_number: string;
    supplier_name: string | null;
    amount_uf: number;
    amount_clp?: number | null;
    status: string;
    invoices: { id: string; invoice_number: string; amount_uf: number; amount_clp?: number | null; invoice_date: string }[];
    credit_notes: { id: string; credit_note_number: string; amount_uf: number; amount_clp?: number | null; invoice_id: string }[];
  }[]>([]);
  const [lineDetailsRequests, setLineDetailsRequests] = useState<{
    id: string;
    request_number: string;
    amount_uf: number;
    amount_clp?: number | null;
    status: string;
    supplier_name: string | null;
    request_date: string;
  }[]>([]);
  const [lineDetailsRequirements, setLineDetailsRequirements] = useState<{
    quotation_number: string;
    amount_uf: number;
    amount_clp: number;
    supplier_name: string | null;
    quotation_date: string;
    converted: boolean;
  }[]>([]);
  const [loadingLineDetails, setLoadingLineDetails] = useState(false);
  
  // Global expand/collapse state
  const [globalExpandState, setGlobalExpandState] = useState<"expanded" | "collapsed" | null>(null);
  
  // Centralized expansion state: tracks which lines are expanded
  // Using a "collapsed set" approach: all lines are expanded by default, this set tracks collapsed ones
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  // collapsedIds is passed directly to the tree - no need to compute expandedIds
  // Al abrir un presupuesto por primera vez, el árbol arranca totalmente colapsado.
  // Este ref evita volver a colapsar en recargas posteriores del MISMO presupuesto
  // (p. ej. tras editar una línea), para no perder lo que el usuario haya expandido.
  const collapseInitedBudgetRef = useRef<string | null>(null);
  
  const handleToggleExpand = useCallback((id: string) => {
    setCollapsedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);
  
  // Handle global expand/collapse
  const handleExpandAll = useCallback(() => {
    setCollapsedIds(new Set());
    setGlobalExpandState("expanded");
    setTimeout(() => setGlobalExpandState(null), 100);
  }, []);
  
  const handleCollapseAll = useCallback(() => {
    const collectIds = (items: BudgetLine[]): string[] => {
      const ids: string[] = [];
      items.forEach(item => {
        ids.push(item.id);
        if (item.children?.length) ids.push(...collectIds(item.children));
      });
      return ids;
    };
    setCollapsedIds(new Set(collectIds(lines)));
    setGlobalExpandState("collapsed");
    setTimeout(() => setGlobalExpandState(null), 100);
  }, [lines]);

  // Search lines by name
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatches, setSearchMatches] = useState<string[]>([]);
  const [searchIndex, setSearchIndex] = useState(0);

  const flattenLines = useCallback((items: BudgetLine[]): BudgetLine[] => {
    const out: BudgetLine[] = [];
    const walk = (arr: BudgetLine[]) => arr.forEach(i => { out.push(i); if (i.children?.length) walk(i.children); });
    walk(items);
    return out;
  }, []);

  // El usuario entra en modo selección de líneas CAPEX para "OC Requerida"
  // (botón "Seleccionar líneas adicionales" del diálogo, o "Editar selección"
  // desde el resumen). initialIds siempre incluye la línea de origen (queda
  // marcada y bloqueada, ver lockedLineId) más lo ya elegido si se está
  // reeditando una selección previa.
  const handleEnterCapexLineSelection = useCallback((initialIds: string[], purpose: "capexOc" | "solicitaAutorizar" = "capexOc") => {
    setSelectedLineIds(new Set(initialIds));
    setSelectionPurpose(purpose);
    setSelectionMode(true);
    setCapexLineSelectionActive(true);
  }, [setCapexLineSelectionActive]);

  // Terminó de elegir (botón flotante "Terminar selección") -- resuelve los
  // ids a objetos completos y se los pasa al diálogo, que estaba esperando
  // en su paso "selecting". Se excluye la línea de origen: el diálogo ya la
  // maneja aparte (originLine) y quedaría duplicada si también viniera acá.
  // También se excluyen las líneas madre: la cascada de selección (ver
  // handleToggleSelectLine) marca una madre cuando TODOS sus hijos quedan
  // tildados, pero acá solo interesan las líneas hoja -- si no, la madre
  // aparecía duplicada junto a su única hija en el resumen.
  const handleFinishCapexLineSelection = useCallback(() => {
    const allFlat = flattenLines(lines);
    const linesById = new Map(allFlat.map((l) => [l.id, l]));
    const originId = selectionPurpose === "solicitaAutorizar" ? solicitaAutorizarPrompt?.lineId : ocRequiredPrompt?.lineId;
    const chosen = allFlat
      .filter((l) => selectedLineIds.has(l.id) && l.id !== originId && !l.children?.length)
      // Monto en vivo, no el amount_uf guardado -- para una línea "%" (Gastos
      // Generales/Utilidades) ese valor queda obsoleto salvo que se haya
      // editado monto/cantidad/precio/moneda directamente (ver
      // recalcPercentageLinesLocally), aunque el árbol ya muestre el correcto.
      .map((l) => ({ id: l.id, name: l.name, amount_uf: calculateLineLiveAmount(l, linesById, templatePricesMap, ufValue), status: l.status }));
    // "Solicita Autorizar" no admite líneas de valor 0: se descartan de la selección.
    const isZero = (l: { amount_uf: number }) => Math.abs(l.amount_uf) <= 0.0001;
    const discardedZero = selectionPurpose === "solicitaAutorizar" ? chosen.filter(isZero).length : 0;
    if (discardedZero > 0) {
      toast({
        variant: "destructive",
        title: "Líneas con valor 0 omitidas",
        description: `${discardedZero} línea(s) con valor 0 no pueden marcarse como "Solicita Autorizar" y se quitaron de la selección.`,
      });
    }
    setCapexAdditionalLines(selectionPurpose === "solicitaAutorizar" ? chosen.filter((l) => !isZero(l)) : chosen);
    setCapexAdditionalLinesVersion((v) => v + 1);
    handleExitSelectionMode();
  }, [lines, selectedLineIds, flattenLines, handleExitSelectionMode, ocRequiredPrompt, solicitaAutorizarPrompt, selectionPurpose, templatePricesMap, ufValue, toast]);

  // Editar un requerimiento "OC Requerida" ya creado, directamente desde su
  // badge en el árbol -- sin restricción de permiso propia (ver
  // onEditOcRequired en BudgetLineTree), para que cualquiera que vea la línea
  // pueda hacerlo, igual que el botón "Editar" (sin permiso propio) de la
  // sección "OC Requeridas".
  const handleEditOcRequired = useCallback(async (lineId: string) => {
    if (!contractId || loadingEditOcRequired) return;
    setLoadingEditOcRequired(true);
    try {
      const group = await loadOCRequiredGroupForLine(contractId, lineId, ufValue);
      if (!group) {
        toast({ variant: "destructive", title: "Sin requerimiento", description: "No se encontró ningún requerimiento de OC para esta línea." });
        return;
      }
      if (group.converted) {
        toast({
          title: "Ya convertida a Solicitud de OC",
          description: "Este requerimiento ya se convirtió en una Solicitud de OC -- edítalo desde la pestaña \"Órdenes de Compra\" > \"Solicitudes de OC\".",
        });
        return;
      }
      setEditOcRequiredGroup(group);
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message || "No se pudo cargar el requerimiento de OC." });
    } finally {
      setLoadingEditOcRequired(false);
    }
  }, [contractId, ufValue, toast, loadingEditOcRequired]);

  // "Avanzar a Requerimiento de OC" desde el diálogo de "Cotizado" (ver
  // CotizadoUploadDialog.tsx) -- reutiliza el mismo flujo completo de
  // CapexOCRequiredDialog que ya usa el badge "OC Requerida", solo que
  // entrando desde "Cotizado" en vez de desde el popover de estados.
  const handleAdvanceToOcRequerida = (ocRequeridaStatusId: string, initialFile: File | null) => {
    if (!cotizadoPrompt) return;
    setCapexAdditionalLines([]);
    setCapexAdditionalLinesVersion(0);
    setOcRequiredPrompt({
      lineId: cotizadoPrompt.lineId,
      lineName: cotizadoPrompt.lineName,
      lineAmountUf: cotizadoPrompt.lineAmountUf,
      lineCurrency: cotizadoPrompt.lineCurrency,
      lineStatus: cotizadoPrompt.lineStatus,
      newStatusId: ocRequeridaStatusId,
      supplierId: cotizadoPrompt.supplierId,
      supplierName: cotizadoPrompt.supplierName,
      initialFile,
    });
    setCotizadoPrompt(null);
  };

  // Selecciona de una sola vez todas las marcas de líneas movidas (is_ghost),
  // sin tener que expandir el árbol completo y marcarlas una por una.
  const handleSelectAllMoved = useCallback(() => {
    const movedIds = flattenLines(lines).filter((l) => l.is_ghost).map((l) => l.id);
    if (movedIds.length === 0) {
      toast({ title: "Sin líneas movidas", description: "No hay marcas de movimiento pendientes." });
      return;
    }
    setSelectedLineIds(new Set(movedIds));
  }, [lines, flattenLines]);

  const focusLine = useCallback((id: string, allLines: BudgetLine[]) => {
    // Expand ancestors: remove them from collapsed set
    const map = new Map(allLines.map(l => [l.id, l]));
    const toExpand = new Set<string>();
    let cursor = map.get(id);
    while (cursor?.parent_id) {
      toExpand.add(cursor.parent_id);
      cursor = map.get(cursor.parent_id);
    }
    setCollapsedIds(prev => {
      const next = new Set(prev);
      toExpand.forEach(i => next.delete(i));
      return next;
    });
    setTimeout(() => {
      const el = document.querySelector(`[data-line-id="${id}"]`) as HTMLElement | null;
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("ring-2", "ring-primary", "ring-offset-2");
        setTimeout(() => el.classList.remove("ring-2", "ring-primary", "ring-offset-2"), 2000);
      }
    }, 150);
  }, []);

  const handleSearch = useCallback((query: string) => {
    setSearchQuery(query);
    const q = query.trim().toLowerCase();
    if (!q) { setSearchMatches([]); setSearchIndex(0); return; }
    const flat = flattenLines(lines);
    const matches = flat.filter(l => l.name?.toLowerCase().includes(q)).map(l => l.id);
    setSearchMatches(matches);
    setSearchIndex(0);
    if (matches.length > 0) focusLine(matches[0], flat);
  }, [lines, flattenLines, focusLine]);

  const handleSearchNext = useCallback(() => {
    if (searchMatches.length === 0) return;
    const next = (searchIndex + 1) % searchMatches.length;
    setSearchIndex(next);
    focusLine(searchMatches[next], flattenLines(lines));
  }, [searchMatches, searchIndex, focusLine, flattenLines, lines]);


  // Debounced onRefresh
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debouncedRefresh = useCallback(() => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      onRefresh?.();
    }, 500);
  }, [onRefresh]);
  
  // OC Request Dialog state
  const [showOCRequestDialog, setShowOCRequestDialog] = useState(false);
  const [ocRequestLineId, setOcRequestLineId] = useState("");
  const [ocRequestLineName, setOcRequestLineName] = useState("");
  const [ocRequestLineAvailable, setOcRequestLineAvailable] = useState(0);
  const [ocRequestLineBudget, setOcRequestLineBudget] = useState(0);
  const [ocRequestLineSupplierId, setOcRequestLineSupplierId] = useState<string | null>(null);
  const [ocRequestLineSupplierName, setOcRequestLineSupplierName] = useState<string | null>(null);

  const { isAdmin, hasPermission } = useAuth();
  // Órdenes CO del contrato: su suma es el Monto Congelado del CAPEX
  const { orders: coOrders } = useContractCoOrders(contractId);

  // OC directa desde una línea, en un local mixto (2+ CEBE): el gasto se distribuye entre sus CEBE.
  // (No aplica a contratos de servicio: no tienen CEBE por empresa.)
  const { cebes: ocCebes, isMixed: ocCebeMixed, loading: ocCebesLoading } = useContractCebeSet(serviceContractId ? null : contractId);
  const ocTotalForDistClp = (() => {
    const entered = parseFloat(ocForm.amount) || 0;
    return Math.round(ocForm.currency === "CLP" && ufValue > 0 ? entered : entered * ufValue);
  })();
  const ocDist = useCebeDistribution(ocCebeMixed ? ocCebes.map((c) => c.id) : [], ocTotalForDistClp);

  // Budget granular permissions — parent grant (contract_budget:edit) covers all sub-actions
  const parentBudgetEdit = isAdmin || hasPermission("contract_budget", "edit");
  const canEditLines   = parentBudgetEdit || hasPermission("budget_editar_lineas",  "edit");
  const canApprove     = parentBudgetEdit || hasPermission("budget_aprobar_gastos", "edit");
  const canManageOC    = parentBudgetEdit || hasPermission("budget_ordenes_compra", "edit");
  const canExport      = isAdmin || hasPermission("budget_exportar", "view")
    || hasPermission("contract_budget", "view");

  const [focusNewLineId, setFocusNewLineId] = useState<string | null>(null);

  // Monto consumido (CLP) por línea de gasto — suma de OC del año en curso,
  // agrupada por budget_line_id. Alimenta el "disponible por línea" que se
  // muestra debajo del monto autorizado en cada línea de gasto de CAPEX.
  // Solo se calcula para contratos regulares (contractId) — los contratos de
  // servicio no comparten el mismo modelo de OC por línea.
  const [consumedByLineClp, setConsumedByLineClp] = useState<Record<string, number> | null>(null);

  useEffect(() => {
    if (budgetType !== "capex" || !contractId) {
      setConsumedByLineClp(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data: pos, error } = await supabase
        .from("purchase_orders")
        .select("id, budget_line_id, amount_uf, amount_clp, uf_value_at_entry, opex_master_id, opex_category_id, budget_classification")
        .eq("contract_id", contractId)
        .eq("year", selectedYear)
        .is("deleted_at", null);
      if (cancelled) return;
      if (error) {
        console.error("Error loading consumido por línea:", error);
        setConsumedByLineClp({});
        return;
      }
      const resolveClp = (rec: { amount_clp?: number | null; amount_uf: number; uf_value_at_entry?: number | null }): number => {
        if (rec.amount_clp != null && rec.amount_clp !== 0) return rec.amount_clp;
        if (rec.uf_value_at_entry) return Math.round(rec.amount_uf * rec.uf_value_at_entry);
        return Math.round(rec.amount_uf * (ufValue || 1));
      };
      // Las OC creadas sobre varias líneas a la vez quedan con budget_line_id =
      // la primera línea elegida y amount_uf/amount_clp = el TOTAL de todas.
      // El reparto real por línea vive en purchase_order_budget_lines (una fila
      // por línea con su amount_uf individual) — mismo patrón que
      // loadCapexLineUsage en CentralizedOrderCreator.tsx. Solo se usa el monto
      // completo de la OC como fallback cuando no tiene ninguna fila asociada
      // (OC legado de una sola línea).
      const capexPos = (pos || []).filter((o) => {
        const isOpex = o.opex_master_id || o.opex_category_id || o.budget_classification === "OPEX";
        return !isOpex;
      });
      const capexPoIds = capexPos.map((o) => o.id);
      const poById = new Map(capexPos.map((o) => [o.id, o]));

      let assocRows: { purchase_order_id: string; budget_line_id: string | null; amount_uf: number }[] = [];
      if (capexPoIds.length > 0) {
        const { data: assoc, error: assocError } = await supabase
          .from("purchase_order_budget_lines")
          .select("purchase_order_id, budget_line_id, amount_uf")
          .in("purchase_order_id", capexPoIds);
        if (cancelled) return;
        if (assocError) {
          console.error("Error loading purchase_order_budget_lines:", assocError);
        } else {
          assocRows = assoc || [];
        }
      }
      const assocOrderIdSet = new Set(assocRows.map((a) => a.purchase_order_id));

      const map: Record<string, number> = {};
      assocRows.forEach((a) => {
        const po = poById.get(a.purchase_order_id);
        if (!po || !a.budget_line_id) return;
        const splitClp = po.uf_value_at_entry
          ? Math.round((a.amount_uf || 0) * po.uf_value_at_entry)
          : Math.round((a.amount_uf || 0) * (ufValue || 1));
        map[a.budget_line_id] = (map[a.budget_line_id] || 0) + splitClp;
      });
      capexPos.forEach((o) => {
        if (!o.budget_line_id || assocOrderIdSet.has(o.id)) return;
        map[o.budget_line_id] = (map[o.budget_line_id] || 0) + resolveClp(o);
      });
      setConsumedByLineClp(map);
    })();
    return () => { cancelled = true; };
  }, [budgetType, contractId, selectedYear, ufValue]);

  // Monto (CLP) reservado por Solicitudes de OC pendientes en cada línea CAPEX: también
  // se descuenta del disponible. De paso marca "OC Solicitada" las líneas que tienen una
  // solicitud pendiente y quedaron "Sin estado".
  const [requestedByLineClp, setRequestedByLineClp] = useState<Record<string, number>>({});
  const repairedBudgetRef = useRef<string | null>(null);

  useEffect(() => {
    if (budgetType !== "capex" || !contractId || lines.length === 0) {
      setRequestedByLineClp({});
      return;
    }
    const ids: string[] = [];
    const collect = (items: BudgetLine[]) => items.forEach((i) => {
      ids.push(i.id);
      if (i.children?.length) collect(i.children);
    });
    collect(lines);
    const budgetId = lines[0].budget_id;
    let cancelled = false;
    (async () => {
      try {
        const usage = await loadPendingRequestUsage(ids);
        if (cancelled) return;
        setRequestedByLineClp(Object.fromEntries(
          Object.entries(usage).map(([id, uf]) => [id, Math.round(uf * (ufValue || 1))]),
        ));
        if (repairedBudgetRef.current === budgetId) return;
        repairedBudgetRef.current = budgetId;
        const changed = await syncBudgetLineRequestStatus(Object.keys(usage), { onlyEmpty: true });
        if (changed > 0 && !cancelled) loadLines(budgetId);
      } catch (error) {
        console.error("Error loading solicitudes de OC por línea:", error);
      }
    })();
    return () => { cancelled = true; };
  }, [budgetType, contractId, lines, ufValue]);

  const usedByLineClp = useMemo(() => {
    if (!consumedByLineClp) return null;
    const total = { ...consumedByLineClp };
    Object.entries(requestedByLineClp).forEach(([id, clp]) => { total[id] = (total[id] || 0) + clp; });
    return total;
  }, [consumedByLineClp, requestedByLineClp]);

  useEffect(() => {
    loadBudgets();
  }, [contractId, budgetType]);

  useEffect(() => {
    if (budgets.length > 0) {
      const budget = budgets.find((b) => b.year === selectedYear);
      if (budget) {
        loadLines(budget.id);
      } else {
        setLines([]);
      }
    } else {
      setLines([]);
    }
  }, [selectedYear, budgets]);

  const loadBudgets = async () => {
    try {
      const filterCol = serviceContractId ? "service_contract_id" : "contract_id";
      const filterVal = serviceContractId ?? contractId!;
      const { data, error } = await supabase
        .from("contract_budgets")
        .select("*")
        .eq(filterCol, filterVal)
        .eq("budget_type", budgetType)
        .order("year", { ascending: false });

      if (error) throw error;
      setBudgets(data || []);
    } catch (error) {
      console.error("Error loading budgets:", error);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Líneas CAPEX que tienen algo que mostrar en "Ver Ppto/OC/Factura":
   * cotización (oc_quotations), OC/solicitud de OC (directa o vía tabla
   * puente) o factura de alguna de esas OC. Mismas tablas que
   * handleViewLineDetails, pero en lote para todas las líneas del
   * presupuesto de una vez (no una consulta por línea).
   */
  const computeLinesWithDetails = async (lineIds: string[]): Promise<Set<string>> => {
    if (lineIds.length === 0) return new Set();
    try {
      const [
        { data: quotations },
        { data: directPOs },
        { data: poJunction },
        { data: directRequests },
        { data: reqJunction },
      ] = await Promise.all([
        supabase.from("oc_quotations").select("budget_line_id").in("budget_line_id", lineIds),
        supabase.from("purchase_orders").select("id, budget_line_id").in("budget_line_id", lineIds),
        supabase.from("purchase_order_budget_lines").select("purchase_order_id, budget_line_id").in("budget_line_id", lineIds),
        supabase.from("oc_requests").select("id, budget_line_id").in("budget_line_id", lineIds),
        supabase.from("oc_budget_lines").select("oc_request_id, budget_line_id").in("budget_line_id", lineIds),
      ]);

      const result = new Set<string>();
      (quotations || []).forEach((q: any) => q.budget_line_id && result.add(q.budget_line_id));
      (directRequests || []).forEach((r: any) => r.budget_line_id && result.add(r.budget_line_id));
      (reqJunction || []).forEach((r: any) => r.budget_line_id && result.add(r.budget_line_id));

      // Mapa po_id -> lineIds (directo + vía tabla puente), para saber a qué
      // líneas asociar las facturas de cada OC en el siguiente paso.
      const poToLines = new Map<string, Set<string>>();
      const addPoLine = (poId: string | null, lineId: string | null) => {
        if (!poId || !lineId) return;
        result.add(lineId);
        const set = poToLines.get(poId) ?? new Set<string>();
        set.add(lineId);
        poToLines.set(poId, set);
      };
      (directPOs || []).forEach((po: any) => addPoLine(po.id, po.budget_line_id));
      (poJunction || []).forEach((j: any) => addPoLine(j.purchase_order_id, j.budget_line_id));

      const allPoIds = Array.from(poToLines.keys());
      if (allPoIds.length > 0) {
        const { data: invoicedPOs } = await supabase
          .from("invoices")
          .select("purchase_order_id")
          .in("purchase_order_id", allPoIds);
        (invoicedPOs || []).forEach((inv: any) => {
          const lineIdsForPo = poToLines.get(inv.purchase_order_id);
          lineIdsForPo?.forEach((id) => result.add(id));
        });
      }

      return result;
    } catch (error) {
      console.error("Error computing lines with details:", error);
      return new Set();
    }
  };

  const loadLines = async (budgetId: string) => {
    try {
      const { data, error } = await supabase
        .from("budget_lines")
        .select("*")
        .eq("budget_id", budgetId)
        .is("deleted_at", null)
        .order("display_order");

      if (error) throw error;
      const flatLines = (data || []) as BudgetLine[];
      const tree = buildTree(flatLines);
      setLines(tree);

      if (budgetType === "capex") {
        computeLinesWithDetails(flatLines.map((l) => l.id)).then(setLinesWithDetails);
      }

      // Estado inicial: al abrir este presupuesto por primera vez, colapsar todas
      // las ramas. Solo la primera carga de cada budgetId; recargas posteriores
      // conservan el estado de expansión actual.
      if (collapseInitedBudgetRef.current !== budgetId) {
        collapseInitedBudgetRef.current = budgetId;
        const parentIds: string[] = [];
        const collectParents = (items: BudgetLine[]) => items.forEach((i) => {
          if (i.children?.length) { parentIds.push(i.id); collectParents(i.children); }
        });
        collectParents(tree);
        setCollapsedIds(new Set(parentIds));
      }

      // Fetch template prices for lines with template_line_id
      const templateLineIds = flatLines
        .filter(l => l.template_line_id)
        .map(l => ({ lineId: l.id, templateId: l.template_line_id! }));
      
      if (templateLineIds.length > 0) {
        const uniqueTemplateIds = [...new Set(templateLineIds.map(m => m.templateId))];
        const { data: templateData } = await supabase
          .from("budget_template_lines")
          .select("id, default_amount_uf")
          .in("id", uniqueTemplateIds);
        
        if (templateData) {
          const tMap: Record<string, number> = {};
          templateData.forEach(t => { tMap[t.id] = t.default_amount_uf || 0; });
          const pricesMap: Record<string, number> = {};
          templateLineIds.forEach(m => { pricesMap[m.lineId] = tMap[m.templateId] ?? 0; });
          setTemplatePricesMap(pricesMap);
        }
      } else {
        setTemplatePricesMap({});
      }
    } catch (error) {
      console.error("Error loading lines:", error);
    }
  };

  const buildTree = (flatLines: BudgetLine[]): BudgetLine[] => {
    const map = new Map<string, BudgetLine>();
    const roots: BudgetLine[] = [];

    flatLines.forEach((line) => {
      map.set(line.id, { ...line, children: [] });
    });

    flatLines.forEach((line) => {
      const node = map.get(line.id)!;
      if (line.parent_id) {
        const parent = map.get(line.parent_id);
        if (parent) {
          parent.children!.push(node);
        }
      } else {
        roots.push(node);
      }
    });

    return roots;
  };

  const handleAddLine = async (parentId: string | null) => {
    const budget = budgets.find((b) => b.year === selectedYear);
    if (!budget || budget.is_closed) return;

    try {
      const { data: newLine, error } = await (supabase.from("budget_lines").insert({
        budget_id: budget.id,
        parent_id: parentId,
        name: "Nueva línea",
        amount_uf: 0,
        status: "no_autorizado",
        quantity: 0,
        unit_type: "m2",
        currency: "UF",
        unit_price: 0,
      } as any).select("id, parent_id, display_order").single() as any);

      if (error) throw error;
      setFocusNewLineId(newLine?.id ?? null);
      await loadLines(budget.id);
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
    }
  };

  const handleAddPercentageLine = async (sourceLineId: string, name: string, percentage: number) => {
    const budget = budgets.find((b) => b.year === selectedYear);
    if (!budget || budget.is_closed) return;

    const flattenTree = (items: BudgetLine[]): BudgetLine[] => {
      const result: BudgetLine[] = [];
      items.forEach(item => {
        result.push(item);
        if (item.children?.length) result.push(...flattenTree(item.children));
      });
      return result;
    };
    const sourceLine = flattenTree(lines).find((l) => l.id === sourceLineId);
    if (!sourceLine) return;

    try {
      const { error } = await (supabase.from("budget_lines").insert({
        budget_id: budget.id,
        parent_id: sourceLineId,
        name,
        amount_uf: 0,
        // A surcharge on an already-authorized line should itself count as authorized —
        // hardcoding "no_autorizado" here left it silently contributing to the "No
        // Autorizado" total forever, with no obvious status control to fix it from.
        status: sourceLine.status,
        quantity: 1,
        unit_type: "m2",
        currency: "UF",
        unit_price: 0,
        calc_type: "percentage",
        calc_source_line_id: sourceLineId,
        calc_percentage: percentage,
        display_order: 99999,
      } as any) as any);

      if (error) throw error;
      await loadLines(budget.id);
      await recalcPercentageLinesLocally(budget.id);
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
    }
  };

  // Called by BudgetLineTreeWithDrag when drag-to-reorder completes.
  // siblingIds = ordered array of IDs for siblings at the dragged level.
  const handleReorderLines = async (lineId: string, siblingIds: string[]) => {
    const budget = budgets.find((b) => b.year === selectedYear);
    if (!budget) return;
    await Promise.all(
      siblingIds.map((id, index) =>
        supabase.from("budget_lines").update({ display_order: index } as any).eq("id", id)
      )
    );
    loadLines(budget.id);
  };

  const handleUpdateLine = async (id: string, data: Partial<BudgetLine>) => {
    const budget = budgets.find((b) => b.year === selectedYear);
    if (budget?.is_closed) return;

    // Guarda de seguridad: ninguna vía puede dejar una línea de valor 0 en "Solicita Autorizar".
    if (data.status === "solicita_autorizar") {
      const linesById = new Map(flattenLines(lines).map((l) => [l.id, l]));
      const target = linesById.get(id);
      if (target && Math.abs(calculateLineLiveAmount(target, linesById, templatePricesMap, ufValue)) <= 0.0001) {
        toast({
          variant: "destructive",
          title: "No se puede solicitar autorización",
          description: "Las líneas con valor 0 no pueden marcarse como \"Solicita Autorizar\".",
        });
        return;
      }
    }

    // Check if this is a status change and the line has children
    if (data.status) {
      const hasChildren = hasDescendantsCheck(id);
      if (hasChildren) {
        setPendingStatusChange({ id, newStatus: data.status, hasChildren: true });
        setShowStatePropagation(true);
        return;
      }
    }

    await applyLineUpdate(id, data);
  };

  const hasDescendantsCheck = (lineId: string): boolean => {
    return hasDescendants(lines, lineId);
  };

  const applyLineUpdate = async (id: string, data: Partial<BudgetLine>) => {
    const budget = budgets.find((b) => b.year === selectedYear);

    // Detect "authorize a surcharge" — fold its amount into the base line
    if (data.status === "autorizado") {
      // Locate the line in the current tree
      const findInTree = (items: BudgetLine[]): BudgetLine | null => {
        for (const it of items) {
          if (it.id === id) return it;
          if (it.children?.length) {
            const f = findInTree(it.children);
            if (f) return f;
          }
        }
        return null;
      };
      const surchargeLine = findInTree(lines);
      if (surchargeLine?.is_surcharge && surchargeLine.surcharge_parent_line_id && !surchargeLine.merged_into_line_id) {
        const baseLine = findInTree(lines)
          ? (function findById(items: BudgetLine[]): BudgetLine | null {
              for (const it of items) {
                if (it.id === surchargeLine.surcharge_parent_line_id) return it;
                if (it.children?.length) {
                  const f = findById(it.children);
                  if (f) return f;
                }
              }
              return null;
            })(lines)
          : null;
        if (baseLine) {
          try {
            const surchargeUf = surchargeLine.amount_uf || 0;
            const baseAmount = baseLine.amount_uf || 0;
            const baseQty = baseLine.quantity || 1;
            const newBaseAmount = baseAmount + surchargeUf;
            const newUnitPrice = baseQty > 0 ? newBaseAmount / baseQty : (baseLine.unit_price || 0);
            const originalSnapshot = baseLine.original_amount_uf ?? baseAmount;

            // Update base line (snapshot original first time)
            const { error: e1 } = await supabase
              .from("budget_lines")
              .update({
                amount_uf: newBaseAmount,
                unit_price: newUnitPrice,
                original_amount_uf: originalSnapshot,
              })
              .eq("id", baseLine.id);
            if (e1) throw e1;

            // Mark surcharge as merged + authorized
            const { error: e2 } = await supabase
              .from("budget_lines")
              .update({
                status: "autorizado",
                merged_into_line_id: baseLine.id,
              })
              .eq("id", id);
            if (e2) throw e2;

            toast({ title: "Adicional autorizado", description: "El monto se sumó a la línea original" });
            if (budget) await loadLines(budget.id);
            debouncedRefresh();
            return;
          } catch (error: any) {
            toast({ variant: "destructive", title: "Error", description: error.message });
            if (budget) loadLines(budget.id);
            return;
          }
        }
      }
    }

    // 1. Optimistic UI: update local state immediately
    setLines(prev => {
      const updateInTree = (items: BudgetLine[]): BudgetLine[] => {
        let changed = false;
        const result = items.map(item => {
          if (item.id === id) {
            changed = true;
            return { ...item, ...data };
          }
          if (item.children?.length) {
            const newChildren = updateInTree(item.children);
            if (newChildren !== item.children) {
              changed = true;
              return { ...item, children: newChildren };
            }
          }
          return item;
        });
        return changed ? result : items;
      };
      return updateInTree(prev);
    });

    // 2. Background DB update (non-blocking for UI)
    try {
      const { error } = await supabase.from("budget_lines").update(data).eq("id", id);
      if (error) throw error;

      // Un cambio de status dispara triggers en la DB que recalculan
      // progress_status_id (badge "Sin Cotización"/"Con OC"/etc.); el update
      // optimista de arriba no conoce ese valor nuevo, así que hay que
      // releerlo para que el badge se actualice sin recargar la página.
      if (data.status) {
        const { data: refreshed } = await supabase
          .from("budget_lines")
          .select("progress_status_id")
          .eq("id", id)
          .maybeSingle();
        if (refreshed) {
          setLines(prev => {
            const updateInTree = (items: BudgetLine[]): BudgetLine[] => {
              let changed = false;
              const result = items.map(item => {
                if (item.id === id) {
                  changed = true;
                  return { ...item, progress_status_id: refreshed.progress_status_id };
                }
                if (item.children?.length) {
                  const newChildren = updateInTree(item.children);
                  if (newChildren !== item.children) {
                    changed = true;
                    return { ...item, children: newChildren };
                  }
                }
                return item;
              });
              return changed ? result : items;
            };
            return updateInTree(prev);
          });
        }
      }

      // 3. Recalculate percentage lines in background, update local state only
      if (budget && (data.amount_uf !== undefined || data.quantity !== undefined || data.unit_price !== undefined || data.currency !== undefined)) {
        recalcPercentageLinesLocally(budget.id);
        // Debounced refresh for parent dashboard
        debouncedRefresh();
      } else {
        debouncedRefresh();
      }
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
      // Revert: reload from DB on error
      if (budget) loadLines(budget.id);
    }
  };

  // Recalculate percentage lines and update both DB and local state without full reload
  const recalcPercentageLinesLocally = async (budgetId: string) => {
    try {
      // Flatten local tree instead of fetching from DB (optimistic state is already applied)
      const flattenTree = (items: BudgetLine[]): BudgetLine[] => {
        const result: BudgetLine[] = [];
        items.forEach(item => {
          result.push(item);
          if (item.children?.length) result.push(...flattenTree(item.children));
        });
        return result;
      };
      const allFlatLines = flattenTree(lines);
      if (allFlatLines.length === 0) return;
      
      const percentageLines = allFlatLines.filter(l => l.calc_type === "percentage" && l.calc_source_line_id);
      if (percentageLines.length === 0) return;

      const lineMap = new Map(allFlatLines.map(l => [l.id, l]));
      
      const calcSubtotal = (parentId: string): number => {
        const children = allFlatLines.filter(l => l.parent_id === parentId && l.calc_type !== "percentage");
        return children.reduce((sum, child) => {
          const childChildren = allFlatLines.filter(l => l.parent_id === child.id);
          if (childChildren.length > 0) {
            const childBase = calcSubtotal(child.id) * (child.quantity || 1);
            const childSurcharges = childChildren
              .filter(c => c.calc_type === "percentage")
              .reduce((s, c) => s + (childBase * (c.calc_percentage || 0)) / 100, 0);
            return sum + childBase + childSurcharges;
          }
          return sum + (child.amount_uf || 0);
        }, 0);
      };

      const updates: { id: string; newAmount: number }[] = [];
      const updatePromises = percentageLines.map(pLine => {
        const sourceLine = lineMap.get(pLine.calc_source_line_id!);
        if (!sourceLine) return null;
        
        const sourceChildren = allFlatLines.filter(l => l.parent_id === sourceLine.id);
        let sourceSubtotal: number;
        if (sourceChildren.length > 0) {
          sourceSubtotal = calcSubtotal(sourceLine.id);
          const srcMult = sourceLine.quantity || 1;
          sourceSubtotal = sourceSubtotal * srcMult;
        } else {
          sourceSubtotal = sourceLine.amount_uf || 0;
        }
        
        const newAmount = (sourceSubtotal * (pLine.calc_percentage || 0)) / 100;
        if (Math.abs(newAmount - (pLine.amount_uf || 0)) > 0.001) {
          updates.push({ id: pLine.id, newAmount });
          return supabase.from("budget_lines").update({ amount_uf: newAmount }).eq("id", pLine.id);
        }
        return null;
      }).filter(Boolean);
      
      if (updatePromises.length > 0) {
        await Promise.all(updatePromises);
      }
      
      // Update local state with new percentage amounts (no full reload)
      if (updates.length > 0) {
        setLines(prev => {
          const updateInTree = (items: BudgetLine[]): BudgetLine[] => {
            let changed = false;
            const result = items.map(item => {
              const upd = updates.find(u => u.id === item.id);
              if (upd) {
                changed = true;
                return { ...item, amount_uf: upd.newAmount };
              }
              if (item.children?.length) {
                const newChildren = updateInTree(item.children);
                if (newChildren !== item.children) {
                  changed = true;
                  return { ...item, children: newChildren };
                }
              }
              return item;
            });
            return changed ? result : items;
          };
          return updateInTree(prev);
        });
      }
    } catch (error) {
      console.error("Error recalculating percentage lines:", error);
    }
  };


  const handleConfirmStatusPropagation = async (applyToChildren: boolean) => {
    if (!pendingStatusChange) return;
    
    const budget = budgets.find((b) => b.year === selectedYear);
    if (!budget) return;

    try {
      // Update the parent line
      await supabase.from("budget_lines").update({ status: pendingStatusChange.newStatus }).eq("id", pendingStatusChange.id);

      // If apply to children, update all descendants
      if (applyToChildren) {
        const descendantIds = getAllDescendantIds(lines, pendingStatusChange.id);
        if (descendantIds.length > 0) {
          await supabase
            .from("budget_lines")
            .update({ status: pendingStatusChange.newStatus })
            .in("id", descendantIds);
        }
      }

      loadLines(budget.id);
      onRefresh?.();
      toast({
        title: "Estado actualizado", 
        description: applyToChildren 
          ? "Estado aplicado a la línea y todas sus sublíneas" 
          : "Estado aplicado solo a la línea seleccionada"
      });
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
    } finally {
      setShowStatePropagation(false);
      setPendingStatusChange(null);
    }
  };

  const handleDeleteLine = async (id: string, opts?: { bulk?: boolean }) => {
    const budget = budgets.find((b) => b.year === selectedYear);
    if (budget?.is_closed) return;

    // Recursive find (surcharges can be nested)
    const findInTree = (items: BudgetLine[]): BudgetLine | null => {
      for (const it of items) {
        if (it.id === id) return it;
        if (it.children?.length) {
          const f = findInTree(it.children);
          if (f) return f;
        }
      }
      return null;
    };
    const targetLine = findInTree(lines);

    // Las marcas de movimiento (ghost) pueden eliminarlas admins o quienes tengan
    // permiso de edición de líneas de presupuesto (p. ej. el rol Equipo Desarrollo).
    if (targetLine?.is_ghost && !canEditLines) {
      toast({
        variant: "destructive",
        title: "No autorizado",
        description: "No tienes permiso para eliminar marcas de movimiento.",
      });
      return;
    }

    try {
      // Get current user for audit
      const { data: { user } } = await supabase.auth.getUser();

      // If deleting a merged (authorized) surcharge, revert its contribution from the base line
      if (targetLine?.is_surcharge && targetLine.merged_into_line_id) {
        const baseLine = findInTree(lines)
          ? (function findById(items: BudgetLine[]): BudgetLine | null {
              for (const it of items) {
                if (it.id === targetLine.merged_into_line_id) return it;
                if (it.children?.length) {
                  const f = findById(it.children);
                  if (f) return f;
                }
              }
              return null;
            })(lines)
          : null;

        if (baseLine) {
          const surchargeUf = targetLine.amount_uf || 0;
          const currentBase = baseLine.amount_uf || 0;
          let newBaseAmount = currentBase - surchargeUf;

          // Check if any OTHER merged surcharges remain for this base line
          const { data: otherMerged } = await supabase
            .from("budget_lines")
            .select("id")
            .eq("merged_into_line_id", baseLine.id)
            .neq("id", id)
            .is("deleted_at", null);

          const noOthersLeft = !otherMerged || otherMerged.length === 0;
          // If no other merged surcharges remain, restore exactly to original snapshot
          if (noOthersLeft && baseLine.original_amount_uf != null) {
            newBaseAmount = baseLine.original_amount_uf;
          }

          const baseQty = baseLine.quantity || 1;
          const newUnitPrice = baseQty > 0 ? newBaseAmount / baseQty : (baseLine.unit_price || 0);

          const updatePayload: any = {
            amount_uf: newBaseAmount,
            unit_price: newUnitPrice,
          };
          // Clear snapshot when no merged surcharges remain
          if (noOthersLeft) updatePayload.original_amount_uf = null;

          const { error: revertErr } = await supabase
            .from("budget_lines")
            .update(updatePayload)
            .eq("id", baseLine.id);
          if (revertErr) throw revertErr;
        }
      }

      // Get all descendant IDs to soft-delete them too
      const descendantIds = getAllDescendantIds(lines, id);
      const allIdsToDelete = [id, ...descendantIds];
      
      // Soft delete: update deleted_at and deleted_by
      const { error } = await supabase
        .from("budget_lines")
        .update({ 
          deleted_at: new Date().toISOString(),
          deleted_by: user?.id || null
        })
        .in("id", allIdsToDelete);
        
      if (error) throw error;

      if (!opts?.bulk) {
        toast({
          title: "Línea(s) eliminada(s)",
          description: `${allIdsToDelete.length} línea(s) movida(s) a la papelera`
        });
        if (budget) loadLines(budget.id);
        onRefresh?.();
      }
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
      if (opts?.bulk) throw error; // que el bulk sepa que falló
    }
  };

  // Eliminar (papelera) todas las líneas seleccionadas en modo selección
  const handleDeleteSelectedLines = async () => {
    const budget = budgets.find((b) => b.year === selectedYear);
    if (budget?.is_closed || forceReadOnly) return;
    const ids = Array.from(selectedLineIds);
    if (ids.length === 0) {
      toast({ variant: "destructive", title: "Sin selección", description: "No hay líneas seleccionadas." });
      return;
    }
    if (!window.confirm(`¿Eliminar ${ids.length} línea${ids.length === 1 ? "" : "s"} seleccionada${ids.length === 1 ? "" : "s"}? Se moverá${ids.length === 1 ? "" : "n"} a la papelera (incluyendo sus sublíneas).`)) return;
    try {
      for (const id of ids) {
        await handleDeleteLine(id, { bulk: true });
      }
      toast({ title: "Líneas eliminadas", description: `${ids.length} línea(s) movida(s) a la papelera` });
      if (budget) loadLines(budget.id);
      onRefresh?.();
      handleExitSelectionMode();
    } catch {
      // el toast de error ya se mostró en handleDeleteLine
    }
  };

  // ---- Congelar monto (aprobado por directorio) ----
  const handleOpenFreeze = () => {
    if (!isAdmin) return; // solo ADMIN puede congelar/editar el monto
    const grandTotalUf = calculateGrandTotal(lines, templatePricesMap, ufValue);
    setFreezeValue(String(Math.round(convertUFToPesos(grandTotalUf))));
    setShowFreezeDialog(true);
  };

  const handleConfirmFreeze = async () => {
    if (!isAdmin) return;
    const budget = budgets.find((b) => b.year === selectedYear);
    if (!budget) return;
    const val = Math.round(parseFloat(freezeValue.replace(",", ".")));
    if (!Number.isFinite(val) || val < 0) {
      toast({ variant: "destructive", title: "Monto inválido", description: "Ingresa un monto en pesos válido." });
      return;
    }
    setFreezing(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      // Fuente de verdad: pesos. La UF se guarda solo como equivalente informativo.
      const { error } = await supabase
        .from("contract_budgets")
        .update({
          frozen_amount_clp: val,
          frozen_amount_uf: ufValue > 0 ? Math.round((val / ufValue) * 10000) / 10000 : null,
          frozen_at: new Date().toISOString(),
          frozen_by: user?.id || null,
        } as any)
        .eq("id", budget.id);
      if (error) {
        if (/frozen_amount|column|schema cache/i.test(error.message)) {
          throw new Error(
            "Falta aplicar una migración en la base de datos para esta función " +
            "(columna frozen_amount_clp en contract_budgets). Avísale al administrador.",
          );
        }
        throw error;
      }
      toast({ title: "Monto aprobado congelado", description: `Aprobado por directorio: ${formatCLP(val)}` });
      setShowFreezeDialog(false);
      loadBudgets();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
    } finally {
      setFreezing(false);
    }
  };

  const handleUnfreeze = async () => {
    if (!isAdmin) return;
    const budget = budgets.find((b) => b.year === selectedYear);
    if (!budget) return;
    if (!window.confirm("¿Descongelar el monto aprobado por directorio? Dejará de mostrarse como referencia.")) return;
    try {
      const { error } = await supabase
        .from("contract_budgets")
        .update({ frozen_amount_clp: null, frozen_amount_uf: null, frozen_at: null, frozen_by: null } as any)
        .eq("id", budget.id);
      if (error) throw error;
      toast({ title: "Monto descongelado" });
      loadBudgets();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
    }
  };

  // Base-line ids that must survive the "Solo No Autorizado" filter even though their OWN
  // real children may all be authorized: a pending surcharge (Adicional/Descuento) is stored
  // as a SIBLING of its base line (parent_id = base's own parent_id, linked only via
  // surcharge_parent_line_id) — not as its child — and BudgetLineTree only renders it inline
  // under a live, rendered instance of that base line. Without this, filtering out the base
  // line (because its real children don't match) silently orphans the surcharge: it survives
  // the filter as data but has no row left to render under.
  const surchargeBaseIdsToForceKeep = useMemo(() => {
    if (!showOnlyUnauthorized) return null;
    const ids = new Set<string>();
    const walk = (items: BudgetLine[]) => {
      items.forEach((l) => {
        if (
          l.is_surcharge &&
          !l.merged_into_line_id &&
          l.surcharge_parent_line_id &&
          l.status === "no_autorizado" &&
          Math.abs(l.amount_uf || 0) > 0.0001
        ) {
          ids.add(l.surcharge_parent_line_id);
        }
        if (l.children?.length) walk(l.children);
      });
    };
    walk(lines);
    return ids;
  }, [showOnlyUnauthorized, lines]);

  // Líneas a mostrar: opcionalmente oculta las de monto 0 y/o filtra a solo las
  // "No Autorizado" con valor > 0 (los totales se siguen calculando sobre el
  // set completo `lines`). Un nodo hoja se conserva si cumple los filtros
  // activos; una línea madre se conserva si alguna descendiente sobrevivió, o si
  // debe forzarse para no huerfanar una solicitud de adicional/descuento pendiente.
  const displayLines = useMemo(() => {
    if (!hideZeroLines && !showOnlyUnauthorized && !showOnlyPending) return lines;
    const keep = (nodes: BudgetLine[]): BudgetLine[] =>
      nodes.reduce<BudgetLine[]>((acc, n) => {
        const children = n.children ? keep(n.children) : [];
        const isLeaf = !n.children || n.children.length === 0;
        let matchesSelf = false;
        if (isLeaf) {
          const total = calculateGrandTotal([n], templatePricesMap, ufValue);
          const hasValue = Math.abs(total) > 0.0001;
          const passesHideZero = !hideZeroLines || hasValue;
          const passesUnauthorizedOnly = !showOnlyUnauthorized || (n.status === "no_autorizado" && hasValue);
          const passesPendingOnly = !showOnlyPending || (n.status === "solicita_autorizar" && hasValue);
          matchesSelf = passesHideZero && passesUnauthorizedOnly && passesPendingOnly;
        }
        const forceKeep = !isLeaf && !!surchargeBaseIdsToForceKeep?.has(n.id);
        if (children.length > 0 || matchesSelf || forceKeep) {
          acc.push(!isLeaf ? { ...n, children } : n);
        }
        return acc;
      }, []);
    return keep(lines);
  }, [hideZeroLines, showOnlyUnauthorized, showOnlyPending, lines, templatePricesMap, ufValue, surchargeBaseIdsToForceKeep]);

  // Handle opening OC Request dialog from budget line
  const handleCreateOCRequestFromLine = async (budgetLineId: string, lineName: string) => {
    setOcRequestLineId(budgetLineId);
    setOcRequestLineName(lineName);
    
    // Find the line recursively
    const findLine = (items: BudgetLine[]): BudgetLine | null => {
      for (const item of items) {
        if (item.id === budgetLineId) return item;
        if (item.children?.length) {
          const found = findLine(item.children);
          if (found) return found;
        }
      }
      return null;
    };
    
    const budgetLine = findLine(lines);
    // Monto en vivo (el que muestra el presupuesto), no el amount_uf guardado.
    const lineAmount = budgetLine
      ? calculateLineLiveAmount(budgetLine, new Map(flattenLines(lines).map((l) => [l.id, l])), templatePricesMap, ufValue)
      : 0;
    setOcRequestLineBudget(lineAmount);
    setOcRequestLineSupplierId(budgetLine?.supplier_id ?? null);
    setOcRequestLineSupplierName(budgetLine?.supplier_name ?? null);
    
    // Calculate available (budget - existing OCs - existing requests)
    try {
      const usage = await loadCapexLineUsage([budgetLineId]);
      setOcRequestLineAvailable(lineAmount - (usage[budgetLineId] || 0));
    } catch (error) {
      console.error("Error calculating available:", error);
      setOcRequestLineAvailable(0);
      toast({ variant: "destructive", title: "Error", description: "No se pudo calcular el disponible de la línea. Intenta nuevamente." });
      return;
    }
    
    setShowOCRequestDialog(true);
  };

  // Export suppliers assigned to CAPEX lines
  const handleExportSuppliers = async () => {
    if (!lines.length) {
      toast({ title: "Sin líneas", description: "No hay líneas en el presupuesto.", variant: "destructive" });
      return;
    }

    // Collect supplier IDs from all lines (including children)
    const supplierIds = new Set<string>();
    const collectSupplierIds = (items: BudgetLine[]) => {
      for (const it of items) {
        if (it.supplier_id) supplierIds.add(it.supplier_id);
        if (it.children?.length) collectSupplierIds(it.children);
      }
    };
    collectSupplierIds(lines);

    if (supplierIds.size === 0) {
      toast({ title: "Sin proveedores", description: "No hay proveedores asignados a las líneas.", variant: "destructive" });
      return;
    }

    try {
      const { data: suppliers, error } = await supabase
        .from("suppliers")
        .select("id, name, rut, contact_name, email, phone, street, street_number, commune, category:supplier_categories(name)")
        .in("id", Array.from(supplierIds))
        .order("name");
      if (error) throw error;

      // Bank details live in an admin-only table; fetch separately (empty for non-admins)
      const { data: bankRows } = await supabase
        .from("supplier_bank_details")
        .select("supplier_id, bank_name, bank_account_type, bank_account_number")
        .in("supplier_id", Array.from(supplierIds));
      const bankMap = new Map((bankRows || []).map((b: any) => [b.supplier_id, b]));

      const headers = ["Nombre", "RUT", "Rubro", "Contacto", "Email", "Teléfono", "Dirección", "Comuna", "Banco", "Tipo de Cuenta", "N° Cuenta"];
      const rows = (suppliers || []).map((s: any) => {
        const bank = bankMap.get(s.id);
        return [
          s.name || "",
          s.rut || "",
          s.category?.name || "",
          s.contact_name || "",
          s.email || "",
          s.phone || "",
          [s.street, s.street_number].filter(Boolean).join(" "),
          s.commune || "",
          bank?.bank_name || "",
          bank?.bank_account_type || "",
          bank?.bank_account_number || "",
        ];
      });

      const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      ws["!cols"] = [{ wch: 30 }, { wch: 14 }, { wch: 22 }, { wch: 22 }, { wch: 28 }, { wch: 16 }, { wch: 30 }, { wch: 18 }, { wch: 18 }, { wch: 16 }, { wch: 22 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Proveedores");
      const fileName = `proveedores_capex_${contractName || "contrato"}_${selectedYear}.xlsx`;
      XLSX.writeFile(wb, fileName);

      toast({ title: "Descarga completada", description: `${rows.length} proveedor(es) exportado(s).` });
    } catch (e: any) {
      console.error(e);
      toast({ title: "Error", description: e.message || "No se pudo descargar el listado.", variant: "destructive" });
    }
  };

  // Export budget lines to Excel
  const handleExportExcel = () => {
    if (!lines.length || !currentBudget) return;

    // Flatten tree to map for percentage source resolution
    const flatMap = new Map<string, BudgetLine>();
    const flatten = (items: BudgetLine[]) => {
      for (const it of items) {
        flatMap.set(it.id, it);
        if (it.children?.length) flatten(it.children);
      }
    };
    flatten(lines);

    // Compute UF amount mirroring BudgetLineTree logic (handles CLP→UF, parents, %)
    const computeLineUF = (line: BudgetLine): number => {
      // Percentage line (e.g., Gastos Generales / Utilidades)
      if (line.calc_type === "percentage" && line.calc_source_line_id) {
        const src = flatMap.get(line.calc_source_line_id);
        if (!src) return line.amount_uf || 0;
        const srcBase = src.children?.length
          ? computeChildrenSubtotal(src.children) * (src.quantity || 1)
          : (src.amount_uf || 0);
        return (srcBase * (line.calc_percentage || 0)) / 100;
      }
      // Parent
      if (line.children?.length) {
        const subtotal = computeChildrenSubtotal(line.children);
        const mult = line.quantity || 1;
        const base = subtotal * mult;
        // Add percentage surcharges that reference this parent
        let surcharges = 0;
        flatMap.forEach((l) => {
          if (l.calc_type === "percentage" && l.calc_source_line_id === line.id) {
            surcharges += (base * (l.calc_percentage || 0)) / 100;
          }
        });
        return base + surcharges;
      }
      // Leaf
      const qty = line.quantity || 0;
      const localPrice = line.unit_price || 0;
      const tplPrice = templatePricesMap[line.id] ?? 0;
      const price = localPrice > 0 ? localPrice : tplPrice;
      if (qty <= 0 || price <= 0) return line.amount_uf || 0;
      let amount = qty * price;
      if (line.currency === "CLP" && ufValue > 0) {
        amount = amount / ufValue;
      }
      return amount;
    };

    const computeChildrenSubtotal = (children: BudgetLine[]): number => {
      return children.reduce((sum, child) => {
        // Skip percentage lines — handled by the surcharges loop in computeLineUF to avoid circular refs.
        // Delegate parent children to computeLineUF (not a bare recursion) so nested surcharges roll up.
        if (child.calc_type === "percentage") return sum;
        return sum + computeLineUF(child);
      }, 0);
    };

    // Header rows: A1 label, B1 = UF value (referenced by formulas)
    const headerRows: any[][] = [
      ["Valor UF (CLP):", ufValue || 0],
      [],
      ["Línea", "Cantidad", "Unidad", "Moneda", "P. Unitario", "Total (UF)", "Total (CLP)", "Estado"],
    ];

    const ws = XLSX.utils.aoa_to_sheet(headerRows);

    const rootRowRefs: number[] = [];
    let currentRow = headerRows.length;

    const writeLine = (line: BudgetLine, level: number, isRoot: boolean) => {
      const excelRow = currentRow + 1;
      const indent = "  ".repeat(level);
      const isParent = !!line.children?.length;
      const totalUF = computeLineUF(line);
      const currency = line.currency || "UF";
      const row: any[] = [
        indent + line.name,
        isParent ? "" : (line.quantity ?? ""),
        isParent ? "" : (line.unit_type ?? ""),
        isParent ? "" : currency,
        isParent ? "" : (line.unit_price ?? ""),
        totalUF,
        { f: `F${excelRow}*$B$1`, t: "n", z: '"$"#,##0' },
        line.status ?? "",
      ];
      XLSX.utils.sheet_add_aoa(ws, [row], { origin: `A${excelRow}` });
      const ufCell = ws[`F${excelRow}`];
      if (ufCell) ufCell.z = '"UF "#,##0.00';
      if (isRoot) rootRowRefs.push(excelRow);
      currentRow++;
      if (line.children?.length) {
        for (const child of line.children) writeLine(child, level + 1, false);
      }
    };

    for (const root of lines) writeLine(root, 0, true);

    // TOTAL row — sum only root rows
    const totalRow = currentRow + 1;
    const sumRefs = rootRowRefs.map((r) => `F${r}`).join(",");
    const totalAoa: any[] = [
      "TOTAL",
      "",
      "",
      "",
      "",
      { f: sumRefs ? `SUM(${sumRefs})` : "0", t: "n", z: '"UF "#,##0.00' },
      { f: `F${totalRow}*$B$1`, t: "n", z: '"$"#,##0' },
      "",
    ];
    XLSX.utils.sheet_add_aoa(ws, [totalAoa], { origin: `A${totalRow}` });

    ws["!cols"] = [
      { wch: 40 }, { wch: 10 }, { wch: 12 }, { wch: 8 }, { wch: 14 }, { wch: 16 }, { wch: 18 }, { wch: 14 },
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Presupuesto");
    const fileName = `${contractName || "Contrato"} - ${title} ${currentBudget.year}.xlsx`;
    XLSX.writeFile(wb, fileName);
  };


  const handleCreateOCFromLine = async (budgetLineId: string, lineName: string) => {
    setOcBudgetLineId(budgetLineId);
    setOcLineName(lineName);
    setOcForm({
      order_number: "",
      supplier_name: "",
      description: lineName,
      amount: "",
      currency: "UF"
    });
    ocDist.reset();
    setShowOCDialog(true);
    setLoadingLineAvailable(true);
    
    try {
      // Find the line recursively
      const findLine = (items: BudgetLine[]): BudgetLine | null => {
        for (const item of items) {
          if (item.id === budgetLineId) return item;
          if (item.children?.length) {
            const found = findLine(item.children);
            if (found) return found;
          }
        }
        return null;
      };
      
      const budgetLine = findLine(lines);
      const lineAmount = budgetLine?.amount_uf || 0;
      setOcLineBudget(lineAmount);
      
      // Get existing OCs for this line to calculate used amount
      const { data: existingOCs } = await supabase
        .from("purchase_orders")
        .select("amount_uf")
        .eq("budget_line_id", budgetLineId)
        .eq("year", selectedYear);
      
      const usedAmount = (existingOCs || []).reduce((sum, oc) => sum + oc.amount_uf, 0);
      setOcLineAvailable(lineAmount - usedAmount);
    } catch (error) {
      console.error("Error calculating available amount:", error);
      setOcLineAvailable(0);
    } finally {
      setLoadingLineAvailable(false);
    }
  };

  // Handle creating OC
  const handleCreateOC = async () => {
    const budget = budgets.find((b) => b.year === selectedYear);
    if (!budget) return;

    const amount = parseFloat(ocForm.amount) || 0;
    let amountUf = amount;

    if (ocForm.currency === "CLP" && ufValue > 0) {
      amountUf = amount / ufValue;
    }

    // Validate that the OC doesn't exceed available amount
    if (amountUf > ocLineAvailable + 0.01) {
      toast({ 
        variant: "destructive", 
        title: "Monto excede disponible", 
        description: `El monto de la OC (${formatCLP(convertUFToPesos(amountUf))}) supera el disponible de la línea (${formatCLP(convertUFToPesos(ocLineAvailable))})` 
      });
      return;
    }

    // Local mixto: la distribución del gasto por CEBE es obligatoria y debe sumar el total.
    if (ocCebesLoading) {
      toast({ variant: "destructive", title: "Espera un momento", description: "Aún se están cargando los CEBE del local." });
      return;
    }
    if (ocCebeMixed && !ocDist.check.valid) {
      toast({ variant: "destructive", title: "Distribución por CEBE inválida", description: ocDist.check.errors[0] });
      return;
    }


    setCreatingOC(true);
    try {
      // Una OC no puede cargarse dos veces: si el N° ya existe, no se crea nada (ni se sube el archivo).
      // Se comprueba con el botón ya bloqueado para que un doble clic no cree dos.
      const duplicateMessage = await checkOrderNumberFree(ocForm.order_number);
      if (duplicateMessage) {
        toast({ variant: "destructive", title: "OC ya cargada", description: duplicateMessage });
        return;
      }
      let amountClp = 0;

      if (ocForm.currency === "CLP" && ufValue > 0) {
        amountClp = amount;
      } else {
        amountClp = amount * ufValue;
      }

      const ocPayload: Record<string, unknown> = {
        budget_id: budget.id,
        budget_line_id: ocBudgetLineId,
        order_number: ocForm.order_number,
        supplier_name: ocForm.supplier_name,
        description: ocForm.description,
        amount_uf: amountUf,
        amount_clp: amountClp,
        input_currency: ocForm.currency,
        uf_value_at_entry: ufValue,
        year: selectedYear,
        status: "abierta",
      };
      if (serviceContractId) {
        ocPayload.service_contract_id = serviceContractId;
      } else {
        ocPayload.contract_id = contractId;
      }
      const { data: createdOc, error } = await supabase.from("purchase_orders").insert(ocPayload).select("id").single();

      if (error) throw error;

      // Local mixto: guarda la distribución por CEBE de la OC.
      if (createdOc && ocCebeMixed && !serviceContractId) {
        try {
          await saveDistribution({ kind: "order", contractId, id: createdOc.id }, ocDist.rows, Math.round(amountClp));
        } catch (distError) {
          console.error("Error al guardar la distribución por CEBE:", distError);
          toast({
            variant: "destructive",
            title: "OC creada sin distribución por CEBE",
            description: "No se pudo guardar la distribución por CEBE de la OC. Avísale al administrador.",
          });
        }
      }

      toast({ title: "OC creada", description: `Orden de compra ${ocForm.order_number} creada exitosamente` });
      setShowOCDialog(false);
      onRefresh?.();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
    } finally {
      setCreatingOC(false);
    }
  };

  // Handle opening Invoice dialog from budget line
  const handleCreateInvoiceFromLine = async (budgetLineId: string, lineName: string) => {
    setInvoiceBudgetLineId(budgetLineId);
    setInvoiceLineName(lineName);
    setInvoiceForm({
      invoice_number: "",
      invoice_date: new Date().toISOString().split('T')[0],
      amount: "",
      currency: "UF",
      purchase_order_id: ""
    });
    setShowInvoiceDialog(true);
    
    // Load existing OCs for this budget line
    setLoadingLineOCs(true);
    try {
      const { data, error } = await supabase
        .from("purchase_orders")
        .select("id, order_number, supplier_name, amount_uf, amount_clp")
        .eq("budget_line_id", budgetLineId)
        .eq("year", selectedYear)
        .order("order_date", { ascending: false });

      if (error) throw error;
      setLineOCs(data || []);
    } catch (error) {
      console.error("Error loading OCs for line:", error);
      setLineOCs([]);
    } finally {
      setLoadingLineOCs(false);
    }
  };

  // Handle creating Invoice - must select existing OC
  const handleCreateInvoice = async () => {
    if (!invoiceForm.purchase_order_id) {
      toast({ variant: "destructive", title: "Error", description: "Debe seleccionar una Orden de Compra" });
      return;
    }

    setCreatingInvoice(true);
    try {
      const amount = parseFloat(invoiceForm.amount) || 0;
      let amountUf = amount;
      let amountClp = 0;

      if (invoiceForm.currency === "CLP" && ufValue > 0) {
        amountUf = amount / ufValue;
        amountClp = amount;
      } else {
        amountClp = amount * ufValue;
      }

      // Create the invoice with selected OC
      const { error } = await supabase.from("invoices").insert({
        purchase_order_id: invoiceForm.purchase_order_id,
        invoice_number: invoiceForm.invoice_number,
        invoice_date: invoiceForm.invoice_date,
        amount_uf: amountUf,
        amount_clp: amountClp,
        input_currency: invoiceForm.currency,
        uf_value_at_entry: ufValue,
        reception_status: "pendiente"
      });

      if (error) throw error;

      toast({ title: "Factura registrada", description: `Factura ${invoiceForm.invoice_number} creada exitosamente` });
      setShowInvoiceDialog(false);
      onRefresh?.();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
    } finally {
      setCreatingInvoice(false);
    }
  };

  // Handler to view line details (OCs, invoices, credit notes, requests)
  const handleViewLineDetails = async (budgetLineId: string, lineName: string) => {
    setLineDetailsId(budgetLineId);
    setLineDetailsName(lineName);
    setShowLineDetailsDialog(true);
    setLoadingLineDetails(true);

    try {
      // Además del vínculo directo budget_line_id, una OC/solicitud puede estar
      // asignada a esta línea vía las tablas puente (asignación a múltiples
      // líneas) — hay que incluir ambos casos o "Ver OC/Fact." queda incompleto.
      // El monto de esas filas puente es el que corresponde a ESTA línea (el
      // total de la OC/solicitud se reparte entre varias) — a diferencia del
      // monto total en purchase_orders/oc_requests, que es el de todas las
      // líneas juntas.
      const [{ data: poJunction }, { data: reqJunction }] = await Promise.all([
        supabase.from("purchase_order_budget_lines").select("purchase_order_id, amount_uf").eq("budget_line_id", budgetLineId),
        supabase.from("oc_budget_lines").select("oc_request_id, amount_uf").eq("budget_line_id", budgetLineId),
      ]);
      const junctionPoIds = Array.from(new Set((poJunction || []).map(r => r.purchase_order_id).filter(Boolean)));
      const junctionReqIds = Array.from(new Set((reqJunction || []).map(r => r.oc_request_id).filter(Boolean)));
      const lineUfByPoId = new Map((poJunction || []).filter(r => r.purchase_order_id).map(r => [r.purchase_order_id as string, r.amount_uf || 0]));
      const lineUfByReqId = new Map((reqJunction || []).filter(r => r.oc_request_id).map(r => [r.oc_request_id as string, r.amount_uf || 0]));

      // Fetch OCs for this budget line (directo + vía tabla puente)
      const ocsBaseQuery = supabase
        .from("purchase_orders")
        .select("id, order_number, supplier_name, amount_uf, amount_clp, uf_value_at_entry, status")
        .order("order_date", { ascending: false });
      const { data: ocs, error: ocsError } = junctionPoIds.length > 0
        ? await ocsBaseQuery.or(`budget_line_id.eq.${budgetLineId},id.in.(${junctionPoIds.join(",")})`)
        : await ocsBaseQuery.eq("budget_line_id", budgetLineId);

      if (ocsError) throw ocsError;

      // Fetch OC Requests for this line (directo + vía tabla puente)
      const requestsBaseQuery = supabase
        .from("oc_requests")
        .select("id, request_number, amount_uf, amount_clp, uf_value_at_entry, status, supplier_name, request_date, quotation_url, quotation_file_name")
        .order("created_at", { ascending: false });
      const { data: requests } = junctionReqIds.length > 0
        ? await requestsBaseQuery.or(`budget_line_id.eq.${budgetLineId},id.in.(${junctionReqIds.join(",")})`)
        : await requestsBaseQuery.eq("budget_line_id", budgetLineId);

      // Si la solicitud está repartida entre varias líneas, el monto a mostrar acá es el de ESTA
      // línea, calculado igual que lo que se descuenta del disponible.
      const amountsByRequest = await loadRequestAmountsForLine((requests || []).map((r: any) => r.id), budgetLineId);
      const requestsForLine = (requests || []).map((req: any) =>
        lineUfByReqId.has(req.id) || req.status === "pending"
          ? { ...req, amount_uf: amountsByRequest[req.id] ?? 0, amount_clp: null }
          : req,
      );
      setLineDetailsRequests(requestsForLine as any);

      // Requerimientos de OC (oc_quotations) asociados a esta línea -- el
      // monto no se reparte entre líneas (todo el grupo comparte el mismo
      // monto por diseño), así que se muestra tal cual.
      const { data: quotationRows } = await supabase
        .from("oc_quotations")
        .select("quotation_number, amount_uf, amount_clp, supplier_name, quotation_date")
        .eq("budget_line_id", budgetLineId)
        .order("quotation_date", { ascending: false });
      if (quotationRows && quotationRows.length > 0) {
        const quotationNumbers = quotationRows.map((r: any) => r.quotation_number);
        const { data: convertedReqs } = await (supabase as any)
          .from("oc_requests")
          .select("source_quotation_number")
          .in("source_quotation_number", quotationNumbers);
        const convertedSet = new Set((convertedReqs || []).map((r: any) => r.source_quotation_number).filter(Boolean));
        setLineDetailsRequirements(
          quotationRows.map((r: any) => ({
            quotation_number: r.quotation_number,
            amount_uf: r.amount_uf || 0,
            amount_clp: r.amount_clp || 0,
            supplier_name: r.supplier_name ?? null,
            quotation_date: r.quotation_date,
            converted: convertedSet.has(r.quotation_number),
          }))
        );
      } else {
        setLineDetailsRequirements([]);
      }

      // For each OC, fetch invoices and credit notes
      const ocsWithDetails = await Promise.all(
        (ocs || []).map(async (oc) => {
          const { data: invoices } = await supabase
            .from("invoices")
            .select("id, invoice_number, amount_uf, amount_clp, uf_value_at_entry, invoice_date")
            .eq("purchase_order_id", oc.id)
            .order("invoice_date", { ascending: false });

          const { data: creditNotes } = await supabase
            .from("credit_notes")
            .select("id, credit_note_number, amount_uf, amount_clp, uf_value_at_entry, invoice_id")
            .eq("purchase_order_id", oc.id)
            .order("credit_note_date", { ascending: false });

          // Si la OC está repartida entre varias líneas, el monto a mostrar
          // acá es el de ESTA línea (tabla puente), no el total de la OC.
          const lineUf = lineUfByPoId.get(oc.id);
          return {
            ...oc,
            ...(lineUf !== undefined ? { amount_uf: lineUf, amount_clp: null } : {}),
            invoices: invoices || [],
            credit_notes: creditNotes || [],
          };
        })
      );

      setLineDetailsOCs(ocsWithDetails);
    } catch (error) {
      console.error("Error loading line details:", error);
      toast({ variant: "destructive", title: "Error", description: "No se pudieron cargar los detalles" });
    } finally {
      setLoadingLineDetails(false);
    }
  };

  const handleUpdateTemplate = async () => {
    const budget = budgets.find((b) => b.year === selectedYear);
    if (!budget || !updateTemplateId) return;

    setUpdatingTemplate(true);
    try {
      // Use the new function that preserves user values
      const success = await updateBudgetTemplatePreservingValues(updateTemplateId, budget.id, contractId);
      if (!success) {
        throw new Error("Error al aplicar la plantilla");
      }

      toast({
        title: "Plantilla actualizada",
        description: "La estructura del presupuesto ha sido actualizada. Los valores existentes se han conservado.",
      });
      
      setShowUpdateTemplateConfirm(false);
      setShowUpdateTemplateDialog(false);
      setUpdateTemplateId("");
      loadLines(budget.id);
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
    } finally {
      setUpdatingTemplate(false);
    }
  };

  const currentBudget = budgets.find((b) => b.year === selectedYear);
  const authorizedTotal = calculateAuthorizedTotal(lines, templatePricesMap, ufValue);
  const unauthorizedTotal = calculateUnauthorizedTotal(lines, templatePricesMap, ufValue);
  const grandTotalUf = calculateGrandTotal(lines, templatePricesMap, ufValue);
  // Monto congelado efectivo: la suma de las Órdenes CO reemplaza al monto
  // congelado manual (solo CAPEX). Sin CO con monto, rige el manual del admin.
  // Valores congelados antes de pasar a pesos solo tienen UF: se convierten al valor UF actual.
  const manualFrozenClp =
    currentBudget?.frozen_amount_clp ??
    (currentBudget?.frozen_amount_uf != null ? Math.round(convertUFToPesos(currentBudget.frozen_amount_uf)) : null);
  const { amountClp: frozenClp, source: frozenSource } = getEffectiveFrozen(
    coOrders,
    manualFrozenClp,
    budgetType === "capex",
  );
  const frozenFromCo = frozenSource === "co";
  const coNumbersLabel = budgetType === "capex" ? formatCoNumbers(coOrders) : null;
  const budgetAmount = currentBudget?.amount_uf || 0;
  const isClosed = currentBudget?.is_closed || false;
  const unauthorizedCount = getUnauthorizedLines(lines).length;

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
        <CardTitle className="text-lg flex items-center gap-2">
          {title}
          {isClosed && (
            <div className="flex items-center gap-1 text-muted-foreground text-sm font-normal">
              <Lock className="h-4 w-4" />
              <span>Cerrado</span>
            </div>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {currentBudget ? (
          <>
            <div className="grid grid-cols-4 gap-4 p-4 bg-muted/30 rounded-lg">
              <div className="space-y-1">
                <p className="text-sm text-muted-foreground">Autorizado</p>
                <p className="text-xl font-bold text-green-600">{formatCLP(convertUFToPesos(authorizedTotal))}</p>
                <p className="text-xs text-muted-foreground">{formatUF(authorizedTotal)}</p>
                <BudgetSemaphore budget={convertUFToPesos(authorizedTotal)} consumed={ocTotalClp} />
              </div>
              <div className="space-y-1">
                <p className="text-sm text-muted-foreground">Consumido (OC)</p>
                <p className="text-xl font-bold text-orange-600">{formatCLP(ocTotalClp)}</p>
                <p className="text-xs text-muted-foreground">{formatUF(ocTotal)}</p>
              </div>
              <div className="space-y-1">
                <p className="text-sm text-muted-foreground">Disponible</p>
                {(() => {
                  const disponibleClp = convertUFToPesos(authorizedTotal) - ocTotalClp;
                  const disponibleUf = authorizedTotal - ocTotal;
                  const isSobrepasado = ocTotalClp > convertUFToPesos(authorizedTotal);
                  return (
                    <>
                      <p className={`text-xl font-bold ${isSobrepasado ? "text-destructive" : "text-foreground"}`}>
                        {isSobrepasado ? "-" : ""}{formatCLP(Math.abs(disponibleClp))}
                        {isSobrepasado && " (Sobrepasado)"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {isSobrepasado ? "-" : ""}{formatUF(Math.abs(disponibleUf))}
                      </p>
                    </>
                  );
                })()}
              </div>
              <div className="space-y-1">
                <p className="text-sm text-muted-foreground">No Autorizado</p>
                <p className="text-xl font-bold text-yellow-600">{formatCLP(convertUFToPesos(unauthorizedTotal))}</p>
                <p className="text-xs text-muted-foreground">{formatUF(unauthorizedTotal)}</p>
                <p className="text-xs text-muted-foreground">Se arrastra al próx. año</p>
              </div>
            </div>

            {/* Monto aprobado por directorio (congelado / referencial) */}
            {frozenClp != null ? (
              (() => {
                const grandTotalClp = convertUFToPesos(grandTotalUf);
                const diff = grandTotalClp - frozenClp;
                const exceeded = diff > 1;
                return (
                  <div className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 ${exceeded ? "border-destructive/40 bg-destructive/5" : "border-blue-300 bg-blue-50 dark:bg-blue-950/20"}`}>
                    <div className="flex items-center gap-2">
                      <Snowflake className={`h-4 w-4 ${exceeded ? "text-destructive" : "text-blue-600"}`} />
                      <div>
                        <p className="text-sm font-semibold">
                          {frozenFromCo ? "Monto Congelado (Órdenes CO)" : "Aprobado por Directorio (referencial)"}: {formatCLP(frozenClp)}
                          {ufValue > 0 && <span className="text-muted-foreground font-normal"> · {formatUF(frozenClp / ufValue)}</span>}
                        </p>
                        {frozenFromCo && coNumbersLabel && (
                          <p className="text-xs text-muted-foreground">
                            {coNumbersLabel} · se edita en Editar contrato
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          Total actual: {formatCLP(grandTotalClp)} ·{" "}
                          {exceeded ? (
                            <span className="text-destructive font-medium">Excede en {formatCLP(diff)}</span>
                          ) : (
                            <span className="text-green-600 font-medium">Margen {formatCLP(-diff)}</span>
                          )}
                        </p>
                      </div>
                    </div>
                    {isAdmin && !frozenFromCo && !isClosed && !forceReadOnly && (
                      <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" onClick={handleOpenFreeze} className="gap-2">
                          <Snowflake className="h-4 w-4" /> Editar monto
                        </Button>
                        <Button variant="ghost" size="sm" onClick={handleUnfreeze} className="gap-2 text-muted-foreground">
                          <X className="h-4 w-4" /> Descongelar
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })()
            ) : (
              isAdmin && !isClosed && !forceReadOnly && (
                <div className="flex justify-end">
                  <Button variant="outline" size="sm" onClick={handleOpenFreeze} className="gap-2"
                    title="Congelar el total actual como monto aprobado por directorio (referencial)">
                    <Snowflake className="h-4 w-4" /> Congelar monto aprobado
                  </Button>
                </div>
              )
            )}

            {unauthorizedCount > 0 && !isClosed && !forceReadOnly && (
              <Alert className="border-yellow-500 bg-yellow-50 dark:bg-yellow-950/20">
                <AlertTriangle className="h-4 w-4 text-yellow-600" />
                <AlertTitle className="text-yellow-700">Ítems pendientes de autorización</AlertTitle>
                <AlertDescription className="text-yellow-600">
                  {unauthorizedCount} ítem(s) no autorizado(s) por {formatCLP(convertUFToPesos(unauthorizedTotal))}. 
                  Al cerrar el año, estos se arrastrarán automáticamente al año siguiente.
                </AlertDescription>
              </Alert>
            )}

            {currentBudget && (
              <div className="flex flex-wrap justify-end items-center gap-2">
                <div className="relative mr-auto">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => handleSearch(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSearchNext(); } }}
                    placeholder="Buscar línea..."
                    className="h-8 pl-8 pr-16 w-64 text-sm"
                  />
                  {searchQuery && (
                    <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-1">
                      {searchMatches.length > 0 && (
                        <span className="text-[10px] text-muted-foreground">
                          {searchIndex + 1}/{searchMatches.length}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSearch("")}
                        className="p-0.5 rounded hover:bg-accent"
                        title="Limpiar"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>

                {!isClosed && !forceReadOnly && canEditLines && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (collapsedIds.size === 0) {
                          handleCollapseAll();
                        } else {
                          handleExpandAll();
                        }
                      }}
                      className="gap-1"
                      title={collapsedIds.size === 0 ? "Colapsar todas las líneas" : "Expandir todas las líneas"}
                    >
                      {collapsedIds.size === 0 ? <ChevronsDownUp className="h-4 w-4" /> : <ChevronsUpDown className="h-4 w-4" />}
                      {collapsedIds.size === 0 ? "Colapsar" : "Expandir"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        const currentTemplateIdLoaded = await getCurrentTemplateId(currentBudget.id);
                        setUpdateTemplateId(currentTemplateIdLoaded || "");
                        setShowUpdateTemplateDialog(true);
                      }}
                      className="gap-2"
                    >
                      <RefreshCw className="h-4 w-4" />
                      Actualizar Plantilla
                    </Button>
                  </>
                )}
                {canExport && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleExportExcel}
                    className="gap-2"
                  >
                    <Download className="h-4 w-4" />
                    Descargar Excel
                  </Button>
                )}
                <Button
                  variant={hideZeroLines ? "default" : "outline"}
                  size="sm"
                  onClick={() => setHideZeroLines((v) => !v)}
                  className="gap-2"
                  title="Ocultar las líneas con monto 0"
                >
                  {hideZeroLines ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                  {hideZeroLines ? "Mostrar 0" : "Ocultar 0"}
                </Button>
                <Button
                  variant={showOnlyUnauthorized ? "default" : "outline"}
                  size="sm"
                  onClick={() => {
                    setShowOnlyUnauthorized((v) => !v);
                    setShowOnlyPending(false);
                  }}
                  className="gap-2"
                  title="Mostrar solo las líneas No Autorizado con valor mayor a $0"
                >
                  <AlertTriangle className="h-4 w-4" />
                  {showOnlyUnauthorized ? "Ver todas" : "Solo No Autorizado"}
                </Button>
                {isAdmin && (
                  <Button
                    variant={showOnlyPending ? "default" : "outline"}
                    size="sm"
                    onClick={() => {
                      setShowOnlyPending((v) => !v);
                      setShowOnlyUnauthorized(false);
                    }}
                    className="gap-2"
                    title="Mostrar solo las líneas que solicitan autorización (Solicita Autorizar)"
                  >
                    <Clock className="h-4 w-4" />
                    {showOnlyPending ? "Ver todas" : "Solo Pendientes de Aprobar"}
                  </Button>
                )}
                {budgetType === "capex" && canExport && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleExportSuppliers}
                    className="gap-2"
                  >
                    <Download className="h-4 w-4" />
                    Descargar Proveedores
                  </Button>
                )}
                {selectionPurpose === "capexOc" && (
                  <span className="text-sm font-medium text-primary px-2 py-1 rounded bg-primary/10">
                    Selecciona líneas "Autorizado" en el árbol — usa el botón flotante para terminar
                  </span>
                )}
                {selectionPurpose === "solicitaAutorizar" && (
                  <span className="text-sm font-medium text-primary px-2 py-1 rounded bg-primary/10">
                    Selecciona líneas en el árbol — usa el botón flotante para terminar
                  </span>
                )}
                {!isClosed && !forceReadOnly && canEditLines && !inCapexLineSelectionMode && (
                  selectionMode ? (
                    <>
                      <span className="text-sm font-medium text-primary px-2 py-1 rounded bg-primary/10">
                        {selectedLineIds.size} línea{selectedLineIds.size === 1 ? "" : "s"} seleccionada{selectedLineIds.size === 1 ? "" : "s"}
                      </span>
                      {canEditLines && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={handleSelectAllMoved}
                          className="gap-2"
                          title="Selecciona de una sola vez todas las marcas de líneas movidas"
                        >
                          <CheckSquare className="h-4 w-4" />
                          Seleccionar movidas
                        </Button>
                      )}
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => setShowMoveDialog(true)}
                        disabled={selectedLineIds.size === 0}
                        className="gap-2"
                      >
                        <Move className="h-4 w-4" />
                        Mover ({selectedLineIds.size})
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        onClick={handleDeleteSelectedLines}
                        disabled={selectedLineIds.size === 0}
                        className="gap-2"
                      >
                        <Trash2 className="h-4 w-4" />
                        Eliminar ({selectedLineIds.size})
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleExitSelectionMode}
                        className="gap-2"
                      >
                        <X className="h-4 w-4" />
                        Cancelar selección
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectionMode(true)}
                      className="gap-2"
                      title="Seleccionar líneas para mover a otra línea madre"
                    >
                      <Move className="h-4 w-4" />
                      Seleccionar líneas
                    </Button>
                  )
                )}
                {superficieEdificada > 0 && (
                  <div className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                    <span className="font-medium">Total:</span>
                    <span>{formatCLP(convertUFToPesos(calculateGrandTotal(lines, templatePricesMap, ufValue)) / superficieEdificada)} /m²</span>
                    <span>·</span>
                    <span>{formatUF(calculateGrandTotal(lines, templatePricesMap, ufValue) / superficieEdificada)} /m²</span>
                  </div>
                )}
              </div>
            )}

            <div className={cn(inCapexLineSelectionMode && "pointer-events-auto")}>
              <BudgetLineTreeWithDrag
                lines={displayLines}
                onAddLine={canEditLines ? handleAddLine : undefined}
                onUpdateLine={canEditLines ? handleUpdateLine : undefined}
                onDeleteLine={canEditLines ? handleDeleteLine : undefined}
                onCreateOC={canManageOC ? handleCreateOCFromLine : undefined}
                onCreateOCRequest={canManageOC ? handleCreateOCRequestFromLine : undefined}
                onCreateInvoice={canManageOC ? handleCreateInvoiceFromLine : undefined}
                onViewLineDetails={handleViewLineDetails}
                onOcRequired={budgetType === "capex" ? (lineId, newStatusId, fromCotizadoStatusId) => {
                  const findLine = (items: BudgetLine[]): BudgetLine | null => {
                    for (const item of items) {
                      if (item.id === lineId) return item;
                      if (item.children?.length) {
                        const found = findLine(item.children);
                        if (found) return found;
                      }
                    }
                    return null;
                  };
                  const line = findLine(lines);
                  // La línea ya está "Cotizado" y tiene una cotización subida: se
                  // abre el diálogo "Cotización" (modo ver) que muestra ese archivo
                  // y desde el cual se avanza a "OC Requerida" con el mismo archivo
                  // ya adjunto (ver handleAdvanceToOcRequerida).
                  if (fromCotizadoStatusId && line?.quotation_file_url) {
                    const linesByIdCot = new Map(flattenLines(lines).map((l) => [l.id, l]));
                    setCotizadoPrompt({
                      lineId,
                      lineName: line.name ?? "",
                      lineAmountUf: calculateLineLiveAmount(line, linesByIdCot, templatePricesMap, ufValue),
                      lineCurrency: line.currency === "CLP" ? "CLP" : "UF",
                      lineStatus: line.status ?? "no_autorizado",
                      newStatusId: fromCotizadoStatusId,
                      supplierId: line.supplier_id ?? null,
                      supplierName: line.supplier_name ?? null,
                      existingFileUrl: line.quotation_file_url,
                      existingFileName: line.quotation_file_name ?? null,
                      existingStoragePath: line.quotation_storage_path ?? null,
                    });
                    return;
                  }
                  setCapexAdditionalLines([]);
                  setCapexAdditionalLinesVersion(0);
                  // Monto en vivo, no el amount_uf guardado -- una línea "%" (Gastos
                  // Generales/Utilidades) puede mostrar el monto correcto en el árbol
                  // (vía livePercentageAmount) mientras su amount_uf guardado sigue
                  // obsoleto, si nadie editó monto/cantidad/precio/moneda directamente
                  // desde que cambió su base (ver recalcPercentageLinesLocally).
                  const linesById = new Map(flattenLines(lines).map((l) => [l.id, l]));
                  const liveAmountUf = line ? calculateLineLiveAmount(line, linesById, templatePricesMap, ufValue) : 0;
                  setOcRequiredPrompt({
                    lineId,
                    lineName: line?.name ?? "",
                    lineAmountUf: liveAmountUf,
                    lineCurrency: line?.currency === "CLP" ? "CLP" : "UF",
                    lineStatus: line?.status ?? "no_autorizado",
                    newStatusId,
                    supplierId: line?.supplier_id ?? null,
                    supplierName: line?.supplier_name ?? null,
                    initialFile: null,
                  });
                } : undefined}
                onEditOcRequired={budgetType === "capex" ? handleEditOcRequired : undefined}
                onCotizado={budgetType === "capex" ? (lineId, newStatusId) => {
                  const findLine = (items: BudgetLine[]): BudgetLine | null => {
                    for (const item of items) {
                      if (item.id === lineId) return item;
                      if (item.children?.length) {
                        const found = findLine(item.children);
                        if (found) return found;
                      }
                    }
                    return null;
                  };
                  const line = findLine(lines);
                  const linesById = new Map(flattenLines(lines).map((l) => [l.id, l]));
                  const liveAmountUf = line ? calculateLineLiveAmount(line, linesById, templatePricesMap, ufValue) : 0;
                  setCotizadoPrompt({
                    lineId,
                    lineName: line?.name ?? "",
                    lineAmountUf: liveAmountUf,
                    lineCurrency: line?.currency === "CLP" ? "CLP" : "UF",
                    lineStatus: line?.status ?? "no_autorizado",
                    newStatusId,
                    supplierId: line?.supplier_id ?? null,
                    supplierName: line?.supplier_name ?? null,
                    existingFileUrl: line?.quotation_file_url ?? null,
                    existingFileName: line?.quotation_file_name ?? null,
                    existingStoragePath: line?.quotation_storage_path ?? null,
                  });
                } : undefined}
                onSolicitaAutorizar={(lineId) => {
                  const findLine = (items: BudgetLine[]): BudgetLine | null => {
                    for (const item of items) {
                      if (item.id === lineId) return item;
                      if (item.children?.length) {
                        const found = findLine(item.children);
                        if (found) return found;
                      }
                    }
                    return null;
                  };
                  const line = findLine(lines);
                  setCapexAdditionalLines([]);
                  setCapexAdditionalLinesVersion(0);
                  const linesById = new Map(flattenLines(lines).map((l) => [l.id, l]));
                  const liveAmountUf = line ? calculateLineLiveAmount(line, linesById, templatePricesMap, ufValue) : 0;
                  // Regla: una línea con valor 0 no puede marcarse "Solicita Autorizar".
                  if (Math.abs(liveAmountUf) <= 0.0001) {
                    toast({
                      variant: "destructive",
                      title: "No se puede solicitar autorización",
                      description: "Las líneas con valor 0 no pueden marcarse como \"Solicita Autorizar\".",
                    });
                    return;
                  }
                  setSolicitaAutorizarPrompt({
                    lineId,
                    lineName: line?.name ?? "",
                    lineAmountUf: liveAmountUf,
                    lineStatus: line?.status ?? "no_autorizado",
                  });
                }}
                linesWithDetails={budgetType === "capex" ? linesWithDetails : undefined}
                readOnly={isClosed || forceReadOnly || !canEditLines || inCapexLineSelectionMode}
                // El badge de Estado de Avance usa su propio permiso
                // (budget_editar_estado, revisado dentro de BudgetLineTree)
                // -- no debe quedar bloqueado solo porque el usuario no
                // tiene además budget_editar_lineas.
                estadoReadOnly={isClosed || forceReadOnly || inCapexLineSelectionMode}
                compactView={forceReadOnly || !canEditLines}
                focusNewLineId={focusNewLineId}
                globalExpandState={globalExpandState}
                templatePricesMap={templatePricesMap}
                collapsedIds={collapsedIds}
                onToggleExpand={handleToggleExpand}
                superficieEdificada={superficieEdificada}
                selectionMode={selectionMode}
                restrictSelectionToAuthorized={selectionPurpose === "capexOc"}
                lockedLineId={
                  selectionPurpose === "capexOc"
                    ? ocRequiredPrompt?.lineId
                    : selectionPurpose === "solicitaAutorizar"
                      ? solicitaAutorizarPrompt?.lineId
                      : undefined
                }
                selectedIds={selectedLineIds}
                onToggleSelect={handleToggleSelectLine}
                onReload={() => currentBudget && loadLines(currentBudget.id)}
                onMoveLine={(lineId) => {
                  setSelectedLineIds(new Set([lineId]));
                  setShowMoveDialog(true);
                }}
                onReorderLine={!(isClosed || forceReadOnly) && canEditLines ? handleReorderLines : undefined}
                consumedByLineClp={usedByLineClp ?? undefined}
                onAddPercentageLine={canEditLines ? handleAddPercentageLine : undefined}
              />
            </div>

            <MoveLinesDialog
              open={showMoveDialog}
              onOpenChange={setShowMoveDialog}
              lines={lines}
              selectedIds={Array.from(selectedLineIds)}
              onConfirm={handleConfirmMove}
            />

            <Dialog open={showFreezeDialog} onOpenChange={setShowFreezeDialog}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Congelar monto aprobado por directorio</DialogTitle>
                  <DialogDescription>
                    Este monto queda como <strong>referencia</strong> del aprobado por directorio. El cálculo del
                    presupuesto sigue operando normalmente; el monto se mantiene visible para no excederlo.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-2">
                  <div className="text-sm text-muted-foreground">
                    Total calculado actual: <strong>{formatCLP(convertUFToPesos(grandTotalUf))}</strong> · {formatUF(grandTotalUf)}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="freeze-amount">Monto aprobado ($)</Label>
                    <Input
                      id="freeze-amount"
                      type="number"
                      step="1"
                      min="0"
                      value={freezeValue}
                      onChange={(e) => setFreezeValue(e.target.value)}
                    />
                    {ufValue > 0 && parseFloat(freezeValue) > 0 && (
                      <p className="text-xs text-muted-foreground">
                        Equivalente informativo: {formatUF(parseFloat(freezeValue) / ufValue)}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      Precargado con el total actual; puedes ajustarlo al monto exacto que aprobó directorio.
                    </p>
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setShowFreezeDialog(false)} disabled={freezing}>Cancelar</Button>
                  <Button onClick={handleConfirmFreeze} disabled={freezing} className="gap-2">
                    {freezing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Snowflake className="h-4 w-4" />}
                    Congelar
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Trash Panel - shows deleted lines and audit history */}
            {currentBudget && !forceReadOnly && (
              <div className="mt-4">
                <BudgetTrashPanel
                  budgetId={currentBudget.id}
                  onRestore={() => loadLines(currentBudget.id)}
                  isAdmin={isAdmin}
                />
              </div>
            )}
          </>
        ) : budgetType === "opex" ? (
          <OpexConsumptionPieChart contractId={contractId} year={selectedYear} />
        ) : (
          <div className="text-center py-8 text-muted-foreground">
            <p>No hay presupuesto de {title.toLowerCase()} para el año {selectedYear}</p>
            <p className="text-sm mt-2">Use "+ Nuevo Año CAPEX" para crear un presupuesto.</p>
          </div>
        )}
      </CardContent>

      {/* AlertDialog: Propagación de estado */}
      <AlertDialog open={showStatePropagation} onOpenChange={setShowStatePropagation}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cambiar estado de línea</AlertDialogTitle>
            <AlertDialogDescription>
              Esta línea tiene sublíneas dependientes. ¿Desea aplicar el estado "{pendingStatusChange?.newStatus === "autorizado" ? "Autorizado" : pendingStatusChange?.newStatus === "solicita_autorizar" ? "Solicita Autorizar" : "No Autorizado"}" a todas las subcategorías?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => {
              setShowStatePropagation(false);
              setPendingStatusChange(null);
            }}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => handleConfirmStatusPropagation(false)}>
              Solo esta línea
            </AlertDialogAction>
            <AlertDialogAction onClick={() => handleConfirmStatusPropagation(true)}>
              Aplicar a todas
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog: Actualizar Plantilla */}
      <Dialog open={showUpdateTemplateDialog} onOpenChange={setShowUpdateTemplateDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Actualizar Plantilla - {title}</DialogTitle>
            <DialogDescription>
              Seleccione una nueva plantilla para reemplazar la estructura actual del presupuesto.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <BudgetTemplateSelector
              budgetType={budgetType}
              value={updateTemplateId}
              onChange={setUpdateTemplateId}
              label="Seleccionar plantilla"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setShowUpdateTemplateDialog(false);
              setUpdateTemplateId("");
            }}>
              Cancelar
            </Button>
            <Button 
              onClick={() => {
                setShowUpdateTemplateDialog(false);
                setShowUpdateTemplateConfirm(true);
              }}
              disabled={!updateTemplateId}
            >
              Continuar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* AlertDialog: Confirmación de actualización de plantilla */}
      <AlertDialog open={showUpdateTemplateConfirm} onOpenChange={setShowUpdateTemplateConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-amber-600">⚠️ Confirmar Actualización de Plantilla</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <p>¿Está seguro de reemplazar el presupuesto actual por esta plantilla?</p>
              <p className="font-semibold">Todos los montos se reiniciarán a 0.</p>
              <p className="text-sm text-muted-foreground">
                Las líneas actuales serán eliminadas y reemplazadas por la estructura de la nueva plantilla.
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => {
              setShowUpdateTemplateConfirm(false);
              setUpdateTemplateId("");
            }}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction 
              onClick={handleUpdateTemplate}
              disabled={updatingTemplate}
            >
              {updatingTemplate && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Sí, reemplazar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog: Create OC from Budget Line */}
      <Dialog open={showOCDialog} onOpenChange={setShowOCDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Crear Orden de Compra</DialogTitle>
            <DialogDescription>
              Nueva OC para: <strong>{ocLineName}</strong>
            </DialogDescription>
          </DialogHeader>
          
          {/* Available amount info */}
          <div className="p-3 rounded-md bg-muted/50 border">
            {loadingLineAvailable ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Calculando disponible...
              </div>
            ) : (
              <div className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Presupuesto de línea:</span>
                  <div className="text-right">
                    <span className="font-medium">{formatCLP(convertUFToPesos(ocLineBudget))}</span>
                    <span className="text-xs text-muted-foreground ml-1">({formatUF(ocLineBudget)})</span>
                  </div>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Disponible para OC:</span>
                  <div className="text-right">
                    <span className={`font-semibold ${ocLineAvailable <= 0 ? 'text-destructive' : 'text-green-600 dark:text-green-400'}`}>
                      {formatCLP(convertUFToPesos(ocLineAvailable))}
                    </span>
                    <span className="text-xs text-muted-foreground ml-1">({formatUF(ocLineAvailable)})</span>
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="oc_number">Número de OC *</Label>
              <Input
                id="oc_number"
                value={ocForm.order_number}
                onChange={(e) => setOcForm({ ...ocForm, order_number: e.target.value })}
                placeholder="Ej: OC-001"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="oc_supplier">Proveedor</Label>
              <Input
                id="oc_supplier"
                value={ocForm.supplier_name}
                onChange={(e) => setOcForm({ ...ocForm, supplier_name: e.target.value })}
                placeholder="Nombre del proveedor"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="oc_description">Titulo</Label>
              <Input
                id="oc_description"
                value={ocForm.description}
                onChange={(e) => setOcForm({ ...ocForm, description: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="oc_amount">Monto *</Label>
                <Input
                  id="oc_amount"
                  type="number"
                  value={ocForm.amount}
                  onChange={(e) => setOcForm({ ...ocForm, amount: e.target.value })}
                  placeholder="0.00"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="oc_currency">Moneda</Label>
                <Select value={ocForm.currency} onValueChange={(val) => setOcForm({ ...ocForm, currency: val })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="UF">UF</SelectItem>
                    <SelectItem value="CLP">CLP ($)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {ocCebeMixed && (
              <CebeDistributionEditor
                cebes={ocCebes}
                rows={ocDist.rows}
                totalClp={ocTotalForDistClp}
                onEdit={ocDist.edit}
                check={ocDist.check}
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowOCDialog(false)}>
              Cancelar
            </Button>
            <Button 
              onClick={handleCreateOC} 
              disabled={creatingOC || !ocForm.order_number || !ocForm.amount || ocLineAvailable <= 0 || loadingLineAvailable || ocCebesLoading || (ocCebeMixed && !ocDist.check.valid)}
            >
              {creatingOC && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Crear OC
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Create Invoice from Budget Line */}
      <Dialog open={showInvoiceDialog} onOpenChange={setShowInvoiceDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Registrar Factura</DialogTitle>
            <DialogDescription>
              Nueva factura para: <strong>{invoiceLineName}</strong>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {/* OC Selection */}
            <div className="space-y-2">
              <Label htmlFor="inv_oc">Orden de Compra *</Label>
              {loadingLineOCs ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Cargando OC...
                </div>
              ) : lineOCs.length === 0 ? (
                <div className="p-3 border border-yellow-300 bg-yellow-50 dark:bg-yellow-950/20 rounded-md">
                  <p className="text-sm text-yellow-700 dark:text-yellow-400">
                    No hay órdenes de compra asociadas a esta línea. 
                    Primero debe crear una OC para poder registrar facturas.
                  </p>
                </div>
              ) : (
                <Select 
                  value={invoiceForm.purchase_order_id} 
                  onValueChange={(val) => setInvoiceForm({ ...invoiceForm, purchase_order_id: val })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Seleccione una OC" />
                  </SelectTrigger>
                  <SelectContent>
                    {lineOCs.map((oc) => (
                      <SelectItem key={oc.id} value={oc.id}>
                        {oc.order_number} - {oc.supplier_name || "Sin proveedor"} ({formatCLP(oc.amount_clp || Math.round(convertUFToPesos(oc.amount_uf)))})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="inv_number">Número de Factura *</Label>
              <Input
                id="inv_number"
                value={invoiceForm.invoice_number}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, invoice_number: e.target.value })}
                placeholder="Ej: F-001"
                disabled={lineOCs.length === 0}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="inv_date">Fecha</Label>
              <Input
                id="inv_date"
                type="date"
                value={invoiceForm.invoice_date}
                onChange={(e) => setInvoiceForm({ ...invoiceForm, invoice_date: e.target.value })}
                disabled={lineOCs.length === 0}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="inv_amount">Monto *</Label>
                <Input
                  id="inv_amount"
                  type="number"
                  value={invoiceForm.amount}
                  onChange={(e) => setInvoiceForm({ ...invoiceForm, amount: e.target.value })}
                  placeholder="0.00"
                  disabled={lineOCs.length === 0}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="inv_currency">Moneda</Label>
                <Select 
                  value={invoiceForm.currency} 
                  onValueChange={(val) => setInvoiceForm({ ...invoiceForm, currency: val })}
                  disabled={lineOCs.length === 0}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="UF">UF</SelectItem>
                    <SelectItem value="CLP">CLP ($)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowInvoiceDialog(false)}>
              Cancelar
            </Button>
            <Button 
              onClick={handleCreateInvoice} 
              disabled={creatingInvoice || !invoiceForm.invoice_number || !invoiceForm.amount || !invoiceForm.purchase_order_id || lineOCs.length === 0}
            >
              {creatingInvoice && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Registrar Factura
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Line Details - OCs, Invoices, Credit Notes */}
      <Dialog open={showLineDetailsDialog} onOpenChange={setShowLineDetailsDialog}>
        <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Detalle de Línea: {lineDetailsName}</DialogTitle>
            <DialogDescription>
              Órdenes de compra, facturas y notas de crédito asociadas
            </DialogDescription>
          </DialogHeader>
          
          {loadingLineDetails ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin" />
              <span className="ml-2">Cargando...</span>
            </div>
          ) : lineDetailsOCs.length === 0 && lineDetailsRequests.length === 0 && lineDetailsRequirements.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <p>No hay órdenes de compra ni solicitudes asociadas a esta línea.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* OC Requirements Section (Requerimientos de OC) */}
              {lineDetailsRequirements.length > 0 && (
                <div className="border rounded-lg p-4 space-y-2 bg-orange-50/50 dark:bg-orange-950/20">
                  <h4 className="font-medium text-sm text-orange-700 dark:text-orange-300">
                    Requerimientos de OC ({lineDetailsRequirements.length})
                  </h4>
                  {lineDetailsRequirements.map((req) => (
                    <div key={req.quotation_number} className="flex items-center justify-between text-sm p-2 bg-background rounded">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs">{req.quotation_number}</span>
                        <Badge variant={req.converted ? "default" : "secondary"}
                          className={req.converted ? "bg-green-500" : "bg-yellow-500"}>
                          {req.converted ? "Convertido" : "Pendiente"}
                        </Badge>
                      </div>
                      <span className="font-mono text-right">
                        {formatCLP(req.amount_clp || Math.round(convertUFToPesos(req.amount_uf)))}
                        <span className="text-muted-foreground font-normal ml-1">
                          (UF {req.amount_uf.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* OC Requests Section */}
              {lineDetailsRequests.length > 0 && (
                <div className="border rounded-lg p-4 space-y-2 bg-purple-50/50 dark:bg-purple-950/20">
                  <h4 className="font-medium text-sm text-purple-700 dark:text-purple-300">
                    Solicitudes de OC ({lineDetailsRequests.length})
                  </h4>
                  {lineDetailsRequests.map((req) => (
                    <div key={req.id} className="flex items-center justify-between text-sm p-2 bg-background rounded">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs">{req.request_number}</span>
                        <Badge variant={req.status === "converted" ? "default" : "secondary"}
                          className={req.status === "converted" ? "bg-green-500" : "bg-yellow-500"}>
                          {req.status === "converted" ? "Convertida" : "Pendiente"}
                        </Badge>
                      </div>
                      <span className="font-mono text-right">
                        {formatCLP(req.amount_clp || Math.round(convertUFToPesos(req.amount_uf)))}
                        <span className="text-muted-foreground font-normal ml-1">
                          (UF {req.amount_uf.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* OCs Section */}
              {lineDetailsOCs.map((oc) => {
                const totalInvoicedClp = oc.invoices.reduce((sum, inv) => sum + (inv.amount_clp || Math.round(convertUFToPesos(inv.amount_uf))), 0);
                const totalCreditNotesClp = oc.credit_notes.reduce((sum, cn) => sum + (cn.amount_clp || Math.round(convertUFToPesos(cn.amount_uf))), 0);
                const netInvoicedClp = totalInvoicedClp - totalCreditNotesClp;
                
                return (
                  <div key={oc.id} className="border rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{oc.order_number}</span>
                        <span className="text-sm text-muted-foreground">
                          {oc.supplier_name || "Sin proveedor"}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">
                          {formatCLP(oc.amount_clp || Math.round(convertUFToPesos(oc.amount_uf)))}
                          <span className="text-muted-foreground font-normal ml-1">
                            (UF {oc.amount_uf.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                          </span>
                        </span>
                        <Badge
                          variant={
                            oc.status === "cerrada" ? "default" : 
                            oc.status === "descuadrada" ? "destructive" : 
                            "secondary"
                          }
                          className={oc.status === "cerrada" ? "bg-blue-500" : oc.status === "abierta" ? "bg-green-500" : ""}
                        >
                          {oc.status === "cerrada" ? "Cerrada" : oc.status === "descuadrada" ? "Sobrepasado" : "OK"}
                        </Badge>
                      </div>
                    </div>

                    {/* Invoices */}
                    {oc.invoices.length > 0 && (
                      <div className="pl-4 border-l-2 border-green-200">
                        <p className="text-xs font-medium text-green-700 mb-1">Facturas</p>
                        <div className="space-y-1">
                          {oc.invoices.map((inv) => {
                            const invCreditNotes = oc.credit_notes.filter(cn => cn.invoice_id === inv.id);
                            return (
                              <div key={inv.id} className="text-sm flex items-center justify-between py-1">
                                <span>{inv.invoice_number}</span>
                                <div className="flex items-center gap-4">
                                  <span className="text-muted-foreground text-xs">
                                    {new Date(inv.invoice_date).toLocaleDateString("es-CL")}
                                  </span>
                                  <span className="font-mono">{formatCLP(inv.amount_clp || Math.round(convertUFToPesos(inv.amount_uf)))}</span>
                                  {invCreditNotes.length > 0 && (
                                    <span className="text-xs text-red-600">
                                      - {formatCLP(invCreditNotes.reduce((s, c) => s + (c.amount_clp || Math.round(convertUFToPesos(c.amount_uf))), 0))} NC
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Credit Notes Summary */}
                    {oc.credit_notes.length > 0 && (
                      <div className="pl-4 border-l-2 border-red-200">
                        <p className="text-xs font-medium text-red-700 mb-1">Notas de Crédito</p>
                        <div className="space-y-1">
                          {oc.credit_notes.map((cn) => (
                            <div key={cn.id} className="text-sm flex items-center justify-between py-1">
                              <span>{cn.credit_note_number}</span>
                              <span className="font-mono text-red-600">-{formatCLP(cn.amount_clp || Math.round(convertUFToPesos(cn.amount_uf)))}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Summary */}
                    <div className="flex justify-end gap-6 pt-2 border-t text-sm">
                      <div className="text-muted-foreground">
                        Facturado: <span className="font-medium text-foreground">{formatCLP(totalInvoicedClp)}</span>
                      </div>
                      {totalCreditNotesClp > 0 && (
                        <div className="text-muted-foreground">
                          NC: <span className="font-medium text-red-600">-{formatCLP(totalCreditNotesClp)}</span>
                        </div>
                      )}
                      <div className="text-muted-foreground">
                        Neto: <span className="font-medium text-foreground">{formatCLP(netInvoicedClp)}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Quotations Section */}
          <div className="border-t pt-4">
            <QuotationsManager
              budgetLineId={lineDetailsId}
              contractId={contractId}
              lineName={lineDetailsName}
              projectName={contractName}
              ufValue={ufValue}
              formatUF={formatUF}
              onRefresh={onRefresh}
              requestFiles={(lineDetailsRequests as any[])
                .filter((req) => req.quotation_url)
                .map((req) => ({
                  id: req.id,
                  requestNumber: req.request_number,
                  supplierName: req.supplier_name,
                  fileName: req.quotation_file_name,
                  url: req.quotation_url,
                }))}
            />
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowLineDetailsDialog(false)}>
              Cerrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Diálogo de cotización al marcar una línea CAPEX como "OC Requerida" */}
      {ocRequiredPrompt && currentBudget && (
        <CapexOCRequiredDialog
          open={!!ocRequiredPrompt}
          onOpenChange={(open) => {
            if (!open) {
              setOcRequiredPrompt(null);
              handleExitSelectionMode();
            }
          }}
          contractId={contractId}
          projectName={contractName}
          originLine={{
            id: ocRequiredPrompt.lineId,
            name: ocRequiredPrompt.lineName,
            amount_uf: ocRequiredPrompt.lineAmountUf,
            currency: ocRequiredPrompt.lineCurrency,
            status: ocRequiredPrompt.lineStatus,
            supplier_id: ocRequiredPrompt.supplierId,
            supplier_name: ocRequiredPrompt.supplierName,
          }}
          ocRequeridaStatusId={ocRequiredPrompt.newStatusId}
          ufValue={ufValue}
          formatCLP={formatCLP}
          convertUFToPesos={convertUFToPesos}
          onRequestLineSelection={handleEnterCapexLineSelection}
          additionalLines={capexAdditionalLines}
          additionalLinesVersion={capexAdditionalLinesVersion}
          initialFile={ocRequiredPrompt.initialFile}
          onComplete={() => {
            setOcRequiredPrompt(null);
            loadLines(currentBudget.id);
          }}
        />
      )}

      {/* Diálogo liviano de subida de cotización al marcar una línea CAPEX como "Cotizado" */}
      {cotizadoPrompt && currentBudget && (
        <CotizadoUploadDialog
          open={!!cotizadoPrompt}
          onOpenChange={(open) => { if (!open) setCotizadoPrompt(null); }}
          contractId={contractId}
          lineId={cotizadoPrompt.lineId}
          lineName={cotizadoPrompt.lineName}
          cotizadoStatusId={cotizadoPrompt.newStatusId}
          existingFileUrl={cotizadoPrompt.existingFileUrl}
          existingFileName={cotizadoPrompt.existingFileName}
          existingStoragePath={cotizadoPrompt.existingStoragePath}
          onAdvanceToOcRequerida={handleAdvanceToOcRequerida}
          onComplete={() => {
            setCotizadoPrompt(null);
            loadLines(currentBudget.id);
          }}
        />
      )}

      {/* Diálogo de cotización al marcar una línea como "Solicita Autorizar" */}
      {solicitaAutorizarPrompt && currentBudget && (
        <SolicitaAutorizarDialog
          open={!!solicitaAutorizarPrompt}
          onOpenChange={(open) => {
            if (!open) {
              setSolicitaAutorizarPrompt(null);
              handleExitSelectionMode();
            }
          }}
          contractId={contractId}
          originLine={{
            id: solicitaAutorizarPrompt.lineId,
            name: solicitaAutorizarPrompt.lineName,
            amount_uf: solicitaAutorizarPrompt.lineAmountUf,
            status: solicitaAutorizarPrompt.lineStatus,
          }}
          onRequestLineSelection={(ids) => handleEnterCapexLineSelection(ids, "solicitaAutorizar")}
          additionalLines={capexAdditionalLines}
          additionalLinesVersion={capexAdditionalLinesVersion}
          onComplete={() => {
            setSolicitaAutorizarPrompt(null);
            loadLines(currentBudget.id);
          }}
        />
      )}

      {editOcRequiredGroup && contractId && (
        <EditOCRequiredDialog
          open={!!editOcRequiredGroup}
          onOpenChange={(open) => { if (!open) setEditOcRequiredGroup(null); }}
          contractId={contractId}
          projectName={contractName}
          group={editOcRequiredGroup}
          onSaved={() => {
            setEditOcRequiredGroup(null);
            if (currentBudget) loadLines(currentBudget.id);
          }}
        />
      )}

      {/* Botón flotante para terminar de seleccionar líneas adicionales CAPEX */}
      {inCapexLineSelectionMode && createPortal(
        <Button
          onClick={handleFinishCapexLineSelection}
          className="fixed bottom-6 right-6 z-50 gap-2 shadow-lg"
        >
          <CheckSquare className="h-4 w-4" />
          Terminar selección ({selectedLineIds.size})
        </Button>,
        document.body
      )}

      {/* OC Request Dialog */}
      <OCRequestDialog
        open={showOCRequestDialog}
        onOpenChange={setShowOCRequestDialog}
        contractId={contractId}
        contractName={contractName}
        contractCebe={contractCebe}
        budgetType={budgetType}
        coOrderNumbers={coNumbersLabel}
        budgetId={currentBudget?.id || ""}
        budgetLineId={ocRequestLineId}
        lineName={ocRequestLineName}
        lineAvailable={ocRequestLineAvailable}
        lineBudget={ocRequestLineBudget}
        initialSupplierId={ocRequestLineSupplierId}
        initialSupplierName={ocRequestLineSupplierName}
        year={selectedYear}
        ufValue={ufValue}
        formatUF={formatUF}
        onSuccess={() => {
          // Recarga las líneas para que se vean el estado "OC Solicitada" y el nuevo disponible.
          if (currentBudget) loadLines(currentBudget.id);
          onRefresh?.();
        }}
      />
    </Card>
  );
};