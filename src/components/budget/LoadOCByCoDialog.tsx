import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileText, Loader2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SupplierSelect } from "@/components/suppliers/SupplierSelect";
import { CebeDistributionEditor } from "./CebeDistributionEditor";
import { useCebeDistribution, useContractCebeSet } from "@/hooks/useCebeDistribution";
import type { CoContextContract, RequestCoContext } from "@/hooks/useRequestCoContext";
import { useToast } from "@/hooks/use-toast";
import { allocationsToRows, loadDistribution } from "@/lib/cebeDistributionStore";
import { applyAmountEdit, applyPercentEdit, type DistRow } from "@/lib/cebeDistribution";
import { closeRequest, createRequestLoad, loadedClpOf, requestClpOf } from "@/lib/createRequestLoad";
import { validateFile } from "@/lib/fileValidation";
import { extractOrderNumberFromPdf } from "@/lib/pdfOrderNumber";
import type { CoOrder } from "@/lib/coOrders";

interface LoadOCByCoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context: RequestCoContext;
  ufValue: number;
  /** Vuelve a leer lo cargado, para subir la OC siguiente. */
  reload: () => Promise<void>;
  /** Se llama después de cada OC cargada o al cerrar la solicitud. */
  onSuccess?: () => void;
}

interface CoOption {
  key: string;
  contract: CoContextContract;
  order: CoOrder | null;
}

const clp = (n: number) => `$ ${Math.round(n).toLocaleString("es-CL")}`;

/** Una opción por Orden CO; un contrato sin CO igual necesita poder recibir su OC. */
const optionsOf = (context: RequestCoContext): CoOption[] =>
  context.contracts.flatMap((contract) =>
    contract.orders.length > 0
      ? contract.orders.map((order) => ({ key: order.id, contract, order }))
      : [{ key: `sin-co:${contract.contractId}`, contract, order: null }],
  );

