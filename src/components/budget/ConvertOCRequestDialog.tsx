import { useState, useRef, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { trySyncBudgetLineRequestStatus } from "@/lib/ocRequestUsage";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { isAwaitingAuthorization, isAwaitingIssue } from "@/lib/ocRequestAuthorization";
import { checkOrderNumberFree } from "@/lib/ocDuplicates";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Loader2,
  Upload,
  FileText,
  ShoppingCart,
  Layers,
  ExternalLink,
  X,
  CheckCircle,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { uploadFileToStorage } from "@/lib/storageUtils";
import { validateFile, sanitizeFileName } from "@/lib/fileValidation";
import { backupOCToMultipleContracts, uploadFileToMultipleContracts } from "@/lib/repositoryBackup";
import { SupplierSelect } from "@/components/suppliers/SupplierSelect";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { useNavigate } from "react-router-dom";
import { extractOrderNumberFromPdf } from "@/lib/pdfOrderNumber";
import { useRequestCoContext } from "@/hooks/useRequestCoContext";
import { tryLinkPurchaseOrderToRequest } from "@/lib/ocRequestLoads";
import { LoadOCByCoDialog } from "./LoadOCByCoDialog";
import { OPEX_CATEGORY_REQUIRED_MESSAGE, categoriesForYear, isOpexCategoryRequired, yearFromDate } from "@/lib/opexCategories";
import { insertPurchaseOrderLines, loadOCRequestLineAllocations, scaleLineAmounts } from "@/lib/ocRequestLines";
import { syncBudgetLineOcStatus } from "@/lib/budgetLineOcStatus";
import { useCebeDistribution, useContractCebeSet } from "@/hooks/useCebeDistribution";
import { CebeDistributionEditor } from "./CebeDistributionEditor";
import { allocationsToRows, loadDistribution, saveDistribution, syncPaymentSublines } from "@/lib/cebeDistributionStore";
import type { DistRow } from "@/lib/cebeDistribution";

interface ContractAllocation {
  contract_id: string;
  contract_name: string;
  amount_uf: number;
  amount_clp: number;
}

interface OCRequest {
  id: string;
  request_number: string;
  request_date: string;
  line_name: string;
  project_name: string;
  description: string | null;
  amount_uf: number;
  amount_clp?: number;
  input_currency?: string;
  uf_value_at_entry?: number;
  supplier_id: string | null;
  supplier_name: string | null;
  status: string;
  authorization_status?: string | null;
  contract_id: string;
  budget_id?: string | null;
  budget_line_id?: string | null;
  opex_master_id?: string | null;
  year: number;
  quotation_url?: string | null;
  quotation_file_name?: string | null;
  allocations?: ContractAllocation[];
  opex_category_id?: string | null;
}

interface OpexCategory {
  id: string;
  name: string;
  is_active: boolean | null;
  valid_from_year: number | null;
  valid_to_year: number | null;
}

interface ConvertOCRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: OCRequest | null;
  ufValue: number;
  formatUF: (value: number) => string;
  onSuccess?: () => void;
}

