import React, { useEffect, useState, useMemo, useRef } from "react";
import * as XLSX from "xlsx";
import { useNavigate, useSearchParams } from "react-router-dom";
import { SuppliersReturnButton } from "@/components/suppliers/SuppliersReturnButton";
import { supabase } from "@/integrations/supabase/client";
import { loadRequestLineIds, trySyncBudgetLineRequestStatus } from "@/lib/ocRequestUsage";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { ContractSearchSelect } from "@/components/contracts/ContractSearchSelect";
import { getCompanyNames, CompanyLogo } from "@/components/contracts/CompanyLogo";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ArrowLeft,
  Search,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  X,
  FileText,
  Loader2,
  FileX,
  Receipt,
  Trash2,
  ExternalLink,
  ShoppingCart,
  DollarSign,
  FileCheck,
  AlertCircle,
  ClipboardList,
  Download,
  CheckCircle2,
  Plus,
  Edit,
  Layers,
  Pencil,
  CreditCard,
  AlertTriangle,
  Upload,
  Settings,
  FolderOpen,
  Save,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  FileSpreadsheet,
  Wrench,
  Eye,
  Paperclip,
  Hourglass,
  Check,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useEconomicIndicators } from "@/hooks/useEconomicIndicators";
import { useSecureFileAccess } from "@/hooks/useSecureFileAccess";
import { OCBulkAttachDialog } from "@/components/budget/OCBulkAttachDialog";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { toast } from "sonner";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, Legend, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { CentralizedOrderCreator, buildHierarchicalCapexLines, loadCapexLineUsage, filterCapexLines, selectableCapexLines, type CapexBudgetLine } from "@/components/budget/CentralizedOrderCreator";
import { OCRequestViewDialog } from "@/components/budget/OCRequestViewDialog";
import { ConvertOCRequestDialog } from "@/components/budget/ConvertOCRequestDialog";
import { fetchRequestLoads, type RequestLoad } from "@/lib/ocRequestLoads";
import { OCRequestCreateDialog, type OCRequestPrefillDraft } from "@/components/budget/OCRequestCreateDialog";
import { CapexOCRequiredDialog } from "@/components/budget/CapexOCRequiredDialog";
import { useBudgetProgressStatuses } from "@/hooks/useBudgetProgressStatuses";
import { OpexAuthorizationRequests } from "@/components/budget/OpexAuthorizationRequests";
import { ShareOCRequestDialog } from "@/components/budget/ShareOCRequestDialog";
import { deleteOCRequirement } from "@/lib/deleteOCRequirement";
import { loadOCRequestShareData } from "@/lib/loadOCRequestShareData";
import type { OCRequestShareData } from "@/lib/ocRequestShare";
import { isInAuthorizationStage, isOpexOCRequest, markOCRequestIssued } from "@/lib/ocRequestAuthorization";
import { fetchQuotationFile } from "@/lib/ocRequestQuotation";
import { loadApprovedCapexLines } from "@/lib/approvedCapexLines";
import { chunkArray, fetchAllPages } from "@/lib/supabasePaging";
import { OCRequiredGroupDetail } from "@/components/budget/OCRequiredGroupDetail";
import { loadSolicitudesByQuotation, loadContractCebe, type OCRequiredGroupSolicitud } from "@/lib/ocRequiredGroups";
import { buildPrefillDraftFromGroup } from "@/lib/ocRequiredDraft";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn, formatCLP } from "@/lib/utils";
import { backupOCFileToRepository, uploadFileToMultipleContracts } from "@/lib/repositoryBackup";
import { loadBudgetTotals, loadLeafLineLiveAmountsUf, withLiveLineAmounts } from "@/lib/budgetTotals";
import { rejectAuthorizationRequest, clearLineRejections } from "@/lib/budgetLineRejection";
import { LineObservationDialog, RejectAuthorizationDialog } from "@/components/budget/LineRejectionDialogs";
import { FolderDestinationPicker } from "@/components/budget/FolderDestinationPicker";
import { Building2, Store } from "lucide-react";
import { useFileDestinationSettings } from "@/hooks/useFileDestinationSettings";
import { categoriesForYear, isCategoryValidForYear, yearFromDate } from "@/lib/opexCategories";

interface Invoice {
  id: string;
  invoice_number: string;
  invoice_date: string;
  amount_uf: number;
  amount_clp?: number | null;
  uf_value_at_entry?: number | null;
  reception_status: string;
  attachment_url?: string | null;
}

interface ContractAllocation {
  contract_id: string;
  contract_name: string;
  amount_uf: number;
  amount_clp: number;
}

interface PurchaseOrder {
  id: string;
  order_number: string;
  description: string | null;
  amount_uf: number;
  amount_clp?: number;
  uf_value_at_entry?: number | null;
  status: string;
  budget_classification: string | null;
  created_at: string;
  order_date: string;
  contract_id: string;
  budget_line_id: string | null;
  opex_category_id: string | null;
  supplier_name: string | null;
  contract_name?: string;
  budget_line_name?: string;
  opex_category_name?: string;
  invoices: Invoice[];
  invoices_count?: number;
  invoices_total?: number;
  invoices_total_clp?: number;
  year?: number;
  is_multi_contract?: boolean;
  allocations?: ContractAllocation[];
  import_batch_id?: string | null;
  attachment_url?: string | null;
}

/** Estado con el que abren los listados de Requerimientos y Solicitudes de OC (los convertidos quedan en "Convertidas"). */
const DEFAULT_OC_STATUS_FILTER = "pending";

interface OCRequest {
  id: string;
  authorization_status?: string | null;
  authorized_at?: string | null;
  observation_note?: string | null;
  observed_at?: string | null;
  oc_requested_at?: string | null;
  created_by?: string | null;
  migo_choice?: string | null;
  request_number: string;
  request_date: string;
  line_name: string;
  project_name: string;
  description: string | null;
  amount_uf: number;
  amount_clp?: number;
  status: string;
  supplier_id: string | null;
  supplier_name: string | null;
  contract_id: string;
  budget_id?: string | null;
  opex_master_id?: string | null;
  year: number;
  converted_oc_id: string | null;
  is_multi_contract?: boolean;
  allocations?: ContractAllocation[];
  quotation_url?: string | null;
  quotation_file_name?: string | null;
}

interface Contract {
  id: string;
  name: string;
  company_names?: string[];
}

/** Una línea de presupuesto (CAPEX u OPEX) en estado "Solicita Autorizar", u
 *  "Observada" (rechazada), o ya "Autorizado" en "Aprobadas": las CAPEX aprobadas
 *  desde Pendientes permanecen ahí (sin importar la antigüedad) hasta que pasen a
 *  la etapa de OC (ver loadApprovedCapexLines); las OPEX solo durante 24hs, porque
 *  no tienen flujo de requerimiento (ver loadData > solicitaLines y la pestaña homónima). */
interface SolicitaAutorizacionLine {
  id: string;
  name: string;
  amount_uf: number;
  status: "solicita_autorizar" | "autorizado" | "no_autorizado";
  authorized_at: string | null;
  /** Observación del rechazo: una línea "no_autorizado" con rejected_at es una
   *  solicitud rechazada ("Observado"). */
  rejected_at: string | null;
  rejection_note: string | null;
  /** Cotización adjunta al pedir autorización (ver SolicitaAutorizarDialog). */
  quotation_file_url: string | null;
  quotation_file_name: string | null;
  /** Copia de esa cotización en Supabase Storage (puede ser null). */
  quotation_storage_path: string | null;
  /** Moneda en que está definida la línea (UF si no viene). */
  currency: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  budget_id: string;
  contract_id: string;
  year: number;
  budget_type: string;
}

interface OCRequiredGroupLine {
  budgetLineId: string;
  lineName: string;
  amountUf: number;
  status: string;
}

/** Un requerimiento de OC = un quotation_number en oc_quotations, agrupando
 *  todas las líneas CAPEX que comparten esa cotización. Ver también
 *  src/components/budget/OCRequiredList.tsx (misma agrupación, pero acotada a
 *  un solo contrato) -- acá es la vista cross-contrato de /purchase-orders. */
interface OCRequiredGroup {
  quotationNumber: string;
  contractId: string;
  projectName: string;
  quotationDate: string;
  amountClp: number;
  amountUf: number;
  filePath: string | null;
  fileName: string | null;
  /** Copia de la cotización en Supabase Storage (null si ya se purgó) -- se incluye en el ZIP de "Solicitar OC". */
  storagePath: string | null;
  lines: OCRequiredGroupLine[];
  converted: boolean;
  /** Solicitudes de OC originadas en este requerimiento (líneas a las que se imputaron). */
  solicitudes: OCRequiredGroupSolicitud[];
  supplierId: string | null;
  supplierName: string | null;
}

/** Destino del diálogo "Nueva Solicitud de OC" abierto desde un Requerimiento. */
interface RequestFromRequiredTarget {
  contractId: string;
  contractName: string;
  contractCebe: string | null;
  draft: OCRequestPrefillDraft | null;
}

interface OpexCategory {
  id: string;
  name: string;
  is_active: boolean | null;
  valid_from_year: number | null;
  valid_to_year: number | null;
}

interface ChartData {
  name: string;
  value: number;
  id: string;
  color: string;
}

// Grouped order for display - combines multiple orders with the same order_number
interface GroupedOrder {
  order_number: string;
  description: string | null;
  supplier_name: string | null;
  order_date: string;
  budget_classification: string | null;
  opex_category_name: string | null;
  budget_line_name: string | null;
  total_amount_uf: number;
  total_amount_clp: number;
  total_invoices_count: number;
  total_invoices_amount: number;
  total_invoices_clp: number;
  status: string;
  year: number;
  is_multi_contract: boolean;
  /** Locales (contratos) DISTINTOS de la OC. "Multilocal" es ≥ 2; no es lo mismo que tener varias filas. */
  distinct_contract_count: number;
  /** Filas sobrantes: más de una fila de la misma OC en el MISMO local = OC cargada dos veces. */
  duplicate_rows: number;
  is_imported: boolean;
  /** true solo si TODAS las filas del grupo tienen PDF adjunto — en una OC
   *  multi-contrato, si falta en cualquiera, se considera incompleta. */
  has_attachment: boolean;
  orders: PurchaseOrder[]; // Individual orders that make up this group
  contracts: { contract_id: string; contract_name: string; amount_uf: number; order_id: string }[];
}

interface MaintenanceFormOption {
  id: string;
  form_number: string;
  general_description: string | null;
  electrical_description: string | null;
  civil_description: string | null;
  hvac_description: string | null;
  fixed_assets_description: string | null;
  created_date: string | null;
}

function getFormDescription(f: MaintenanceFormOption): string {
  return f.general_description || f.electrical_description || f.civil_description || f.hvac_description || f.fixed_assets_description || "-";
}

const COLORS = [
  "hsl(var(--chart-1))",
  "hsl(var(--chart-2))",
  "hsl(var(--chart-3))",
  "hsl(var(--chart-4))",
  "hsl(var(--chart-5))",
  "#8884d8",
  "#82ca9d",
  "#ffc658",
  "#ff7300",
  "#00C49F",
  "#FFBB28",
  "#FF8042",
];

type OCSortField = "local" | "order_number" | "description" | "supplier" | "type" | "category" | "amount" | "invoices" | "status" | "date";

type BudgetKind = "capex" | "opex";

function BudgetKindTabs({ value, counts, onChange }: {
  value: BudgetKind;
  counts: Record<BudgetKind, number>;
  onChange: (kind: BudgetKind) => void;
}) {
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as BudgetKind)} className="mb-4">
      <TabsList>
        <TabsTrigger value="capex" className="px-6">CAPEX ({counts.capex})</TabsTrigger>
        <TabsTrigger value="opex" className="px-6">OPEX ({counts.opex})</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