export const LoadOCByCoDialog = ({ open, onOpenChange, context, ufValue, reload, onSuccess }: LoadOCByCoDialogProps) => {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { request, loads, usedByCo, isMultiContract } = context;
  const options = optionsOf(context);

  const [coKey, setCoKey] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [orderNumber, setOrderNumber] = useState("");
  const [amount, setAmount] = useState("");
  const [supplier, setSupplier] = useState<{ id: string | null; name: string | null }>({
    id: request.supplier_id,
    name: request.supplier_name,
  });
  const [saving, setSaving] = useState(false);

  const totalClp = requestClpOf(context);
  const loadedClp = loadedClpOf(loads);
  const selected = options.find((o) => o.key === coKey) ?? null;
  const amountClp = Number(amount) || 0;

  /** Saldo del contrato de la opción: lo que falta de su parte de la solicitud. */
  const contractRemaining = (contract: CoContextContract) =>
    Math.max(0, contract.requestClp - loadedClpOf(loads.filter((l) => l.contract_id === contract.contractId)));

  const hasNoLoad = (o: CoOption) => !o.order || !loads.some((l) => l.co_order_id === o.order?.id);

  // El saldo solo se propone cuando es la única Orden CO del contrato que queda sin OC. Con varias
  // pendientes el monto queda en blanco: proponer el total cerraría la solicitud con una sola OC.
  const selectCo = (key: string) => {
    setCoKey(key);
    const option = options.find((o) => o.key === key);
    if (!option) return;
    const pending = options.filter((o) => o.contract.contractId === option.contract.contractId && hasNoLoad(o));
    setAmount(pending.length === 1 ? String(contractRemaining(option.contract) || "") : "");
  };

  // Al abrir, y después de cada carga, propone la primera Orden CO que aún no tiene OC.
  useEffect(() => {
    if (!open) return;
    const next = options.find((o) => contractRemaining(o.contract) > 0 && hasNoLoad(o));
    selectCo(next?.key ?? options[0]?.key ?? "");
    setFile(null);
    setOrderNumber("");
    if (fileInputRef.current) fileInputRef.current.value = "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, request.id, loads.length]);

  // Local mixto: la OC necesita distribución por CEBE. Parte del CEBE de la Orden CO y, si no tiene,
  // de la distribución de la solicitud.
  const contractId = selected?.contract.contractId ?? null;
  const { cebes, isMixed, loading: cebesLoading } = useContractCebeSet(contractId);
  const dist = useCebeDistribution(isMixed ? cebes.map((c) => c.id) : [], amountClp);
  // Reparto de referencia de la opción elegida. Cada monto se calcula desde aquí y no desde el
  // reparto anterior: al teclear dígito a dígito, reescalar sobre montos ya redondeados lo deforma.
  const [baseDist, setBaseDist] = useState<{ key: string; rows: DistRow[] }>({ key: "", rows: [] });
  useEffect(() => {
    if (!open || !isMixed || !contractId) return;
    let cancelled = false;
    const coCebe = selected?.order?.cebe_id;
    (async () => {
      const rows = coCebe && cebes.some((c) => c.id === coCebe)
        ? cebes.map((c) => ({ cebeId: c.id, amount: c.id === coCebe ? 1_000_000_000 : 0, source: "manual" as const }))
        : allocationsToRows(await loadDistribution({ kind: "request", contractId, id: request.id }));
      if (!cancelled) setBaseDist({ key: coKey, rows });
    })().catch((error) => console.error("No se pudo leer la distribución por CEBE de la solicitud:", error));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isMixed, contractId, coKey, cebes]);
  useEffect(() => {
    if (isMixed && baseDist.key === coKey) dist.reset(baseDist.rows.length >= 2 ? baseDist.rows : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMixed, baseDist, coKey, amountClp]);

  /** Lo que se edita a mano pasa a ser la referencia. */
  const editDist = (idx: number, field: "amount" | "percent", value: number) => {
    const edit = field === "amount" ? applyAmountEdit : applyPercentEdit;
    setBaseDist({ key: coKey, rows: edit(dist.rows, idx, value, amountClp) });
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    const isPdf = picked.type === "application/pdf" || picked.name.toLowerCase().endsWith(".pdf");
    const validation = validateFile(picked);
    if (!isPdf || !validation.isValid) {
      toast({ variant: "destructive", title: "Archivo no válido", description: validation.error || "El archivo de la OC debe ser un PDF" });
      e.target.value = "";
      return;
    }
    setFile(picked);
    void extractOrderNumberFromPdf(picked).then((extracted) => {
      if (extracted) setOrderNumber((current) => current.trim() || extracted);
    });
  };

  const limit = selected?.order?.amount_clp ?? null;
  const used = selected?.order ? usedByCo[selected.order.id] || 0 : 0;
  const available = limit === null ? null : limit - used - amountClp;
  const exceedsRequest = selected !== null && amountClp > contractRemaining(selected.contract);
  const completes = amountClp >= totalClp - loadedClp && amountClp > 0;

  const canSave = !saving && !!selected && !!file && !!orderNumber.trim() && amountClp > 0 &&
    !cebesLoading && (!isMixed || (baseDist.key === coKey && dist.check.valid));

  const finish = () => {
    onSuccess?.();
    onOpenChange(false);
  };

  const handleSave = async () => {
    if (!selected || !file) return;
    setSaving(true);
    try {
      const result = await createRequestLoad(context, {
        contractId: selected.contract.contractId,
        coOrder: selected.order,
        orderNumber,
        amountClp,
        file,
        supplierId: supplier.id,
        supplierName: supplier.name,
        distribution: isMixed ? dist.rows : null,
        ufValue,
      });
      toast({
        title: result.closed ? "Solicitud convertida" : `OC ${orderNumber.trim()} cargada`,
        description: result.closed
          ? "Las OC cargadas completan lo solicitado."
          : `Faltan ${clp(Math.max(0, result.remainingClp))} por cargar.`,
      });
      if (result.warnings.length > 0) {
        toast({ variant: "destructive", title: "La OC se creó, pero revisa esto", description: result.warnings.join(" ") });
      }
      if (result.closed) {
        finish();
      } else {
        await reload();
        onSuccess?.();
      }
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message || "No se pudo cargar la OC" });
    } finally {
      setSaving(false);
    }
  };

  const handleCloseRequest = async () => {
    const last = loads[loads.length - 1];
    if (!last || !window.confirm(`La solicitud quedará como convertida con ${clp(loadedClp)} en OC, de ${clp(totalClp)} solicitados. ¿Continuar?`)) return;
    setSaving(true);
    try {
      await closeRequest(request.id, last.id);
      toast({ title: "Solicitud convertida" });
      finish();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.message });
    } finally {
      setSaving(false);
    }
  };

  const contractNameOf = (id: string) => context.contracts.find((c) => c.contractId === id)?.contractName;

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-xl max-h-[90vh] overflow-y-auto grid-cols-[minmax(0,1fr)]">
        <DialogHeader className="pr-6">
          <DialogTitle>Cargar OC por Orden CO</DialogTitle>
          <DialogDescription className="break-words">
            Solicitud: <strong>{request.request_number}</strong>. Sube una OC por cada Orden CO.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 min-w-0">
          <div className="grid grid-cols-3 gap-2 p-3 rounded-md bg-muted/50 border text-sm">
            <div><p className="text-xs text-muted-foreground">Solicitado</p><p className="font-medium">{clp(totalClp)}</p></div>
            <div><p className="text-xs text-muted-foreground">Cargado en OC</p><p className="font-medium">{clp(loadedClp)}</p></div>
            <div><p className="text-xs text-muted-foreground">Falta</p><p className="font-medium">{clp(Math.max(0, totalClp - loadedClp))}</p></div>
          </div>

          {loads.length > 0 && (
            <ul className="border rounded-md divide-y text-sm" data-testid="loaded-ocs">
              {loads.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0 break-words">
                    <CheckCircle2 className="inline h-3.5 w-3.5 mr-1 text-green-600" />
                    OC <strong>{l.order_number}</strong>
                    {" · "}{l.co_number ? `CO ${l.co_number}` : "sin Orden CO"}
                    {isMultiContract && ` · ${contractNameOf(l.contract_id) ?? ""}`}
                  </span>
                  <span className="whitespace-nowrap">{clp(l.amount_clp)}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-2">
            <Label>Orden CO *</Label>
            <Select value={coKey} onValueChange={selectCo} disabled={saving}>
              <SelectTrigger aria-label="Orden CO"><SelectValue placeholder="Selecciona la Orden CO" /></SelectTrigger>
              <SelectContent>
                {options.map((o) => (
                  <SelectItem key={o.key} value={o.key}>
                    {o.order ? `CO ${o.order.co_number}` : "Sin Orden CO"}
                    {isMultiContract && ` · ${o.contract.contractName}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selected?.order && (
              <div className="text-xs text-muted-foreground" data-testid="co-limit">
                {limit === null ? (
                  <p>Esta Orden CO no tiene monto definido: no hay tope que controlar.</p>
                ) : (
                  <p>
                    Tope {clp(limit)} · ya cargado {clp(used)} ·{" "}
                    {amountClp > 0 ? "queda después de esta OC" : "disponible"} {clp(Math.max(0, available as number))}
                  </p>
                )}
              </div>
            )}
            {available !== null && available < 0 && (
              <p className="flex items-center gap-1 text-sm text-destructive" role="alert">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Con esta OC la Orden CO queda pasada en {clp(-available)}.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label>Archivo OC (PDF) *</Label>
            {file ? (
              <div className="flex items-center gap-2 p-2 border rounded-md text-sm">
                <FileText className="h-4 w-4 shrink-0 text-green-600" />
                <span className="flex-1 min-w-0 truncate">{file.name}</span>
                <Button variant="ghost" size="sm" disabled={saving} aria-label="Quitar archivo"
                  onClick={() => { setFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; }}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <Button type="button" variant="outline" className="w-full border-dashed gap-2" onClick={() => fileInputRef.current?.click()}>
                <Upload className="h-4 w-4" /> Seleccionar PDF
              </Button>
            )}
            <input ref={fileInputRef} type="file" accept=".pdf,.PDF" className="hidden" onChange={handleFileSelect} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="co-oc-number">Número de OC *</Label>
              <Input id="co-oc-number" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)}
                placeholder="Se lee del PDF" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="co-oc-amount">Monto de esta OC ($) *</Label>
              <Input id="co-oc-amount" inputMode="numeric" value={amountClp ? amountClp.toLocaleString("es-CL") : ""}
                onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 12))} />
            </div>
          </div>
          {exceedsRequest && (
            <p className="flex items-center gap-1 text-sm text-destructive">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              El monto supera lo que falta por cargar de la solicitud{isMultiContract ? " en este contrato" : ""}.
            </p>
          )}

          <div className="space-y-2">
            <Label>Proveedor</Label>
            <SupplierSelect value={supplier.id} supplierName={supplier.name}
              onChange={(id, name) => setSupplier({ id, name })} excludeInternalTransfer
              triggerClassName="w-full h-9 text-sm" />
          </div>

          {isMixed && (
            <CebeDistributionEditor cebes={cebes} rows={dist.rows} totalClp={amountClp}
              onEdit={editDist} check={dist.check} disabled={saving} />
          )}

          {amountClp > 0 && (
            <p className="text-xs text-muted-foreground">
              {completes
                ? "Con esta OC la solicitud queda completa y pasa a «Convertida a OC»."
                : "La solicitud seguirá pendiente hasta completar el monto."}
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          {loads.length > 0 ? (
            <Button variant="ghost" size="sm" onClick={handleCloseRequest} disabled={saving}>
              No habrá más OC: cerrar solicitud
            </Button>
          ) : <span />}
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancelar</Button>
            <Button onClick={handleSave} disabled={!canSave}>
              {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Cargar esta OC
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