export const ConvertOCRequestDialog = ({
  open,
  onOpenChange,
  request,
  ufValue,
  formatUF,
  onSuccess,
}: ConvertOCRequestDialogProps) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [converting, setConverting] = useState(false);
  const [orderNumber, setOrderNumber] = useState("");
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [supplierName, setSupplierName] = useState<string | null>(null);
  const [ocFile, setOcFile] = useState<File | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  // Mientras se lee el numero desde el contenido del PDF, para no dejar el
  // campo "Numero de OC" mudo sin explicar por que todavia esta vacio.
  const [readingNumberFromFile, setReadingNumberFromFile] = useState(false);
  // Si el usuario ya habia escrito un numero a mano y el PDF trae uno
  // distinto, no se pisa en silencio: se avisa y decide el.
  const [numberMismatchWarning, setNumberMismatchWarning] = useState<string | null>(null);
  const [opexCategories, setOpexCategories] = useState<OpexCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);

  const isMultiContract = request?.allocations && request.allocations.length > 0;

  // Local mixto (2+ CEBE), solicitudes de un solo contrato: la OC hereda la distribución por CEBE de
  // la solicitud. Si la solicitud no la tiene (es anterior a esta función) se pide aquí.
  const { cebes, isMixed: cebeMixed, loading: cebesLoading } = useContractCebeSet(isMultiContract ? null : request?.contract_id);
  const useDist = cebeMixed && !isMultiContract;
  const requestTotalClp = request ? Math.round(request.amount_clp ?? (request.amount_uf ?? 0) * ufValue) : 0;
  const dist = useCebeDistribution(useDist ? cebes.map((c) => c.id) : [], requestTotalClp);
  const [pendingDist, setPendingDist] = useState<DistRow[] | null>(null);
  useEffect(() => {
    if (!open || !request || isMultiContract) return;
    setPendingDist(null);
    dist.reset();
    loadDistribution({ kind: "request", contractId: request.contract_id, id: request.id })
      .then((stored) => {
        if (stored.length >= 2) setPendingDist(allocationsToRows(stored));
      })
      .catch((error) => console.error("No se pudo leer la distribución por CEBE de la solicitud:", error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, request?.id]);
  useEffect(() => {
    if (pendingDist && useDist && requestTotalClp > 0) {
      dist.reset(pendingDist);
      setPendingDist(null);
    }
  }, [pendingDist, useDist, requestTotalClp, dist.reset]); // eslint-disable-line react-hooks/exhaustive-deps

  // Con 2+ Órdenes CO se sube una OC por cada una (LoadOCByCoDialog) en vez de este formulario.
  const coFlow = useRequestCoContext(open ? request?.id : null);

  // Load OPEX categories
  useEffect(() => {
    if (open) {
      loadCategories();
      // Set initial category from request if available
      setSelectedCategoryId(request?.opex_category_id || null);
    }
  }, [open, request]);

  const loadCategories = async () => {
    const { data } = await supabase
      .from("opex_categories")
      .select("id, name, is_active, valid_from_year, valid_to_year")
      .eq("is_active", true)
      .order("display_order");
    setOpexCategories(data || []);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validation = validateFile(file);
    if (!validation.isValid) {
      toast({
        variant: "destructive",
        title: "Archivo no válido",
        description: validation.error,
      });
      return;
    }
    setOcFile(file);
    setNumberMismatchWarning(null);

    // Se lee el número real impreso en el PDF ("Nº Orden: xxxx") para
    // precargar el campo y evitar que el usuario lo digite a mano (fuente
    // de errores de tipeo). Si el archivo no es un PDF (ocFile también
    // acepta imágenes) o no tiene capa de texto, extractOrderNumberFromPdf
    // devuelve null y el campo sigue editable como antes.
    if (file.type === "application/pdf") {
      setReadingNumberFromFile(true);
      void extractOrderNumberFromPdf(file).then((extracted) => {
        setReadingNumberFromFile(false);
        if (!extracted) return;
        setOrderNumber((current) => {
          if (!current.trim()) return extracted;
          if (current.trim() !== extracted) {
            setNumberMismatchWarning(
              `El PDF dice OC ${extracted}, pero el campo tiene ${current.trim()}. Revisa cuál es el correcto.`
            );
          }
          return current;
        });
      });
    }
  };

  const handleRemoveFile = () => {
    setOcFile(null);
    setNumberMismatchWarning(null);
    setReadingNumberFromFile(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const uploadOCFile = async (): Promise<{ url: string; fileName: string } | null> => {
    if (!ocFile) return null;

    setUploadingFile(true);
    try {
      const timestamp = new Date().toISOString().split("T")[0].replace(/-/g, "");
      const sanitizedName = sanitizeFileName(ocFile.name);
      const filePath = `oc-documents/${timestamp}_${Date.now()}_${sanitizedName}`;

      const { path, error } = await uploadFileToStorage(filePath, ocFile);

      if (error) throw error;

      return { url: path, fileName: ocFile.name };
    } catch (error) {
      console.error("Error uploading OC file:", error);
      throw error;
    } finally {
      setUploadingFile(false);
    }
  };

  const handleConvert = async () => {
    if (!request) return;
    if (!orderNumber.trim()) {
      toast({
        variant: "destructive",
        title: "Error",
        description: "Ingrese el número de OC",
      });
      return;
    }

    if (isAwaitingAuthorization(request)) {
      toast({ variant: "destructive", title: "Sin autorización", description: "La solicitud todavía no está autorizada." });
      return;
    }

    if (isAwaitingIssue(request)) {
      toast({ variant: "destructive", title: "Falta Solicitar OC", description: "Primero usa «Solicitar OC» en Solicita Autorización > OPEX > Aprobadas." });
      return;
    }

    if (cebesLoading) {
      toast({ variant: "destructive", title: "Espera un momento", description: "Aún se están cargando los CEBE del local." });
      return;
    }

    if (useDist && !dist.check.valid) {
      toast({ variant: "destructive", title: "Distribución por CEBE inválida", description: dist.check.errors[0] });
      return;
    }

    // Desde 2027 una OC de OPEX no se crea sin categoría (la base también lo exige).
    const isOpexRequest = !!(request.opex_master_id || request.opex_category_id || selectedCategoryId);
    if (isOpexRequest && !(selectedCategoryId || request.opex_category_id) && isOpexCategoryRequired(null)) {
      toast({ variant: "destructive", title: "Falta la categoría OPEX", description: OPEX_CATEGORY_REQUIRED_MESSAGE });
      return;
    }

    setConverting(true);
    try {
      // Una OC no puede cargarse dos veces: si el N° ya existe, no se crea nada (ni se sube el archivo).
      // Se comprueba con el botón ya bloqueado para que un doble clic no cree dos.
      const duplicateMessage = await checkOrderNumberFree(orderNumber);
      if (duplicateMessage) {
        toast({ variant: "destructive", title: "OC ya cargada", description: duplicateMessage });
        return;
      }
      // Determine which contracts will receive the OC
      const contractIds = isMultiContract && request.allocations 
        ? request.allocations.map(a => a.contract_id)
        : [request.contract_id];
      
      // Upload OC file directly to all contracts' Drive folders if provided
      let attachmentUrl: string | null = null;
      if (ocFile) {
        const uploadResult = await uploadFileToMultipleContracts(ocFile, contractIds, orderNumber);
        attachmentUrl = uploadResult.primaryUrl;
        
        if (uploadResult.successful.length > 0 && uploadResult.successful.length < contractIds.length) {
          toast({
            title: "Archivo subido parcialmente",
            description: `Subido a ${uploadResult.successful.length} de ${contractIds.length} contratos`,
          });
        }
      } else {
        // No new file, use existing quotation URL
        attachmentUrl = request.quotation_url || null;
      }

      // Líneas CAPEX con las que se imputó la solicitud. La OC debe heredarlas
      // (budget_line_id + purchase_order_budget_lines), si no queda sin líneas y
      // no descuenta del presupuesto. En multi-contrato cada OC toma solo las
      // líneas de SU contrato (el presupuesto de cada línea dice a cuál pertenece).
      const requestLines = await loadOCRequestLineAllocations(request);

      if (isMultiContract && request.allocations) {
        // Multi-contract: Create a PO for each allocation
        for (const alloc of request.allocations) {
          // Ensure amount_uf is never null/undefined
          const allocAmountUf = alloc.amount_uf ?? 0;
          const allocAmountClp = alloc.amount_clp ?? Math.round(allocAmountUf * ufValue);
          
          if (allocAmountUf <= 0) {
            console.warn(`Skipping allocation for contract ${alloc.contract_id} with zero/null amount`);
            continue;
          }
          
          const allocLines = requestLines.filter(l => l.contractId === alloc.contract_id);
          const allocLineAmounts = scaleLineAmounts(allocLines, allocAmountUf);

          const { data: ocData, error: ocError } = await supabase
            .from("purchase_orders")
            .insert({
              contract_id: alloc.contract_id,
              // Con líneas: el presupuesto de ESTE contrato (request.budget_id es el
              // del contrato principal). Sin líneas en la solicitud: como antes.
              budget_id: allocLines[0]?.budgetId ?? (requestLines.length === 0 ? request.budget_id : null),
              ...(allocLines.length > 0 && {
                budget_line_id: allocLines[0].lineId,
                budget_classification: "CAPEX" as const,
              }),
              opex_master_id: request.opex_master_id,
              opex_category_id: selectedCategoryId || request.opex_category_id,
              order_number: orderNumber,
              supplier_id: supplierId || request.supplier_id,
              supplier_name: supplierName || request.supplier_name,
              description: request.description,
              amount_uf: allocAmountUf,
              amount_clp: allocAmountClp,
              input_currency: request.input_currency || "CLP",
              uf_value_at_entry: request.uf_value_at_entry || ufValue,
              year: request.year,
              status: "abierta",
              attachment_url: attachmentUrl,
              is_multi_contract: true,
            })
            .select("id")
            .single();

          if (ocError) throw ocError;

          // Create allocation record for this PO
          await supabase.from("purchase_order_contract_allocations").insert({
            purchase_order_id: ocData.id,
            contract_id: alloc.contract_id,
            amount_uf: allocAmountUf,
            amount_clp: allocAmountClp,
          });

          await insertPurchaseOrderLines(ocData.id, allocLines, allocLineAmounts);
          await tryLinkPurchaseOrderToRequest(ocData.id, request.id, alloc.contract_id, isOpexRequest);
        }
      } else {
        // Single contract: Create one PO
        // Ensure amount_uf is never null/undefined
        const singleAmountUf = request.amount_uf ?? 0;
        const singleAmountClp = request.amount_clp ?? Math.round(singleAmountUf * ufValue);
        
        if (singleAmountUf <= 0) {
          throw new Error("El monto de la solicitud no puede ser cero o vacío");
        }
        
        const singleLineAmounts = scaleLineAmounts(requestLines, singleAmountUf);

        const { data: singleOcData, error: ocError } = await supabase.from("purchase_orders").insert({
          contract_id: request.contract_id,
          budget_id: requestLines[0]?.budgetId ?? request.budget_id,
          ...(requestLines.length > 0 && {
            budget_line_id: requestLines[0].lineId,
            budget_classification: "CAPEX" as const,
          }),
          opex_master_id: request.opex_master_id,
          opex_category_id: selectedCategoryId || request.opex_category_id,
          order_number: orderNumber,
          supplier_id: supplierId || request.supplier_id,
          supplier_name: supplierName || request.supplier_name,
          description: request.description,
          amount_uf: singleAmountUf,
          amount_clp: singleAmountClp,
          input_currency: request.input_currency || "CLP",
          uf_value_at_entry: request.uf_value_at_entry || ufValue,
          year: request.year,
          status: "abierta",
          attachment_url: attachmentUrl,
        }).select("id").single();

        if (ocError) throw ocError;

        await insertPurchaseOrderLines(singleOcData.id, requestLines, singleLineAmounts);
        await tryLinkPurchaseOrderToRequest(singleOcData.id, request.id, request.contract_id, isOpexRequest);

        // Local mixto: la OC hereda (o define) la distribución por CEBE. También se deja en la
        // solicitud (por si venía sin ella) y se regeneran las sublíneas de su plan de pagos.
        if (useDist) {
          try {
            await saveDistribution({ kind: "order", contractId: request.contract_id, id: singleOcData.id }, dist.rows, singleAmountClp);
            const requestRef = { kind: "request" as const, contractId: request.contract_id, id: request.id };
            await saveDistribution(requestRef, dist.rows, singleAmountClp);
            await syncPaymentSublines(requestRef, { ufValue });
          } catch (distError) {
            console.error("Error al guardar la distribución por CEBE de la OC:", distError);
            toast({
              variant: "destructive",
              title: "OC creada sin distribución por CEBE",
              description: "No se pudo guardar la distribución por CEBE de la OC. Avísale al administrador.",
            });
          }
        }
      }

      // Las líneas pasan a "Con OC". La OC ya está creada: si esto falla no se
      // debe abortar la conversión (dejaría la OC creada y la solicitud pendiente).
      if (requestLines.length > 0) {
        try {
          await syncBudgetLineOcStatus({ addedLineIds: requestLines.map(l => l.lineId) });
        } catch (syncError) {
          console.warn("No se pudo actualizar el estado de las líneas a 'Con OC':", syncError);
        }
      }

      // For existing quotation URLs that weren't uploaded fresh, backup to repository
      if (attachmentUrl && !ocFile) {
        const fileName = request.quotation_file_name || "documento_oc.pdf";
        await backupOCToMultipleContracts(contractIds, attachmentUrl, orderNumber, fileName);
      }

      // Update the request status to converted
      // `.select("id")` es necesario: si RLS filtra la fila, Supabase no devuelve error,
      // solo 0 filas. Sin esta comprobación la solicitud quedaba "pendiente" mientras se
      // mostraba "Solicitud convertida".
      const { data: updatedRows, error: updateError } = await supabase
        .from("oc_requests")
        .update({
          status: "converted",
        })
        .eq("id", request.id)
        .select("id");

      if (updateError) throw updateError;
      if (!updatedRows || updatedRows.length === 0) {
        throw new Error(
          `La OC ${orderNumber} se creó, pero no tienes permiso para marcar la solicitud como convertida. Avísale al administrador.`
        );
      }
      await trySyncBudgetLineRequestStatus(requestLines.map(l => l.lineId));

      toast({
        title: "Solicitud convertida",
        description: `OC ${orderNumber} creada exitosamente${isMultiContract ? ` para ${request.allocations?.length} contratos` : ""}`,
      });

      // Reset form and close
      setOrderNumber("");
      setSupplierId(null);
      setSupplierName(null);
      setOcFile(null);
      onOpenChange(false);
      onSuccess?.();
    } catch (error: any) {
      console.error("Error converting request:", error);
      toast({
        variant: "destructive",
        title: "Error",
        description: error.message || "No se pudo convertir la solicitud",
      });
    } finally {
      setConverting(false);
    }
  };

  const handleClose = () => {
    if (!converting) {
      setOrderNumber("");
      setSupplierId(null);
      setSupplierName(null);
      setOcFile(null);
      setSelectedCategoryId(null);
      onOpenChange(false);
    }
  };

  if (!request) return null;

  if (coFlow.context) {
    return (
      <LoadOCByCoDialog
        open={open}
        onOpenChange={onOpenChange}
        context={coFlow.context}
        ufValue={ufValue}
        reload={coFlow.reload}
        onSuccess={onSuccess}
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5" />
            Convertir Solicitud a OC
            {isMultiContract && (
              <Badge variant="outline" className="text-xs gap-1">
                <Layers className="h-3 w-3" />
                Centralizado
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>{request.request_number}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {coFlow.error && <p className="text-sm text-destructive">{coFlow.error}</p>}
          {/* Request summary */}
          <div className="grid grid-cols-2 gap-4 p-4 bg-muted/50 rounded-lg">
            <div>
              <p className="text-xs text-muted-foreground">Fecha Solicitud</p>
              <p className="font-medium">
                {format(new Date(request.request_date), "dd MMM yyyy", { locale: es })}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Monto Total</p>
              <p className="font-medium text-green-600">
                ${Math.round((request.amount_clp || request.amount_uf * ufValue)).toLocaleString("es-CL")}
              </p>
              <p className="text-xs text-muted-foreground">{formatUF(request.amount_uf)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">
                {isMultiContract ? "Contratos" : "Proyecto"}
              </p>
              <p className="font-medium">
                {isMultiContract
                  ? `${request.allocations?.length} locales`
                  : request.project_name}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Línea(s)</p>
              <p className="font-medium truncate">{request.line_name}</p>
            </div>
            {request.description && (
              <div className="col-span-2">
                <p className="text-xs text-muted-foreground">Descripción</p>
                <p className="font-medium">{request.description}</p>
              </div>
            )}
          </div>

          {/* Multi-contract allocations */}
          {isMultiContract && request.allocations && (
            <div className="border rounded-lg overflow-hidden">
              <div className="p-3 bg-blue-50 dark:bg-blue-950/30 border-b">
                <p className="text-sm font-medium flex items-center gap-2">
                  <Layers className="h-4 w-4" />
                  Se creará una OC con el mismo número para cada local:
                </p>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Contrato</TableHead>
                    <TableHead className="text-right">Monto ($)</TableHead>
                    <TableHead className="text-right">UF</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {request.allocations.map((alloc) => (
                    <TableRow key={alloc.contract_id}>
                      <TableCell className="font-medium">{alloc.contract_name}</TableCell>
                      <TableCell className="text-right font-mono">
                        ${Math.round(alloc.amount_clp).toLocaleString("es-CL")}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs text-muted-foreground">
                        {formatUF(alloc.amount_uf)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {/* Form */}
          <div className="space-y-4 pt-2">
            {/* Se sube primero el PDF de la OC: el número real va impreso en
                el documento ("Nº Orden: xxxx") y se lee automáticamente para
                precargar el campo de abajo, evitando errores de tipeo. */}
            <div className="space-y-2">
              <Label>Archivo OC (PDF)</Label>
              {ocFile ? (
                <div className="flex items-center gap-2 p-3 bg-green-50 dark:bg-green-950/30 border rounded-lg">
                  <FileText className="h-5 w-5 text-green-600" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{ocFile.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {(ocFile.size / 1024).toFixed(1)} KB
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleRemoveFile}
                    disabled={converting}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <div
                  className="border-2 border-dashed rounded-lg p-6 text-center cursor-pointer hover:bg-muted/50 transition-colors"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
                  <p className="text-sm text-muted-foreground">
                    Click para subir el archivo de la OC
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    PDF — el número de OC se completa solo si viene en el documento
                  </p>
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.PDF"
                className="hidden"
                onChange={handleFileSelect}
              />

              {/* Show existing quotation if no new file */}
              {!ocFile && request.quotation_url && (
                <div className="flex items-center gap-2 p-2 bg-blue-50 dark:bg-blue-950/30 rounded-lg text-sm">
                  <FileText className="h-4 w-4 text-blue-600" />
                  <span className="text-muted-foreground">
                    Se utilizará la cotización adjunta:{" "}
                  </span>
                  <span className="font-medium">
                    {request.quotation_file_name || "Cotización"}
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="order_number">
                Número de OC <span className="text-destructive">*</span>
              </Label>
              <Input
                id="order_number"
                value={orderNumber}
                onChange={(e) => {
                  setOrderNumber(e.target.value);
                  setNumberMismatchWarning(null);
                }}
                placeholder="Se completa solo al subir el PDF, o ingrésalo a mano"
              />
              {readingNumberFromFile && (
                <p className="text-xs text-muted-foreground">Leyendo el número desde el PDF…</p>
              )}
              {numberMismatchWarning && (
                <p className="text-xs text-destructive">{numberMismatchWarning}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label>Proveedor</Label>
              <SupplierSelect
                value={supplierId || request.supplier_id}
                supplierName={supplierName || request.supplier_name}
                onChange={(id, name) => {
                  setSupplierId(id);
                  setSupplierName(name);
                }}
              />
              {request.supplier_name && !supplierId && (
                <p className="text-xs text-muted-foreground">
                  Proveedor actual: {request.supplier_name}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label>Categoría OPEX</Label>
              <Select
                value={selectedCategoryId || "none"}
                onValueChange={(v) => setSelectedCategoryId(v === "none" ? null : v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Seleccionar categoría" />
                </SelectTrigger>
                <SelectContent>
                  {!isOpexCategoryRequired(null) && <SelectItem value="none">Sin categoría</SelectItem>}
                  {/* La OC se crea con la fecha de hoy: solo categorías vigentes este año (más la ya elegida). */}
                  {categoriesForYear(opexCategories, yearFromDate(null), [selectedCategoryId, request?.opex_category_id]).map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>
                      {cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        {useDist && (
          <CebeDistributionEditor
            cebes={cebes}
            rows={dist.rows}
            totalClp={requestTotalClp}
            onEdit={dist.edit}
            check={dist.check}
            disabled={converting}
          />
        )}

        <DialogFooter>
          <Button variant="outline" onClick={handleClose} disabled={converting}>
            Cancelar
          </Button>
          <Button onClick={handleConvert} disabled={converting || !orderNumber.trim() || cebesLoading || coFlow.loading || !!coFlow.error || (useDist && !dist.check.valid)}>
            {converting ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Convirtiendo...
              </>
            ) : (
              <>
                <CheckCircle className="h-4 w-4 mr-2" />
                Crear OC
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