const PurchaseOrdersDashboard = () => {
  const navigate = useNavigate();
  const { user, loading: authLoading, isAdmin, hasPermission } = useAuth();
  // Mismo criterio que ya usan las políticas RLS de purchase_orders
  // (hasPermission ya cubre "all" internamente, no solo "edit"): cualquier
  // perfil con ese permiso asignado desde Admin > Roles (p. ej. "Equipo
  // Desarrollo") queda habilitado acá, sin hardcodear el nombre del rol.
  const canManagePurchaseOrders = hasPermission("purchase_orders", "edit");
  const { ufValue } = useEconomicIndicators();
  const { statuses: progressStatuses } = useBudgetProgressStatuses();
  const { openFile, getSecureUrl } = useSecureFileAccess();
  const { settings: fileDestSettings, updateSetting: updateFileDestSetting } = useFileDestinationSettings();

  // File destination settings dialog
  const [showFileDestDialog, setShowFileDestDialog] = useState(false);
  const [tempOCFolder, setTempOCFolder] = useState("");
  const [tempInvoiceFolder, setTempInvoiceFolder] = useState("");
  const [tempPatentFolder, setTempPatentFolder] = useState("");
  const [savingFileDest, setSavingFileDest] = useState(false);

  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  
  // CAPEX budgets assigned by admin
  const [capexBudgets, setCapexBudgets] = useState<{ budget_id: string; contract_id: string; contract_name: string; amount_uf: number; year: number }[]>([]);
  // Total autorizado por presupuesto (solo líneas status="autorizado"); null = aún no calculado
  const [capexAuthorizedByBudget, setCapexAuthorizedByBudget] = useState<Record<string, number> | null>(null);
  
  // Centralized creator dialogs
  const [showRequestCreator, setShowRequestCreator] = useState(false);
  const [showOrderCreator, setShowOrderCreator] = useState(false);
  const [ocRequests, setOcRequests] = useState<OCRequest[]>([]);
  // OC ya cargadas a solicitudes que siguen pendientes (una por Orden CO).
  const [loadsByRequest, setLoadsByRequest] = useState<Record<string, RequestLoad[]>>({});
  const [ocRequiredGroups, setOcRequiredGroups] = useState<OCRequiredGroup[]>([]);
  const [expandedRequired, setExpandedRequired] = useState<Set<string>>(new Set());
  // "Solicitar OC" desde el detalle de un Requerimiento: abre el diálogo de
  // Nueva Solicitud de OC del contrato correspondiente, prellenado.
  const [requestFromRequired, setRequestFromRequired] = useState<RequestFromRequiredTarget | null>(null);
  const [requestingRequiredNumber, setRequestingRequiredNumber] = useState<string | null>(null);
  const [requeridasContractFilter, setRequeridasContractFilter] = useState("todos");
  // Por defecto solo lo pendiente: lo convertido ya no requiere acción. Sigue
  // disponible (con su trazabilidad) en la tarjeta/filtro "Convertidas".
  const [requeridasStatusFilter, setRequeridasStatusFilter] = useState(DEFAULT_OC_STATUS_FILTER);
  const [solicitaLines, setSolicitaLines] = useState<SolicitaAutorizacionLine[]>([]);
  const [solicitaContractFilter, setSolicitaContractFilter] = useState("todos");
  // Año propio de la pestaña (no el global, que parte en el año en curso): una solicitud
  // pendiente de otro año (p. ej. CAPEX 2027 pedido en 2026) debe verse sin cambiar filtros.
  const [solicitaYearFilter, setSolicitaYearFilter] = useState("todos");
  // Monto en vivo por línea; mientras carga o si falla se usa el amount_uf guardado.
  const [solicitaLiveAmounts, setSolicitaLiveAmounts] = useState<Map<string, number>>(new Map());
  const [approvingLineId, setApprovingLineId] = useState<string | null>(null);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [opexCategories, setOpexCategories] = useState<OpexCategory[]>([]);
  const [suppliers, setSuppliers] = useState<{ id: string; name: string; is_generic: boolean }[]>([]);
  // Una bandera por pestaña: cada una se muestra apenas llegan sus datos.
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [loadingRequired, setLoadingRequired] = useState(true);
  const [loadingSolicita, setLoadingSolicita] = useState(true);
  const [activeTab, setActiveTab] = useState("oc");
  // Subsecciones CAPEX / OPEX de "Solicitudes de OC" y "Solicita Autorización".
  const [requestKind, setRequestKind] = useState<BudgetKind>("capex");
  const [authorizationKind, setAuthorizationKind] = useState<BudgetKind>("capex");
  const [opexBudgetIds, setOpexBudgetIds] = useState<Set<string>>(new Set());
  // Formato (PDF con QR) de una solicitud autorizada, abierto desde el listado.
  const [requestFormat, setRequestFormat] = useState<{ data: OCRequestShareData; requestId: string; requireMigo: boolean; issue: boolean } | null>(null);
  const [loadingFormatId, setLoadingFormatId] = useState<string | null>(null);

  // Edit dialog for OC requests
  const [editingRequestId, setEditingRequestId] = useState<string | null>(null);
  
  // Convert dialog for OC requests
  const [convertingRequest, setConvertingRequest] = useState<OCRequest | null>(null);
  const [showConvertDialog, setShowConvertDialog] = useState(false);
  const [showEditRequestDialog, setShowEditRequestDialog] = useState(false);

  // Expanded rows for multi-contract items
  const [expandedMultiRequests, setExpandedMultiRequests] = useState<Set<string>>(new Set());
  const [expandedMultiOrders, setExpandedMultiOrders] = useState<Set<string>>(new Set());
  
  // Separate expansion states for invoices and contract breakdown
  const [expandedInvoiceSections, setExpandedInvoiceSections] = useState<Set<string>>(new Set());
  const [expandedContractSections, setExpandedContractSections] = useState<Set<string>>(new Set());
  
  // State for expanded invoice breakdown (shows contract allocation for multi-contract invoices)
  const [expandedInvoiceBreakdown, setExpandedInvoiceBreakdown] = useState<Set<string>>(new Set());

  // Invoice dialog states
  const [showInvoiceDialog, setShowInvoiceDialog] = useState(false);
  const [selectedOrderForInvoice, setSelectedOrderForInvoice] = useState<PurchaseOrder | null>(null);
  const [selectedGroupedOrder, setSelectedGroupedOrder] = useState<GroupedOrder | null>(null);
  const [newInvoiceData, setNewInvoiceData] = useState({
    invoice_number: "",
    invoice_date: new Date().toISOString().split("T")[0],
    amount: "",
    currency: "UF" as "UF" | "CLP",
  });
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const [invoiceMode, setInvoiceMode] = useState<"create" | "edit">("create");
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);

  // Credit note dialog states
  const [showCreditNoteDialog, setShowCreditNoteDialog] = useState(false);
  const [selectedInvoiceForCreditNote, setSelectedInvoiceForCreditNote] = useState<Invoice | null>(null);
  const [newCreditNoteData, setNewCreditNoteData] = useState({
    credit_note_number: "",
    credit_note_date: new Date().toISOString().split("T")[0],
    amount: "",
    currency: "UF" as "UF" | "CLP",
    reason: "",
  });
  const [creatingCreditNote, setCreatingCreditNote] = useState(false);

  // Edit OC dialog states
  const [showEditOCDialog, setShowEditOCDialog] = useState(false);
  const [showBulkAttachDialog, setShowBulkAttachDialog] = useState(false);
  const [editingOCData, setEditingOCData] = useState({
    order_number: "",
    description: "",
    supplier_name: "",
    order_date: "",
    opex_category_id: "" as string | null,
    attachment_url: "" as string | null,
  });
  const [editingOCId, setEditingOCId] = useState<string | null>(null);
  const [editingOCContracts, setEditingOCContracts] = useState<{ contract_id: string; contract_name: string; amount_uf: number; amount_clp: number; amount_input: number; currency: "UF" | "CLP"; order_id?: string; maintenance_form_ids: string[] }[]>([]);
  const [editingOCIsMulti, setEditingOCIsMulti] = useState(false);
  // Maintenance form assignment (per contract) for the Editar OC dialog
  const [editingOCContractForms, setEditingOCContractForms] = useState<Record<string, MaintenanceFormOption[]>>({});
  const [editingOCFormsSortAsc, setEditingOCFormsSortAsc] = useState(false);
  const [editingOCViewingForm, setEditingOCViewingForm] = useState<MaintenanceFormOption | null>(null);
  // Original maintenance_form_ids per order.id, captured when the dialog opens — used to diff on save
  const [editingOCInitialFormIdsByOrderId, setEditingOCInitialFormIdsByOrderId] = useState<Record<string, string[]>>({});
  const [updatingOC, setUpdatingOC] = useState(false);
  const [editingOCOriginalOrderNumber, setEditingOCOriginalOrderNumber] = useState<string>("");

  // CAPEX budget-line editing for the Edit OC dialog. Permite corregir a mano
  // las OCs antiguas de CAPEX que quedaron sin líneas — sin bloquear el guardado.
  const [editOCIsCapex, setEditOCIsCapex] = useState(false);
  const [editOCCapexYear, setEditOCCapexYear] = useState<number>(new Date().getFullYear());
  const [editCapexLinesByContract, setEditCapexLinesByContract] = useState<Record<string, CapexBudgetLine[]>>({});
  const [editCapexBudgetIdByContract, setEditCapexBudgetIdByContract] = useState<Record<string, string | null>>({});
  const [editCapexSelections, setEditCapexSelections] = useState<Record<string, string[]>>({});
  const [editCapexInitialSelections, setEditCapexInitialSelections] = useState<Record<string, string[]>>({});
  const [editCapexLineUsage, setEditCapexLineUsage] = useState<Record<string, number>>({});
  const [editCapexLineSearch, setEditCapexLineSearch] = useState<Record<string, string>>({});
  // Order ids of the OC being edited — excluded from line usage so the OC
  // doesn't count against its own available budget
  const editCapexExcludeOrderIdsRef = useRef<string[]>([]);
  const [editingOCFile, setEditingOCFile] = useState<File | null>(null);
  const editOCFileInputRef = useRef<HTMLInputElement>(null);
  const invoiceFileInputRef = useRef<HTMLInputElement>(null);
  const pendingInvoiceUploadRef = useRef<{ invoiceIds: string[]; contractId: string } | null>(null);
  const [uploadingInvoiceId, setUploadingInvoiceId] = useState<string | null>(null);

  // Credit notes storage
  const [creditNotes, setCreditNotes] = useState<
    Map<
      string,
      {
        id: string;
        credit_note_number: string;
        amount_uf: number;
        amount_clp?: number | null;
        uf_value_at_entry?: number | null;
        invoice_id: string;
      }[]
    >
  >(new Map());

  // URL search params for external navigation (e.g. from suppliers)
  const [searchParams, setSearchParams] = useSearchParams();

  // Filters
  const [searchTerm, setSearchTerm] = useState("");
  const [contractFilter, setContractFilter] = useState("todos");
  const [yearFilter, setYearFilter] = useState(new Date().getFullYear().toString());
  const [categoryFilter, setCategoryFilter] = useState("todos");
  const [classificationFilter, setClassificationFilter] = useState("todos");
  const [amountFilter, setAmountFilter] = useState("todos");
  const [originFilter, setOriginFilter] = useState("todos");
  const [attachmentFilter, setAttachmentFilter] = useState("todos");
  const [requestStatusFilter, setRequestStatusFilter] = useState(DEFAULT_OC_STATUS_FILTER);

  // Chart-based filters
  const [chartContractFilter, setChartContractFilter] = useState<string | null>(null);
  const [chartCategoryFilter, setChartCategoryFilter] = useState<string | null>(null);

  // Contract to company mapping
  const [contractCompanyMap, setContractCompanyMap] = useState<Map<string, string>>(new Map());

  // Sorting state for the OC table
  const [sortField, setSortField] = useState<OCSortField>("order_number");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");

  const handleSort = (field: OCSortField) => {
    if (sortField === field) {
      setSortDirection(prev => prev === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  };

  const [expandedContracts, setExpandedContracts] = useState<Set<string>>(new Set());
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set());

  // Selection for deletion
  const [selectedOrders, setSelectedOrders] = useState<Set<string>>(new Set());
  const [selectedRequests, setSelectedRequests] = useState<Set<string>>(new Set());
  // Selección (por quotationNumber) para acotar la exportación de
  // "Requerimientos de OC" -- mismo patrón que selectedRequests, pero acá
  // solo se usa para exportar (no hay borrado masivo en esta pestaña).
  const [selectedRequired, setSelectedRequired] = useState<Set<string>>(new Set());
  const [deletingRequirement, setDeletingRequirement] = useState<OCRequiredGroup | null>(null);
  const [savingRequirementDelete, setSavingRequirementDelete] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showConfirmDeleteDialog, setShowConfirmDeleteDialog] = useState(false);
  /** Distingue qué flujo disparó el diálogo: "orders" o "requests" */
  const [deleteMode, setDeleteMode] = useState<"orders" | "requests">("orders");
  const [deleting, setDeleting] = useState(false);

  // Available years
  const availableYears = useMemo(() => {
    const years = new Set<number>();
    orders.forEach(o => {
      if (o.year) years.add(o.year);
    });
    ocRequests.forEach(r => {
      if (r.year) years.add(r.year);
    });
    const currentYear = new Date().getFullYear();
    years.add(currentYear);
    years.add(currentYear - 1);
    years.add(currentYear + 1);
    return Array.from(years).sort((a, b) => b - a);
  }, [orders, ocRequests]);

  useEffect(() => {
    if (!authLoading && !user) {
      navigate("/auth");
    }
  }, [authLoading, user, navigate]);

  useEffect(() => {
    if (user) {
      loadData();
    }
  }, [user?.id]);

  // Apply supplier filter from URL params (e.g. navigating from Suppliers page)
  useEffect(() => {
    const supplierParam = searchParams.get("supplier");
    if (supplierParam) {
      setSearchTerm(supplierParam);
      // Clean the URL param after applying
      if (window.location.pathname !== "/purchase-orders") return;
      searchParams.delete("supplier");
      setSearchParams(searchParams, { replace: true });
    }
  }, []);

  // Todas las filas de una consulta (paginada). Si falla, avisa y devuelve lo que haya.
  const fetchRows = async (
    build: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>
  ): Promise<any[]> => {
    const { data, error } = await fetchAllPages(build);
    if (error) {
      console.error("Error loading data:", error);
      toast.error("Algunos datos no se pudieron cargar. Recarga la página.", { id: "po-load-error" });
    }
    return data;
  };

  // Catálogos que usan las pestañas (nombres de local, empresas, filtros, diálogos).
  const loadCatalogs = async () => {
    const [contractsData, categoriesData, suppliersData, contractCompaniesData] = await Promise.all([
      fetchRows((from, to) =>
        supabase
          .from("contracts")
          .select("id, name, contract_companies(companies(name))")
          .is("deleted_at", null)
          .order("name")
          .order("id")
          .range(from, to)
      ),
      fetchRows((from, to) =>
        supabase
          .from("opex_categories")
          .select("id, name, is_active, valid_from_year, valid_to_year")
          .eq("is_active", true)
          .order("display_order")
          .order("id")
          .range(from, to)
      ),
      // For the searchable supplier selector in the edit dialog
      fetchRows((from, to) =>
        supabase
          .from("suppliers")
          .select("id, name, is_generic")
          .order("name", { ascending: true })
          .order("id")
          .range(from, to)
      ),
      fetchRows((from, to) =>
        supabase.from("contract_companies").select("contract_id, companies(name)").order("id").range(from, to)
      ),
    ]);

    setContracts(contractsData.map((c: any) => ({
      id: c.id,
      name: c.name,
      company_names: getCompanyNames(c.contract_companies),
    })));
    setOpexCategories(categoriesData);
    setSuppliers(suppliersData);

    const companyMap = new Map<string, string>();
    contractCompaniesData.forEach((cc: any) => {
      if (cc.companies?.name) {
        companyMap.set(cc.contract_id, cc.companies.name);
      }
    });
    setContractCompanyMap(companyMap);
  };

  // Órdenes de compra, con sus facturas, notas de crédito y reparto por local.
  const loadOrders = async () => {
    const [ordersData, orderAllocationsData, creditNotesData] = await Promise.all([
      fetchRows((from, to) =>
        supabase
          .from("purchase_orders")
          .select(`
            id,
            order_number,
            description,
            amount_uf,
            amount_clp,
            input_currency,
            uf_value_at_entry,
            status,
            budget_classification,
            created_at,
            order_date,
            year,
            contract_id,
            budget_line_id,
            opex_category_id,
            supplier_name,
            is_multi_contract,
            import_batch_id,
            attachment_url,
            contracts!inner(name),
            budget_lines(name),
            opex_categories(name),
            invoices(id, invoice_number, invoice_date, amount_uf, amount_clp, uf_value_at_entry, reception_status, deleted_at, attachment_url)
          `)
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to)
      ),
      fetchRows((from, to) =>
        supabase
          .from("purchase_order_contract_allocations")
          .select("purchase_order_id, contract_id, amount_uf, amount_clp, contracts(name)")
          .order("id")
          .range(from, to)
      ),
      fetchRows((from, to) =>
        supabase
          .from("credit_notes")
          .select("id, credit_note_number, amount_uf, invoice_id, purchase_order_id")
          .is("deleted_at", null)
          .order("id")
          .range(from, to)
      ),
    ]);

    const orderAllocationsMap = new Map<string, ContractAllocation[]>();
    orderAllocationsData.forEach((alloc: any) => {
      const existing = orderAllocationsMap.get(alloc.purchase_order_id) || [];
      existing.push({
        contract_id: alloc.contract_id,
        contract_name: alloc.contracts?.name || "Sin nombre",
        amount_uf: alloc.amount_uf || 0,
        amount_clp: alloc.amount_clp || 0,
      });
      orderAllocationsMap.set(alloc.purchase_order_id, existing);
    });

    const processedOrders = ordersData.map((order: any) => {
      const validInvoices = (order.invoices || []).filter((inv: any) => !inv.deleted_at);
      return {
        ...order,
        contract_name: order.contracts?.name || "Sin contrato",
        budget_line_name: order.budget_lines?.name || null,
        opex_category_name: order.opex_categories?.name || null,
        invoices: validInvoices,
        invoices_count: validInvoices.length,
        invoices_total: validInvoices.reduce((sum: number, inv: any) => sum + (inv.amount_uf || 0), 0),
        invoices_total_clp: validInvoices.reduce((sum: number, inv: any) => {
          const clp = inv.amount_clp ?? (inv.amount_uf || 0) * (inv.uf_value_at_entry || ufValue);
          return sum + clp;
        }, 0),
        allocations: orderAllocationsMap.get(order.id) || [],
      };
    });

    const creditNotesMap = new Map<string, { id: string; credit_note_number: string; amount_uf: number; invoice_id: string; }[]>();
    creditNotesData.forEach((cn: any) => {
      const existing = creditNotesMap.get(cn.purchase_order_id) || [];
      existing.push({
        id: cn.id,
        credit_note_number: cn.credit_note_number,
        amount_uf: cn.amount_uf,
        invoice_id: cn.invoice_id,
      });
      creditNotesMap.set(cn.purchase_order_id, existing);
    });

    setOrders(processedOrders);
    setCreditNotes(creditNotesMap);
  };

  // Solicitudes de OC, más los presupuestos CAPEX que alimentan las tarjetas.
  const loadRequests = async () => {
    const [requestsData, requestAllocationsData, capexBudgetsData, opexBudgetsData] = await Promise.all([
      fetchRows((from, to) =>
        supabase.from("oc_requests").select("*").order("created_at", { ascending: false }).order("id").range(from, to)
      ),
      fetchRows((from, to) =>
        supabase
          .from("oc_request_contract_allocations")
          .select("oc_request_id, contract_id, amount_uf, amount_clp, contracts(name)")
          .order("id")
          .range(from, to)
      ),
      // CAPEX budgets assigned by admin (from contract_budgets table)
      fetchRows((from, to) =>
        supabase
          .from("contract_budgets")
          .select("id, contract_id, amount_uf, year, contracts(name)")
          .eq("budget_type", "capex")
          .gt("amount_uf", 0)
          .order("id")
          .range(from, to)
      ),
      // Para separar las solicitudes OPEX imputadas al presupuesto OPEX de un contrato.
      fetchRows((from, to) =>
        supabase.from("contract_budgets").select("id").eq("budget_type", "opex").order("id").range(from, to)
      ),
    ]);
    setOpexBudgetIds(new Set(opexBudgetsData.map((b: any) => b.id as string)));

    const requestAllocationsMap = new Map<string, ContractAllocation[]>();
    requestAllocationsData.forEach((alloc: any) => {
      const existing = requestAllocationsMap.get(alloc.oc_request_id) || [];
      existing.push({
        contract_id: alloc.contract_id,
        contract_name: alloc.contracts?.name || "Sin nombre",
        amount_uf: alloc.amount_uf || 0,
        amount_clp: alloc.amount_clp || 0,
      });
      requestAllocationsMap.set(alloc.oc_request_id, existing);
    });

    const processedRequests = requestsData.map((req: any) => ({
      ...req,
      allocations: requestAllocationsMap.get(req.id) || [],
    }));
    setOcRequests(processedRequests as unknown as OCRequest[]);

    const loads = await fetchRequestLoads(
      requestsData.filter((r: any) => r.status === "pending").map((r: any) => r.id as string),
    );
    setLoadsByRequest((loads || []).reduce((acc, l) => {
      (acc[l.oc_request_id] ??= []).push(l);
      return acc;
    }, {} as Record<string, RequestLoad[]>));

    setCapexBudgets(capexBudgetsData.map((budget: any) => ({
      budget_id: budget.id,
      contract_id: budget.contract_id,
      contract_name: budget.contracts?.name || "Sin contrato",
      amount_uf: budget.amount_uf || 0,
      year: budget.year,
    })));
  };

  // "OC Requeridas" (requerimientos de OC) -- oc_quotations agrupadas por
  // quotation_number, igual que en OCRequiredList.tsx pero sin filtrar por
  // contrato (esta vista es cross-contrato).
  const loadRequired = async () => {
    const quotationRows = await fetchRows((from, to) =>
      supabase.from("oc_quotations").select("*").order("quotation_date", { ascending: false }).order("id").range(from, to)
    );
    if (quotationRows.length === 0) {
      setOcRequiredGroups([]);
      return;
    }

    const lineIds = [...new Set(quotationRows.map((r) => r.budget_line_id))] as string[];
    const quotationNumbers = [...new Set(quotationRows.map((r) => r.quotation_number))] as string[];
    const [lineChunks, solicitudesByNumber] = await Promise.all([
      Promise.all(
        chunkArray(lineIds, 100).map((ids) =>
          fetchRows((from, to) =>
            supabase.from("budget_lines").select("id, status").in("id", ids).order("id").range(from, to)
          )
        )
      ),
      loadSolicitudesByQuotation(quotationNumbers),
    ]);
    const statusByLine = new Map(lineChunks.flat().map((l: any) => [l.id, l.status as string]));

    const groupsByNumber = new Map<string, OCRequiredGroup>();
    for (const r of quotationRows) {
      let group = groupsByNumber.get(r.quotation_number);
      if (!group) {
        group = {
          quotationNumber: r.quotation_number,
          contractId: r.contract_id,
          projectName: r.project_name,
          quotationDate: r.quotation_date,
          amountClp: r.amount_clp || 0,
          amountUf: r.amount_uf || 0,
          filePath: r.file_path,
          fileName: r.file_name,
          storagePath: r.storage_path ?? null,
          lines: [],
          converted: solicitudesByNumber.has(r.quotation_number),
          solicitudes: solicitudesByNumber.get(r.quotation_number) ?? [],
          supplierId: r.supplier_id ?? null,
          supplierName: r.supplier_name ?? null,
        };
        groupsByNumber.set(r.quotation_number, group);
      }
      group.lines.push({
        budgetLineId: r.budget_line_id,
        lineName: r.line_name,
        amountUf: Number(r.amount_uf) || 0,
        status: statusByLine.get(r.budget_line_id) || "no_autorizado",
      });
    }
    setOcRequiredGroups(Array.from(groupsByNumber.values()));
  };

  const loadSolicita = async () => {
    // Load "Solicita Autorización" (líneas CAPEX/OPEX pidiendo autorización,
    // + Aprobadas + Observadas -- ver pestaña homónima). Cross-contrato, igual
    // que Requerimientos de OC arriba.
    //  - Aprobadas CAPEX: líneas "Autorizado" que PROVIENEN de una aprobación desde
    //    Pendientes (lo prueba budget_lines_audit: pasaron de solicita_autorizar a
    //    autorizado), sin límite de fecha, y que aún no pasaron a la etapa de OC:
    //    sin Requerimiento de OC definitivo (estado "OC Requerida"; el guardado
    //    temporal las deja en "Cotizado" y NO cuenta) y sin OC ni Solicitud de OC
    //    asociada. Ver loadApprovedCapexLines.
    //  - Aprobadas OPEX: solo las autorizadas hace menos de 24hs (no tienen flujo de
    //    requerimiento, así que no pueden "salir" de otra manera).
    const authorizedCutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    // select("*") y no una lista de columnas en Pendientes/Observadas: así no
    // fallan si las columnas rejected_* de la migración aún no existen.
    const [{ data: pendingLinesData, error: pendingLinesError }, { data: approvedOpexData, error: approvedOpexError }, { data: observedLinesData, error: observedLinesError }, approvedCapexLeaves] = await Promise.all([
      fetchAllPages((from, to) =>
        supabase
          .from("budget_lines")
          .select("*, contract_budgets!inner(contract_id, year, budget_type)")
          .is("deleted_at", null)
          .eq("status", "solicita_autorizar")
          .order("id")
          .range(from, to)
      ),
      fetchAllPages((from, to) =>
        supabase
          .from("budget_lines")
          .select("*, contract_budgets!inner(contract_id, year, budget_type)")
          .is("deleted_at", null)
          .eq("status", "autorizado")
          .eq("contract_budgets.budget_type", "opex")
          .gte("authorized_at", authorizedCutoffIso)
          .order("id")
          .range(from, to)
      ),
      // Observadas: solicitudes rechazadas por un admin (vuelven a "No Autorizado"
      // con la marca rejected_at) -- siguen en este listado hasta que se vuelvan
      // a solicitar o se autoricen.
      fetchAllPages((from, to) =>
        supabase
          .from("budget_lines")
          .select("*, contract_budgets!inner(contract_id, year, budget_type)")
          .is("deleted_at", null)
          .eq("status", "no_autorizado")
          .not("rejected_at", "is", null)
          .order("id")
          .range(from, to)
      ),
      loadApprovedCapexLines(),
    ]);
    if (pendingLinesError) console.error("Error loading solicita_autorizar lines:", pendingLinesError);
    if (approvedOpexError) console.error("Error loading recently approved OPEX lines:", approvedOpexError);
    if (observedLinesError) console.error("Error loading observed lines:", observedLinesError);

    const solicitaRows = [...(pendingLinesData || []), ...approvedCapexLeaves, ...(approvedOpexData || []), ...(observedLinesData || [])];
    setSolicitaLines(
      solicitaRows.map((r: any) => ({
        id: r.id,
        name: r.name,
        amount_uf: r.amount_uf || 0,
        status: r.status,
        authorized_at: r.authorized_at,
        rejected_at: r.rejected_at ?? null,
        rejection_note: r.rejection_note ?? null,
        quotation_file_url: r.quotation_file_url ?? null,
        quotation_file_name: r.quotation_file_name ?? null,
        quotation_storage_path: r.quotation_storage_path ?? null,
        currency: r.currency ?? null,
        supplier_id: r.supplier_id ?? null,
        supplier_name: r.supplier_name ?? null,
        budget_id: r.budget_id,
        contract_id: r.contract_budgets?.contract_id,
        year: r.contract_budgets?.year,
        budget_type: r.contract_budgets?.budget_type,
      }))
    );
  };

  const loadData = async () => {
    setLoadingOrders(true);
    setLoadingRequests(true);
    setLoadingRequired(true);
    setLoadingSolicita(true);

    const runSection = async (task: () => Promise<void>, done?: (loading: boolean) => void) => {
      try {
        await task();
      } catch (error) {
        console.error("Error loading data:", error);
        toast.error("Algunos datos no se pudieron cargar. Recarga la página.", { id: "po-load-error" });
      } finally {
        done?.(false);
      }
    };

    // Todo en paralelo. Cada pestaña espera solo sus datos y los catálogos.
    const catalogs = runSection(loadCatalogs);
    const section = (task: () => Promise<void>, done: (loading: boolean) => void) =>
      runSection(async () => {
        await Promise.all([task(), catalogs]);
      }, done);

    await Promise.all([
      section(loadOrders, setLoadingOrders),
      section(loadRequests, setLoadingRequests),
      section(loadRequired, setLoadingRequired),
      section(loadSolicita, setLoadingSolicita),
    ]);
  };

  // Toggle multi-contract expansion
  const toggleMultiRequest = (requestId: string) => {
    setExpandedMultiRequests((prev) => {
      const next = new Set(prev);
      if (next.has(requestId)) {
        next.delete(requestId);
      } else {
        next.add(requestId);
      }
      return next;
    });
  };

  const toggleMultiOrder = (orderId: string) => {
    setExpandedMultiOrders((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) {
        next.delete(orderId);
      } else {
        next.add(orderId);
      }
      return next;
    });
  };

  // Handle opening edit dialog
  /** `issue`: viene de "Solicitar OC" (Aprobadas); al descargar o enviar, pasa a "Solicitudes de OC". */
  const handleDownloadFormat = async (req: OCRequest, issue = false) => {
    setLoadingFormatId(req.id);
    try {
      const data = await loadOCRequestShareData(req.id, { ufValue, forIssue: issue });
      setRequestFormat({ data, requestId: req.id, requireMigo: !req.migo_choice, issue });
    } catch (error: any) {
      console.error("Error preparing request PDF:", error);
      toast.error(error.message || "No se pudo preparar el formato");
    } finally {
      setLoadingFormatId(null);
    }
  };

  const handleEditRequest = (requestId: string) => {
    setEditingRequestId(requestId);
    setShowEditRequestDialog(true);
  };

  // Handle opening convert dialog
  const handleConvertRequest = (req: OCRequest) => {
    setConvertingRequest(req);
    setShowConvertDialog(true);
  };

  // Requerimiento de OC (pendiente) → Solicitud de OC: arma el prellenado y
  // abre el diálogo de Nueva Solicitud del contrato del requerimiento.
  const canRequestOC = isAdmin || hasPermission("budget_ordenes_compra", "edit");
  const handleRequestOC = async (group: OCRequiredGroup) => {
    setRequestingRequiredNumber(group.quotationNumber);
    try {
      const [draft, cebe] = await Promise.all([
        buildPrefillDraftFromGroup(group),
        loadContractCebe(group.contractId),
      ]);
      setRequestFromRequired({ contractId: group.contractId, contractName: group.projectName, contractCebe: cebe, draft });
    } catch (error) {
      console.error("Error al preparar la Solicitud de OC:", error);
      toast.error("No se pudo preparar la Solicitud de OC");
    } finally {
      setRequestingRequiredNumber(null);
    }
  };

  // Total CAPEX autorizado por presupuesto: suma solo líneas status="autorizado",
  // usando la misma cañería que el módulo de presupuestos (loadBudgetTotals)
  useEffect(() => {
    const yearNum = parseInt(yearFilter);
    const budgetIds = capexBudgets.filter(b => b.year === yearNum).map(b => b.budget_id);
    if (budgetIds.length === 0) {
      setCapexAuthorizedByBudget({});
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const totals = await loadBudgetTotals(budgetIds, ufValue || 0);
        if (cancelled) return;
        const map: Record<string, number> = {};
        totals.forEach((t, id) => { map[id] = t.authorized; });
        setCapexAuthorizedByBudget(map);
      } catch {
        if (!cancelled) setCapexAuthorizedByBudget({});
      }
    })();
    return () => { cancelled = true; };
  }, [capexBudgets, yearFilter, ufValue]);

  // Chart data for CAPEX autorizado por local
  const capexLocalChartData = useMemo(() => {
    if (!capexAuthorizedByBudget) return [];
    const yearNum = parseInt(yearFilter);
    return capexBudgets
      .filter(b => b.year === yearNum)
      .map(budget => ({
        id: budget.contract_id,
        name: budget.contract_name,
        value: capexAuthorizedByBudget[budget.budget_id] ?? 0,
      }))
      .filter(d => d.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 10)
      .map((d, index) => ({ ...d, color: COLORS[index % COLORS.length] }));
  }, [capexBudgets, capexAuthorizedByBudget, yearFilter]);

  // Chart data for OPEX by local
  const opexLocalChartData = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    const filtered = orders.filter(o => 
      o.year === yearNum && 
      (o.opex_category_id || o.budget_classification === "OPEX")
    );
    
    const contractMap = new Map<string, { name: string; amount: number }>();
    filtered.forEach(order => {
      const existing = contractMap.get(order.contract_id) || { name: order.contract_name || "", amount: 0 };
      existing.amount += order.amount_uf || 0;
      contractMap.set(order.contract_id, existing);
    });

    return Array.from(contractMap.entries())
      .map(([id, data], index) => ({
        id,
        name: data.name,
        value: data.amount,
        color: COLORS[index % COLORS.length],
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
  }, [orders, yearFilter]);

  // Chart data for OPEX by category by company
  const opexCategoryByCompanyData = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    const filtered = orders.filter(o => 
      o.year === yearNum && 
      (o.opex_category_id || o.budget_classification === "OPEX")
    );
    
    // Group by company -> category
    const companyCategories = new Map<string, Map<string, number>>();
    filtered.forEach(order => {
      const companyName = contractCompanyMap.get(order.contract_id) || "Sin empresa";
      const catName = order.opex_category_name || "Sin categoría";
      
      if (!companyCategories.has(companyName)) {
        companyCategories.set(companyName, new Map());
      }
      const catMap = companyCategories.get(companyName)!;
      catMap.set(catName, (catMap.get(catName) || 0) + (order.amount_uf || 0));
    });

    // Flatten for chart
    const result: { id: string; name: string; value: number; company: string; color: string }[] = [];
    let colorIndex = 0;
    companyCategories.forEach((catMap, company) => {
      catMap.forEach((amount, category) => {
        result.push({
          id: `${company}-${category}`,
          name: `${category}`,
          company,
          value: amount,
          color: COLORS[colorIndex % COLORS.length],
        });
        colorIndex++;
      });
    });

    return result.sort((a, b) => b.value - a.value).slice(0, 8);
  }, [orders, yearFilter, contractCompanyMap]);

  // Chart data for CAPEX by category by company (using budget_line as category)
  const capexCategoryByCompanyData = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    const filtered = orders.filter(o => 
      o.year === yearNum && 
      !o.opex_category_id && 
      o.budget_classification !== "OPEX"
    );
    
    const companyCategories = new Map<string, Map<string, number>>();
    filtered.forEach(order => {
      const companyName = contractCompanyMap.get(order.contract_id) || "Sin empresa";
      const catName = order.budget_line_name || "Sin línea";
      
      if (!companyCategories.has(companyName)) {
        companyCategories.set(companyName, new Map());
      }
      const catMap = companyCategories.get(companyName)!;
      catMap.set(catName, (catMap.get(catName) || 0) + (order.amount_uf || 0));
    });

    const result: { id: string; name: string; value: number; company: string; color: string }[] = [];
    let colorIndex = 0;
    companyCategories.forEach((catMap, company) => {
      catMap.forEach((amount, category) => {
        result.push({
          id: `${company}-${category}`,
          name: `${category}`,
          company,
          value: amount,
          color: COLORS[colorIndex % COLORS.length],
        });
        colorIndex++;
      });
    });

    return result.sort((a, b) => b.value - a.value).slice(0, 8);
  }, [orders, yearFilter, contractCompanyMap]);

  // Chart data for OPEX by company
  const opexByCompanyData = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    const filtered = orders.filter(o => 
      o.year === yearNum && 
      (o.opex_category_id || o.budget_classification === "OPEX")
    );
    
    const companyAggMap = new Map<string, { name: string; amount: number }>();
    filtered.forEach(order => {
      const companyName = contractCompanyMap.get(order.contract_id) || "Sin empresa";
      const existing = companyAggMap.get(companyName) || { name: companyName, amount: 0 };
      existing.amount += order.amount_uf || 0;
      companyAggMap.set(companyName, existing);
    });

    return Array.from(companyAggMap.entries())
      .map(([id, data], index) => ({
        id,
        name: data.name,
        value: data.amount,
        color: COLORS[index % COLORS.length],
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [orders, yearFilter, contractCompanyMap]);

  // Chart data for CAPEX by company
  const capexByCompanyData = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    const filtered = orders.filter(o => 
      o.year === yearNum && 
      !o.opex_category_id && 
      o.budget_classification !== "OPEX"
    );
    
    const companyAggMap = new Map<string, { name: string; amount: number }>();
    filtered.forEach(order => {
      const companyName = contractCompanyMap.get(order.contract_id) || "Sin empresa";
      const existing = companyAggMap.get(companyName) || { name: companyName, amount: 0 };
      existing.amount += order.amount_uf || 0;
      companyAggMap.set(companyName, existing);
    });

    return Array.from(companyAggMap.entries())
      .map(([id, data], index) => ({
        id,
        name: data.name,
        value: data.amount,
        color: COLORS[index % COLORS.length],
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [orders, yearFilter, contractCompanyMap]);

  // Summary calculations
  const summaryData = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    let filtered = orders.filter(o => o.year === yearNum);

    const totalOC = filtered.reduce((sum, o) => sum + (o.amount_uf || 0), 0);
    const totalOCClp = filtered.reduce((sum, o) => sum + (o.amount_clp || Math.round((o.amount_uf || 0) * ufValue)), 0);
    const totalFacturado = filtered.reduce((sum, o) => sum + (o.invoices_total || 0), 0);
    const totalFacturadoClp = filtered.reduce((sum, o) => sum + (o.invoices_total_clp || 0), 0);
    const sinFacturar = totalOC - totalFacturado;
    const sinFacturarClp = totalOCClp - totalFacturadoClp;
    
    // Count unique order numbers (unique OCs)
    const uniqueOrderNumbers = new Set(filtered.map(o => o.order_number));
    
    // Count unique contracts/locales with OCs
    const uniqueContracts = new Set(filtered.map(o => o.contract_id));

    return {
      totalOC,
      totalOCClp,
      totalFacturado,
      totalFacturadoClp,
      sinFacturar,
      sinFacturarClp,
      countOC: uniqueOrderNumbers.size,
      countLocales: uniqueContracts.size,
      countFacturas: filtered.reduce((sum, o) => sum + (o.invoices_count || 0), 0),
    };
  }, [orders, yearFilter]);

  // Group orders by order_number - each unique order_number appears once
  const groupedOrdersByNumber = useMemo((): GroupedOrder[] => {
    const yearNum = parseInt(yearFilter);
    let filtered = orders.filter(o => o.year === yearNum);

    // Apply search filter
    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(
        (o) =>
          o.order_number?.toLowerCase().includes(term) ||
          o.description?.toLowerCase().includes(term) ||
          o.contract_name?.toLowerCase().includes(term) ||
          o.supplier_name?.toLowerCase().includes(term)
      );
    }

    // Apply dropdown filters
    if (contractFilter !== "todos") {
      filtered = filtered.filter((o) => o.contract_id === contractFilter);
    }

    if (classificationFilter !== "todos") {
      filtered = filtered.filter((o) => o.budget_classification === classificationFilter);
    }

    if (categoryFilter !== "todos") {
      filtered = filtered.filter((o) => o.opex_category_id === categoryFilter);
    }

    if (amountFilter !== "todos") {
      filtered = filtered.filter((o) => {
        const amount = o.amount_uf || 0;
        switch (amountFilter) {
          case "0-100": return amount <= 100;
          case "100-500": return amount > 100 && amount <= 500;
          case "500-1000": return amount > 500 && amount <= 1000;
          case "1000+": return amount > 1000;
          default: return true;
        }
      });
    }

    // Apply chart-based filters
    if (chartContractFilter) {
      filtered = filtered.filter((o) => o.contract_id === chartContractFilter);
    }

    if (chartCategoryFilter) {
      filtered = filtered.filter((o) => o.opex_category_id === chartCategoryFilter);
    }

    // Group by order_number
    const orderNumberMap = new Map<string, PurchaseOrder[]>();
    filtered.forEach((order) => {
      const existing = orderNumberMap.get(order.order_number) || [];
      existing.push(order);
      orderNumberMap.set(order.order_number, existing);
    });

    // Convert to GroupedOrder array
    const result: GroupedOrder[] = [];
    orderNumberMap.forEach((ordersList, orderNumber) => {
      const firstOrder = ordersList[0];
      const isMulti = ordersList.length > 1;
      const distinctContracts = new Set(ordersList.map((o) => o.contract_id ?? `sin-contrato:${o.id}`)).size;
      
      // Calculate totals
      const totalAmount = ordersList.reduce((sum, o) => {
        if ((o.amount_uf || 0) > 0) return sum + o.amount_uf;
        if ((o.amount_clp || 0) > 0) {
          const rate = (o.uf_value_at_entry || 0) > 0 ? o.uf_value_at_entry! : ufValue;
          if (rate > 0) return sum + (o.amount_clp / rate);
        }
        return sum;
      }, 0);
      const totalAmountClp = ordersList.reduce((sum, o) => sum + (o.amount_clp || Math.round((o.amount_uf || 0) * ufValue)), 0);
      const totalInvoicesCount = ordersList.reduce((sum, o) => sum + (o.invoices_count || 0), 0);
      const totalInvoicesAmount = ordersList.reduce((sum, o) => sum + (o.invoices_total || 0), 0);
      const totalInvoicesClp = ordersList.reduce((sum, o) => sum + (o.invoices_total_clp || 0), 0);
      
      // Determine overall status
      let status = "abierta";
      if (totalInvoicesAmount >= totalAmount) {
        status = "cerrada";
      } else if (totalInvoicesAmount > totalAmount) {
        status = "descuadrada";
      }

      // Build contracts list
      const contracts = ordersList.map(o => ({
        contract_id: o.contract_id,
        contract_name: o.contract_name || "Sin contrato",
        amount_uf: o.amount_uf || 0,
        order_id: o.id,
      }));

      result.push({
        order_number: orderNumber,
        description: firstOrder.description,
        supplier_name: firstOrder.supplier_name,
        order_date: firstOrder.order_date,
        budget_classification: firstOrder.budget_classification,
        opex_category_name: firstOrder.opex_category_name,
        budget_line_name: firstOrder.budget_line_name,
        total_amount_uf: totalAmount,
        total_amount_clp: totalAmountClp,
        total_invoices_count: totalInvoicesCount,
        total_invoices_amount: totalInvoicesAmount,
        total_invoices_clp: totalInvoicesClp,
        status,
        year: firstOrder.year || yearNum,
        is_multi_contract: isMulti,
        distinct_contract_count: distinctContracts,
        duplicate_rows: ordersList.length - distinctContracts,
        is_imported: !!firstOrder.import_batch_id,
        has_attachment: ordersList.every((o) => !!o.attachment_url),
        orders: ordersList,
        contracts,
      });
    });

    // Filtro de Origen: se aplica sobre el resultado YA agrupado, no fila por
    // fila — is_imported se calcula recién al agrupar (una OC multi-contrato
    // podría tener filas mezcladas), así que filtrar antes podría no
    // coincidir con lo que la columna "Origen" muestra en pantalla.
    const originFiltered = originFilter === "todos"
      ? result
      : result.filter((g) => (originFilter === "importada" ? g.is_imported : !g.is_imported));

    // Mismo criterio que el filtro de Origen: se aplica sobre el resultado ya
    // agrupado, porque has_attachment también se calcula recién al agrupar.
    const attachmentFiltered = attachmentFilter === "todos"
      ? originFiltered
      : originFiltered.filter((g) => (attachmentFilter === "con_pdf" ? g.has_attachment : !g.has_attachment));

    // Sort based on current sort state
    const dir = sortDirection === "asc" ? 1 : -1;
    return attachmentFiltered.sort((a, b) => {
      switch (sortField) {
        case "local": {
          const aName = a.contracts[0]?.contract_name || "";
          const bName = b.contracts[0]?.contract_name || "";
          return dir * aName.localeCompare(bName);
        }
        case "order_number":
          return dir * (a.order_number || "").localeCompare(b.order_number || "");
        case "description":
          return dir * (a.description || "").localeCompare(b.description || "");
        case "supplier":
          return dir * (a.supplier_name || "").localeCompare(b.supplier_name || "");
        case "type":
          return dir * (a.budget_classification || "OPEX").localeCompare(b.budget_classification || "OPEX");
        case "category":
          return dir * (a.opex_category_name || a.budget_line_name || "").localeCompare(b.opex_category_name || b.budget_line_name || "");
        case "amount":
          return dir * (a.total_amount_uf - b.total_amount_uf);
        case "invoices":
          return dir * (a.total_invoices_count - b.total_invoices_count);
        case "status":
          return dir * a.status.localeCompare(b.status);
        case "date":
        default: {
          if (!a.order_date && !b.order_date) return 0;
          if (!a.order_date) return 1;
          if (!b.order_date) return -1;
          return dir * a.order_date.localeCompare(b.order_date);
        }
      }
    });
  }, [orders, searchTerm, contractFilter, yearFilter, categoryFilter, classificationFilter, amountFilter, originFilter, attachmentFilter, chartContractFilter, chartCategoryFilter, sortField, sortDirection]);

  const toggleContract = (contractId: string) => {
    setExpandedContracts((prev) => {
      const next = new Set(prev);
      if (next.has(contractId)) {
        next.delete(contractId);
      } else {
        next.add(contractId);
      }
      return next;
    });
  };

  const toggleOrderInvoices = (orderId: string) => {
    setExpandedOrders((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) {
        next.delete(orderId);
      } else {
        next.add(orderId);
      }
      return next;
    });
  };

  const expandAll = () => {
    setExpandedMultiOrders(new Set(groupedOrdersByNumber.filter(g => g.is_multi_contract).map(g => g.order_number)));
  };

  const collapseAll = () => {
    setExpandedMultiOrders(new Set());
    setExpandedOrders(new Set());
  };

  const clearFilters = () => {
    setSearchTerm("");
    setContractFilter("todos");
    setCategoryFilter("todos");
    setClassificationFilter("todos");
    setAmountFilter("todos");
    setOriginFilter("todos");
    setAttachmentFilter("todos");
    setRequestStatusFilter(DEFAULT_OC_STATUS_FILTER);
    setChartContractFilter(null);
    setChartCategoryFilter(null);
  };

  const hasActiveFilters =
    searchTerm ||
    contractFilter !== "todos" ||
    categoryFilter !== "todos" ||
    classificationFilter !== "todos" ||
    amountFilter !== "todos" ||
    originFilter !== "todos" ||
    attachmentFilter !== "todos" ||
    requestStatusFilter !== DEFAULT_OC_STATUS_FILTER ||
    chartContractFilter ||
    chartCategoryFilter;

  // Filtered OC Requests - hide converted requests except for admin historical view
  const filteredRequests = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth(); // 0-indexed
    
    // Las que esperan autorización o "Solicitar OC" viven en "Solicita Autorización".
    let filtered = ocRequests.filter(r =>
      r.year === yearNum && !isInAuthorizationStage(r) &&
      isOpexOCRequest(r, opexBudgetIds) === (requestKind === "opex")
    );

    // For non-admins: always hide converted requests
    // For admins: show converted requests only if within 3 months after year change
    if (!isAdmin) {
      filtered = filtered.filter(r => r.status !== "converted");
    } else {
      // Admin can see converted if:
      // - Current year is the same as request year, OR
      // - Current year is next year AND current month is Jan/Feb/Mar (first 3 months)
      const isHistoricalViewAllowed = 
        yearNum === currentYear || 
        (yearNum === currentYear - 1 && currentMonth < 3);
      
      if (!isHistoricalViewAllowed) {
        // Even admin can't see converted from older years
        filtered = filtered.filter(r => r.status !== "converted");
      }
      // If historical view is allowed, show all including converted
    }

    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(r =>
        r.request_number?.toLowerCase().includes(term) ||
        r.description?.toLowerCase().includes(term) ||
        r.project_name?.toLowerCase().includes(term) ||
        r.supplier_name?.toLowerCase().includes(term)
      );
    }

    if (contractFilter !== "todos") {
      filtered = filtered.filter(r => r.contract_id === contractFilter);
    }

    if (requestStatusFilter !== "todos") {
      filtered = filtered.filter(r => r.status === requestStatusFilter);
    }

    return filtered;
  }, [ocRequests, yearFilter, searchTerm, contractFilter, requestStatusFilter, isAdmin, requestKind, opexBudgetIds]);

  const filteredRequired = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    let filtered = ocRequiredGroups.filter((g) => parseISO(g.quotationDate).getFullYear() === yearNum);

    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter((g) =>
        g.quotationNumber.toLowerCase().includes(term) ||
        g.projectName?.toLowerCase().includes(term) ||
        g.supplierName?.toLowerCase().includes(term) ||
        g.lines.some((l) => l.lineName.toLowerCase().includes(term))
      );
    }

    if (requeridasContractFilter !== "todos") {
      filtered = filtered.filter((g) => g.contractId === requeridasContractFilter);
    }

    if (requeridasStatusFilter !== "todos") {
      const wantConverted = requeridasStatusFilter === "converted";
      filtered = filtered.filter((g) => g.converted === wantConverted);
    }

    return filtered;
  }, [ocRequiredGroups, yearFilter, searchTerm, requeridasContractFilter, requeridasStatusFilter]);

  const solicitaBudgetIdsKey = useMemo(
    () => [...new Set(solicitaLines.map((l) => l.budget_id))].sort().join(","),
    [solicitaLines]
  );
  useEffect(() => {
    if (!solicitaBudgetIdsKey || !(ufValue > 0)) return;
    let cancelled = false;
    loadLeafLineLiveAmountsUf(solicitaBudgetIdsKey.split(","), ufValue)
      .then((amounts) => { if (!cancelled) setSolicitaLiveAmounts(amounts); })
      .catch((error) => console.error("Error loading live amounts for authorization requests:", error));
    return () => { cancelled = true; };
  }, [solicitaBudgetIdsKey, ufValue]);

  const solicitaYears = useMemo(
    () => [...new Set([
      ...solicitaLines.map((l) => l.year),
      ...ocRequests.filter(isInAuthorizationStage).map((r) => r.year),
    ].filter(Boolean))].sort((a, b) => b - a),
    [solicitaLines, ocRequests]
  );

  const allSolicitaLines = useMemo(() => {
    // Una línea de valor 0 no puede estar pendiente de aprobación (no hay nada que
    // autorizar): se oculta aunque la BD aún la tenga en "solicita_autorizar"
    // (datos previos a la regla que lo impide al marcarla). Las ya autorizadas
    // no se tocan (las reglas de Aprobadas se aplican al cargar).
    // Se evalúa el monto en vivo, el mismo que valida el contrato al solicitar.
    let filtered = solicitaLines
      .map((l) => ({ ...l, amount_uf: solicitaLiveAmounts.get(l.id) ?? l.amount_uf }))
      .filter((l) => l.status !== "solicita_autorizar" || Math.abs(l.amount_uf) > 0.0001);

    if (solicitaYearFilter !== "todos") {
      filtered = filtered.filter((l) => l.year === parseInt(solicitaYearFilter));
    }

    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter((l) => {
        const contractName = contracts.find((c) => c.id === l.contract_id)?.name || "";
        return l.name.toLowerCase().includes(term) || contractName.toLowerCase().includes(term);
      });
    }

    if (solicitaContractFilter !== "todos") {
      filtered = filtered.filter((l) => l.contract_id === solicitaContractFilter);
    }

    return filtered;
  }, [solicitaLines, solicitaLiveAmounts, solicitaYearFilter, searchTerm, solicitaContractFilter, contracts]);

  const filteredSolicitaLines = useMemo(
    () => allSolicitaLines.filter((l) => (l.budget_type === "opex") === (authorizationKind === "opex")),
    [allSolicitaLines, authorizationKind]
  );

  // Solicitudes OPEX pendientes, aprobadas sin "Solicitar OC" u observadas (no son líneas: se autoriza la solicitud).
  const opexAuthorizationRequests = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return ocRequests.filter((r) => {
      if (!isInAuthorizationStage(r)) return false;
      if (solicitaYearFilter !== "todos" && r.year !== parseInt(solicitaYearFilter)) return false;
      const locals = r.allocations?.length ? r.allocations.map((a) => a.contract_id) : [r.contract_id];
      if (solicitaContractFilter !== "todos" && !locals.includes(solicitaContractFilter)) return false;
      if (!term) return true;
      const localNames = locals.map((id) => contracts.find((c) => c.id === id)?.name || "");
      return [r.request_number, r.description, r.line_name, r.supplier_name, ...localNames]
        .some((value) => value?.toLowerCase().includes(term));
    });
  }, [ocRequests, solicitaYearFilter, solicitaContractFilter, searchTerm, contracts]);

  // Contadores de las pestañas (sin filtros de subsección).
  const pendingLineCount = (kind: BudgetKind) =>
    allSolicitaLines.filter((l) => l.status === "solicita_autorizar" && (l.budget_type === "opex") === (kind === "opex")).length;
  const pendingAuthorizationCount = {
    capex: pendingLineCount("capex"),
    opex: pendingLineCount("opex") + opexAuthorizationRequests.filter((r) => r.authorization_status === "pending").length,
  };

  const solicitaPending = useMemo(() => filteredSolicitaLines.filter((l) => l.status === "solicita_autorizar"), [filteredSolicitaLines]);
  // Aprobadas: las reglas (aprobada desde Pendientes, sin requerimiento definitivo ni OC)
  // se aplican al cargar (loadApprovedCapexLines). Al crear un requerimiento definitivo la
  // línea se quita en el acto (ver el diálogo "Requerir OC"); el guardado temporal la deja.
  const solicitaApproved = useMemo(() => filteredSolicitaLines.filter((l) => l.status === "autorizado"), [filteredSolicitaLines]);
  const solicitaObserved = useMemo(() => filteredSolicitaLines.filter((l) => l.status === "no_autorizado"), [filteredSolicitaLines]);

  // Rechazar / ver observación (admin y quienes pueden autorizar).
  // Solo el admin autoriza y rechaza (también lo exige la base).
  const canAuthorizeLines = isAdmin;

  // "Requerir OC" desde Aprobadas: abre el diálogo de "Marcar OC Requerida" para esa
  // línea (mismo flujo que el badge de Estado de Avance en el contrato; para cambiar
  // ese estado se exige el permiso propio budget_editar_estado).
  const canRequireOC = isAdmin || hasPermission("budget_editar_estado", "edit");
  const [requiringLineId, setRequiringLineId] = useState<string | null>(null);
  const [requireOcTarget, setRequireOcTarget] = useState<{
    line: SolicitaAutorizacionLine;
    ocRequeridaStatusId: string;
    initialFile: File | null;
  } | null>(null);

  const handleRequireOC = async (l: SolicitaAutorizacionLine) => {
    const ocRequeridaStatusId = progressStatuses.find((st) => st.name.trim().toLowerCase() === "oc requerida")?.id;
    if (!ocRequeridaStatusId) {
      toast.error('No se encontró el estado "OC Requerida"');
      return;
    }
    setRequiringLineId(l.id);
    try {
      // Si la línea ya trae la cotización adjunta (la de "Solicita Autorización"), se
      // precarga en el diálogo para no pedirla de nuevo.
      let initialFile: File | null = null;
      if (l.quotation_file_url || l.quotation_storage_path) {
        const quotation = await fetchQuotationFile({
          fileName: l.quotation_file_name,
          storagePath: l.quotation_storage_path,
          driveUrl: l.quotation_file_url,
        });
        if (quotation) {
          initialFile = new File([quotation.blob], quotation.fileName, { type: quotation.blob.type });
        } else {
          toast.info("No se pudo recuperar la cotización adjunta a la línea; adjúntala en el diálogo.");
        }
      }
      setRequireOcTarget({ line: l, ocRequeridaStatusId, initialFile });
    } finally {
      setRequiringLineId(null);
    }
  };
  const [rejectingLine, setRejectingLine] = useState<SolicitaAutorizacionLine | null>(null);
  const [rejectSaving, setRejectSaving] = useState(false);
  const [observationLine, setObservationLine] = useState<SolicitaAutorizacionLine | null>(null);

  const goToLineContract = (l: SolicitaAutorizacionLine) =>
    navigate(`/contracts/${l.contract_id}?section=${l.budget_type === "opex" ? "opex" : "capex"}&returnTo=purchase-orders`);

  // Pinchar el nombre de la línea abre la cotización adjunta al solicitar
  // autorización. Si la línea no tiene cotización, se muestra solo el texto.
  const renderSolicitaLineName = (l: SolicitaAutorizacionLine) =>
    l.quotation_file_url ? (
      <button
        type="button"
        className="flex items-center gap-1 max-w-full text-left text-primary hover:underline"
        title={`Ver cotización${l.quotation_file_name ? `: ${l.quotation_file_name}` : ""}`}
        onClick={() => void openFile(l.quotation_file_url)}
      >
        <FileText className="h-3 w-3 shrink-0" />
        <span className="truncate">{l.name}</span>
      </button>
    ) : (
      <span className="block truncate" title="Sin cotización adjunta">{l.name}</span>
    );

  const handleApproveSolicitaLine = async (lineId: string) => {
    setApprovingLineId(lineId);
    try {
      const { error } = await supabase.from("budget_lines").update({ status: "autorizado" }).eq("id", lineId);
      if (error) throw error;
      // El admin siempre puede autorizar, aun cuando esté observada: se limpia la marca.
      void clearLineRejections([lineId]);
      // Actualización local en vez de loadData(): recargar todo el dashboard
      // (con spinner) por cada línea aprobada hacía la pestaña lenta. Solo
      // cambia el estado de esta línea; pasa de "Pendientes" a "Aprobadas".
      const authorizedAt = new Date().toISOString();
      setSolicitaLines((prev) =>
        prev.map((l) => (l.id === lineId ? { ...l, status: "autorizado", authorized_at: authorizedAt, rejected_at: null, rejection_note: null } : l))
      );
      setOcRequiredGroups((prev) =>
        prev.map((g) => ({
          ...g,
          lines: g.lines.map((line) => (line.budgetLineId === lineId ? { ...line, status: "autorizado" } : line)),
        }))
      );
      toast.success("Línea autorizada");
    } catch (error: any) {
      console.error("Error approving line:", error);
      toast.error(error.message || "No se pudo autorizar la línea");
    } finally {
      setApprovingLineId(null);
    }
  };

  const handleRejectSolicitaLine = async (note: string) => {
    if (!rejectingLine) return;
    setRejectSaving(true);
    try {
      const saved = await rejectAuthorizationRequest(rejectingLine.id, note, user?.id ?? null);
      // Local en vez de loadData(), igual que al autorizar: pasa de "Pendientes" a "Observadas".
      setSolicitaLines((prev) =>
        prev.map((l) =>
          l.id === rejectingLine.id
            ? { ...l, status: "no_autorizado", rejected_at: saved.rejected_at, rejection_note: saved.rejection_note }
            : l
        )
      );
      toast.success("Solicitud rechazada: la línea volvió a No Autorizado");
      setRejectingLine(null);
    } catch (error: any) {
      console.error("Error rejecting line:", error);
      toast.error(error.message || "No se pudo rechazar la solicitud");
    } finally {
      setRejectSaving(false);
    }
  };

  // OC Request summary - only count pending for display (converted are hidden)
  const requestSummary = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth();
    
    let yearRequests = ocRequests.filter(r => r.year === yearNum && !isInAuthorizationStage(r));
    
    // Apply same visibility rules as filtered list
    if (!isAdmin) {
      yearRequests = yearRequests.filter(r => r.status !== "converted");
    } else {
      const isHistoricalViewAllowed = 
        yearNum === currentYear || 
        (yearNum === currentYear - 1 && currentMonth < 3);
      if (!isHistoricalViewAllowed) {
        yearRequests = yearRequests.filter(r => r.status !== "converted");
      }
    }
    
    const countByKind = {
      opex: yearRequests.filter(r => isOpexOCRequest(r, opexBudgetIds)).length,
      capex: 0,
    };
    countByKind.capex = yearRequests.length - countByKind.opex;
    const allCount = yearRequests.length;
    yearRequests = yearRequests.filter(r => isOpexOCRequest(r, opexBudgetIds) === (requestKind === "opex"));

    const pending = yearRequests.filter(r => r.status === "pending");
    const converted = yearRequests.filter(r => r.status === "converted");
    
    return {
      allCount,
      countByKind,
      total: yearRequests.length,
      totalAmount: yearRequests.reduce((sum, r) => sum + (r.amount_uf || 0), 0),
      pending: pending.length,
      pendingAmount: pending.reduce((sum, r) => sum + (r.amount_uf || 0), 0),
      converted: converted.length,
      convertedAmount: converted.reduce((sum, r) => sum + (r.amount_uf || 0), 0),
    };
  }, [ocRequests, yearFilter, isAdmin, requestKind, opexBudgetIds]);

  // Requerimientos de OC summary -- misma forma que requestSummary
  const requiredSummary = useMemo(() => {
    const yearNum = parseInt(yearFilter);
    const yearRequired = ocRequiredGroups.filter((g) => parseISO(g.quotationDate).getFullYear() === yearNum);

    const pending = yearRequired.filter((g) => !g.converted);
    const converted = yearRequired.filter((g) => g.converted);

    return {
      total: yearRequired.length,
      totalAmount: yearRequired.reduce((sum, g) => sum + (g.amountUf || 0), 0),
      pending: pending.length,
      pendingAmount: pending.reduce((sum, g) => sum + (g.amountUf || 0), 0),
      converted: converted.length,
      convertedAmount: converted.reduce((sum, g) => sum + (g.amountUf || 0), 0),
    };
  }, [ocRequiredGroups, yearFilter]);

  // OC PDF Viewer dialog state
  const [showOCViewerDialog, setShowOCViewerDialog] = useState(false);
  const [viewerOCData, setViewerOCData] = useState<{
    order_number: string;
    description: string | null;
    supplier_name: string | null;
    order_date: string;
    budget_classification: string | null;
    opex_category_name: string | null;
    budget_line_name: string | null;
    total_amount_uf: number;
    total_amount_clp: number;
    contracts: { contract_id: string; contract_name: string; amount_uf: number }[];
    attachment_url: string | null;
    pdfUrl: string | null;
  } | null>(null);
  const [loadingViewer, setLoadingViewer] = useState(false);

  const handleOpenOCViewer = async (groupedOrder: GroupedOrder) => {
    setLoadingViewer(true);
    setShowOCViewerDialog(true);

    // Fetch attachment_url from DB
    const orderIds = groupedOrder.orders.map(o => o.id);
    const { data: fullOrders } = await supabase
      .from("purchase_orders")
      .select("id, attachment_url")
      .in("id", orderIds);

    const attachmentUrl = fullOrders?.[0]?.attachment_url || null;
    let pdfUrl: string | null = null;

    if (attachmentUrl) {
      pdfUrl = await getSecureUrl(attachmentUrl);
    }

    setViewerOCData({
      order_number: groupedOrder.order_number,
      description: groupedOrder.description,
      supplier_name: groupedOrder.supplier_name,
      order_date: groupedOrder.order_date,
      budget_classification: groupedOrder.budget_classification,
      opex_category_name: groupedOrder.opex_category_name,
      budget_line_name: groupedOrder.budget_line_name,
      total_amount_uf: groupedOrder.total_amount_uf,
      total_amount_clp: groupedOrder.total_amount_clp || Math.round(groupedOrder.total_amount_uf * ufValue),
      contracts: groupedOrder.contracts,
      attachment_url: attachmentUrl,
      pdfUrl,
    });
    setLoadingViewer(false);
  };

  const toggleRequestSelection = (requestId: string) => {
    setSelectedRequests(prev => {
      const next = new Set(prev);
      if (next.has(requestId)) {
        next.delete(requestId);
      } else {
        next.add(requestId);
      }
      return next;
    });
  };

  const toggleRequiredSelection = (quotationNumber: string) => {
    setSelectedRequired(prev => {
      const next = new Set(prev);
      if (next.has(quotationNumber)) {
        next.delete(quotationNumber);
      } else {
        next.add(quotationNumber);
      }
      return next;
    });
  };

  // Permiso propio, se asigna en Admin > Roles (p. ej. "Equipo Desarrollo").
  const canDeleteRequired = isAdmin || hasPermission("oc_required_delete", "edit");

  const handleDeleteRequirement = async () => {
    if (!deletingRequirement) return;
    setSavingRequirementDelete(true);
    try {
      await deleteOCRequirement(deletingRequirement.quotationNumber);
      toast.success("Requerimiento eliminado: sus líneas CAPEX quedaron disponibles");
      setSelectedRequired((prev) => {
        const next = new Set(prev);
        next.delete(deletingRequirement.quotationNumber);
        return next;
      });
    } catch (error: any) {
      console.error("Error deleting requirement:", error);
      toast.error(error.message || "No se pudo eliminar el requerimiento");
    } finally {
      setDeletingRequirement(null);
      setSavingRequirementDelete(false);
      void loadData();
    }
  };

  // Delete selected requests
  const handleDeleteSelectedRequests = async () => {
    if (selectedRequests.size === 0) return;
    
    setDeleting(true);
    try {
      // Una solicitud con OC cargadas no se elimina: las OC quedarían sin su origen.
      const loaded = await fetchRequestLoads(Array.from(selectedRequests));
      if (loaded?.length) {
        toast.error(`Hay solicitudes con OC cargadas (${loaded.map((l) => l.order_number).join(", ")}). Elimina esas OC primero.`);
        return;
      }
      const lineIds = await loadRequestLineIds(Array.from(selectedRequests));
      const { error } = await supabase
        .from("oc_requests")
        .delete()
        .in("id", Array.from(selectedRequests));

      if (error) throw error;
      await trySyncBudgetLineRequestStatus(lineIds);

      toast.success(`${selectedRequests.size} solicitudes eliminadas`);
      setSelectedRequests(new Set());
      setShowConfirmDeleteDialog(false);
      setShowDeleteDialog(false);
      loadData();
    } catch (error) {
      console.error("Error deleting requests:", error);
      toast.error("Error al eliminar las solicitudes");
    } finally {
      setDeleting(false);
    }
  };

  // Export requests to Excel -- siempre exporta filteredRequests (lo que
  // reflejan los filtros activos: búsqueda, proyecto, estado, año), nunca
  // una selección de checkboxes que pueda haber quedado de otro filtro --
  // esos checkboxes son solo para el borrado masivo, una acción aparte.
  const exportRequestsToExcel = () => {
    const yearNum = parseInt(yearFilter);
    const data = filteredRequests.map(r => ({
      "Número Solicitud": r.request_number,
      "Fecha": r.request_date,
      "Proyecto": r.project_name,
      "Línea": r.line_name,
      "Descripción": r.description || "",
      "Monto": r.amount_clp || Math.round(r.amount_uf * ufValue),
      "Proveedor": r.supplier_name || "",
      "Estado": r.status === "pending" ? "Pendiente" : "Convertida",
    }));

    const sheet = XLSX.utils.json_to_sheet(data);
    sheet['!cols'] = [
      { wch: 30 }, { wch: 12 }, { wch: 25 }, { wch: 25 }, { wch: 30 },
      { wch: 12 }, { wch: 25 }, { wch: 12 },
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Solicitudes de OC");
    const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });

    const blob = new Blob([excelBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `solicitudes_oc_${yearNum}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Solicitudes exportadas a Excel");
  };

  // Export required (Requerimientos de OC) to Excel -- mismo criterio que
  // exportRequestsToExcel: siempre filteredRequired, nunca una selección de
  // checkboxes que pueda haber quedado de otro filtro.
  const exportRequiredToExcel = () => {
    const yearNum = parseInt(yearFilter);
    const data = filteredRequired.map(g => ({
      "Requerimiento": g.quotationNumber,
      "Fecha": g.quotationDate,
      "Proyecto": g.projectName,
      "Línea": g.lines.map(l => l.lineName).join(", "),
      "Proveedor": g.supplierName || "",
      "Monto": g.amountClp,
      "Estado": g.converted ? "Convertida" : "Pendiente",
    }));

    const sheet = XLSX.utils.json_to_sheet(data);
    sheet['!cols'] = [
      { wch: 30 }, { wch: 12 }, { wch: 25 }, { wch: 30 }, { wch: 25 }, { wch: 12 }, { wch: 12 },
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Requerimientos de OC");
    const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });

    const blob = new Blob([excelBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `requerimientos_oc_${yearNum}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Requerimientos exportados a Excel");
  };

  // Selection handlers
  const toggleOrderSelection = (orderId: string) => {
    setSelectedOrders((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) {
        next.delete(orderId);
      } else {
        next.add(orderId);
      }
      return next;
    });
  };

  const selectAllInGroup = (orders: PurchaseOrder[]) => {
    setSelectedOrders((prev) => {
      const next = new Set(prev);
      orders.forEach((o) => next.add(o.id));
      return next;
    });
  };

  const deselectAllInGroup = (orders: PurchaseOrder[]) => {
    setSelectedOrders((prev) => {
      const next = new Set(prev);
      orders.forEach((o) => next.delete(o.id));
      return next;
    });
  };

  const handleDeleteSelected = async () => {
    if (selectedOrders.size === 0) return;
    
    setDeleting(true);
    try {
      const { error } = await supabase
        .from("purchase_orders")
        .update({ deleted_at: new Date().toISOString(), deleted_by: user?.id })
        .in("id", Array.from(selectedOrders));

      if (error) throw error;

      toast.success(`${selectedOrders.size} OC eliminadas correctamente`);
      setSelectedOrders(new Set());
      setShowConfirmDeleteDialog(false);
      setShowDeleteDialog(false);
      loadData();
    } catch (error) {
      console.error("Error deleting orders:", error);
      toast.error("Error al eliminar las órdenes");
    } finally {
      setDeleting(false);
    }
  };

  const handleChartClick = (data: ChartData, type: "contract" | "category") => {
    if (type === "contract") {
      if (chartContractFilter === data.id) {
        setChartContractFilter(null);
      } else {
        setChartContractFilter(data.id);
        setChartCategoryFilter(null);
      }
    } else {
      if (chartCategoryFilter === data.id) {
        setChartCategoryFilter(null);
      } else {
        setChartCategoryFilter(data.id);
        setChartContractFilter(null);
      }
    }
  };

  const formatUF = (value: number) => {
    return `${value.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} UF`;
  };

  // Handle opening invoice dialog for grouped order (handles multi-contract)
  const handleOpenInvoiceDialogForGroup = (groupedOrder: GroupedOrder) => {
    setSelectedGroupedOrder(groupedOrder);
    setSelectedOrderForInvoice(groupedOrder.orders[0]);
    setInvoiceMode("create");
    setEditingInvoiceId(null);
    setNewInvoiceData({
      invoice_number: "",
      invoice_date: new Date().toISOString().split("T")[0],
      amount: "",
      currency: "UF",
    });
    setShowInvoiceDialog(true);
  };

  // Handle create/edit invoice - for multi-contract, distributes proportionally
  const handleSaveInvoice = async () => {
    if (!selectedGroupedOrder || !newInvoiceData.invoice_number || !newInvoiceData.amount) {
      toast.error("Complete todos los campos requeridos");
      return;
    }

    setCreatingInvoice(true);
    try {
      const inputAmount = parseFloat(newInvoiceData.amount) || 0;
      let amountUF: number;
      let amountCLP: number;

      if (newInvoiceData.currency === "UF") {
        amountUF = inputAmount;
        amountCLP = inputAmount * ufValue;
      } else {
        amountCLP = inputAmount;
        amountUF = inputAmount / ufValue;
      }

      if (invoiceMode === "edit" && editingInvoiceId) {
        // Update existing invoice
        const { error } = await supabase
          .from("invoices")
          .update({
            invoice_number: newInvoiceData.invoice_number,
            invoice_date: newInvoiceData.invoice_date,
            amount_uf: amountUF,
            amount_clp: amountCLP,
            input_currency: newInvoiceData.currency,
            uf_value_at_entry: ufValue,
          })
          .eq("id", editingInvoiceId);

        if (error) throw error;
        toast.success("Factura actualizada correctamente");
      } else {
        // Create new invoice - for multi-contract, distribute proportionally
        if (selectedGroupedOrder.is_multi_contract && selectedGroupedOrder.orders.length > 1) {
          // Calculate total amount of all orders
          const totalOrderAmount = selectedGroupedOrder.total_amount_uf;
          
          // Distribute invoice proportionally to each order
          const invoiceInserts = selectedGroupedOrder.orders.map(order => {
            const proportion = order.amount_uf / totalOrderAmount;
            const proportionalAmountUF = amountUF * proportion;
            const proportionalAmountCLP = amountCLP * proportion;
            
            return {
              purchase_order_id: order.id,
              invoice_number: newInvoiceData.invoice_number,
              invoice_date: newInvoiceData.invoice_date,
              amount_uf: proportionalAmountUF,
              amount_clp: proportionalAmountCLP,
              input_currency: newInvoiceData.currency,
              uf_value_at_entry: ufValue,
            };
          });

          const { error } = await supabase.from("invoices").insert(invoiceInserts);
          if (error) throw error;
          toast.success(`Factura distribuida proporcionalmente en ${selectedGroupedOrder.orders.length} contratos`);
        } else {
          // Single contract - insert to first order
          const { error } = await supabase.from("invoices").insert({
            purchase_order_id: selectedGroupedOrder.orders[0].id,
            invoice_number: newInvoiceData.invoice_number,
            invoice_date: newInvoiceData.invoice_date,
            amount_uf: amountUF,
            amount_clp: amountCLP,
            input_currency: newInvoiceData.currency,
            uf_value_at_entry: ufValue,
          });

          if (error) throw error;
          toast.success("Factura agregada correctamente");
        }
      }

      setShowInvoiceDialog(false);
      setSelectedOrderForInvoice(null);
      setSelectedGroupedOrder(null);
      loadData();
    } catch (error: any) {
      console.error("Error saving invoice:", error);
      toast.error("Error al guardar la factura: " + error.message);
    } finally {
      setCreatingInvoice(false);
    }
  };

  // Handle edit invoice
  const handleEditInvoice = (invoice: Invoice, groupedOrder: GroupedOrder) => {
    setSelectedGroupedOrder(groupedOrder);
    setInvoiceMode("edit");
    setEditingInvoiceId(invoice.id);
    setNewInvoiceData({
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      amount: invoice.amount_uf.toString(),
      currency: "UF",
    });
    setShowInvoiceDialog(true);
  };

  // Handle delete invoice
  const handleDeleteInvoice = async (invoiceId: string) => {
    try {
      // Delete associated credit notes first
      await supabase.from("credit_notes").delete().eq("invoice_id", invoiceId);
      // Delete the invoice
      const { error } = await supabase.from("invoices").delete().eq("id", invoiceId);
      if (error) throw error;
      toast.success("Factura eliminada");
      loadData();
    } catch (error: any) {
      toast.error("Error al eliminar: " + error.message);
    }
  };

  // Handle open credit note dialog - for multi-contract, we pass the groupedOrder to distribute
  const handleOpenCreditNoteDialog = (invoice: Invoice | null, groupedOrder: GroupedOrder) => {
    setSelectedInvoiceForCreditNote(invoice);
    setSelectedGroupedOrder(groupedOrder);
    setNewCreditNoteData({
      credit_note_number: "",
      credit_note_date: new Date().toISOString().split("T")[0],
      amount: "",
      currency: "UF",
      reason: "",
    });
    setShowCreditNoteDialog(true);
  };

  // Handle create credit note - for multi-contract, distributes proportionally
  const handleCreateCreditNote = async () => {
    if (!selectedGroupedOrder || !newCreditNoteData.credit_note_number || !newCreditNoteData.amount) {
      toast.error("Complete todos los campos requeridos");
      return;
    }

    setCreatingCreditNote(true);
    try {
      const inputAmount = parseFloat(newCreditNoteData.amount) || 0;
      let amountUF: number;
      let amountCLP: number;

      if (newCreditNoteData.currency === "UF") {
        amountUF = inputAmount;
        amountCLP = inputAmount * ufValue;
      } else {
        amountCLP = inputAmount;
        amountUF = inputAmount / ufValue;
      }

      // For multi-contract orders, distribute credit note proportionally
      if (selectedGroupedOrder.is_multi_contract && selectedGroupedOrder.orders.length > 1) {
        const totalOrderAmount = selectedGroupedOrder.total_amount_uf;
        
        // Get all invoices from all orders in this group
        const allInvoices = selectedGroupedOrder.orders.flatMap((order) => 
          order.invoices.map(inv => ({ ...inv, order_id: order.id, order_amount_uf: order.amount_uf }))
        );
        
        if (allInvoices.length === 0) {
          throw new Error("No hay facturas asociadas a esta OC");
        }

        // Distribute credit note proportionally to each order/invoice
        const creditNoteInserts = selectedGroupedOrder.orders
          .filter(order => order.invoices.length > 0)
          .map(order => {
            const proportion = order.amount_uf / totalOrderAmount;
            const proportionalAmountUF = amountUF * proportion;
            const proportionalAmountCLP = amountCLP * proportion;
            
            // Use the first invoice of each order
            const invoiceForOrder = order.invoices[0];
            
            return {
              purchase_order_id: order.id,
              invoice_id: invoiceForOrder.id,
              credit_note_number: newCreditNoteData.credit_note_number,
              credit_note_date: newCreditNoteData.credit_note_date,
              amount_uf: proportionalAmountUF,
              amount_clp: proportionalAmountCLP,
              input_currency: newCreditNoteData.currency,
              uf_value_at_entry: ufValue,
              reason: newCreditNoteData.reason || null,
            };
          });

        if (creditNoteInserts.length === 0) {
          throw new Error("No se encontraron facturas para distribuir la nota de crédito");
        }

        const { error } = await supabase.from("credit_notes").insert(creditNoteInserts);
        if (error) throw error;
        toast.success(`Nota de crédito distribuida proporcionalmente en ${creditNoteInserts.length} contratos`);
      } else {
        // Single contract - insert to the selected invoice or first available
        let invoiceId: string;
        let purchaseOrderId: string;

        if (selectedInvoiceForCreditNote) {
          invoiceId = selectedInvoiceForCreditNote.id;
          const { data: invoiceData } = await supabase
            .from("invoices")
            .select("purchase_order_id")
            .eq("id", selectedInvoiceForCreditNote.id)
            .single();
          if (!invoiceData) throw new Error("Factura no encontrada");
          purchaseOrderId = invoiceData.purchase_order_id;
        } else {
          // Find first invoice from the order
          const firstInvoice = selectedGroupedOrder.orders[0].invoices[0];
          if (!firstInvoice) throw new Error("No hay facturas asociadas a esta OC");
          invoiceId = firstInvoice.id;
          purchaseOrderId = selectedGroupedOrder.orders[0].id;
        }

        const { error } = await supabase.from("credit_notes").insert({
          purchase_order_id: purchaseOrderId,
          invoice_id: invoiceId,
          credit_note_number: newCreditNoteData.credit_note_number,
          credit_note_date: newCreditNoteData.credit_note_date,
          amount_uf: amountUF,
          amount_clp: amountCLP,
          input_currency: newCreditNoteData.currency,
          uf_value_at_entry: ufValue,
          reason: newCreditNoteData.reason || null,
        });

        if (error) throw error;
        toast.success("Nota de crédito agregada");
      }

      setShowCreditNoteDialog(false);
      setSelectedInvoiceForCreditNote(null);
      setSelectedGroupedOrder(null);
      loadData();
    } catch (error: any) {
      toast.error("Error al crear nota de crédito: " + error.message);
    } finally {
      setCreatingCreditNote(false);
    }
  };

  // Handle delete credit note
  const handleDeleteCreditNote = async (creditNoteId: string) => {
    try {
      const { error } = await supabase.from("credit_notes").delete().eq("id", creditNoteId);
      if (error) throw error;
      toast.success("Nota de crédito eliminada");
      loadData();
    } catch (error: any) {
      toast.error("Error al eliminar: " + error.message);
    }
  };

  // Handle edit OC
  // Load maintenance forms "En Proceso" for a contract, plus any already-assigned forms
  // (even if their status has since moved on) so an existing assignment never silently disappears.
  const loadFormsForEditOC = async (contractId: string, includeFormIds: string[] = []) => {
    try {
      const { data: proceso } = await supabase
        .from("maintenance_forms")
        .select("id, form_number, general_description, electrical_description, civil_description, hvac_description, fixed_assets_description, created_date")
        .eq("contract_id", contractId)
        .eq("status", "proceso")
        .is("deleted_at", null)
        .order("created_date", { ascending: false });

      let forms = proceso || [];
      const missingIds = includeFormIds.filter(id => !forms.some(f => f.id === id));
      if (missingIds.length > 0) {
        const { data: extra } = await supabase
          .from("maintenance_forms")
          .select("id, form_number, general_description, electrical_description, civil_description, hvac_description, fixed_assets_description, created_date")
          .in("id", missingIds);
        forms = [...forms, ...(extra || [])];
      }

      setEditingOCContractForms(prev => ({ ...prev, [contractId]: forms }));
    } catch (error) {
      console.error("Error loading forms:", error);
    }
  };

  // Load the CAPEX budget lines of one contract (for the edit dialog picker)
  const loadCapexLinesForEditOC = async (contractId: string, year: number) => {
    try {
      const { data: budgetData } = await supabase
        .from("contract_budgets")
        .select("id")
        .eq("contract_id", contractId)
        .eq("year", year)
        .eq("budget_type", "capex");
      const budgetIds = (budgetData || []).map(b => b.id);
      let lines: CapexBudgetLine[] = [];
      if (budgetIds.length > 0) {
        const { data: linesData } = await supabase
          .from("budget_lines")
          .select("id, name, amount_uf, budget_id, parent_id, display_order, status")
          .in("budget_id", budgetIds)
          .is("deleted_at", null);
        lines = buildHierarchicalCapexLines(await withLiveLineAmounts(linesData || [], ufValue));
      }
      setEditCapexBudgetIdByContract(prev => ({ ...prev, [contractId]: budgetIds[0] || null }));
      setEditCapexLinesByContract(prev => ({ ...prev, [contractId]: lines }));
      if (lines.length > 0) {
        const usage = await loadCapexLineUsage(lines.map(l => l.id), editCapexExcludeOrderIdsRef.current);
        setEditCapexLineUsage(prev => ({ ...prev, ...usage }));
      }
    } catch (error) {
      console.error("Error loading CAPEX budget lines:", error);
    }
  };

  const toggleEditCapexLine = (contractId: string, line: CapexBudgetLine) => {
    const contractLines = editCapexLinesByContract[contractId] || [];
    const descendants: string[] = [];
    const collect = (id: string) => {
      contractLines.forEach(l => {
        if (l.parent_id === id) {
          descendants.push(l.id);
          collect(l.id);
        }
      });
    };
    collect(line.id);
    const affected = [line.id, ...descendants];
    setEditCapexSelections(prev => {
      const current = prev[contractId] || [];
      const willCheck = !current.includes(line.id);
      const next = willCheck
        ? Array.from(new Set([...current, ...affected]))
        : current.filter(id => !affected.includes(id));
      return { ...prev, [contractId]: next };
    });
  };

  const [changingTypeOrderNumber, setChangingTypeOrderNumber] = useState<string | null>(null);
  // Tipo original de las filas de orders antes de reflejar optimistamente un
  // cambio de CAPEX/OPEX pendiente de completar en el diálogo. Si el diálogo
  // se cierra sin guardar (Cancelar, X, clic afuera), se revierte con esto en
  // vez de dejar el listado mostrando un tipo que nunca se persistió.
  const pendingTypeRevertRef = useRef<{ orderIds: string[]; previousType: string | null } | null>(null);

  const closeEditOCDialog = () => {
    if (pendingTypeRevertRef.current) {
      const { orderIds, previousType } = pendingTypeRevertRef.current;
      setOrders(prev => prev.map(o =>
        orderIds.includes(o.id) ? { ...o, budget_classification: previousType } : o
      ));
      pendingTypeRevertRef.current = null;
    }
    setShowEditOCDialog(false);
  };

  /**
   * Cambio directo de CAPEX/OPEX desde el badge de la fila, sin pasar por el
   * diálogo completo. Solo se permite cuando el dato adicional que exige el
   * nuevo tipo ya existe en TODAS las filas de la OC (línea de presupuesto
   * para CAPEX, categoría para OPEX): si falta, se abre el diálogo de edición
   * en vez de guardar a medias, para no dejar una OC CAPEX sin línea o una
   * OPEX sin categoría.
   */
  const handleChangeOCType = async (groupedOrder: GroupedOrder, newType: "CAPEX" | "OPEX") => {
    if (groupedOrder.budget_classification === newType) return;

    const missingRequiredField = newType === "CAPEX"
      ? groupedOrder.orders.some(o => !o.budget_line_id)
      : groupedOrder.orders.some(o => !o.opex_category_id);

    const orderIds = groupedOrder.orders.map(o => o.id);

    if (missingRequiredField) {
      // El diálogo deriva "es CAPEX" leyendo orders en vivo (ver
      // editingOCFirstOrder más abajo), así que para que abra ya con el tipo
      // elegido hay que reflejarlo ahí ANTES de abrirlo — no existe un campo
      // de tipo en editingOCData. El valor se persiste recién al Guardar del
      // diálogo, así que hasta entonces sigue siendo solo un estado local.
      pendingTypeRevertRef.current = { orderIds, previousType: groupedOrder.budget_classification };
      setOrders(prev => prev.map(o =>
        orderIds.includes(o.id) ? { ...o, budget_classification: newType } : o
      ));
      toast.info(
        newType === "CAPEX"
          ? "Falta asignar la línea de presupuesto: se abre el editor para completarla."
          : "Falta asignar la categoría OPEX: se abre el editor para completarla."
      );
      await handleOpenEditOCDialog({ ...groupedOrder, budget_classification: newType });
      return;
    }

    setChangingTypeOrderNumber(groupedOrder.order_number);
    try {
      const { error } = await supabase
        .from("purchase_orders")
        .update({ budget_classification: newType } as any)
        .in("id", orderIds);

      if (error) {
        console.error("Error al cambiar el tipo de la OC:", error);
        toast.error(`No se pudo cambiar el tipo: ${error.message}`);
        return;
      }

      setOrders(prev => prev.map(o =>
        orderIds.includes(o.id) ? { ...o, budget_classification: newType } : o
      ));
      toast.success(`OC ${groupedOrder.order_number} marcada como ${newType}`);
    } finally {
      setChangingTypeOrderNumber(null);
    }
  };

  const handleOpenEditOCDialog = async (groupedOrder: GroupedOrder) => {
    setEditingOCId(groupedOrder.orders[0].id);
    setEditingOCOriginalOrderNumber(groupedOrder.order_number);
    setEditingOCFile(null);

    // Fetch full order data including amount_clp, attachment_url and assigned forms for each contract
    const orderIds = groupedOrder.orders.map(o => o.id);
    const { data: fullOrders } = await supabase
      .from("purchase_orders")
      .select("id, contract_id, amount_uf, amount_clp, attachment_url, maintenance_form_ids")
      .in("id", orderIds);

    // CAPEX: load budget lines per contract and preselect the ones already linked
    const isCapex = groupedOrder.budget_classification === "CAPEX";
    const ocYear = groupedOrder.year || new Date().getFullYear();
    setEditOCIsCapex(isCapex);
    setEditOCCapexYear(ocYear);
    setEditCapexLinesByContract({});
    setEditCapexBudgetIdByContract({});
    setEditCapexSelections({});
    setEditCapexInitialSelections({});
    setEditCapexLineUsage({});
    setEditCapexLineSearch({});
    editCapexExcludeOrderIdsRef.current = orderIds;
    if (isCapex) {
      groupedOrder.contracts.forEach(c => loadCapexLinesForEditOC(c.contract_id, ocYear));

      const orderIdToContract = new Map(groupedOrder.orders.map(o => [o.id, o.contract_id]));
      const { data: lineLinks } = await supabase
        .from("purchase_order_budget_lines")
        .select("purchase_order_id, budget_line_id")
        .in("purchase_order_id", orderIds);
      const selections: Record<string, string[]> = {};
      (lineLinks || []).forEach(link => {
        const cid = orderIdToContract.get(link.purchase_order_id);
        if (!cid) return;
        selections[cid] = [...(selections[cid] || []), link.budget_line_id];
      });
      // Fallback for OCs that only have the legacy single budget_line_id column
      groupedOrder.orders.forEach(o => {
        if (!selections[o.contract_id]?.length && o.budget_line_id) {
          selections[o.contract_id] = [o.budget_line_id];
        }
      });
      setEditCapexSelections(selections);
      setEditCapexInitialSelections(selections);
    }

    const firstOrderAttachment = fullOrders?.[0]?.attachment_url || null;
    
    setEditingOCData({
      order_number: groupedOrder.order_number,
      description: groupedOrder.description || "",
      supplier_name: groupedOrder.supplier_name || "",
      order_date: groupedOrder.order_date || "",
      opex_category_id: groupedOrder.orders[0].opex_category_id || "",
      attachment_url: firstOrderAttachment,
    });
    
    const orderClpMap = new Map<string, number>();
    const orderFormIdsMap = new Map<string, string[]>();
    const initialFormIdsByOrderId: Record<string, string[]> = {};
    (fullOrders || []).forEach(o => {
      orderClpMap.set(o.contract_id, o.amount_clp || Math.round(o.amount_uf * ufValue));
      const formIds = o.maintenance_form_ids || [];
      orderFormIdsMap.set(o.contract_id, formIds);
      initialFormIdsByOrderId[o.id] = formIds;
    });
    setEditingOCInitialFormIdsByOrderId(initialFormIdsByOrderId);
    setEditingOCContractForms({});

    // Set multi-contract info with CLP as default display currency
    setEditingOCIsMulti(groupedOrder.is_multi_contract);
    setEditingOCContracts(groupedOrder.contracts.map(c => {
      const amountClp = orderClpMap.get(c.contract_id) || Math.round(c.amount_uf * ufValue);
      return {
        contract_id: c.contract_id,
        contract_name: c.contract_name,
        amount_uf: c.amount_uf,
        amount_clp: amountClp,
        amount_input: amountClp, // Default to CLP display
        currency: "CLP" as "UF" | "CLP",
        order_id: c.order_id,
        maintenance_form_ids: orderFormIdsMap.get(c.contract_id) || [],
      };
    }));
    groupedOrder.contracts.forEach(c => {
      loadFormsForEditOC(c.contract_id, orderFormIdsMap.get(c.contract_id) || []);
    });
    setShowEditOCDialog(true);
  };

  // Handle adding a new contract to the edit OC dialog
  const handleAddContractToEditOC = (contractId: string) => {
    const contract = contracts.find(c => c.id === contractId);
    if (!contract) return;
    
    // Check if contract already exists
    if (editingOCContracts.some(c => c.contract_id === contractId)) {
      toast.error("Este contrato ya está asignado");
      return;
    }
    
    setEditingOCContracts(prev => [...prev, {
      contract_id: contractId,
      contract_name: contract.name,
      amount_uf: 0,
      amount_clp: 0,
      amount_input: 0,
      currency: "CLP" as "UF" | "CLP",
      maintenance_form_ids: [],
    }]);
    loadFormsForEditOC(contractId);
    if (editOCIsCapex) {
      loadCapexLinesForEditOC(contractId, editOCCapexYear);
    }
  };

  // Handle updating the assigned maintenance forms for a contract in the edit OC dialog
  const handleUpdateContractFormsInEditOC = (contractId: string, formIds: string[]) => {
    setEditingOCContracts(prev => prev.map(c => (
      c.contract_id === contractId ? { ...c, maintenance_form_ids: formIds } : c
    )));
  };

  // Handle removing a contract from the edit OC dialog
  const handleRemoveContractFromEditOC = (contractId: string) => {
    if (editingOCContracts.length <= 1) {
      toast.error("Debe haber al menos un contrato asignado");
      return;
    }
    setEditingOCContracts(prev => prev.filter(c => c.contract_id !== contractId));
  };

  // Handle updating a contract amount in the edit OC dialog
  const handleUpdateContractAmountInEditOC = (contractId: string, amount: number) => {
    setEditingOCContracts(prev => prev.map(c => {
      if (c.contract_id !== contractId) return c;
      let newAmountUf: number;
      let newAmountClp: number;
      if (c.currency === "CLP" && ufValue > 0) {
        newAmountClp = Math.round(amount);
        newAmountUf = amount / ufValue;
      } else {
        newAmountUf = amount;
        newAmountClp = Math.round(amount * ufValue);
      }
      return { ...c, amount_input: amount, amount_uf: newAmountUf, amount_clp: newAmountClp };
    }));
  };

  // Handle changing currency for a contract in edit OC dialog
  const handleUpdateContractCurrencyInEditOC = (contractId: string, currency: "UF" | "CLP") => {
    setEditingOCContracts(prev => prev.map(c => {
      if (c.contract_id !== contractId) return c;
      // Convert the current amount_uf to the new currency for display
      let newInputAmount = c.amount_uf;
      if (currency === "CLP" && ufValue > 0) {
        newInputAmount = Math.round(c.amount_uf * ufValue);
      }
      return { ...c, currency, amount_input: newInputAmount };
    }));
  };

  // Handle update OC
  const handleUpdateOC = async () => {
    if (!editingOCId || editingOCContracts.length === 0) return;
    
    // Validate that all contracts have valid amounts
    const invalidContracts = editingOCContracts.filter(c => !c.amount_uf || c.amount_uf <= 0);
    if (invalidContracts.length > 0) {
      toast.error("Todos los contratos deben tener un monto mayor a 0");
      return;
    }
    
    setUpdatingOC(true);
    try {
      // Upload new file to Drive if selected - copy to ALL contracts in multi-contract OC
      let newAttachmentUrl = editingOCData.attachment_url;
      if (editingOCFile && editingOCContracts.length > 0) {
        const contractIds = editingOCContracts.map(c => c.contract_id);
        
        // Use the new function to upload to all contracts at once
        const uploadResult = await uploadFileToMultipleContracts(
          editingOCFile,
          contractIds,
          editingOCData.order_number
        );
        
        if (uploadResult.primaryUrl) {
          newAttachmentUrl = uploadResult.primaryUrl;
          const successCount = uploadResult.successful.length;
          const totalCount = contractIds.length;
          
          if (successCount === totalCount) {
            toast.success(`Archivo subido a ${successCount} contrato${successCount > 1 ? 's' : ''}`);
          } else {
            toast.warning(`Archivo subido a ${successCount} de ${totalCount} contratos`);
          }
        } else {
          // Show more helpful error message
          const firstError = uploadResult.failed[0]?.error || "Error desconocido";
          const isDriveError = firstError.includes("Google Drive") || firstError.includes("sincronizado");
          if (isDriveError) {
            toast.error("Los contratos no tienen Google Drive configurado. Configure Drive en cada contrato antes de subir archivos.", { duration: 6000 });
          } else {
            toast.error(`No se pudo subir el archivo: ${firstError}`);
          }
        }
      }

      // Find all existing orders with the original order_number
      const existingOrders = orders.filter(o => o.order_number === editingOCOriginalOrderNumber);
      const existingContractIds = new Set(existingOrders.map(o => o.contract_id));
      const newContractIds = new Set(editingOCContracts.map(c => c.contract_id));
      
      const contractsToAdd = editingOCContracts.filter(c => !existingContractIds.has(c.contract_id));
      const contractsToUpdate = editingOCContracts.filter(c => existingContractIds.has(c.contract_id));
      const contractsToRemove = existingOrders.filter(o => !newContractIds.has(o.contract_id));
      
      const isMulti = editingOCContracts.length > 1;
      const firstExistingOrder = existingOrders[0];
      
      for (const order of contractsToRemove) {
        if (order.invoices && order.invoices.length > 0) {
          throw new Error(`No se puede eliminar el contrato ${order.contract_name} porque tiene facturas asociadas`);
        }
        await supabase.from("purchase_orders").update({ deleted_at: new Date().toISOString() }).eq("id", order.id);
        await supabase.from("purchase_order_contract_allocations").delete().eq("purchase_order_id", order.id);

        // Un-link any maintenance forms that were assigned to the removed contract's order
        const removedFormIds = editingOCInitialFormIdsByOrderId[order.id] || [];
        if (removedFormIds.length > 0) {
          await supabase.from("maintenance_forms")
            .update({ purchase_order_id: null, purchase_order_number: null })
            .eq("purchase_order_id", order.id)
            .in("id", removedFormIds);
        }
      }

      for (const contractData of contractsToUpdate) {
        const existingOrder = existingOrders.find(o => o.contract_id === contractData.contract_id);
        if (!existingOrder) continue;

        await supabase.from("purchase_orders").update({
          order_number: editingOCData.order_number,
          description: editingOCData.description || null,
          supplier_name: editingOCData.supplier_name || null,
          order_date: editingOCData.order_date || null,
          opex_category_id: editingOCData.opex_category_id || null,
          amount_uf: contractData.amount_uf,
          amount_clp: contractData.amount_clp,
          input_currency: contractData.currency,
          uf_value_at_entry: ufValue,
          is_multi_contract: isMulti,
          attachment_url: newAttachmentUrl,
          maintenance_form_ids: contractData.maintenance_form_ids,
        }).eq("id", existingOrder.id);

        // Sync the maintenance_forms back-reference: link newly-checked forms, un-link unchecked ones
        const previousFormIds = editingOCInitialFormIdsByOrderId[existingOrder.id] || [];
        const formIdsToLink = contractData.maintenance_form_ids.filter(id => !previousFormIds.includes(id));
        const formIdsToUnlink = previousFormIds.filter(id => !contractData.maintenance_form_ids.includes(id));

        if (formIdsToLink.length > 0) {
          await supabase.from("maintenance_forms").update({
            supplier_name: editingOCData.supplier_name || null,
            purchase_order_id: existingOrder.id,
            purchase_order_number: editingOCData.order_number,
          }).in("id", formIdsToLink);
        }
        if (formIdsToUnlink.length > 0) {
          await supabase.from("maintenance_forms").update({
            purchase_order_id: null,
            purchase_order_number: null,
          }).eq("purchase_order_id", existingOrder.id).in("id", formIdsToUnlink);
        }

        await supabase.from("purchase_order_contract_allocations").upsert({
          purchase_order_id: existingOrder.id,
          contract_id: contractData.contract_id,
          amount_uf: contractData.amount_uf,
          amount_clp: contractData.amount_clp,
        }, { onConflict: "purchase_order_id,contract_id" });

        // CAPEX: rewrite budget-line links only if the user changed the selection
        // (so untouched old OCs keep their original data intact)
        if (editOCIsCapex) {
          const sel = editCapexSelections[contractData.contract_id] || [];
          const initial = editCapexInitialSelections[contractData.contract_id] || [];
          const changed = sel.length !== initial.length || sel.some(id => !initial.includes(id));
          if (changed) {
            await supabase.from("purchase_order_budget_lines").delete().eq("purchase_order_id", existingOrder.id);
            if (sel.length > 0) {
              const amountPerLine = contractData.amount_uf / sel.length;
              await supabase.from("purchase_order_budget_lines").insert(
                sel.map(lineId => ({
                  purchase_order_id: existingOrder.id,
                  budget_line_id: lineId,
                  amount_uf: amountPerLine,
                }))
              );
            }
            await supabase.from("purchase_orders").update({
              budget_line_id: sel[0] || null,
              budget_id: editCapexBudgetIdByContract[contractData.contract_id] || null,
            }).eq("id", existingOrder.id);
          }
        }
      }
      
      for (const contractData of contractsToAdd) {
        const insertData = {
          order_number: editingOCData.order_number,
          description: editingOCData.description || null,
          supplier_name: editingOCData.supplier_name || null,
          order_date: editingOCData.order_date || null,
          opex_category_id: editingOCData.opex_category_id || null,
          contract_id: contractData.contract_id,
          amount_uf: contractData.amount_uf,
          amount_clp: contractData.amount_clp,
          input_currency: contractData.currency,
          uf_value_at_entry: ufValue,
          year: firstExistingOrder?.year || new Date().getFullYear(),
          budget_classification: (firstExistingOrder?.budget_classification || "OPEX") as "CAPEX" | "OPEX",
          status: "abierta" as const,
          is_multi_contract: isMulti,
          attachment_url: newAttachmentUrl,
          maintenance_form_ids: contractData.maintenance_form_ids,
        };
        const { data: newOrder, error: insertError } = await supabase.from("purchase_orders").insert(insertData).select().single();

        if (insertError) throw insertError;

        if (newOrder) {
          await supabase.from("purchase_order_contract_allocations").insert({
            purchase_order_id: newOrder.id,
            contract_id: contractData.contract_id,
            amount_uf: contractData.amount_uf,
            amount_clp: contractData.amount_clp,
          });

          // CAPEX: link the selected budget lines of the newly-added contract
          if (editOCIsCapex) {
            const sel = editCapexSelections[contractData.contract_id] || [];
            if (sel.length > 0) {
              const amountPerLine = contractData.amount_uf / sel.length;
              await supabase.from("purchase_order_budget_lines").insert(
                sel.map(lineId => ({
                  purchase_order_id: newOrder.id,
                  budget_line_id: lineId,
                  amount_uf: amountPerLine,
                }))
              );
              await supabase.from("purchase_orders").update({
                budget_line_id: sel[0],
                budget_id: editCapexBudgetIdByContract[contractData.contract_id] || null,
              }).eq("id", newOrder.id);
            }
          }

          if (contractData.maintenance_form_ids.length > 0) {
            await supabase.from("maintenance_forms").update({
              supplier_name: editingOCData.supplier_name || null,
              purchase_order_id: newOrder.id,
              purchase_order_number: editingOCData.order_number,
            }).in("id", contractData.maintenance_form_ids);
          }
        }
      }

      toast.success("OC actualizada correctamente");
      pendingTypeRevertRef.current = null;
      setShowEditOCDialog(false);
      setEditingOCId(null);
      setEditingOCOriginalOrderNumber("");
      setEditingOCFile(null);
      loadData();
    } catch (error: any) {
      toast.error("Error al actualizar OC: " + error.message);
    } finally {
      setUpdatingOC(false);
    }
  };

  // Get OC status with percentages
  const getOCStatusInfo = (groupedOrder: GroupedOrder) => {
    const orderCreditNotes = groupedOrder.orders.flatMap(o => creditNotes.get(o.id) || []);
    const totalCreditNotesAmount = orderCreditNotes.reduce((sum, cn) => sum + cn.amount_uf, 0);
    const totalCreditNotesClp = orderCreditNotes.reduce((sum, cn) => {
      const cnClp = cn.amount_clp ?? cn.amount_uf * (cn.uf_value_at_entry ?? ufValue);
      return sum + cnClp;
    }, 0);
    const netInvoiced = groupedOrder.total_invoices_amount - totalCreditNotesAmount;
    const netInvoicedClp = groupedOrder.total_invoices_clp - totalCreditNotesClp;
    const percentage = groupedOrder.total_amount_uf > 0 ? (netInvoiced / groupedOrder.total_amount_uf) * 100 : 0;
    
    let status: "abierta" | "cerrada" | "sobrepasada" = "abierta";
    if (netInvoiced > groupedOrder.total_amount_uf + 0.01) {
      status = "sobrepasada";
    } else if (netInvoiced > 0 && Math.abs(netInvoiced - groupedOrder.total_amount_uf) < 0.01) {
      status = "cerrada";
    }

    return {
      status,
      percentage,
      netInvoiced,
      netInvoicedClp,
      totalCreditNotes: totalCreditNotesAmount,
      totalCreditNotesClp,
      pending: groupedOrder.total_amount_uf - netInvoiced,
      pendingClp: groupedOrder.total_amount_clp - netInvoicedClp,
    };
  };

  const totalOrders = groupedOrdersByNumber.length;
  const totalAmount = groupedOrdersByNumber.reduce(
    (sum, g) => sum + g.total_amount_uf,
    0
  );

  // Handle invoice PDF upload.
  // `invoiceIds` has several entries for multi-contract invoices (one DB row per
  // contract share the same invoice number); the same PDF is linked to all of them.
  const handleInvoiceFileUpload = async (invoiceIds: string[], file: File, contractId: string) => {
    if (invoiceIds.length === 0) return;

    if (!file.type.includes("pdf") && !file.name.toLowerCase().endsWith(".pdf")) {
      toast.error("Solo se permiten archivos PDF");
      return;
    }

    setUploadingInvoiceId(invoiceIds[0]);
    try {
      const { backupInvoiceFileToRepository } = await import("@/lib/repositoryBackup");
      const { sanitizeFileName } = await import("@/lib/fileValidation");

      const sanitized = sanitizeFileName(file.name);
      const result = await backupInvoiceFileToRepository(contractId, file, sanitized);

      if (!result.success) throw new Error(result.error || "Error al subir archivo");

      // Drive URL when available, Supabase Storage path as fallback
      const finalUrl = result.driveUrl || result.storedUrl;
      if (!finalUrl) throw new Error("No se obtuvo la URL del archivo subido");

      const { error: dbError } = await supabase
        .from("invoices")
        .update({ attachment_url: finalUrl })
        .in("id", invoiceIds);
      if (dbError) throw dbError;

      toast.success("PDF de factura subido correctamente");
      loadData();
    } catch (err: any) {
      toast.error("Error al subir archivo: " + (err?.message || "Error desconocido"));
    } finally {
      setUploadingInvoiceId(null);
    }
  };

  // Opens the file picker and remembers which invoice(s) the chosen PDF belongs to
  const requestInvoicePdfUpload = (invoiceIds: string[], contractId: string) => {
    pendingInvoiceUploadRef.current = { invoiceIds, contractId };
    invoiceFileInputRef.current?.click();
  };

  // Invoice number as the entry point to its PDF:
  // - with PDF → opens it; without PDF → offers to upload one
  const renderInvoiceNumber = (opts: {
    invoiceNumber: string;
    attachmentUrl?: string | null;
    invoiceIds: string[];
    contractId: string;
  }) => {
    const { invoiceNumber, attachmentUrl, invoiceIds, contractId } = opts;

    if (uploadingInvoiceId !== null && uploadingInvoiceId === invoiceIds[0]) {
      return (
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <div className="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          {invoiceNumber}
        </span>
      );
    }

    if (attachmentUrl) {
      return (
        <button
          type="button"
          onClick={() => void openFile(attachmentUrl)}
          className="inline-flex items-center gap-1.5 text-primary hover:underline underline-offset-2"
          title="Ver PDF de factura"
        >
          <FileText className="h-3 w-3 text-emerald-600" />
          {invoiceNumber}
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={() => requestInvoicePdfUpload(invoiceIds, contractId)}
        className="inline-flex items-center gap-1.5 hover:underline underline-offset-2"
        title="Sin PDF adjunto: clic para subir el PDF de la factura"
      >
        <Receipt className="h-3 w-3 text-primary" />
        {invoiceNumber}
        <span className="inline-flex items-center gap-0.5 text-[10px] text-blue-500">
          <Upload className="h-3 w-3" />
          Subir PDF
        </span>
      </button>
    );
  };

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Shared hidden picker for invoice PDFs (see requestInvoicePdfUpload) */}
      <input
        ref={invoiceFileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // allow picking the same file again later
          const pending = pendingInvoiceUploadRef.current;
          pendingInvoiceUploadRef.current = null;
          if (!file || !pending) return;
          void handleInvoiceFileUpload(pending.invoiceIds, file, pending.contractId);
        }}
      />
      <header className="border-b border-border bg-card/50 backdrop-blur-sm sticky top-0 z-10">
        <div className="max-w-[2000px] mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Button variant="ghost" size="icon" onClick={() => navigate("/")}>
                <ArrowLeft className="h-5 w-5" />
              </Button>
              <div>
                <h1 className="text-2xl font-semibold text-foreground">Órdenes de Compra</h1>
                <p className="text-sm text-muted-foreground">
                  Vista consolidada de todas las órdenes de compra y facturas
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {isAdmin && selectedOrders.size > 0 && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => { setDeleteMode("orders"); setShowDeleteDialog(true); }}
                >
                  <Trash2 className="h-4 w-4 mr-1" />
                  Eliminar ({selectedOrders.size})
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setShowRequestCreator(true)}>
                <Plus className="h-4 w-4 mr-1" />
                Solicitud OC
              </Button>
              {/* Crear OC sin solicitud se salta la autorización: solo admin. */}
              {isAdmin && (
                <>
                  <Button size="sm" onClick={() => setShowOrderCreator(true)}>
                    <Plus className="h-4 w-4 mr-1" />
                    Nueva OC
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => navigate("/purchase-orders/bulk-import")}>
                    <FileSpreadsheet className="h-4 w-4 mr-1" />
                    Carga Masiva de OOCC
                  </Button>
                </>
              )}
              {canManagePurchaseOrders && (
                <Button variant="outline" size="sm" onClick={() => setShowBulkAttachDialog(true)}>
                  <Paperclip className="h-4 w-4 mr-1" />
                  Adjuntar PDFs
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={expandAll}>
                <ChevronsUpDown className="h-4 w-4 mr-1" />
                Expandir
              </Button>
              <Button variant="outline" size="sm" onClick={collapseAll}>
                Colapsar
              </Button>
              <Button variant="outline" size="sm" onClick={() => navigate("/suppliers")}>
                <Building2 className="h-4 w-4 mr-1" />
                Proveedores
              </Button>
              {isAdmin && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setTempOCFolder(fileDestSettings.oc_folder);
                    setTempInvoiceFolder(fileDestSettings.invoice_folder);
                    setTempPatentFolder(fileDestSettings.patent_folder);
                    setShowFileDestDialog(true);
                  }}
                >
                  <Settings className="h-4 w-4 mr-1 text-muted-foreground" />
                  Carpetas
                </Button>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-[2200px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Year Filter */}
        <div className="flex items-center gap-4">
          <span className="text-sm font-medium">Año:</span>
          <SearchableSelect
            value={yearFilter}
            onValueChange={setYearFilter}
            options={availableYears.map((year) => ({ value: year.toString(), label: year.toString() }))}
            placeholder="Año"
            triggerClassName="w-[120px]"
          />
        </div>

        {/* Summary Cards - Ordered: Total OC, Locales con OC, Monto Total ($/UF), Facturado, Sin Facturar */}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <ShoppingCart className="h-4 w-4" />
                Total OC
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{summaryData.countOC}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Layers className="h-4 w-4" />
                Locales con OC
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{summaryData.countLocales}</div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <DollarSign className="h-4 w-4" />
                Monto Total
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">${Math.round(summaryData.totalOCClp).toLocaleString("es-CL")}</div>
              <p className="text-xs text-muted-foreground">{formatUF(summaryData.totalOC)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <FileCheck className="h-4 w-4" />
                Total Facturado
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-green-600">${Math.round(summaryData.totalFacturadoClp).toLocaleString("es-CL")}</div>
              <p className="text-xs text-muted-foreground">{formatUF(summaryData.totalFacturado)} • {summaryData.countFacturas} facturas</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <AlertCircle className="h-4 w-4" />
                Sin Facturar
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-amber-600">${Math.round(summaryData.sinFacturarClp).toLocaleString("es-CL")}</div>
              <p className="text-xs text-muted-foreground">{formatUF(summaryData.sinFacturar)}</p>
            </CardContent>
          </Card>
        </div>

        {/* Interactive Charts - 2 Bar charts in first row, 4 pie charts in second row */}
        <div className="space-y-4">
          {/* Row 1: Bar Charts - CAPEX por Local y OPEX por Local */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Bar Chart - CAPEX Autorizado por Local */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">CAPEX Autorizado por Local</CardTitle>
              </CardHeader>
              <CardContent>
                {capexLocalChartData.length === 0 ? (
                  <p className="text-center text-muted-foreground py-8">Sin CAPEX autorizado para {yearFilter}</p>
                ) : (
                  <div className="h-[250px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={capexLocalChartData}
                        layout="vertical"
                        margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis 
                          type="number" 
                          tickFormatter={(value) => `$${Math.round(value * ufValue).toLocaleString("es-CL")}`}
                          tick={{ fontSize: 10 }}
                        />
                        <YAxis 
                          type="category" 
                          dataKey="name" 
                          width={90}
                          tick={{ fontSize: 9 }}
                          tickFormatter={(value) => value.length > 12 ? `${value.substring(0, 12)}...` : value}
                        />
                        <Tooltip
                          formatter={(value: number) => [
                            `${formatCLP(value * ufValue)} (${formatUF(value)})`,
                            "Autorizado"
                          ]}
                          contentStyle={{
                            backgroundColor: "hsl(var(--popover))",
                            border: "1px solid hsl(var(--border))",
                            borderRadius: "8px",
                          }}
                        />
                        <Bar dataKey="value">
                          {capexLocalChartData.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Bar Chart - OPEX por Local */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">OC OPEX por Local</CardTitle>
              </CardHeader>
              <CardContent>
                {opexLocalChartData.length === 0 ? (
                  <p className="text-center text-muted-foreground py-8">Sin datos OPEX para {yearFilter}</p>
                ) : (
                  <div className="h-[250px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={opexLocalChartData}
                        layout="vertical"
                        margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis 
                          type="number" 
                          tickFormatter={(value) => `${value.toFixed(0)} UF`}
                          tick={{ fontSize: 10 }}
                        />
                        <YAxis 
                          type="category" 
                          dataKey="name" 
                          width={90}
                          tick={{ fontSize: 9 }}
                          tickFormatter={(value) => value.length > 12 ? `${value.substring(0, 12)}...` : value}
                        />
                        <Tooltip
                          formatter={(value: number) => formatUF(value)}
                          contentStyle={{
                            backgroundColor: "hsl(var(--popover))",
                            border: "1px solid hsl(var(--border))",
                            borderRadius: "8px",
                          }}
                        />
                        <Bar dataKey="value">
                          {opexLocalChartData.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Row 2: Pie Charts - Categoría por Empresa */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Pie Chart - CAPEX por Categoría por Empresa */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">CAPEX por Categoría/Empresa</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {capexCategoryByCompanyData.length === 0 ? (
                  <p className="text-center text-muted-foreground py-4 text-sm">Sin datos CAPEX</p>
                ) : (
                  <div className="h-[150px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={capexCategoryByCompanyData}
                          cx="30%"
                          cy="50%"
                          innerRadius={25}
                          outerRadius={50}
                          paddingAngle={2}
                          dataKey="value"
                          nameKey="name"
                        >
                          {capexCategoryByCompanyData.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value: number, name, props) => [formatUF(value), `${props.payload.company}: ${name}`]}
                          contentStyle={{
                            backgroundColor: "hsl(var(--popover))",
                            border: "1px solid hsl(var(--border))",
                            borderRadius: "8px",
                            fontSize: "11px",
                          }}
                        />
                        <Legend
                          layout="vertical"
                          align="right"
                          verticalAlign="middle"
                          wrapperStyle={{ fontSize: "9px", right: 0 }}
                          formatter={(value, entry: any) => (
                            <span className="text-[9px]">{entry.payload?.company}: {value.length > 10 ? `${value.substring(0, 10)}...` : value}</span>
                          )}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Pie Chart - OPEX por Categoría por Empresa */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">OPEX por Categoría/Empresa</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {opexCategoryByCompanyData.length === 0 ? (
                  <p className="text-center text-muted-foreground py-4 text-sm">Sin datos OPEX</p>
                ) : (
                  <div className="h-[150px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={opexCategoryByCompanyData}
                          cx="30%"
                          cy="50%"
                          innerRadius={25}
                          outerRadius={50}
                          paddingAngle={2}
                          dataKey="value"
                          nameKey="name"
                        >
                          {opexCategoryByCompanyData.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value: number, name, props) => [formatUF(value), `${props.payload.company}: ${name}`]}
                          contentStyle={{
                            backgroundColor: "hsl(var(--popover))",
                            border: "1px solid hsl(var(--border))",
                            borderRadius: "8px",
                            fontSize: "11px",
                          }}
                        />
                        <Legend
                          layout="vertical"
                          align="right"
                          verticalAlign="middle"
                          wrapperStyle={{ fontSize: "9px", right: 0 }}
                          formatter={(value, entry: any) => (
                            <span className="text-[9px]">{entry.payload?.company}: {value.length > 10 ? `${value.substring(0, 10)}...` : value}</span>
                          )}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Row 3: Pie Charts - Por Empresa */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Pie Chart - CAPEX por Empresa */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">CAPEX por Empresa</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {capexByCompanyData.length === 0 ? (
                  <p className="text-center text-muted-foreground py-4 text-sm">Sin datos CAPEX</p>
                ) : (
                  <div className="h-[150px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={capexByCompanyData}
                          cx="30%"
                          cy="50%"
                          innerRadius={25}
                          outerRadius={50}
                          paddingAngle={2}
                          dataKey="value"
                          nameKey="name"
                        >
                          {capexByCompanyData.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value: number) => formatUF(value)}
                          contentStyle={{
                            backgroundColor: "hsl(var(--popover))",
                            border: "1px solid hsl(var(--border))",
                            borderRadius: "8px",
                            fontSize: "11px",
                          }}
                        />
                        <Legend
                          layout="vertical"
                          align="right"
                          verticalAlign="middle"
                          wrapperStyle={{ fontSize: "10px", right: 0 }}
                          formatter={(value) => (
                            <span className="text-[10px]">{value}</span>
                          )}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Pie Chart - OPEX por Empresa */}
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">OPEX por Empresa</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                {opexByCompanyData.length === 0 ? (
                  <p className="text-center text-muted-foreground py-4 text-sm">Sin datos OPEX</p>
                ) : (
                  <div className="h-[150px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={opexByCompanyData}
                          cx="30%"
                          cy="50%"
                          innerRadius={25}
                          outerRadius={50}
                          paddingAngle={2}
                          dataKey="value"
                          nameKey="name"
                        >
                          {opexByCompanyData.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value: number) => formatUF(value)}
                          contentStyle={{
                            backgroundColor: "hsl(var(--popover))",
                            border: "1px solid hsl(var(--border))",
                            borderRadius: "8px",
                            fontSize: "11px",
                          }}
                        />
                        <Legend
                          layout="vertical"
                          align="right"
                          verticalAlign="middle"
                          wrapperStyle={{ fontSize: "10px", right: 0 }}
                          formatter={(value) => (
                            <span className="text-[10px]">{value}</span>
                          )}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Tabs for OC and Requests */}
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="grid w-full grid-cols-4 mb-4">
            <TabsTrigger value="oc" className="gap-2">
              <ShoppingCart className="h-4 w-4" />
              Órdenes de Compra ({groupedOrdersByNumber.length})
            </TabsTrigger>
            <TabsTrigger value="requests" className="gap-2">
              <ClipboardList className="h-4 w-4" />
              Solicitudes de OC ({requestSummary.allCount})
            </TabsTrigger>
            <TabsTrigger value="requeridas" className="gap-2">
              <FileText className="h-4 w-4" />
              Requerimientos de OC ({ocRequiredGroups.length})
            </TabsTrigger>
            <TabsTrigger value="solicita" className="gap-2">
              <Hourglass className="h-4 w-4" />
              Solicita Autorización ({pendingAuthorizationCount.capex + pendingAuthorizationCount.opex})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="oc">
            {/* Filters -- antes vivía arriba de las pestañas y se mostraba
                siempre, duplicando el buscador con el de las otras pestañas
                (cada una tiene el suyo propio, dentro de su TabsContent). */}
            <Card className="mb-4">
              <CardContent className="pt-4">
                <div className="flex gap-3 items-end overflow-x-auto pb-1">
                  <div className="flex flex-col gap-1 flex-1 min-w-[200px] shrink-0">
                    <Label className="text-xs text-muted-foreground">Buscar</Label>
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="OC, título, local o proveedor..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="pl-9"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Local</Label>
                    <ContractSearchSelect
                      value={contractFilter}
                      onValueChange={setContractFilter}
                      contracts={contracts}
                      placeholder="Local"
                      showAllOption
                      allOptionLabel="Todos los locales"
                      allOptionValue="todos"
                      triggerClassName="w-[180px]"
                    />
                  </div>

                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Tipo</Label>
                    <SearchableSelect
                      value={classificationFilter}
                      onValueChange={setClassificationFilter}
                      options={[
                        { value: "todos", label: "Todos" },
                        { value: "CAPEX", label: "CAPEX" },
                        { value: "OPEX", label: "OPEX" },
                      ]}
                      placeholder="Tipo"
                      triggerClassName="w-[140px]"
                    />
                  </div>

                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Categoría</Label>
                    <SearchableSelect
                      value={categoryFilter}
                      onValueChange={setCategoryFilter}
                      options={[
                        { value: "todos", label: "Todas las categorías" },
                        ...opexCategories.map((c) => ({ value: c.id, label: c.name })),
                      ]}
                      placeholder="Categoría"
                      triggerClassName="w-[180px]"
                    />
                  </div>

                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Monto</Label>
                    <SearchableSelect
                      value={amountFilter}
                      onValueChange={setAmountFilter}
                      options={[
                        { value: "todos", label: "Todos los montos" },
                        { value: "0-100", label: "0 - 100 UF" },
                        { value: "100-500", label: "100 - 500 UF" },
                        { value: "500-1000", label: "500 - 1.000 UF" },
                        { value: "1000+", label: "+1.000 UF" },
                      ]}
                      placeholder="Monto"
                      triggerClassName="w-[150px]"
                    />
                  </div>

                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Origen</Label>
                    <SearchableSelect
                      value={originFilter}
                      onValueChange={setOriginFilter}
                      options={[
                        { value: "todos", label: "Todos los orígenes" },
                        { value: "importada", label: "Importada (I)" },
                        { value: "digitada", label: "Digitada (D)" },
                      ]}
                      placeholder="Origen"
                      triggerClassName="w-[140px]"
                    />
                  </div>

                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">PDF</Label>
                    <SearchableSelect
                      value={attachmentFilter}
                      onValueChange={setAttachmentFilter}
                      options={[
                        { value: "todos", label: "Todas (PDF)" },
                        { value: "con_pdf", label: "Con PDF" },
                        { value: "sin_pdf", label: "Sin PDF" },
                      ]}
                      placeholder="PDF"
                      triggerClassName="w-[130px]"
                    />
                  </div>

                  {hasActiveFilters && (
                    <Button variant="ghost" size="sm" onClick={clearFilters} className="shrink-0">
                      <X className="h-4 w-4 mr-1" />
                      Limpiar
                    </Button>
                  )}
                </div>

                {(chartContractFilter || chartCategoryFilter) && (
                  <div className="mt-3 flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">Filtro del gráfico:</span>
                    {chartContractFilter && (
                      <Badge variant="secondary">
                        Local: {contracts.find(c => c.id === chartContractFilter)?.name}
                        <button className="ml-1" onClick={() => setChartContractFilter(null)}>
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    )}
                    {chartCategoryFilter && (
                      <Badge variant="secondary">
                        Categoría: {opexCategories.find(c => c.id === chartCategoryFilter)?.name}
                        <button className="ml-1" onClick={() => setChartCategoryFilter(null)}>
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Orders List - Grouped by order_number */}
            {loadingOrders ? (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
              </div>
            ) : groupedOrdersByNumber.length === 0 ? (
              <Card>
                <CardContent className="py-12 text-center text-muted-foreground">
                  No se encontraron órdenes de compra para el año {yearFilter}
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {isAdmin && <TableHead className="w-[40px]"></TableHead>}
                        {([
                          { field: "local" as OCSortField, label: "Local", className: "" },
                          { field: "order_number" as OCSortField, label: "Nº OC", className: "" },
                          { field: "description" as OCSortField, label: "Titulo", className: "" },
                          { field: "supplier" as OCSortField, label: "Proveedor", className: "" },
                          { field: "type" as OCSortField, label: "Tipo", className: "" },
                          { field: "category" as OCSortField, label: "Categoría", className: "" },
                          { field: "amount" as OCSortField, label: "Monto Total", className: "text-right" },
                          { field: "invoices" as OCSortField, label: "Facturas", className: "text-center" },
                          { field: "status" as OCSortField, label: "Estado", className: "" },
                          { field: "date" as OCSortField, label: "Fecha", className: "" },
                        ]).map(col => (
                          <TableHead key={col.field} className={col.className}>
                            <button
                              className="flex items-center gap-1 hover:text-foreground transition-colors w-full"
                              onClick={() => handleSort(col.field)}
                            >
                              {col.label}
                              {sortField === col.field ? (
                                sortDirection === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />
                              ) : (
                                <ArrowUpDown className="h-3 w-3 opacity-30" />
                              )}
                            </button>
                          </TableHead>
                        ))}
                        <TableHead className="w-[50px] text-center">Origen</TableHead>
                        <TableHead>Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {groupedOrdersByNumber.map((groupedOrder) => {
                        const isInvoicesExpanded = expandedInvoiceSections.has(groupedOrder.order_number);
                        const isContractsExpanded = expandedContractSections.has(groupedOrder.order_number);
                        const hasInvoices = groupedOrder.total_invoices_count > 0;
                        const allOrderIds = groupedOrder.orders.map(o => o.id);
                        const allSelected = allOrderIds.every(id => selectedOrders.has(id));
                        const statusInfo = getOCStatusInfo(groupedOrder);

                        return (
                          <>
                            <TableRow key={groupedOrder.order_number} className="hover:bg-muted/30">
                              {isAdmin && (
                                <TableCell>
                                  <Checkbox
                                    checked={allSelected}
                                    onCheckedChange={(checked) => {
                                      if (checked) {
                                        setSelectedOrders(prev => {
                                          const next = new Set(prev);
                                          allOrderIds.forEach(id => next.add(id));
                                          return next;
                                        });
                                      } else {
                                        setSelectedOrders(prev => {
                                          const next = new Set(prev);
                                          allOrderIds.forEach(id => next.delete(id));
                                          return next;
                                        });
                                      }
                                    }}
                                  />
                                </TableCell>
                              )}
                              {/* Local column - first */}
                              <TableCell
                                className="min-w-[200px] cursor-pointer hover:bg-muted/50 transition-colors"
                                onClick={() => {
                                  setExpandedInvoiceSections(prev => {
                                    const next = new Set(prev);
                                    if (next.has(groupedOrder.order_number)) {
                                      next.delete(groupedOrder.order_number);
                                    } else {
                                      next.add(groupedOrder.order_number);
                                    }
                                    return next;
                                  });
                                }}
                                title="Ver facturas"
                              >
                                <div className="flex items-center gap-1.5 truncate">
                                  <CompanyLogo
                                    companyNames={
                                      groupedOrder.contracts.length === 1
                                        ? [contractCompanyMap.get(groupedOrder.contracts[0].contract_id) || ""].filter(Boolean)
                                        : groupedOrder.contracts.map(c => contractCompanyMap.get(c.contract_id) || "").filter(Boolean)
                                    }
                                    size="sm"
                                  />
                                  <span className="truncate text-sm">
                                    {groupedOrder.contracts.length === 1
                                      ? groupedOrder.contracts[0].contract_name
                                      : groupedOrder.contracts.length > 1
                                      ? `${groupedOrder.contracts.length} Locales`
                                      : "-"}
                                  </span>
                                  {isInvoicesExpanded ? <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" /> : <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />}
                                </div>
                              </TableCell>
                              {/* Nº OC column */}
                              <TableCell
                                className="font-medium cursor-pointer hover:bg-muted/50 transition-colors"
                                onClick={() => handleOpenOCViewer(groupedOrder)}
                                title={groupedOrder.has_attachment ? "Ver PDF de OC" : "Sin PDF adjunto"}
                              >
                                <div className="flex items-center gap-2">
                                  {groupedOrder.has_attachment ? (
                                    <FileText className="h-4 w-4 text-muted-foreground" />
                                  ) : (
                                    <FileX className="h-4 w-4 text-destructive" />
                                  )}
                                  {groupedOrder.order_number}
                                  {groupedOrder.distinct_contract_count > 1 && (
                                    <Badge variant="outline" className="text-[10px] gap-1">
                                      <Layers className="h-3 w-3" />
                                      {groupedOrder.distinct_contract_count} Locales
                                    </Badge>
                                  )}
                                  {groupedOrder.duplicate_rows > 0 && (
                                    <Badge
                                      variant="destructive"
                                      className="text-[10px]"
                                      title="Esta OC está cargada más de una vez en el mismo local, por eso su monto se ve multiplicado. Elimina la fila repetida."
                                    >
                                      Duplicada ×{groupedOrder.duplicate_rows + 1}
                                    </Badge>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="max-w-[150px] truncate">
                                {groupedOrder.description || "-"}
                              </TableCell>
                              <TableCell className="max-w-[120px] truncate">
                                {groupedOrder.supplier_name || "-"}
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-col">
                                  {canManagePurchaseOrders && groupedOrder.is_imported ? (
                                    <Select
                                      value={groupedOrder.budget_classification === "CAPEX" ? "CAPEX" : "OPEX"}
                                      disabled={changingTypeOrderNumber === groupedOrder.order_number}
                                      onValueChange={(v) => handleChangeOCType(groupedOrder, v as "CAPEX" | "OPEX")}
                                    >
                                      <SelectTrigger
                                        className="h-6 w-[90px] px-2 border-none shadow-none focus:ring-0 [&>svg]:opacity-50"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <Badge
                                          variant={groupedOrder.budget_classification === "CAPEX" ? "default" : "secondary"}
                                          className="pointer-events-none"
                                        >
                                          {groupedOrder.budget_classification === "CAPEX" ? "CAPEX" : "OPEX"}
                                        </Badge>
                                      </SelectTrigger>
                                      <SelectContent onClick={(e) => e.stopPropagation()}>
                                        <SelectItem value="OPEX">OPEX</SelectItem>
                                        <SelectItem value="CAPEX">CAPEX</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  ) : (
                                    <Badge
                                      variant={groupedOrder.budget_classification === "CAPEX" ? "default" : "secondary"}
                                    >
                                      {groupedOrder.budget_classification === "CAPEX" ? "CAPEX" : "OPEX"}
                                    </Badge>
                                  )}
                                  {groupedOrder.budget_classification === "CAPEX" && !groupedOrder.budget_line_name && (
                                    <span className="text-[10px] text-destructive font-medium">sin línea</span>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                {groupedOrder.opex_category_name || groupedOrder.budget_line_name || "-"}
                              </TableCell>
                              <TableCell
                                className="text-right font-medium cursor-pointer hover:bg-muted/50 transition-colors"
                                onClick={() => {
                                  setExpandedInvoiceSections(prev => {
                                    const next = new Set(prev);
                                    if (next.has(groupedOrder.order_number)) next.delete(groupedOrder.order_number);
                                    else next.add(groupedOrder.order_number);
                                    return next;
                                  });
                                }}
                                title="Ver facturas"
                              >
                                <div className="flex flex-col items-end">
                                  <span>{formatCLP(groupedOrder.total_amount_clp || Math.round(groupedOrder.total_amount_uf * ufValue))}</span>
                                  <span className="text-[10px] text-muted-foreground">{formatUF(groupedOrder.total_amount_uf)}</span>
                                </div>
                              </TableCell>
                              <TableCell
                                className="text-center cursor-pointer hover:bg-muted/50 transition-colors"
                                onClick={() => {
                                  setExpandedInvoiceSections(prev => {
                                    const next = new Set(prev);
                                    if (next.has(groupedOrder.order_number)) next.delete(groupedOrder.order_number);
                                    else next.add(groupedOrder.order_number);
                                    return next;
                                  });
                                }}
                                title="Ver facturas"
                              >
                                <div className="flex items-center justify-center gap-1">
                                  <Receipt className="h-3 w-3 text-muted-foreground" />
                                  <span>{groupedOrder.total_invoices_count}</span>
                                </div>
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant={
                                    statusInfo.status === "cerrada"
                                      ? "default"
                                      : statusInfo.status === "sobrepasada"
                                      ? "destructive"
                                      : "outline"
                                  }
                                  className="gap-1"
                                >
                                  {statusInfo.status === "abierta" && `${statusInfo.percentage.toFixed(0)}%`}
                                  {statusInfo.status === "cerrada" && "Cerrada"}
                                  {statusInfo.status === "sobrepasada" && (
                                    <>
                                      <AlertTriangle className="h-3 w-3" />
                                      {statusInfo.percentage.toFixed(0)}%
                                    </>
                                  )}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-muted-foreground text-sm">
                                {groupedOrder.order_date ? format(parseISO(groupedOrder.order_date), "dd/MM/yy", { locale: es }) : "-"}
                              </TableCell>
                              <TableCell className="text-center">
                                {groupedOrder.is_imported ? (
                                  <Badge className="bg-blue-100 text-blue-800 border-blue-200 text-[10px] px-1.5 font-mono" title="Importada desde Excel">I</Badge>
                                ) : (
                                  <Badge className="bg-green-100 text-green-800 border-green-200 text-[10px] px-1.5 font-mono" title="Digitada manualmente">D</Badge>
                                )}
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleOpenEditOCDialog(groupedOrder)}
                                    className="h-7 w-7 p-0"
                                    title="Editar OC"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleOpenInvoiceDialogForGroup(groupedOrder)}
                                    className="h-7 w-7 p-0"
                                    title="Agregar Factura"
                                  >
                                    <Receipt className="h-3.5 w-3.5" />
                                  </Button>
                                  {hasInvoices && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => handleOpenCreditNoteDialog(null, groupedOrder)}
                                      className="h-7 w-7 p-0"
                                      title="Agregar Nota de Crédito"
                                    >
                                      <CreditCard className="h-3.5 w-3.5" />
                                    </Button>
                                  )}
                                  {/* Expandable toggles */}
                                  <Button
                                    variant={isInvoicesExpanded ? "secondary" : "ghost"}
                                    size="sm"
                                    onClick={() => {
                                      setExpandedInvoiceSections(prev => {
                                        const next = new Set(prev);
                                        if (next.has(groupedOrder.order_number)) {
                                          next.delete(groupedOrder.order_number);
                                        } else {
                                          next.add(groupedOrder.order_number);
                                        }
                                        return next;
                                      });
                                    }}
                                    className="h-7 px-2 gap-1 text-xs"
                                    title="Ver facturas"
                                  >
                                    <FileCheck className="h-3 w-3" />
                                    {isInvoicesExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                                  </Button>
                                  {groupedOrder.is_multi_contract && (
                                    <Button
                                      variant={isContractsExpanded ? "secondary" : "ghost"}
                                      size="sm"
                                      onClick={() => {
                                        setExpandedContractSections(prev => {
                                          const next = new Set(prev);
                                          if (next.has(groupedOrder.order_number)) {
                                            next.delete(groupedOrder.order_number);
                                          } else {
                                            next.add(groupedOrder.order_number);
                                          }
                                          return next;
                                        });
                                      }}
                                      className="h-7 px-2 gap-1 text-xs"
                                      title="Ver desglose por contrato"
                                    >
                                      <Layers className="h-3 w-3" />
                                      {isContractsExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                                    </Button>
                                  )}
                                  {!groupedOrder.is_multi_contract && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => navigate(`/contracts/${groupedOrder.orders[0].contract_id}?section=ordenes-compra&returnTo=purchase-orders`)}
                                      className="h-7 w-7 p-0"
                                      title="Ver contrato"
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>

                            {/* Invoices expanded section */}
                            {isInvoicesExpanded && (() => {
                              const allInvoices = groupedOrder.orders.flatMap((order) => 
                                order.invoices.map(inv => ({ ...inv, contract_name: order.contract_name, order_id: order.id, order_amount_uf: order.amount_uf }))
                              );
                              const allCreditNotes = groupedOrder.orders.flatMap(o => creditNotes.get(o.id) || []);

                              // For multi-contract orders, group invoices by invoice_number
                              const consolidatedInvoices = groupedOrder.is_multi_contract
                                ? (() => {
                                    const invoiceMap = new Map<string, {
                                      invoice_number: string;
                                      invoice_date: string;
                                      total_amount_uf: number;
                                      total_amount_clp: number;
                                      reception_status: string;
                                      attachment_url: string | null;
                                      contracts: Array<{
                                        id: string;
                                        contract_name: string;
                                        amount_uf: number;
                                        amount_clp: number;
                                        order_id: string;
                                      }>;
                                      // Keep first invoice for operations
                                      firstInvoice: typeof allInvoices[0];
                                      allInvoiceIds: string[];
                                    }>();
                                    
                                    allInvoices.forEach(inv => {
                                      const invAmountClp =
                                        inv.amount_clp ??
                                        inv.amount_uf * (inv.uf_value_at_entry ?? ufValue);

                                      const existing = invoiceMap.get(inv.invoice_number);
                                      if (existing) {
                                        existing.total_amount_uf += inv.amount_uf;
                                        existing.total_amount_clp += invAmountClp;
                                        existing.contracts.push({
                                          id: inv.id,
                                          contract_name: inv.contract_name,
                                          amount_uf: inv.amount_uf,
                                          amount_clp: invAmountClp,
                                          order_id: inv.order_id,
                                        });
                                        existing.allInvoiceIds.push(inv.id);
                                        existing.attachment_url = existing.attachment_url || inv.attachment_url || null;
                                      } else {
                                        invoiceMap.set(inv.invoice_number, {
                                          invoice_number: inv.invoice_number,
                                          invoice_date: inv.invoice_date,
                                          total_amount_uf: inv.amount_uf,
                                          total_amount_clp: invAmountClp,
                                          reception_status: inv.reception_status,
                                          attachment_url: inv.attachment_url || null,
                                          contracts: [{
                                            id: inv.id,
                                            contract_name: inv.contract_name,
                                            amount_uf: inv.amount_uf,
                                            amount_clp: invAmountClp,
                                            order_id: inv.order_id,
                                          }],
                                          firstInvoice: inv,
                                          allInvoiceIds: [inv.id],
                                        });
                                      }
                                    });
                                    
                                    return Array.from(invoiceMap.values());
                                  })()
                                : null;

                              // Helper function for toggling invoice expansion using component-level state
                              const toggleInvoiceBreakdownExpand = (orderNumber: string, invoiceNumber: string) => {
                                const key = `${orderNumber}::${invoiceNumber}`;
                                setExpandedInvoiceBreakdown(prev => {
                                  const next = new Set(prev);
                                  if (next.has(key)) next.delete(key);
                                  else next.add(key);
                                  return next;
                                });
                              };

                              // Count unique invoices for display
                              const uniqueInvoiceCount = consolidatedInvoices?.length || allInvoices.length;

                              return (
                                <TableRow className="bg-green-50/30 dark:bg-green-950/10">
                                  <TableCell colSpan={isAdmin ? 11 : 10} className="py-3 px-4">
                                    <div className="space-y-3">
                                      <div className="flex items-center justify-between">
                                        <p className="text-xs font-medium text-muted-foreground flex items-center gap-2">
                                          <Receipt className="h-4 w-4" />
                                          Facturas y Notas de Crédito ({uniqueInvoiceCount})
                                        </p>
                                        <div className="flex items-center gap-2">
                                          <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-7 text-xs gap-1"
                                            onClick={() => handleOpenInvoiceDialogForGroup(groupedOrder)}
                                          >
                                            <Receipt className="h-3.5 w-3.5" />
                                            + Agregar Factura
                                          </Button>
                                          <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-7 text-xs gap-1"
                                            onClick={() => handleOpenCreditNoteDialog(null, groupedOrder)}
                                          >
                                            <CreditCard className="h-3.5 w-3.5" />
                                            + Agregar Nota de Crédito
                                          </Button>
                                        </div>
                                      </div>
                                      <Table>
                                        <TableHeader>
                                          <TableRow>
                                            {groupedOrder.is_multi_contract && <TableHead className="text-xs w-8"></TableHead>}
                                            <TableHead className="text-xs">Nº Factura</TableHead>
                                            <TableHead className="text-xs">Fecha</TableHead>
                                            <TableHead className="text-xs text-right">Monto Total (UF)</TableHead>
                                            {groupedOrder.is_multi_contract && <TableHead className="text-xs text-center">Contratos</TableHead>}
                                            <TableHead className="text-xs">Notas Crédito</TableHead>
                                            <TableHead className="text-xs">Estado</TableHead>
                                            <TableHead className="text-xs">Acciones</TableHead>
                                          </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                          {groupedOrder.is_multi_contract && consolidatedInvoices ? (
                                            // Multi-contract: show consolidated invoices
                                            consolidatedInvoices.map((consolidated) => {
                                              const invoiceKey = `${groupedOrder.order_number}::${consolidated.invoice_number}`;
                                              const isExpanded = expandedInvoiceBreakdown.has(invoiceKey);
                                              // Get all credit notes for all invoices in this group
                                              const invoiceCreditNotes = allCreditNotes.filter(cn => 
                                                consolidated.allInvoiceIds.includes(cn.invoice_id)
                                              );
                                              // Consolidate credit notes by number
                                              const creditNoteMap = new Map<
                                                string,
                                                { number: string; total_uf: number; total_clp: number; ids: string[] }
                                              >();
                                              invoiceCreditNotes.forEach(cn => {
                                                const cnAmountClp =
                                                  cn.amount_clp ??
                                                  cn.amount_uf * (cn.uf_value_at_entry ?? ufValue);

                                                const existing = creditNoteMap.get(cn.credit_note_number);
                                                if (existing) {
                                                  existing.total_uf += cn.amount_uf;
                                                  existing.total_clp += cnAmountClp;
                                                  existing.ids.push(cn.id);
                                                } else {
                                                  creditNoteMap.set(cn.credit_note_number, {
                                                    number: cn.credit_note_number,
                                                    total_uf: cn.amount_uf,
                                                    total_clp: cnAmountClp,
                                                    ids: [cn.id],
                                                  });
                                                }
                                              });
                                              const consolidatedCreditNotes = Array.from(creditNoteMap.values());
                                              const creditNotesTotalCLP = consolidatedCreditNotes.reduce((sum, cn) => sum + cn.total_clp, 0);
                                              
                                              return (
                                                <React.Fragment key={consolidated.invoice_number}>
                                                  <TableRow className="hover:bg-muted/30">
                                                    <TableCell className="p-0 w-8">
                                                      <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="h-6 w-6"
                                                        onClick={() => toggleInvoiceBreakdownExpand(groupedOrder.order_number, consolidated.invoice_number)}
                                                      >
                                                        {isExpanded ? (
                                                          <ChevronDown className="h-3 w-3" />
                                                        ) : (
                                                          <ChevronRight className="h-3 w-3" />
                                                        )}
                                                      </Button>
                                                    </TableCell>
                                                    <TableCell className="text-sm py-1.5">
                                                      <div className="flex items-center gap-2">
                                                        {renderInvoiceNumber({
                                                          invoiceNumber: consolidated.invoice_number,
                                                          attachmentUrl: consolidated.attachment_url,
                                                          invoiceIds: consolidated.allInvoiceIds,
                                                          contractId: groupedOrder.orders.find(o => o.id === consolidated.contracts[0].order_id)?.contract_id
                                                            ?? groupedOrder.orders[0].contract_id,
                                                        })}
                                                      </div>
                                                    </TableCell>
                                                    <TableCell className="text-sm py-1.5">
                                                      {format(parseISO(consolidated.invoice_date), "dd MMM yyyy", { locale: es })}
                                                    </TableCell>
                                                    <TableCell className="text-sm py-1.5 text-right">
                                                      <div className="font-medium">{formatCLP(consolidated.total_amount_clp)}</div>
                                                      <div className="text-xs text-muted-foreground">{formatUF(consolidated.total_amount_uf)}</div>
                                                    </TableCell>
                                                    <TableCell className="text-sm py-1.5 text-center">
                                                      <Badge variant="outline" className="text-xs">
                                                        {consolidated.contracts.length} locales
                                                      </Badge>
                                                    </TableCell>
                                                    <TableCell className="py-1.5">
                                                      {consolidatedCreditNotes.length > 0 ? (
                                                        <div className="space-y-1">
                                                          {consolidatedCreditNotes.map((cn) => (
                                                            <div key={cn.number} className="flex items-center gap-1">
                                                              <Badge variant="outline" className="text-green-600 border-green-300 text-xs">
                                                                NC {cn.number}: -{formatCLP(cn.total_clp)}
                                                              </Badge>
                                                              <Button
                                                                size="sm"
                                                                variant="ghost"
                                                                className="h-5 w-5 p-0 text-destructive"
                                                                onClick={async () => {
                                                                  // Delete all related credit notes
                                                                  for (const id of cn.ids) {
                                                                    await handleDeleteCreditNote(id);
                                                                  }
                                                                }}
                                                              >
                                                                <Trash2 className="h-3 w-3" />
                                                              </Button>
                                                            </div>
                                                          ))}
                                                          <p className="text-xs text-muted-foreground">
                                                            Neto: {formatCLP(consolidated.total_amount_clp - creditNotesTotalCLP)}
                                                          </p>
                                                        </div>
                                                      ) : (
                                                        <span className="text-muted-foreground">-</span>
                                                      )}
                                                    </TableCell>
                                                    <TableCell className="py-1.5">
                                                      <Badge
                                                        variant={consolidated.reception_status === "recibido" ? "default" : "secondary"}
                                                        className="text-xs"
                                                      >
                                                        {consolidated.reception_status}
                                                      </Badge>
                                                    </TableCell>
                                                    <TableCell className="py-1.5">
                                                      <div className="flex items-center gap-1">
                                                        <Button
                                                          size="sm"
                                                          variant="ghost"
                                                          onClick={() => handleOpenCreditNoteDialog(consolidated.firstInvoice, groupedOrder)}
                                                          className="h-6 px-1.5"
                                                          title="Agregar Nota de Crédito"
                                                        >
                                                          <CreditCard className="h-3 w-3" />
                                                        </Button>
                                                        <Button
                                                          size="sm"
                                                          variant="ghost"
                                                          onClick={() => handleEditInvoice(consolidated.firstInvoice, groupedOrder)}
                                                          className="h-6 px-1.5"
                                                          title="Editar Factura"
                                                        >
                                                          <Pencil className="h-3 w-3" />
                                                        </Button>
                                                        <Button
                                                          size="sm"
                                                          variant="ghost"
                                                          onClick={async () => {
                                                            // Delete all related invoices
                                                            for (const id of consolidated.allInvoiceIds) {
                                                              await handleDeleteInvoice(id);
                                                            }
                                                          }}
                                                          className="h-6 px-1.5 text-destructive"
                                                          title="Eliminar Factura"
                                                        >
                                                          <Trash2 className="h-3 w-3" />
                                                        </Button>
                                                      </div>
                                                    </TableCell>
                                                  </TableRow>
                                                  {/* Contract breakdown when expanded */}
                                                  {isExpanded && (
                                                    <TableRow className="bg-muted/20">
                                                      <TableCell colSpan={8} className="py-2 px-6">
                                                        <div className="text-xs space-y-1">
                                                          <p className="font-medium text-muted-foreground mb-2">Desglose por Contrato:</p>
                                                          <div className="grid grid-cols-2 gap-2">
                                                            {consolidated.contracts.map((contract) => (
                                                              <div key={contract.id} className="flex justify-between items-center p-2 bg-background rounded border">
                                                                <span className="font-medium">{contract.contract_name}</span>
                                                                <span className="text-primary">{formatCLP(contract.amount_clp)}</span>
                                                              </div>
                                                            ))}
                                                          </div>
                                                        </div>
                                                      </TableCell>
                                                    </TableRow>
                                                  )}
                                                </React.Fragment>
                                              );
                                            })
                                          ) : (
                                            // Single-contract: show invoices normally
                                            allInvoices.map((invoice) => {
                                              const invoiceCreditNotes = allCreditNotes.filter(cn => cn.invoice_id === invoice.id);
                                              const creditNotesTotalCLP = invoiceCreditNotes.reduce((sum, cn) => {
                                                const cnAmountClp =
                                                  cn.amount_clp ??
                                                  cn.amount_uf * (cn.uf_value_at_entry ?? ufValue);
                                                return sum + cnAmountClp;
                                              }, 0);

                                              const invoiceAmountCLP =
                                                invoice.amount_clp ??
                                                invoice.amount_uf * (invoice.uf_value_at_entry ?? ufValue);
                                              
                                              return (
                                                <TableRow key={invoice.id}>
                                                  <TableCell className="text-sm py-1.5">
                                                    <div className="flex items-center gap-2">
                                                      {renderInvoiceNumber({
                                                        invoiceNumber: invoice.invoice_number,
                                                        attachmentUrl: invoice.attachment_url,
                                                        invoiceIds: [invoice.id],
                                                        contractId: groupedOrder.orders.find(o => o.id === invoice.order_id)?.contract_id
                                                          ?? groupedOrder.orders[0].contract_id,
                                                      })}
                                                    </div>
                                                  </TableCell>
                                                  <TableCell className="text-sm py-1.5">
                                                    {format(parseISO(invoice.invoice_date), "dd MMM yyyy", { locale: es })}
                                                  </TableCell>
                                                  <TableCell className="text-sm py-1.5 text-right">
                                                    <div className="font-medium">{formatCLP(invoiceAmountCLP)}</div>
                                                    <div className="text-xs text-muted-foreground">{formatUF(invoice.amount_uf)}</div>
                                                  </TableCell>
                                                  <TableCell className="py-1.5">
                                                    {invoiceCreditNotes.length > 0 ? (
                                                      <div className="space-y-1">
                                                        {invoiceCreditNotes.map((cn) => (
                                                          <div key={cn.id} className="flex items-center gap-1">
                                                            <Badge variant="outline" className="text-green-600 border-green-300 text-xs">
                                                              NC {cn.credit_note_number}: -{formatCLP(
                                                                cn.amount_clp ?? cn.amount_uf * (cn.uf_value_at_entry ?? ufValue)
                                                              )}
                                                            </Badge>
                                                            <Button
                                                              size="sm"
                                                              variant="ghost"
                                                              className="h-5 w-5 p-0 text-destructive"
                                                              onClick={() => handleDeleteCreditNote(cn.id)}
                                                            >
                                                              <Trash2 className="h-3 w-3" />
                                                            </Button>
                                                          </div>
                                                        ))}
                                                        <p className="text-xs text-muted-foreground">
                                                          Neto: {formatCLP(invoiceAmountCLP - creditNotesTotalCLP)}
                                                        </p>
                                                      </div>
                                                    ) : (
                                                      <span className="text-muted-foreground">-</span>
                                                    )}
                                                  </TableCell>
                                                  <TableCell className="py-1.5">
                                                    <Badge
                                                      variant={invoice.reception_status === "recibido" ? "default" : "secondary"}
                                                      className="text-xs"
                                                    >
                                                      {invoice.reception_status}
                                                    </Badge>
                                                  </TableCell>
                                                  <TableCell className="py-1.5">
                                                    <div className="flex items-center gap-1">
                                                      {/* Upload / View PDF */}
                                                      {invoice.attachment_url ? (
                                                        <Button
                                                          size="sm"
                                                          variant="ghost"
                                                          onClick={() => void openFile(invoice.attachment_url!)}
                                                          className="h-6 px-1.5"
                                                          title="Ver PDF de factura"
                                                        >
                                                          <FileText className="h-3 w-3 text-emerald-600" />
                                                        </Button>
                                                      ) : (
                                                        <Button
                                                          size="sm"
                                                          variant="ghost"
                                                          onClick={() =>
                                                            requestInvoicePdfUpload(
                                                              [invoice.id],
                                                              groupedOrder.orders.find(o => o.id === invoice.order_id)?.contract_id
                                                                ?? groupedOrder.orders[0].contract_id
                                                            )
                                                          }
                                                          className="h-6 px-1.5"
                                                          title="Subir PDF de factura"
                                                          disabled={uploadingInvoiceId === invoice.id}
                                                        >
                                                          {uploadingInvoiceId === invoice.id ? (
                                                            <div className="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                                                          ) : (
                                                            <Upload className="h-3 w-3 text-blue-500" />
                                                          )}
                                                        </Button>
                                                      )}
                                                      <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        onClick={() => handleOpenCreditNoteDialog(invoice, groupedOrder)}
                                                        className="h-6 px-1.5"
                                                        title="Agregar Nota de Crédito"
                                                      >
                                                        <CreditCard className="h-3 w-3" />
                                                      </Button>
                                                      <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        onClick={() => handleEditInvoice(invoice, groupedOrder)}
                                                        className="h-6 px-1.5"
                                                        title="Editar Factura"
                                                      >
                                                        <Pencil className="h-3 w-3" />
                                                      </Button>
                                                      <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        onClick={() => handleDeleteInvoice(invoice.id)}
                                                        className="h-6 px-1.5 text-destructive"
                                                        title="Eliminar Factura"
                                                      >
                                                        <Trash2 className="h-3 w-3" />
                                                      </Button>
                                                    </div>
                                                  </TableCell>
                                                </TableRow>
                                              );
                                            })
                                          )}
                                        </TableBody>
                                      </Table>
                                      {/* Summary */}
                                      <div className="flex items-center gap-4 text-sm pt-2 border-t">
                                        <span className="text-muted-foreground">
                                          Total OC: <span className="font-medium text-foreground">{formatCLP(groupedOrder.total_amount_clp)}</span>
                                        </span>
                                        <span className="text-muted-foreground">
                                          Facturado: <span className="font-medium text-green-600">{formatCLP(statusInfo.netInvoicedClp + statusInfo.totalCreditNotesClp)}</span>
                                        </span>
                                        {statusInfo.totalCreditNotes > 0 && (
                                          <span className="text-muted-foreground">
                                            NC: <span className="font-medium text-blue-600">-{formatCLP(statusInfo.totalCreditNotesClp)}</span>
                                          </span>
                                        )}
                                        <span className="text-muted-foreground">
                                          Pendiente: <span className={`font-medium ${statusInfo.pending < 0 ? 'text-red-600' : 'text-orange-600'}`}>
                                            {formatCLP(statusInfo.pendingClp)}
                                          </span>
                                        </span>
                                      </div>
                                    </div>
                                  </TableCell>
                                </TableRow>
                              );
                            })()}

                            {/* Contracts breakdown expanded section */}
                            {isContractsExpanded && groupedOrder.is_multi_contract && (
                              <TableRow className="bg-blue-50/30 dark:bg-blue-950/10">
                                <TableCell colSpan={isAdmin ? 11 : 10} className="py-3 px-4">
                                  <div className="space-y-3">
                                    <p className="text-xs font-medium text-muted-foreground flex items-center gap-2">
                                      <Layers className="h-4 w-4" />
                                      Desglose por Contrato ({groupedOrder.contracts.length} locales)
                                    </p>
                                    <Table>
                                      <TableHeader>
                                        <TableRow>
                                          <TableHead className="text-xs">Contrato</TableHead>
                                          <TableHead className="text-xs text-right">Monto OC</TableHead>
                                          <TableHead className="text-xs text-right">Facturado</TableHead>
                                          <TableHead className="text-xs text-right">% Facturado</TableHead>
                                          <TableHead className="text-xs text-right">Pendiente</TableHead>
                                          <TableHead className="text-xs">Acciones</TableHead>
                                        </TableRow>
                                      </TableHeader>
                                      <TableBody>
                                        {groupedOrder.orders.map((order) => {
                                          // For multi-contract orders, calculate proportional amounts based on group percentage
                                          // This ensures all lines show the same percentage as the group total
                                          const groupPercentage = statusInfo.percentage;
                                          const proportionalInvoiced = (order.amount_uf * groupPercentage) / 100;
                                          const proportionalPending = order.amount_uf - proportionalInvoiced;
                                          // Use stored CLP amount, not recalculated
                                          const orderAmountClp = order.amount_clp || Math.round(order.amount_uf * ufValue);
                                          // Calculate invoiced/pending CLP proportionally from stored CLP
                                          const invoicedClp = Math.round((orderAmountClp * groupPercentage) / 100);
                                          const pendingClp = orderAmountClp - invoicedClp;
                                          
                                          return (
                                            <TableRow key={order.id}>
                                              <TableCell className="text-sm py-1.5 font-medium">
                                                {order.contract_name}
                                              </TableCell>
                                              <TableCell className="text-sm py-1.5 text-right">
                                                <div className="flex flex-col items-end">
                                                  <span>{formatCLP(orderAmountClp)}</span>
                                                  <span className="text-[10px] text-muted-foreground">{formatUF(order.amount_uf)}</span>
                                                </div>
                                              </TableCell>
                                              <TableCell className="text-sm py-1.5 text-right text-green-600">
                                                <div className="flex flex-col items-end">
                                                  <span>{formatCLP(invoicedClp)}</span>
                                                  <span className="text-[10px] text-muted-foreground">{formatUF(proportionalInvoiced)}</span>
                                                </div>
                                              </TableCell>
                                              <TableCell className="text-sm py-1.5 text-right">
                                                <Badge 
                                                  variant={groupPercentage >= 100 ? "default" : "outline"}
                                                  className={groupPercentage > 100 ? "bg-red-500" : groupPercentage === 100 ? "bg-blue-500" : ""}
                                                >
                                                  {groupPercentage.toFixed(0)}%
                                                </Badge>
                                              </TableCell>
                                              <TableCell className={`text-sm py-1.5 text-right ${proportionalPending < 0 ? 'text-red-600' : 'text-orange-600'}`}>
                                                <div className="flex flex-col items-end">
                                                  <span>{formatCLP(pendingClp)}</span>
                                                  <span className="text-[10px] text-muted-foreground">{formatUF(proportionalPending)}</span>
                                                </div>
                                              </TableCell>
                                              <TableCell className="py-1.5">
                                                <Button
                                                  variant="ghost"
                                                  size="sm"
                                                  onClick={() => navigate(`/contracts/${order.contract_id}?section=ordenes-compra&returnTo=purchase-orders`)}
                                                  className="h-6 px-2 text-xs"
                                                >
                                                  <ExternalLink className="h-3 w-3 mr-1" />
                                                  Ver Local
                                                </Button>
                                              </TableCell>
                                            </TableRow>
                                          );
                                        })}
                                      </TableBody>
                                    </Table>
                                  </div>
                                </TableCell>
                              </TableRow>
                            )}
                          </>
                        );
                      })}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="requests">
            <BudgetKindTabs
              value={requestKind}
              counts={requestSummary.countByKind}
              onChange={(kind) => { setRequestKind(kind); setSelectedRequests(new Set()); }}
            />
            {/* OC Requests Summary */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
              <Card
                role="button"
                tabIndex={0}
                onClick={() => setRequestStatusFilter("todos")}
                onKeyDown={(e) => e.key === "Enter" && setRequestStatusFilter("todos")}
                className={cn(
                  "cursor-pointer transition-colors hover:border-primary/50",
                  requestStatusFilter === "todos" && "border-primary ring-1 ring-primary"
                )}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <ClipboardList className="h-4 w-4" />
                    Total Solicitudes
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{requestSummary.total}</div>
                  <p className="text-xs text-muted-foreground">{formatUF(requestSummary.totalAmount)}</p>
                </CardContent>
              </Card>
              <Card
                role="button"
                tabIndex={0}
                onClick={() => setRequestStatusFilter(requestStatusFilter === "pending" ? "todos" : "pending")}
                onKeyDown={(e) => e.key === "Enter" && setRequestStatusFilter(requestStatusFilter === "pending" ? "todos" : "pending")}
                className={cn(
                  "cursor-pointer transition-colors hover:border-primary/50",
                  requestStatusFilter === "pending" && "border-primary ring-1 ring-primary"
                )}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <AlertCircle className="h-4 w-4" />
                    Pendientes
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-amber-600">{requestSummary.pending}</div>
                  <p className="text-xs text-muted-foreground">{formatUF(requestSummary.pendingAmount)}</p>
                </CardContent>
              </Card>
              <Card
                role="button"
                tabIndex={0}
                onClick={() => setRequestStatusFilter(requestStatusFilter === "converted" ? "todos" : "converted")}
                onKeyDown={(e) => e.key === "Enter" && setRequestStatusFilter(requestStatusFilter === "converted" ? "todos" : "converted")}
                className={cn(
                  "cursor-pointer transition-colors hover:border-primary/50",
                  requestStatusFilter === "converted" && "border-primary ring-1 ring-primary"
                )}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" />
                    Convertidas
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-green-600">{requestSummary.converted}</div>
                  <p className="text-xs text-muted-foreground">{formatUF(requestSummary.convertedAmount)}</p>
                </CardContent>
              </Card>
              <Card className="flex items-center justify-center">
                <CardContent className="py-4 flex flex-col items-center gap-1">
                  <Button onClick={exportRequestsToExcel} variant="outline" className="gap-2" disabled={filteredRequests.length === 0}>
                    <Download className="h-4 w-4" />
                    Exportar Excel
                  </Button>
                  {selectedRequests.size > 0 && (
                    <p className="text-xs text-muted-foreground">{selectedRequests.size} seleccionada(s)</p>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Status Filter for Requests */}
            <Card className="mb-4">
              <CardContent className="pt-4">
                <div className="flex gap-3 items-end overflow-x-auto pb-1">
                  <div className="flex flex-col gap-1 flex-1 min-w-[200px] shrink-0">
                    <Label className="text-xs text-muted-foreground">Buscar</Label>
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="OC, título, local o proveedor..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="pl-9"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Proyecto</Label>
                    <ContractSearchSelect
                      value={contractFilter}
                      onValueChange={setContractFilter}
                      contracts={contracts}
                      placeholder="Proyecto"
                      showAllOption
                      allOptionLabel="Todos los proyectos"
                      allOptionValue="todos"
                      triggerClassName="w-[180px]"
                    />
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Estado</Label>
                    <SearchableSelect
                      value={requestStatusFilter}
                      onValueChange={setRequestStatusFilter}
                      options={[
                        { value: "todos", label: "Todos" },
                        { value: "pending", label: "Pendientes" },
                        { value: "converted", label: "Convertidas" },
                      ]}
                      placeholder="Estado"
                      triggerClassName="w-[140px]"
                    />
                  </div>
                  {isAdmin && selectedRequests.size > 0 && (
                    <Button
                      variant="destructive"
                      size="sm"
                      className="shrink-0"
                      onClick={() => { setDeleteMode("requests"); setShowDeleteDialog(true); }}
                    >
                      <Trash2 className="h-4 w-4 mr-1" />
                      Eliminar ({selectedRequests.size})
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Requests Table */}
            {loadingRequests ? (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
              </div>
            ) : filteredRequests.length === 0 ? (
              <Card>
                <CardContent className="py-12 text-center text-muted-foreground">
                  No se encontraron solicitudes de OC {requestKind.toUpperCase()} para el año {yearFilter}
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="pt-4">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        {isAdmin && <TableHead className="w-[40px]"></TableHead>}
                        <TableHead>Nº Solicitud</TableHead>
                        <TableHead>Fecha</TableHead>
                        <TableHead>{requestKind === "opex" ? "Local" : "Proyecto"}</TableHead>
                        <TableHead>Línea</TableHead>
                        <TableHead>Titulo</TableHead>
                        <TableHead>Proveedor</TableHead>
                        <TableHead className="text-right">Monto</TableHead>
                        <TableHead>Estado</TableHead>
                        <TableHead>Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredRequests.map((req) => {
                        // Detect multi-contract by allocations presence (more robust than flag alone)
                        const isMulti = req.allocations && req.allocations.length > 0;
                        const isMultiExpanded = expandedMultiRequests.has(req.id);

                        return (
                          <>
                            <TableRow 
                              key={req.id}
                              className={isMulti ? "cursor-pointer hover:bg-muted/30" : ""}
                              onClick={() => isMulti && toggleMultiRequest(req.id)}
                            >
                              {isAdmin && (
                                <TableCell onClick={(e) => e.stopPropagation()}>
                                  <Checkbox
                                    checked={selectedRequests.has(req.id)}
                                    onCheckedChange={() => toggleRequestSelection(req.id)}
                                  />
                                </TableCell>
                              )}
                              <TableCell className="font-medium font-mono text-xs">
                                <div className="flex items-center gap-2">
                                  <ClipboardList className="h-4 w-4 text-muted-foreground" />
                                  {req.request_number}
                                  {isMulti && (
                                    <Badge variant="outline" className="text-[10px] gap-1">
                                      <Layers className="h-3 w-3" />
                                      Centralizado
                                    </Badge>
                                  )}
                                  {isMulti && (
                                    isMultiExpanded ? 
                                      <ChevronDown className="h-3 w-3 text-muted-foreground" /> : 
                                      <ChevronRight className="h-3 w-3 text-muted-foreground" />
                                  )}
                                </div>
                              </TableCell>
                              <TableCell className="text-sm">
                                {format(parseISO(req.request_date), "dd MMM yyyy", { locale: es })}
                              </TableCell>
                              <TableCell className="max-w-[120px] truncate">
                                {requestKind === "opex"
                                  ? (isMulti
                                      ? req.allocations!.map((a) => a.contract_name).join(", ")
                                      : contracts.find((c) => c.id === req.contract_id)?.name || req.project_name)
                                  : req.project_name}
                              </TableCell>
                              <TableCell className="max-w-[120px] truncate">{req.line_name}</TableCell>
                              <TableCell className="max-w-[150px] truncate">{req.description || "-"}</TableCell>
                              <TableCell className="max-w-[100px] truncate">{req.supplier_name || "-"}</TableCell>
                              <TableCell className="text-right font-medium">
                                {formatCLP(req.amount_clp || Math.round(req.amount_uf * ufValue))}
                              </TableCell>
                              <TableCell>
                                <Badge variant={req.status === "pending" ? "secondary" : "default"}>
                                  {req.status === "pending" ? "Pendiente" : "Convertida"}
                                </Badge>
                                {req.status === "pending" && loadsByRequest[req.id] && (
                                  <p className="text-[10px] text-muted-foreground whitespace-nowrap mt-0.5">
                                    Parcial: {loadsByRequest[req.id].length} OC ·{" "}
                                    {formatCLP(loadsByRequest[req.id].reduce((sum, l) => sum + l.amount_clp, 0))}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                  {req.status === "pending" && (
                                    <>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => handleEditRequest(req.id)}
                                        className="h-7 px-2"
                                        title="Editar solicitud"
                                      >
                                        <Edit className="h-3 w-3" />
                                      </Button>
                                      <Button
                                        variant="default"
                                        size="sm"
                                        onClick={() => handleConvertRequest(req)}
                                        className="h-7 px-2 gap-1"
                                        title="Convertir a OC"
                                      >
                                        <ShoppingCart className="h-3 w-3" />
                                        Crear OC
                                      </Button>
                                    </>
                                  )}
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void handleDownloadFormat(req)}
                                    disabled={loadingFormatId === req.id}
                                    className="h-7 px-2"
                                    title="Descargar formato (PDF con código QR)"
                                  >
                                    {loadingFormatId === req.id
                                      ? <Loader2 className="h-3 w-3 animate-spin" />
                                      : <Download className="h-3 w-3" />}
                                  </Button>
                                  {isMulti ? (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() => toggleMultiRequest(req.id)}
                                      className="h-7 px-2 gap-1"
                                      title="Ver contratos asignados"
                                    >
                                      <Layers className="h-3 w-3" />
                                      {isMultiExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                                    </Button>
                                  ) : (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() => navigate(`/contracts/${req.contract_id}?section=ordenes-compra&returnTo=purchase-orders`)}
                                      className="h-7 px-2"
                                      title="Ver contrato"
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>

                            {/* Multi-contract allocations for requests */}
                            {isMulti && isMultiExpanded && (
                              <TableRow className="bg-blue-50/50 dark:bg-blue-950/20">
                                <TableCell colSpan={isAdmin ? 10 : 9} className="py-2 px-4">
                                  <div className="pl-8">
                                    <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-2">
                                      <Layers className="h-4 w-4" />
                                      Asignación por Contrato:
                                    </p>
                                    <Table>
                                      <TableHeader>
                                        <TableRow>
                                          <TableHead className="text-xs">Contrato</TableHead>
                                          <TableHead className="text-xs text-right">Monto (UF)</TableHead>
                                          <TableHead className="text-xs text-right">Monto (CLP)</TableHead>
                                          <TableHead className="text-xs">Acciones</TableHead>
                                        </TableRow>
                                      </TableHeader>
                                      <TableBody>
                                        {req.allocations?.map((alloc) => (
                                          <TableRow key={alloc.contract_id}>
                                            <TableCell className="text-sm py-1 font-medium">
                                              {alloc.contract_name}
                                            </TableCell>
                                            <TableCell className="text-sm py-1 text-right">
                                              {formatUF(alloc.amount_uf)}
                                            </TableCell>
                                            <TableCell className="text-sm py-1 text-right">
                                              ${Math.round(alloc.amount_clp).toLocaleString("es-CL")}
                                            </TableCell>
                                            <TableCell className="py-1">
                                              <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  navigate(`/contracts/${alloc.contract_id}?section=ordenes-compra&returnTo=purchase-orders`);
                                                }}
                                                className="h-6 px-2 text-xs"
                                              >
                                                <ExternalLink className="h-3 w-3 mr-1" />
                                                Ver Contrato
                                              </Button>
                                            </TableCell>
                                          </TableRow>
                                        ))}
                                      </TableBody>
                                    </Table>
                                  </div>
                                </TableCell>
                              </TableRow>
                            )}
                          </>
                        );
                      })}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="requeridas">
            {/* Requerimientos de OC Summary */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
              <Card
                role="button"
                tabIndex={0}
                onClick={() => setRequeridasStatusFilter("todos")}
                onKeyDown={(e) => e.key === "Enter" && setRequeridasStatusFilter("todos")}
                className={cn(
                  "cursor-pointer transition-colors hover:border-primary/50",
                  requeridasStatusFilter === "todos" && "border-primary ring-1 ring-primary"
                )}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <ClipboardList className="h-4 w-4" />
                    Total Requerimientos
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{requiredSummary.total}</div>
                  <p className="text-xs text-muted-foreground">{formatUF(requiredSummary.totalAmount)}</p>
                </CardContent>
              </Card>
              <Card
                role="button"
                tabIndex={0}
                onClick={() => setRequeridasStatusFilter(requeridasStatusFilter === "pending" ? "todos" : "pending")}
                onKeyDown={(e) => e.key === "Enter" && setRequeridasStatusFilter(requeridasStatusFilter === "pending" ? "todos" : "pending")}
                className={cn(
                  "cursor-pointer transition-colors hover:border-primary/50",
                  requeridasStatusFilter === "pending" && "border-primary ring-1 ring-primary"
                )}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <AlertCircle className="h-4 w-4" />
                    Pendientes
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-amber-600">{requiredSummary.pending}</div>
                  <p className="text-xs text-muted-foreground">{formatUF(requiredSummary.pendingAmount)}</p>
                </CardContent>
              </Card>
              <Card
                role="button"
                tabIndex={0}
                onClick={() => setRequeridasStatusFilter(requeridasStatusFilter === "converted" ? "todos" : "converted")}
                onKeyDown={(e) => e.key === "Enter" && setRequeridasStatusFilter(requeridasStatusFilter === "converted" ? "todos" : "converted")}
                className={cn(
                  "cursor-pointer transition-colors hover:border-primary/50",
                  requeridasStatusFilter === "converted" && "border-primary ring-1 ring-primary"
                )}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" />
                    Convertidas
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-green-600">{requiredSummary.converted}</div>
                  <p className="text-xs text-muted-foreground">{formatUF(requiredSummary.convertedAmount)}</p>
                </CardContent>
              </Card>
              <Card className="flex items-center justify-center">
                <CardContent className="py-4 flex flex-col items-center gap-1">
                  <Button onClick={exportRequiredToExcel} variant="outline" className="gap-2" disabled={filteredRequired.length === 0}>
                    <Download className="h-4 w-4" />
                    Exportar Excel
                  </Button>
                  {selectedRequired.size > 0 && (
                    <p className="text-xs text-muted-foreground">{selectedRequired.size} seleccionada(s)</p>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Filtros: Buscar, Contrato, Pendientes/Convertidas -- mismo patrón que Solicitudes de OC */}
            <Card className="mb-4">
              <CardContent className="pt-4">
                <div className="flex gap-3 items-end overflow-x-auto pb-1">
                  <div className="flex flex-col gap-1 flex-1 min-w-[200px] shrink-0">
                    <Label className="text-xs text-muted-foreground">Buscar</Label>
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="OC, título, local o proveedor..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="pl-9"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Proyecto</Label>
                    <ContractSearchSelect
                      value={requeridasContractFilter}
                      onValueChange={setRequeridasContractFilter}
                      contracts={contracts}
                      placeholder="Proyecto"
                      showAllOption
                      allOptionLabel="Todos los proyectos"
                      allOptionValue="todos"
                      triggerClassName="w-[180px]"
                    />
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Estado</Label>
                    <SearchableSelect
                      value={requeridasStatusFilter}
                      onValueChange={setRequeridasStatusFilter}
                      options={[
                        { value: "todos", label: "Todos" },
                        { value: "pending", label: "Pendientes" },
                        { value: "converted", label: "Convertidas" },
                      ]}
                      placeholder="Estado"
                      triggerClassName="w-[140px]"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            {loadingRequired ? (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
              </div>
            ) : filteredRequired.length === 0 ? (
              <Card>
                <CardContent className="py-12 text-center text-muted-foreground">
                  No se encontraron requerimientos de OC para el año {yearFilter}
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="pt-4">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[40px]"></TableHead>
                        <TableHead className="w-[30px]"></TableHead>
                        <TableHead>Requerimiento</TableHead>
                        <TableHead>Fecha</TableHead>
                        <TableHead>Proyecto</TableHead>
                        <TableHead>Línea</TableHead>
                        <TableHead>Proveedor</TableHead>
                        <TableHead className="text-right">Monto</TableHead>
                        <TableHead>Estado</TableHead>
                        <TableHead>Acciones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredRequired.map((group) => {
                        const isOpen = expandedRequired.has(group.quotationNumber);
                        return (
                          <React.Fragment key={group.quotationNumber}>
                            <TableRow
                              className="cursor-pointer hover:bg-muted/30"
                              onClick={() =>
                                setExpandedRequired((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(group.quotationNumber)) next.delete(group.quotationNumber);
                                  else next.add(group.quotationNumber);
                                  return next;
                                })
                              }
                            >
                              <TableCell onClick={(e) => e.stopPropagation()}>
                                <Checkbox
                                  checked={selectedRequired.has(group.quotationNumber)}
                                  onCheckedChange={() => toggleRequiredSelection(group.quotationNumber)}
                                />
                              </TableCell>
                              <TableCell>
                                {isOpen ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                              </TableCell>
                              <TableCell className="font-mono text-xs">{group.quotationNumber}</TableCell>
                              <TableCell className="text-sm">
                                {format(parseISO(group.quotationDate), "dd MMM yyyy", { locale: es })}
                              </TableCell>
                              <TableCell className="max-w-[160px] truncate">{group.projectName}</TableCell>
                              <TableCell className="max-w-[160px] truncate" title={group.lines.map((l) => l.lineName).join(", ")}>
                                {group.lines.length > 1
                                  ? `${group.lines[0].lineName} (+${group.lines.length - 1})`
                                  : group.lines[0]?.lineName ?? "-"}
                              </TableCell>
                              <TableCell className="max-w-[140px] truncate">{group.supplierName || "-"}</TableCell>
                              <TableCell className="text-right font-medium">{formatCLP(group.amountClp)}</TableCell>
                              <TableCell>
                                <Badge variant={group.converted ? "default" : "secondary"}>
                                  {group.converted ? "Convertida" : "Pendiente"}
                                </Badge>
                              </TableCell>
                              <TableCell onClick={(e) => e.stopPropagation()}>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-2 gap-1"
                                  onClick={() => navigate(`/contracts/${group.contractId}?section=ordenes-compra&returnTo=purchase-orders`)}
                                  title="Ir al proyecto"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  Ir al proyecto
                                </Button>
                                {canDeleteRequired && !group.converted && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-destructive hover:text-destructive"
                                    title="Eliminar requerimiento"
                                    onClick={() => setDeletingRequirement(group)}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </TableCell>
                            </TableRow>
                            {isOpen && (
                              <TableRow>
                                <TableCell colSpan={9} className="bg-muted/30">
                                  <OCRequiredGroupDetail
                                    group={group}
                                    canRequest={canRequestOC}
                                    requesting={requestingRequiredNumber === group.quotationNumber}
                                    onRequest={handleRequestOC}
                                    onOpenFile={(path) => void openFile(path)}
                                  />
                                </TableCell>
                              </TableRow>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="solicita">
            <BudgetKindTabs value={authorizationKind} counts={pendingAuthorizationCount} onChange={setAuthorizationKind} />
            {/* Solicita Autorización Summary */}
            {authorizationKind === "capex" && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <Hourglass className="h-4 w-4" />
                    Pendientes de Autorización
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-orange-600">{solicitaPending.length}</div>
                  <p className="text-xs text-muted-foreground">
                    {formatCLP(solicitaPending.reduce((sum, l) => sum + l.amount_uf * ufValue, 0))}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4" />
                    Aprobadas Sin Requerimiento OC
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-green-600">{solicitaApproved.length}</div>
                  <p className="text-xs text-muted-foreground">
                    {formatCLP(solicitaApproved.reduce((sum, l) => sum + l.amount_uf * ufValue, 0))}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4" />
                    Observadas
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-red-600">{solicitaObserved.length}</div>
                  <p className="text-xs text-muted-foreground">
                    {formatCLP(solicitaObserved.reduce((sum, l) => sum + l.amount_uf * ufValue, 0))}
                  </p>
                </CardContent>
              </Card>
            </div>
            )}

            {/* Filtros: Buscar (compartido), Año (propio de la pestaña), Proyecto */}
            <Card className="mb-4">
              <CardContent className="pt-4">
                <div className="flex gap-3 items-end overflow-x-auto pb-1">
                  <div className="flex flex-col gap-1 flex-1 min-w-[200px] shrink-0">
                    <Label className="text-xs text-muted-foreground">Buscar</Label>
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Línea o proyecto..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="pl-9"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Año presupuesto</Label>
                    <SearchableSelect
                      value={solicitaYearFilter}
                      onValueChange={setSolicitaYearFilter}
                      options={[
                        { value: "todos", label: "Todos" },
                        ...solicitaYears.map((year) => ({ value: year.toString(), label: year.toString() })),
                      ]}
                      placeholder="Año"
                      triggerClassName="w-[120px]"
                    />
                  </div>
                  <div className="flex flex-col gap-1 shrink-0">
                    <Label className="text-xs text-muted-foreground">Proyecto</Label>
                    <ContractSearchSelect
                      value={solicitaContractFilter}
                      onValueChange={setSolicitaContractFilter}
                      contracts={contracts}
                      placeholder="Proyecto"
                      showAllOption
                      allOptionLabel="Todos los proyectos"
                      allOptionValue="todos"
                      triggerClassName="w-[180px]"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            {authorizationKind === "opex" && (
              <div className="mb-4">
                {loadingRequests ? (
                  <div className="flex items-center justify-center py-12">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
                  </div>
                ) : (
                  <OpexAuthorizationRequests
                    requests={opexAuthorizationRequests}
                    contracts={contracts}
                    ufValue={ufValue}
                    formatCLP={formatCLP}
                    isAdmin={isAdmin}
                    canManage={isAdmin || canManagePurchaseOrders}
                    userId={user?.id}
                    canIssue={isAdmin || hasPermission("oc_request_issue", "edit")}
                    issuingId={loadingFormatId}
                    onIssue={(requestId) => {
                      const req = ocRequests.find((r) => r.id === requestId);
                      if (req) void handleDownloadFormat(req, true);
                    }}
                    onView={handleEditRequest}
                    onDelete={(requestId) => {
                      setSelectedRequests(new Set([requestId]));
                      setDeleteMode("requests");
                      setShowDeleteDialog(true);
                    }}
                    onChanged={() => void loadRequests()}
                  />
                )}
              </div>
            )}

            {/* En OPEX solo aparecen líneas si algún contrato marcó una "Solicita Autorizar". */}
            {authorizationKind === "opex" && filteredSolicitaLines.length === 0 ? null : loadingSolicita ? (
              <div className="flex items-center justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
              </div>
            ) : filteredSolicitaLines.length === 0 ? (
              <Card>
                <CardContent className="py-12 text-center text-muted-foreground">
                  No hay líneas pidiendo autorización (ni observadas){solicitaYearFilter !== "todos" ? ` para el año ${solicitaYearFilter}` : ""}
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {solicitaPending.length > 0 && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Pendientes ({solicitaPending.length})</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Proyecto</TableHead>
                            <TableHead>Línea</TableHead>
                            <TableHead>Tipo</TableHead>
                            <TableHead>Año</TableHead>
                            <TableHead className="text-right">Monto</TableHead>
                            <TableHead>Estado</TableHead>
                            <TableHead className="text-right">Acciones</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {solicitaPending.map((l) => {
                            const contractName = contracts.find((c) => c.id === l.contract_id)?.name || "Sin contrato";
                            return (
                              <TableRow key={l.id}>
                                <TableCell>
                                  <div className="flex items-center gap-2">
                                    <CompanyLogo companyNames={[contractCompanyMap.get(l.contract_id) || ""].filter(Boolean)} size="sm" />
                                    <span className="truncate max-w-[160px]">{contractName}</span>
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-[180px]">{renderSolicitaLineName(l)}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={l.budget_type === "capex" ? "bg-blue-50 text-blue-700 border-blue-300 text-[10px]" : "bg-orange-50 text-orange-700 border-orange-300 text-[10px]"}>
                                    {l.budget_type?.toUpperCase() || "N/A"}
                                  </Badge>
                                </TableCell>
                                <TableCell>{l.year}</TableCell>
                                <TableCell className="text-right font-medium">{formatCLP(l.amount_uf * ufValue)}</TableCell>
                                <TableCell>
                                  <Badge className="bg-orange-500 hover:bg-orange-600 text-white text-[10px]">Solicita Autorizar</Badge>
                                </TableCell>
                                <TableCell className="text-right">
                                  <div className="flex items-center justify-end gap-2">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="gap-1"
                                      title="Ir al contrato"
                                      onClick={() => goToLineContract(l)}
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      Ir al contrato
                                    </Button>
                                    {canAuthorizeLines && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="gap-1 text-red-600 border-red-300 hover:bg-red-50 hover:text-red-700"
                                        onClick={() => setRejectingLine(l)}
                                        disabled={approvingLineId === l.id}
                                      >
                                        <X className="h-3 w-3" />
                                        Rechazar
                                      </Button>
                                    )}
                                    {canAuthorizeLines && (
                                      <Button
                                        size="sm"
                                        className="gap-1"
                                        onClick={() => handleApproveSolicitaLine(l.id)}
                                        disabled={approvingLineId === l.id}
                                      >
                                        <Check className="h-3 w-3" />
                                        Autorizar
                                      </Button>
                                    )}
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                )}

                {solicitaObserved.length > 0 && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Observadas ({solicitaObserved.length})</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Proyecto</TableHead>
                            <TableHead>Línea</TableHead>
                            <TableHead>Tipo</TableHead>
                            <TableHead>Año</TableHead>
                            <TableHead className="text-right">Monto</TableHead>
                            <TableHead>Estado</TableHead>
                            <TableHead className="text-right">Acciones</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {solicitaObserved.map((l) => {
                            const contractName = contracts.find((c) => c.id === l.contract_id)?.name || "Sin contrato";
                            return (
                              <TableRow key={l.id}>
                                <TableCell>
                                  <div className="flex items-center gap-2">
                                    <CompanyLogo companyNames={[contractCompanyMap.get(l.contract_id) || ""].filter(Boolean)} size="sm" />
                                    <span className="truncate max-w-[160px]">{contractName}</span>
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-[180px]">{renderSolicitaLineName(l)}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={l.budget_type === "capex" ? "bg-blue-50 text-blue-700 border-blue-300 text-[10px]" : "bg-orange-50 text-orange-700 border-orange-300 text-[10px]"}>
                                    {l.budget_type?.toUpperCase() || "N/A"}
                                  </Badge>
                                </TableCell>
                                <TableCell>{l.year}</TableCell>
                                <TableCell className="text-right font-medium">{formatCLP(l.amount_uf * ufValue)}</TableCell>
                                <TableCell>
                                  <button type="button" title="Ver observación" onClick={() => setObservationLine(l)}>
                                    <Badge className="bg-red-500 hover:bg-red-600 text-white text-[10px] cursor-pointer">Observado</Badge>
                                  </button>
                                </TableCell>
                                <TableCell className="text-right">
                                  <div className="flex items-center justify-end gap-2">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="gap-1"
                                      title="Ir al contrato"
                                      onClick={() => goToLineContract(l)}
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      Ir al contrato
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="gap-1"
                                      onClick={() => setObservationLine(l)}
                                    >
                                      Ver observación
                                    </Button>
                                    {canAuthorizeLines && (
                                      <Button
                                        size="sm"
                                        className="gap-1"
                                        onClick={() => handleApproveSolicitaLine(l.id)}
                                        disabled={approvingLineId === l.id}
                                      >
                                        <Check className="h-3 w-3" />
                                        Autorizar
                                      </Button>
                                    )}
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                )}

                {solicitaApproved.length > 0 && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Aprobadas ({solicitaApproved.length})</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Proyecto</TableHead>
                            <TableHead>Línea</TableHead>
                            <TableHead>Tipo</TableHead>
                            <TableHead>Año</TableHead>
                            <TableHead className="text-right">Monto</TableHead>
                            <TableHead>Estado</TableHead>
                            <TableHead className="text-right">Acciones</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {solicitaApproved.map((l) => {
                            const contractName = contracts.find((c) => c.id === l.contract_id)?.name || "Sin contrato";
                            return (
                              <TableRow key={l.id} className="opacity-80">
                                <TableCell>
                                  <div className="flex items-center gap-2">
                                    <CompanyLogo companyNames={[contractCompanyMap.get(l.contract_id) || ""].filter(Boolean)} size="sm" />
                                    <span className="truncate max-w-[160px]">{contractName}</span>
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-[180px]">{renderSolicitaLineName(l)}</TableCell>
                                <TableCell>
                                  <Badge variant="outline" className={l.budget_type === "capex" ? "bg-blue-50 text-blue-700 border-blue-300 text-[10px]" : "bg-orange-50 text-orange-700 border-orange-300 text-[10px]"}>
                                    {l.budget_type?.toUpperCase() || "N/A"}
                                  </Badge>
                                </TableCell>
                                <TableCell>{l.year}</TableCell>
                                <TableCell className="text-right font-medium">{formatCLP(l.amount_uf * ufValue)}</TableCell>
                                <TableCell>
                                  <Badge className="bg-green-500 text-[10px]">Autorizado</Badge>
                                </TableCell>
                                <TableCell className="text-right">
                                  <div className="flex items-center justify-end gap-2">
                                    {l.budget_type === "capex" && canRequireOC && (
                                      <Button
                                        size="sm"
                                        className="gap-1"
                                        title="Avanzar esta línea a Requerimiento de OC"
                                        disabled={requiringLineId === l.id}
                                        onClick={() => void handleRequireOC(l)}
                                      >
                                        {requiringLineId === l.id ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <ClipboardList className="h-3 w-3" />
                                        )}
                                        Requerir OC
                                      </Button>
                                    )}
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="gap-1"
                                      title="Ir al contrato"
                                      onClick={() => goToLineContract(l)}
                                    >
                                      <ExternalLink className="h-3 w-3" />
                                      Ir al contrato
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </main>

      <RejectAuthorizationDialog
        open={!!rejectingLine}
        onOpenChange={(o) => { if (!o) setRejectingLine(null); }}
        lineName={rejectingLine?.name ?? ""}
        saving={rejectSaving}
        onConfirm={handleRejectSolicitaLine}
      />
      <LineObservationDialog
        open={!!observationLine}
        onOpenChange={(o) => { if (!o) setObservationLine(null); }}
        lineName={observationLine?.name ?? ""}
        note={observationLine?.rejection_note}
        rejectedAt={observationLine?.rejected_at}
      />

      {/* First Delete Confirmation Dialog */}
      {/* First confirmation — diferencia órdenes vs solicitudes */}
      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteMode === "requests"
                ? "¿Eliminar solicitudes de OC?"
                : "¿Eliminar órdenes de compra?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteMode === "requests" ? (
                <>
                  Estás a punto de eliminar{" "}
                  <strong>{selectedRequests.size} solicitud(es) de OC</strong>.
                  Esta acción no se puede deshacer.
                </>
              ) : (
                <>
                  Estás a punto de eliminar{" "}
                  <strong>{selectedOrders.size} orden(es) de compra</strong>.
                  Esta acción marcará las OC como eliminadas y no serán visibles en los listados.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setShowDeleteDialog(false);
                setShowConfirmDeleteDialog(true);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Continuar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Second Delete Confirmation Dialog */}
      <AlertDialog open={showConfirmDeleteDialog} onOpenChange={setShowConfirmDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive">⚠️ Confirmar eliminación</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="font-semibold">Esta es una confirmación final.</span>
              <br /><br />
              {deleteMode === "requests" ? (
                <>Se eliminarán permanentemente <strong>{selectedRequests.size} solicitud(es) de OC</strong>.</>
              ) : (
                <>Se eliminarán permanentemente <strong>{selectedOrders.size} orden(es) de compra</strong>.</>
              )}
              <br /><br />
              ¿Estás completamente seguro de que deseas continuar?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={deleteMode === "requests" ? handleDeleteSelectedRequests : handleDeleteSelected}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Eliminando..." : "Sí, eliminar definitivamente"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Centralized Order Creators */}
      <CentralizedOrderCreator
        open={showRequestCreator}
        onOpenChange={setShowRequestCreator}
        mode="request"
        year={parseInt(yearFilter)}
        ufValue={ufValue}
        onSuccess={loadData}
      />
      <CentralizedOrderCreator
        open={showOrderCreator}
        onOpenChange={setShowOrderCreator}
        mode="order"
        year={parseInt(yearFilter)}
        ufValue={ufValue}
        onSuccess={loadData}
      />

      {/* Edit OC Request Dialog */}
      <OCRequestViewDialog
        open={showEditRequestDialog}
        onOpenChange={setShowEditRequestDialog}
        requestId={editingRequestId}
        formatUF={formatUF}
        onRefresh={loadData}
        readOnly={false}
        ufValue={ufValue}
        isAdmin={isAdmin}
      />

      {/* Marcar OC Requerida desde "Aprobadas" > Requerir OC */}
      {requireOcTarget && (
        <CapexOCRequiredDialog
          open
          onOpenChange={(o) => { if (!o) setRequireOcTarget(null); }}
          contractId={requireOcTarget.line.contract_id}
          projectName={contracts.find((c) => c.id === requireOcTarget.line.contract_id)?.name ?? ""}
          originLine={{
            id: requireOcTarget.line.id,
            name: requireOcTarget.line.name,
            amount_uf: requireOcTarget.line.amount_uf,
            currency: requireOcTarget.line.currency === "CLP" ? "CLP" : "UF",
            status: requireOcTarget.line.status,
            supplier_id: requireOcTarget.line.supplier_id,
            supplier_name: requireOcTarget.line.supplier_name,
          }}
          ocRequeridaStatusId={requireOcTarget.ocRequeridaStatusId}
          ufValue={ufValue}
          formatCLP={formatCLP}
          convertUFToPesos={(uf) => Math.round(uf * ufValue)}
          initialFile={requireOcTarget.initialFile}
          onComplete={(result) => {
            // "Guardar" (definitivo): la línea sale de "Aprobadas" en el acto. "Guardar
            // temporalmente" NO cuenta como requerimiento: la línea se queda ahí. En ambos
            // casos se recarga todo para reflejar el estado real.
            const lineId = requireOcTarget.line.id;
            if (result?.mode === "final") {
              setSolicitaLines((prev) => prev.filter((x) => x.id !== lineId));
            }
            setRequireOcTarget(null);
            loadData();
          }}
        />
      )}

      {/* Nueva Solicitud de OC prellenada desde un Requerimiento de OC */}
      {requestFromRequired && (
        <OCRequestCreateDialog
          key={requestFromRequired.contractId}
          contractId={requestFromRequired.contractId}
          contractName={requestFromRequired.contractName}
          contractCebe={requestFromRequired.contractCebe}
          year={parseInt(yearFilter)}
          ufValue={ufValue}
          formatUF={formatUF}
          formatCLP={formatCLP}
          prefillDraft={requestFromRequired.draft}
          onPrefillConsumed={() => setRequestFromRequired((prev) => (prev ? { ...prev, draft: null } : prev))}
          onCreated={loadData}
        />
      )}

      <ShareOCRequestDialog
        open={!!requestFormat}
        onOpenChange={(o) => { if (!o) { setRequestFormat(null); void loadRequests(); } }}
        data={requestFormat?.data ?? null}
        requestId={requestFormat?.requestId}
        requireMigoChoice={requestFormat?.requireMigo ?? false}
        onIssue={requestFormat?.issue ? () => markOCRequestIssued(requestFormat.requestId) : undefined}
      />

      <AlertDialog
        open={!!deletingRequirement}
        onOpenChange={(o) => { if (!o && !savingRequirementDelete) setDeletingRequirement(null); }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar requerimiento?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará {deletingRequirement?.quotationNumber} ({deletingRequirement?.projectName}) con su plan de pagos,
              y sus líneas CAPEX quedarán disponibles: {deletingRequirement?.lines.map((l) => l.lineName).join(", ")}.
              Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={savingRequirementDelete}>Cancelar</AlertDialogCancel>
            <Button variant="destructive" disabled={savingRequirementDelete} onClick={() => void handleDeleteRequirement()}>
              {savingRequirementDelete && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Eliminar
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Convert OC Request Dialog */}
      <ConvertOCRequestDialog
        open={showConvertDialog}
        onOpenChange={setShowConvertDialog}
        request={convertingRequest}
        ufValue={ufValue}
        formatUF={formatUF}
        onSuccess={loadData}
      />

      {/* Invoice Creation Dialog */}
      <Dialog open={showInvoiceDialog} onOpenChange={setShowInvoiceDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Receipt className="h-5 w-5" />
              Agregar Factura
            </DialogTitle>
          </DialogHeader>
          
          {selectedOrderForInvoice && (
            <div className="space-y-4">
              {/* Order info */}
              <div className="bg-muted/50 rounded-lg p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">OC:</span>
                  <span className="text-sm font-medium">{selectedOrderForInvoice.order_number}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Contrato:</span>
                  <span className="text-sm font-medium">{selectedOrderForInvoice.contract_name}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Monto OC:</span>
                  <span className="text-sm font-bold">{formatUF(selectedOrderForInvoice.amount_uf)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Facturado:</span>
                  <span className="text-sm font-medium text-green-600">{formatUF(selectedOrderForInvoice.invoices_total || 0)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Pendiente:</span>
                  <span className="text-sm font-medium text-orange-600">
                    {formatUF((selectedOrderForInvoice.amount_uf || 0) - (selectedOrderForInvoice.invoices_total || 0))}
                  </span>
                </div>
              </div>

              {/* Invoice form */}
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="invoice_number">Número de Factura *</Label>
                  <Input
                    id="invoice_number"
                    placeholder="Ej: 12345"
                    value={newInvoiceData.invoice_number}
                    onChange={(e) => setNewInvoiceData({ ...newInvoiceData, invoice_number: e.target.value })}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="invoice_date">Fecha de Factura</Label>
                  <Input
                    id="invoice_date"
                    type="date"
                    value={newInvoiceData.invoice_date}
                    onChange={(e) => setNewInvoiceData({ ...newInvoiceData, invoice_date: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="invoice_amount">Monto *</Label>
                    <Input
                      id="invoice_amount"
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                      value={newInvoiceData.amount}
                      onChange={(e) => setNewInvoiceData({ ...newInvoiceData, amount: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="invoice_currency">Moneda</Label>
                    <Select
                      value={newInvoiceData.currency}
                      onValueChange={(v) => setNewInvoiceData({ ...newInvoiceData, currency: v as "UF" | "CLP" })}
                    >
                      <SelectTrigger id="invoice_currency">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="UF">UF</SelectItem>
                        <SelectItem value="CLP">CLP ($)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Preview converted amount */}
                {newInvoiceData.amount && (
                  <div className="text-xs text-muted-foreground text-right">
                    {newInvoiceData.currency === "UF" ? (
                      <span>≈ ${Math.round(parseFloat(newInvoiceData.amount) * ufValue).toLocaleString("es-CL")} CLP</span>
                    ) : (
                      <span>≈ {(parseFloat(newInvoiceData.amount) / ufValue).toFixed(2)} UF</span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setShowInvoiceDialog(false)} disabled={creatingInvoice}>
              Cancelar
            </Button>
            <Button onClick={handleSaveInvoice} disabled={creatingInvoice || !newInvoiceData.invoice_number || !newInvoiceData.amount}>
              {creatingInvoice ? "Guardando..." : invoiceMode === "edit" ? "Actualizar Factura" : "Agregar Factura"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Credit Note Dialog */}
      <Dialog open={showCreditNoteDialog} onOpenChange={setShowCreditNoteDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-5 w-5" />
              Agregar Nota de Crédito
            </DialogTitle>
          </DialogHeader>
          
          {selectedInvoiceForCreditNote && (
            <div className="space-y-4">
              {/* Invoice info */}
              <div className="bg-muted/50 rounded-lg p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Factura:</span>
                  <span className="text-sm font-medium">{selectedInvoiceForCreditNote.invoice_number}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Monto Factura:</span>
                  <span className="text-sm font-bold">{formatUF(selectedInvoiceForCreditNote.amount_uf)}</span>
                </div>
              </div>

              {/* Credit note form */}
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="cn_number">Número de Nota de Crédito *</Label>
                  <Input
                    id="cn_number"
                    placeholder="Ej: NC-12345"
                    value={newCreditNoteData.credit_note_number}
                    onChange={(e) => setNewCreditNoteData({ ...newCreditNoteData, credit_note_number: e.target.value })}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="cn_date">Fecha</Label>
                  <Input
                    id="cn_date"
                    type="date"
                    value={newCreditNoteData.credit_note_date}
                    onChange={(e) => setNewCreditNoteData({ ...newCreditNoteData, credit_note_date: e.target.value })}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="cn_amount">Monto *</Label>
                    <Input
                      id="cn_amount"
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                      value={newCreditNoteData.amount}
                      onChange={(e) => setNewCreditNoteData({ ...newCreditNoteData, amount: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cn_currency">Moneda</Label>
                    <Select
                      value={newCreditNoteData.currency}
                      onValueChange={(v) => setNewCreditNoteData({ ...newCreditNoteData, currency: v as "UF" | "CLP" })}
                    >
                      <SelectTrigger id="cn_currency">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="UF">UF</SelectItem>
                        <SelectItem value="CLP">CLP ($)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="cn_reason">Razón (opcional)</Label>
                  <Input
                    id="cn_reason"
                    placeholder="Motivo de la nota de crédito"
                    value={newCreditNoteData.reason}
                    onChange={(e) => setNewCreditNoteData({ ...newCreditNoteData, reason: e.target.value })}
                  />
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setShowCreditNoteDialog(false)} disabled={creatingCreditNote}>
              Cancelar
            </Button>
            <Button 
              onClick={handleCreateCreditNote} 
              disabled={creatingCreditNote || !newCreditNoteData.credit_note_number || !newCreditNoteData.amount}
            >
              {creatingCreditNote ? "Guardando..." : "Agregar Nota de Crédito"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <OCBulkAttachDialog
        open={showBulkAttachDialog}
        onOpenChange={setShowBulkAttachDialog}
        onComplete={loadData}
      />

      {/* Edit OC Dialog */}
      <Dialog open={showEditOCDialog} onOpenChange={(o) => { if (!o) closeEditOCDialog(); }}>
        <DialogContent className={cn(
          // NOTE: `h-[90vh]` (not only `max-h`) is required so the internal ScrollArea
          // gets a real height to scroll within.
          "overflow-hidden",
          "h-[90vh] max-h-[90vh] flex flex-col",
          editingOCContracts.length > 0 ? "sm:max-w-2xl" : "sm:max-w-md"
        )}>
          <DialogHeader className="flex-shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="h-5 w-5" />
              Editar Orden de Compra
              {editingOCIsMulti && (
                <Badge variant="outline" className="text-xs gap-1">
                  <Layers className="h-3 w-3" />
                  Centralizado
                </Badge>
              )}
            </DialogTitle>
          </DialogHeader>
          
          {/*
            NOTE: Radix ScrollArea can fail to scroll if the layout/height chain breaks.
            For this dialog we use a plain overflow container to guarantee scroll.
          */}
          <div className="flex-1 min-h-0 overflow-y-auto -mx-6 px-6">
            <div className="space-y-4 pb-4 pr-2">
            <div className="space-y-1.5">
              <Label htmlFor="oc_number">Número de OC</Label>
              <Input
                id="oc_number"
                value={editingOCData.order_number}
                onChange={(e) => setEditingOCData({ ...editingOCData, order_number: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="oc_description">Titulo</Label>
              <Input
                id="oc_description"
                value={editingOCData.description}
                onChange={(e) => setEditingOCData({ ...editingOCData, description: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="oc_supplier">Proveedor</Label>
              {/* Listado desplegable con búsqueda. Si la OC antigua tiene un
                  proveedor escrito a mano que no existe en el listado, se
                  muestra su nombre original como placeholder y se conserva
                  al guardar si no se elige otro. */}
              <SearchableSelect
                value={suppliers.find(s => s.name === editingOCData.supplier_name)?.id || ""}
                onValueChange={(v) => {
                  const supplier = suppliers.find(s => s.id === v);
                  setEditingOCData({ ...editingOCData, supplier_name: supplier?.name || "" });
                }}
                options={suppliers.map(s => ({ value: s.id, label: `${s.name}${s.is_generic ? " (Genérico)" : ""}`, searchValue: s.name }))}
                placeholder={editingOCData.supplier_name || "Seleccione un proveedor"}
                searchPlaceholder="Buscar proveedor..."
                emptyMessage="No hay proveedores."
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="oc_date">Fecha</Label>
              <Input
                id="oc_date"
                type="date"
                value={editingOCData.order_date}
                onChange={(e) => setEditingOCData({ ...editingOCData, order_date: e.target.value })}
              />
            </div>

            {/* Only show OPEX category selector for OPEX orders (not CAPEX) */}
            {(() => {
              const firstOrder = orders.find(o => o.order_number === editingOCOriginalOrderNumber);
              const isCAPEX = firstOrder?.budget_classification === "CAPEX";
              if (isCAPEX) return null;
              return (
                <div className="space-y-1.5">
                  <Label htmlFor="oc_category">Categoría OPEX</Label>
                  <SearchableSelect
                    value={editingOCData.opex_category_id || "none"}
                    onValueChange={(v) => setEditingOCData({ ...editingOCData, opex_category_id: v === "none" ? null : v })}
                    options={[
                      { value: "none", label: "Sin categoría" },
                      // Solo categorías vigentes en el año de la fecha de la OC (más la actual de esta OC).
                      ...categoriesForYear(opexCategories, yearFromDate(editingOCData.order_date), [editingOCData.opex_category_id]).map(
                        (cat) => ({ value: cat.id, label: cat.name }),
                      ),
                    ]}
                    placeholder="Seleccionar categoría"
                  />
                  {(() => {
                    const current = opexCategories.find((c) => c.id === editingOCData.opex_category_id);
                    return current && !isCategoryValidForYear(current, yearFromDate(editingOCData.order_date)) ? (
                      <p className="text-xs text-amber-600">
                        Esta categoría no está vigente para la fecha de la OC: elige una categoría vigente ese año.
                      </p>
                    ) : null;
                  })()}
                </div>
              );
            })()}

            {/* OC File upload */}
            <div className="space-y-1.5">
              <Label>Archivo OC (PDF)</Label>
              <input
                ref={editOCFileInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    // Validate file
                    if (!file.type.includes('pdf') && !file.name.toLowerCase().endsWith('.pdf')) {
                      toast.error("Solo se permiten archivos PDF");
                      return;
                    }
                    setEditingOCFile(file);
                  }
                }}
              />
              
              {/* Show existing file if present and no new file selected */}
              {editingOCData.attachment_url && !editingOCFile && (
                <div className="flex items-center gap-2 p-2 border rounded-lg bg-muted/30">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  <button
                    type="button"
                    onClick={() => void openFile(editingOCData.attachment_url)}
                    className="text-sm text-primary hover:underline flex-1 truncate text-left"
                  >
                    Ver archivo adjunto
                  </button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => editOCFileInputRef.current?.click()}
                  >
                    Reemplazar
                  </Button>
                </div>
              )}
              
              {/* Show new file selected */}
              {editingOCFile && (
                <div className="flex items-center gap-2 p-2 border rounded-lg bg-green-50 dark:bg-green-900/20">
                  <FileText className="h-4 w-4 text-green-600" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{editingOCFile.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {(editingOCFile.size / 1024).toFixed(1)} KB
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditingOCFile(null);
                      if (editOCFileInputRef.current) editOCFileInputRef.current.value = "";
                    }}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              )}
              
              {/* Upload button if no file */}
              {!editingOCData.attachment_url && !editingOCFile && (
                <div
                  className="border-2 border-dashed rounded-lg p-4 text-center cursor-pointer hover:border-primary/50 hover:bg-muted/30 transition-colors"
                  onClick={() => editOCFileInputRef.current?.click()}
                >
                  <Upload className="h-6 w-6 mx-auto text-muted-foreground mb-2" />
                  <p className="text-sm text-muted-foreground">
                    Click para subir archivo OC (PDF)
                  </p>
                </div>
              )}
            </div>

            {/* Contract allocations - editable */}
            <div className="space-y-3 pt-2 border-t">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-2">
                  <Layers className="h-4 w-4" />
                  Contratos asignados ({editingOCContracts.length})
                  {editingOCContracts.length === 1 && (
                    <span className="text-muted-foreground font-normal flex items-center gap-1.5">
                      —
                      <CompanyLogo
                        companyNames={[contractCompanyMap.get(editingOCContracts[0].contract_id) || ""].filter(Boolean)}
                        size="sm"
                      />
                      {editingOCContracts[0].contract_name}
                    </span>
                  )}
                  {editingOCContracts.length > 1 && (
                    <Badge variant="outline" className="text-xs">Multi-contrato</Badge>
                  )}
                </Label>
              </div>
              
              {/* Add contract selector */}
              <div className="flex gap-2">
                <ContractSearchSelect
                  value=""
                  onValueChange={(v) => handleAddContractToEditOC(v)}
                  contracts={contracts.filter(c => !editingOCContracts.some(ec => ec.contract_id === c.id))}
                  placeholder="Agregar contrato..."
                  triggerClassName="flex-1"
                />
              </div>

              {/* Contracts table */}
              {editingOCContracts.length > 0 && (() => {
                const editingOCFirstOrder = orders.find(o => o.order_number === editingOCOriginalOrderNumber);
                const editingOCIsCapex = editingOCFirstOrder?.budget_classification === "CAPEX";
                return (
                <div className="border rounded-lg overflow-hidden max-h-[250px] overflow-y-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/50">
                        <TableHead className="text-xs">Contrato</TableHead>
                        <TableHead className="text-xs w-[80px]">Moneda</TableHead>
                        <TableHead className="text-xs text-right w-[130px]">Monto</TableHead>
                        <TableHead className="text-xs text-right w-[100px]">Equiv. UF</TableHead>
                        {!editingOCIsCapex && <TableHead className="text-xs">Form de Mantención</TableHead>}
                        <TableHead className="text-xs w-[50px]"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {editingOCContracts.map((c) => (
                        <TableRow key={c.contract_id}>
                          <TableCell className="py-2 text-sm font-medium">{c.contract_name}</TableCell>
                          <TableCell className="py-1.5">
                            <Select
                              value={c.currency}
                              onValueChange={(v) => handleUpdateContractCurrencyInEditOC(c.contract_id, v as "UF" | "CLP")}
                            >
                              <SelectTrigger className="h-8 w-[70px]">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="UF">UF</SelectItem>
                                <SelectItem value="CLP">$</SelectItem>
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell className="py-1.5">
                            <Input
                              type="number"
                              step={c.currency === "UF" ? "0.01" : "1"}
                              min="0"
                              value={c.amount_input || ""}
                              onChange={(e) => handleUpdateContractAmountInEditOC(c.contract_id, parseFloat(e.target.value) || 0)}
                              className="h-8 text-right font-mono text-sm"
                            />
                          </TableCell>
                          <TableCell className="py-1.5 text-right text-sm font-mono text-muted-foreground">
                            {c.currency === "CLP" ? (
                              c.amount_uf.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                            ) : (
                              <span className="text-foreground">{c.amount_uf.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            )}
                          </TableCell>
                          {!editingOCIsCapex && (
                            <TableCell className="py-1.5 align-top">
                              {(() => {
                                const forms = editingOCContractForms[c.contract_id] || [];
                                if (forms.length === 0) {
                                  return <span className="text-xs text-muted-foreground">Sin Forms en proceso</span>;
                                }
                                return (
                                  <div className="space-y-0.5 max-h-[120px] overflow-y-auto">
                                    {[...forms].sort((a, b) => {
                                      const da = a.created_date ? new Date(a.created_date).getTime() : 0;
                                      const db = b.created_date ? new Date(b.created_date).getTime() : 0;
                                      return editingOCFormsSortAsc ? da - db : db - da;
                                    }).map(f => (
                                      <label key={f.id} className="flex items-center gap-1.5 text-xs cursor-pointer hover:bg-muted/50 rounded px-1 py-0.5">
                                        <Checkbox
                                          className="h-3.5 w-3.5"
                                          checked={c.maintenance_form_ids.includes(f.id)}
                                          onCheckedChange={(checked) => {
                                            const newIds = checked
                                              ? [...c.maintenance_form_ids, f.id]
                                              : c.maintenance_form_ids.filter(id => id !== f.id);
                                            handleUpdateContractFormsInEditOC(c.contract_id, newIds);
                                          }}
                                        />
                                        <span className="whitespace-nowrap">FORM {f.form_number}</span>
                                        <span className="text-muted-foreground">{f.created_date || ""}</span>
                                        <span className="text-muted-foreground truncate max-w-[140px]">{getFormDescription(f).slice(0, 40)}</span>
                                        <button
                                          type="button"
                                          className="ml-auto p-0.5 rounded hover:bg-muted"
                                          title="Ver detalle del Form"
                                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setEditingOCViewingForm(f); }}
                                        >
                                          <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                                        </button>
                                      </label>
                                    ))}
                                  </div>
                                );
                              })()}
                            </TableCell>
                          )}
                          <TableCell className="py-1.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRemoveContractFromEditOC(c.contract_id)}
                              className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                              disabled={editingOCContracts.length <= 1}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                );
              })()}

              {/* Total */}
              <div className="flex justify-between items-center text-sm pt-1">
                <span className="text-muted-foreground">Total:</span>
                <div className="text-right">
                  <div className="font-bold font-mono">
                    $ {editingOCContracts.reduce((sum, c) => sum + (c.amount_clp || Math.round((c.amount_uf || 0) * ufValue)), 0).toLocaleString("es-CL")}
                  </div>
                  <div className="text-xs text-muted-foreground font-mono">
                    {editingOCContracts.reduce((sum, c) => sum + (c.amount_uf || 0), 0).toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} UF
                  </div>
                </div>
              </div>

              {/* CAPEX budget lines per contract — permite corregir a mano OCs
                  antiguas sin líneas; el guardado no se bloquea si quedan vacías */}
              {editOCIsCapex && editingOCContracts.map(c => {
                const lines = editCapexLinesByContract[c.contract_id];
                const selected = editCapexSelections[c.contract_id] || [];
                const search = editCapexLineSearch[c.contract_id] || "";
                // Solo líneas AUTORIZADAS son seleccionables; las madre son agrupadores
                // y aparecen si tienen una hija autorizada. Las que la OC ya tiene
                // asignadas se mantienen visibles para poder quitarlas.
                const visibleLines = lines
                  ? filterCapexLines(selectableCapexLines(lines, selected), search)
                  : [];
                return (
                  <div key={c.contract_id} className="space-y-1.5 pt-2 border-t">
                    <Label className="text-sm">
                      Líneas de Presupuesto CAPEX ({editOCCapexYear})
                      {editingOCContracts.length > 1 && ` — ${c.contract_name}`}
                    </Label>
                    {lines === undefined ? (
                      <p className="text-xs text-muted-foreground p-2">Cargando líneas CAPEX...</p>
                    ) : lines.length === 0 ? (
                      <p className="text-xs text-amber-600 p-2">Este contrato no tiene líneas de presupuesto CAPEX para el año {editOCCapexYear}.</p>
                    ) : (
                      <>
                        <Input
                          value={search}
                          onChange={(e) => setEditCapexLineSearch(prev => ({ ...prev, [c.contract_id]: e.target.value }))}
                          placeholder="Buscar línea..."
                          className="h-8 text-sm"
                        />
                        <div className="border rounded-md p-2 max-h-56 overflow-y-auto space-y-1">
                          {visibleLines.length === 0 ? (
                            <p className="text-xs text-muted-foreground p-2">Sin resultados para "{search}".</p>
                          ) : visibleLines.map(line => {
                            if (line.hasChildren) {
                              return (
                                <div
                                  key={line.id}
                                  className="flex items-center gap-2 p-1.5 rounded select-none text-sm font-medium text-muted-foreground"
                                  style={{ paddingLeft: `${line.depth * 16 + 6}px` }}
                                >
                                  <span className="flex-1 truncate">{line.name}</span>
                                </div>
                              );
                            }
                            const isSelected = selected.includes(line.id);
                            const available = line.amount_uf - (editCapexLineUsage[line.id] || 0);
                            return (
                              <div
                                key={line.id}
                                role="checkbox"
                                aria-checked={isSelected}
                                tabIndex={0}
                                onClick={() => toggleEditCapexLine(c.contract_id, line)}
                                className={cn(
                                  "flex items-center gap-2 p-1.5 rounded cursor-pointer hover:bg-accent select-none text-sm",
                                  isSelected && "bg-accent"
                                )}
                                style={{ paddingLeft: `${line.depth * 16 + 6}px` }}
                              >
                                <input type="checkbox" checked={isSelected} readOnly tabIndex={-1} className="h-4 w-4 pointer-events-none" />
                                <span className="flex-1 truncate">{line.name}</span>
                                <span className="text-xs text-muted-foreground whitespace-nowrap">
                                  (Disp: {formatCLP(available * ufValue)})
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                    {selected.length > 0 && (
                      <p className="text-xs text-muted-foreground">{selected.length} línea(s) seleccionada(s)</p>
                    )}
                  </div>
                );
              })}
            </div>
            </div>
          </div>

          <DialogFooter className="flex-shrink-0 gap-2 sm:gap-0 pt-4 border-t">
            <Button variant="outline" onClick={closeEditOCDialog} disabled={updatingOC}>
              Cancelar
            </Button>
            <Button onClick={handleUpdateOC} disabled={updatingOC || !editingOCData.order_number}>
              {updatingOC ? "Guardando..." : "Actualizar OC"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Maintenance Form detail dialog (from the Editar OC "Contratos asignados" table) */}
      <Dialog open={!!editingOCViewingForm} onOpenChange={(v) => { if (!v) setEditingOCViewingForm(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Detalle FORM {editingOCViewingForm?.form_number}</DialogTitle>
          </DialogHeader>
          {editingOCViewingForm && (
            <div className="space-y-3 text-sm max-h-[60vh] overflow-y-auto">
              <div>
                <span className="font-medium">Fecha:</span> {editingOCViewingForm.created_date || "—"}
              </div>
              {editingOCViewingForm.general_description && (
                <div>
                  <span className="font-medium">Descripción General:</span>
                  <p className="mt-1 text-muted-foreground whitespace-pre-wrap">{editingOCViewingForm.general_description}</p>
                </div>
              )}
              {editingOCViewingForm.electrical_description && (
                <div>
                  <span className="font-medium">Eléctrico:</span>
                  <p className="mt-1 text-muted-foreground whitespace-pre-wrap">{editingOCViewingForm.electrical_description}</p>
                </div>
              )}
              {editingOCViewingForm.civil_description && (
                <div>
                  <span className="font-medium">Obra Civil:</span>
                  <p className="mt-1 text-muted-foreground whitespace-pre-wrap">{editingOCViewingForm.civil_description}</p>
                </div>
              )}
              {editingOCViewingForm.hvac_description && (
                <div>
                  <span className="font-medium">Climatización:</span>
                  <p className="mt-1 text-muted-foreground whitespace-pre-wrap">{editingOCViewingForm.hvac_description}</p>
                </div>
              )}
              {editingOCViewingForm.fixed_assets_description && (
                <div>
                  <span className="font-medium">Activos Fijos:</span>
                  <p className="mt-1 text-muted-foreground whitespace-pre-wrap">{editingOCViewingForm.fixed_assets_description}</p>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* File Destination Settings Dialog */}
      <Dialog open={showFileDestDialog} onOpenChange={setShowFileDestDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderOpen className="h-5 w-5 text-blue-500" />
              Carpetas de Destino
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Configure en qué carpeta del repositorio de cada contrato se almacenarán automáticamente los archivos. 
              Esto no impide que los archivos también se guarden en otra ubicación.
            </p>
            <div className="space-y-4">
              <FolderDestinationPicker
                icon={<ShoppingCart className="h-4 w-4 text-indigo-500" />}
                label="Archivos de OC"
                description="Carpeta donde se guardarán los PDFs de las Órdenes de Compra"
                value={tempOCFolder}
                onChange={setTempOCFolder}
              />
              <FolderDestinationPicker
                icon={<Receipt className="h-4 w-4 text-emerald-500" />}
                label="Archivos de Facturas y Notas de Crédito"
                description="Carpeta donde se guardarán los archivos de facturas y notas de crédito"
                value={tempInvoiceFolder}
                onChange={setTempInvoiceFolder}
              />
              <FolderDestinationPicker
                icon={<FileText className="h-4 w-4 text-orange-500" />}
                label="Archivos de Patentes"
                description="Carpetas donde se guardarán los documentos de patentes"
                value={tempPatentFolder}
                onChange={setTempPatentFolder}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowFileDestDialog(false)} disabled={savingFileDest}>
              Cancelar
            </Button>
            <Button
              disabled={savingFileDest || !tempOCFolder.trim() || !tempInvoiceFolder.trim()}

              onClick={async () => {
                setSavingFileDest(true);
                try {
                  await updateFileDestSetting("oc_folder", tempOCFolder.trim());
                  await updateFileDestSetting("invoice_folder", tempInvoiceFolder.trim());
                  await updateFileDestSetting("patent_folder", tempPatentFolder.trim());
                  toast.success("Configuración de carpetas actualizada");
                  setShowFileDestDialog(false);
                } catch (err: any) {
                  toast.error("Error al guardar: " + (err?.message || "Error desconocido"));
                } finally {
                  setSavingFileDest(false);
                }
              }}
            >
              {savingFileDest ? "Guardando..." : (
                <>
                  <Save className="h-4 w-4 mr-1" />
                  Guardar
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* OC PDF Viewer Dialog */}
      <Dialog open={showOCViewerDialog} onOpenChange={(open) => { if (!open) { setShowOCViewerDialog(false); setViewerOCData(null); } }}>
        <DialogContent className="max-w-4xl h-[85vh] flex flex-col p-0">
          <DialogHeader className="px-6 pt-6 pb-3 border-b shrink-0">
            <DialogTitle className="flex items-center gap-3">
              <FileText className="h-5 w-5 text-primary" />
              <span>OC {viewerOCData?.order_number}</span>
              {viewerOCData?.budget_classification && (
                <Badge variant={viewerOCData.budget_classification === "CAPEX" ? "default" : "secondary"}>
                  {viewerOCData.budget_classification}
                </Badge>
              )}
            </DialogTitle>
            {viewerOCData && (
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground pt-1">
                {viewerOCData.supplier_name && (
                  <span>Proveedor: <span className="text-foreground font-medium">{viewerOCData.supplier_name}</span></span>
                )}
                {viewerOCData.order_date && (
                  <span>Fecha: <span className="text-foreground font-medium">{format(parseISO(viewerOCData.order_date), "dd/MM/yyyy", { locale: es })}</span></span>
                )}
                <span>Monto: <span className="text-foreground font-medium font-mono">{formatCLP(viewerOCData.total_amount_clp)} ({formatUF(viewerOCData.total_amount_uf)})</span></span>
                {viewerOCData.contracts.length === 1 && (
                  <span className="flex items-center gap-1.5">
                    Local:
                    <CompanyLogo
                      companyNames={[contractCompanyMap.get(viewerOCData.contracts[0].contract_id) || ""].filter(Boolean)}
                      size="sm"
                    />
                    <span className="text-foreground font-medium">{viewerOCData.contracts[0].contract_name}</span>
                  </span>
                )}
              </div>
            )}
          </DialogHeader>
          <div className="flex-1 min-h-0 p-4">
            {loadingViewer ? (
              <div className="flex items-center justify-center h-full">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
              </div>
            ) : viewerOCData?.pdfUrl ? (
              <iframe
                src={viewerOCData.pdfUrl}
                className="w-full h-full rounded-lg border"
                title={`PDF OC ${viewerOCData.order_number}`}
              />
            ) : (
              <div className="flex flex-col items-center justify-center h-full gap-4 text-muted-foreground">
                <FileText className="h-16 w-16 opacity-20" />
                <p className="text-lg">Esta OC no tiene un PDF adjunto</p>
                <Button
                  variant="outline"
                  onClick={() => {
                    setShowOCViewerDialog(false);
                    if (viewerOCData) {
                      const go = groupedOrdersByNumber.find(g => g.order_number === viewerOCData.order_number);
                      if (go) handleOpenEditOCDialog(go);
                    }
                  }}
                >
                  <Pencil className="h-4 w-4 mr-2" />
                  Editar OC para adjuntar PDF
                </Button>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <SuppliersReturnButton />
    </div>
  );
};

export default PurchaseOrdersDashboard;
