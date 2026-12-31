import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { toast } from "sonner";
import { Check, FileText, Loader2, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { rejectAuthorizationRequest } from "@/lib/budgetLineRejection";
import { formatCLP, formatUF } from "@/lib/utils";
import { approveOCRequest, observeOCRequest, resubmitOCRequest } from "@/lib/ocRequestAuthorization";
import { approveBudgetLine, type AuthorizationItem, type LocalOption } from "@/lib/pendingAuthorizations";
import { resolveFileUrl } from "@/lib/storageUtils";

interface Payment {
  description: string | null;
  amountClp: number;
  dueDate: string | null;
}

interface Props {
  item: AuthorizationItem | null;
  locals: LocalOption[];
  ufValue: number;
  isAdmin: boolean;
  canManage: boolean;
  userId: string | undefined;
  onClose: () => void;
  onChanged: () => void;
}

const formatDate = (value: string) => format(parseISO(value), "dd MMM yyyy", { locale: es });

/** Copia en Storage si existe (la de Drive pide iniciar sesión en Google); si no, el enlace guardado. */
async function quotationLink(quotation: NonNullable<AuthorizationItem["quotation"]>) {
  if (quotation.storagePath) {
    const path = quotation.storagePath.replace(/^storage:\/\/repository-files\//, "");
    const { data } = await supabase.storage.from("repository-files").createSignedUrl(path, 3600);
    if (data?.signedUrl) return data.signedUrl;
  }
  return resolveFileUrl(quotation.url);
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  if (!value) return null;
  return (
    <div className="flex justify-between gap-4 py-2 text-sm">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="text-right break-words min-w-0">{value}</span>
    </div>
  );
}

export function AuthorizationDetailSheet({
  item, locals, ufValue, isAdmin, canManage, userId, onClose, onChanged,
}: Props) {
  const [localId, setLocalId] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  // El enlace se prepara al abrir: Safari bloquea abrir archivos después de una espera.
  const [fileUrl, setFileUrl] = useState<string | null | undefined>(undefined);
  const [payments, setPayments] = useState<Payment[]>([]);

  useEffect(() => {
    setLocalId(item?.contractId ?? "");
    setRejecting(false);
    setNote("");
    setFileUrl(undefined);
    setPayments([]);
    if (!item) return;
    let cancelled = false;
    if (item.quotation) {
      quotationLink(item.quotation)
        .catch(() => null)
        .then((url) => { if (!cancelled) setFileUrl(url); });
    }
    if (item.source === "request") {
      supabase
        .from("oc_payment_plans")
        .select("description, amount_uf, amount_clp, due_date")
        .eq("oc_request_id", item.id)
        .order("payment_number")
        .then(({ data, error }) => {
          if (cancelled) return;
          if (error) {
            toast.error("No se pudo cargar el plan de pagos");
            return;
          }
          setPayments((data || []).map((p) => ({
            description: p.description,
            amountClp: p.amount_clp ?? Math.round(p.amount_uf * ufValue),
            dueDate: p.due_date,
          })));
        });
    }
    return () => { cancelled = true; };
  }, [item, ufValue]);

  if (!item) return null;

  const isRequest = item.source === "request";
  const isObserved = item.status === "observed";
  const isMulti = item.allocations.length > 0;
  const canResubmit = isRequest && isObserved && (canManage || (!!userId && item.createdBy === userId));
  const localChanged = isRequest && !isMulti && localId !== item.contractId;
  const picksLocal = isAdmin && isRequest && !isMulti;
  const localName = (id: string) => locals.find((l) => l.id === id)?.name || "Sin local";

  const run = async (action: () => Promise<unknown>, success: string) => {
    setSaving(true);
    try {
      await action();
      toast.success(success);
      onClose();
    } catch (error) {
      console.error("Error al actualizar la autorización:", error);
      toast.error((error as { message?: string }).message || "No se pudo guardar. Revisa tu conexión.");
    } finally {
      setSaving(false);
      // También tras un error: el cambio puede haberse guardado en parte.
      onChanged();
    }
  };

  const approve = () =>
    run(
      () =>
        isRequest
          ? approveOCRequest(item.id, localChanged ? {
              contractId: localId,
              contractName: localName(localId),
              previousContractName: item.localName,
              projectName: item.projectName ?? "",
            } : undefined)
          : approveBudgetLine(item.id),
      isRequest ? 'Autorizada: falta "Solicitar OC" (en Aprobadas)' : "Autorizada",
    );

  const reject = () =>
    run(
      () => (isRequest ? observeOCRequest(item.id, note) : rejectAuthorizationRequest(item.id, note, userId ?? null)),
      "Solicitud rechazada: quedó en Observadas",
    );

  return (
    <Sheet open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <SheetContent side="bottom" className="max-h-[92dvh] flex flex-col gap-0 rounded-t-2xl p-0">
        <SheetHeader className="px-4 pt-5 pb-3 text-left">
          <SheetTitle className="pr-8 leading-snug">{item.title}</SheetTitle>
          <SheetDescription>{item.kind.toUpperCase()} · {isObserved ? "Observada" : "Pendiente"}</SheetDescription>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-4 pb-4">
          <p className="text-3xl font-bold">{formatCLP(item.amountClp)}</p>
          <p className="text-sm text-muted-foreground mb-3">{formatUF(item.amountUf)}</p>

          {isObserved && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              <p className="font-medium">Observación{item.notedAt ? ` (${formatDate(item.notedAt)})` : ""}</p>
              <p>{item.note || "Sin comentario"}</p>
            </div>
          )}

          {picksLocal && (
            <label className="mb-3 block">
              <span className="text-sm font-medium">Local (confírmalo antes de autorizar)</span>
              {/* Selector nativo: en iPhone abre la rueda del sistema. */}
              <select
                className="mt-1 h-12 w-full rounded-md border border-input bg-background px-3 text-base"
                value={localId}
                onChange={(e) => setLocalId(e.target.value)}
              >
                {!locals.some((l) => l.id === item.contractId) && <option value={item.contractId}>{item.localName}</option>}
                {locals.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              {localChanged && (
                <span className="mt-1 block text-xs text-amber-700">
                  Al cambiar el local se quitan los FORMs de mantención y la distribución por CEBE del local anterior.
                </span>
              )}
            </label>
          )}

          <div className="divide-y">
            {!isMulti && !picksLocal && <Row label="Local" value={item.localName} />}
            <Row label="Categoría" value={item.category} />
            <Row label="Proveedor" value={item.supplierName} />
            <Row label="Proyecto" value={item.projectName !== item.localName ? item.projectName : null} />
            <Row label="Fecha" value={item.date ? formatDate(item.date) : null} />
            <Row label="Año presupuesto" value={item.year} />
          </div>

          {isMulti && (
            <div className="mt-3">
              <p className="text-sm font-medium mb-1">Reparto entre locales</p>
              <div className="divide-y rounded-lg border px-3">
                {item.allocations.map((a) => (
                  <Row key={a.contractName} label={a.contractName} value={formatCLP(a.amountClp)} />
                ))}
              </div>
            </div>
          )}

          {payments.length > 0 && (
            <div className="mt-3">
              <p className="text-sm font-medium mb-1">Pagos</p>
              <div className="divide-y rounded-lg border px-3">
                {payments.map((p, index) => (
                  <Row
                    key={index}
                    label={[p.description || "Pago", p.dueDate ? formatDate(p.dueDate) : null].filter(Boolean).join(" · ")}
                    value={formatCLP(p.amountClp)}
                  />
                ))}
              </div>
            </div>
          )}

          {!item.quotation ? (
            <p className="mt-3 text-sm text-muted-foreground">Sin cotización adjunta</p>
          ) : fileUrl ? (
            <Button asChild variant="outline" className="mt-3 w-full h-12 gap-2">
              <a href={fileUrl} target="_blank" rel="noopener noreferrer">
                <FileText className="h-4 w-4 shrink-0" />
                <span className="truncate">Ver cotización</span>
              </a>
            </Button>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {fileUrl === undefined ? "Preparando cotización…" : "No se pudo abrir la cotización"}
            </p>
          )}

          {rejecting && (
            <label className="mt-4 block">
              <span className="text-sm font-medium">Observación (opcional)</span>
              <Textarea
                className="mt-1 text-base"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="¿Por qué se rechaza?"
                autoFocus
              />
            </label>
          )}
        </div>

        {(isAdmin || canResubmit) && (
          <div className="flex gap-3 border-t px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {rejecting ? (
              <>
                <Button variant="outline" className="h-12 flex-1" disabled={saving} onClick={() => setRejecting(false)}>
                  Volver
                </Button>
                <Button variant="destructive" className="h-12 flex-1" disabled={saving} onClick={() => void reject()}>
                  {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Confirmar rechazo
                </Button>
              </>
            ) : (
              <>
                {canResubmit && (
                  <Button
                    variant="outline"
                    className="h-12 flex-1 gap-2"
                    disabled={saving}
                    onClick={() => void run(() => resubmitOCRequest(item.id), "Enviada nuevamente a autorización")}
                  >
                    <Send className="h-4 w-4" />
                    Volver a solicitar
                  </Button>
                )}
                {isAdmin && !isObserved && (
                  <Button
                    variant="outline"
                    className="h-12 flex-1 gap-2 border-red-300 text-red-600"
                    disabled={saving}
                    onClick={() => setRejecting(true)}
                  >
                    <X className="h-4 w-4" />
                    Rechazar
                  </Button>
                )}
                {isAdmin && (
                  <Button className="h-12 flex-1 gap-2" disabled={saving} onClick={() => void approve()}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                    Autorizar
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
