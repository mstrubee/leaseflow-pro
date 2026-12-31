import { useState } from "react";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { toast } from "sonner";
import { AlertTriangle, Check, CheckCircle2, Eye, FileOutput, Hourglass, Loader2, Send, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ContractSearchSelect } from "@/components/contracts/ContractSearchSelect";
import { LineObservationDialog, RejectAuthorizationDialog } from "@/components/budget/LineRejectionDialogs";
import { approveOCRequest, authorizationStatusOf, isAwaitingIssue, observeOCRequest, resubmitOCRequest } from "@/lib/ocRequestAuthorization";

export interface OpexAuthorizationRequest {
  id: string;
  request_number: string;
  request_date: string;
  line_name: string;
  project_name: string;
  description: string | null;
  supplier_name: string | null;
  amount_uf: number;
  amount_clp?: number | null;
  contract_id: string;
  created_by?: string | null;
  authorization_status?: string | null;
  observation_note?: string | null;
  observed_at?: string | null;
  oc_requested_at?: string | null;
  status?: string;
  allocations?: { contract_id: string; contract_name: string; amount_clp: number }[];
}

interface Props {
  requests: OpexAuthorizationRequest[];
  contracts: { id: string; name: string }[];
  ufValue: number;
  formatCLP: (value: number) => string;
  isAdmin: boolean;
  /** Puede corregir y volver a enviar solicitudes ajenas (permiso de gestionar OC). */
  canManage: boolean;
  userId: string | undefined;
  /** Admin o permiso "Solicitar OC" (rol Equipo Desarrollo). */
  canIssue: boolean;
  /** Solicitud cuyo formato se está preparando. */
  issuingId: string | null;
  onIssue: (requestId: string) => void;
  onView: (requestId: string) => void;
  onDelete: (requestId: string) => void;
  onChanged: () => void;
}

export function OpexAuthorizationRequests({
  requests, contracts, ufValue, formatCLP, isAdmin, canManage, userId, canIssue, issuingId, onIssue, onView, onDelete, onChanged,
}: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [approving, setApproving] = useState<OpexAuthorizationRequest | null>(null);
  const [localId, setLocalId] = useState("");
  const [rejecting, setRejecting] = useState<OpexAuthorizationRequest | null>(null);
  const [observation, setObservation] = useState<OpexAuthorizationRequest | null>(null);

  const pending = requests.filter((r) => authorizationStatusOf(r) === "pending");
  const observed = requests.filter((r) => authorizationStatusOf(r) === "observed");
  const approved = requests.filter(isAwaitingIssue);

  const contractName = (id: string) => contracts.find((c) => c.id === id)?.name || "Sin local";
  const localsOf = (r: OpexAuthorizationRequest) =>
    r.allocations?.length ? r.allocations.map((a) => a.contract_name).join(", ") : contractName(r.contract_id);
  const amountOf = (r: OpexAuthorizationRequest) => r.amount_clp || Math.round(r.amount_uf * ufValue);
  const nameOf = (r: OpexAuthorizationRequest) => r.description || r.request_number;

  const run = async <T,>(id: string, action: () => Promise<T>, success: string | ((result: T) => string)) => {
    setBusyId(id);
    try {
      const result = await action();
      toast.success(typeof success === "string" ? success : success(result));
      return true;
    } catch (error: any) {
      console.error("Error al actualizar la autorización:", error);
      toast.error(error.message || "No se pudo actualizar la solicitud");
      return false;
    } finally {
      setBusyId(null);
      // También tras un error: el cambio puede haberse guardado en parte.
      onChanged();
    }
  };

  const handleApprove = async () => {
    if (!approving) return;
    const isMulti = !!approving.allocations?.length;
    const changedLocal = !isMulti && localId !== approving.contract_id;
    const ok = await run(
      approving.id,
      () => approveOCRequest(approving.id, changedLocal ? {
        contractId: localId,
        contractName: contractName(localId),
        previousContractName: contractName(approving.contract_id),
        projectName: approving.project_name,
      } : undefined),
      (updated) => isAwaitingIssue(updated as OpexAuthorizationRequest)
        ? 'Autorizada: quedó en "Aprobadas", falta "Solicitar OC"'
        : 'Autorizada: pasó a "Solicitudes de OC > OPEX"',
    );
    if (ok) setApproving(null);
  };

  const handleReject = async (note: string) => {
    if (!rejecting) return;
    const ok = await run(rejecting.id, () => observeOCRequest(rejecting.id, note), "Solicitud observada");
    if (ok) setRejecting(null);
  };

  const TABLE_TITLE = { pending: "Pendientes", approved: "Aprobadas", observed: "Observadas" };

  const renderTable = (rows: OpexAuthorizationRequest[], section: keyof typeof TABLE_TITLE) => (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">
          {TABLE_TITLE[section]} ({rows.length})
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Local</TableHead>
              <TableHead>Categoría</TableHead>
              <TableHead>Título</TableHead>
              <TableHead>Proveedor</TableHead>
              <TableHead>Fecha</TableHead>
              <TableHead className="text-right">Monto</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead className="text-right">Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="max-w-[160px] truncate" title={localsOf(r)}>{localsOf(r)}</TableCell>
                <TableCell className="max-w-[140px] truncate">{r.line_name}</TableCell>
                <TableCell className="max-w-[160px] truncate">{r.description || "-"}</TableCell>
                <TableCell className="max-w-[120px] truncate">{r.supplier_name || "-"}</TableCell>
                <TableCell className="text-sm">{format(parseISO(r.request_date), "dd MMM yyyy", { locale: es })}</TableCell>
                <TableCell className="text-right font-medium">{formatCLP(amountOf(r))}</TableCell>
                <TableCell>
                  {section === "approved" ? (
                    <Badge className="bg-green-500 hover:bg-green-500 text-white text-[10px]">Autorizado</Badge>
                  ) : section === "observed" ? (
                    <button type="button" title="Ver observación" onClick={() => setObservation(r)}>
                      <Badge className="bg-red-500 hover:bg-red-600 text-white text-[10px] cursor-pointer">Observado</Badge>
                    </button>
                  ) : (
                    <Badge className="bg-orange-500 hover:bg-orange-600 text-white text-[10px]">Solicita Autorizar</Badge>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex items-center justify-end gap-2">
                    <Button size="sm" variant="outline" className="gap-1" onClick={() => onView(r.id)} title="Ver o editar la solicitud">
                      <Eye className="h-3 w-3" />
                      Ver
                    </Button>
                    {section === "observed" && (canManage || (!!userId && r.created_by === userId)) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1"
                        disabled={busyId === r.id}
                        onClick={() => void run(r.id, () => resubmitOCRequest(r.id), "Enviada nuevamente a autorización")}
                      >
                        <Send className="h-3 w-3" />
                        Volver a solicitar
                      </Button>
                    )}
                    {isAdmin && section === "pending" && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1 text-red-600 border-red-300 hover:bg-red-50 hover:text-red-700"
                        disabled={busyId === r.id}
                        onClick={() => setRejecting(r)}
                      >
                        <X className="h-3 w-3" />
                        Rechazar
                      </Button>
                    )}
                    {canIssue && section === "approved" && (
                      <Button
                        size="sm"
                        className="gap-1"
                        disabled={issuingId === r.id}
                        onClick={() => onIssue(r.id)}
                      >
                        {issuingId === r.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileOutput className="h-3 w-3" />}
                        Solicitar OC
                      </Button>
                    )}
                    {isAdmin && section !== "approved" && (
                      <Button
                        size="sm"
                        className="gap-1"
                        disabled={busyId === r.id}
                        onClick={() => { setLocalId(r.contract_id); setApproving(r); }}
                      >
                        <Check className="h-3 w-3" />
                        Autorizar
                      </Button>
                    )}
                    {isAdmin && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:text-destructive"
                        title="Eliminar"
                        onClick={() => onDelete(r.id)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );

  const renderSummary = (label: string, icon: React.ReactNode, rows: OpexAuthorizationRequest[], color: string) => (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
          {icon}
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className={`text-2xl font-bold ${color}`}>{rows.length}</div>
        <p className="text-xs text-muted-foreground">{formatCLP(rows.reduce((sum, r) => sum + amountOf(r), 0))}</p>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {renderSummary("Pendientes de Autorización", <Hourglass className="h-4 w-4" />, pending, "text-orange-600")}
        {renderSummary("Aprobadas por solicitar", <CheckCircle2 className="h-4 w-4" />, approved, "text-green-600")}
        {renderSummary("Observadas", <AlertTriangle className="h-4 w-4" />, observed, "text-red-600")}
      </div>

      {requests.length === 0 && (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            No hay solicitudes OPEX pendientes, aprobadas por solicitar ni observadas
          </CardContent>
        </Card>
      )}
      {pending.length > 0 && renderTable(pending, "pending")}
      {approved.length > 0 && renderTable(approved, "approved")}
      {observed.length > 0 && renderTable(observed, "observed")}

      <Dialog open={!!approving} onOpenChange={(o) => { if (!o && !busyId) setApproving(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Autorizar solicitud OPEX</DialogTitle>
            <DialogDescription>
              {approving && <><strong>{nameOf(approving)}</strong> — {formatCLP(amountOf(approving))}. Confirma a qué local pertenece.</>}
            </DialogDescription>
          </DialogHeader>
          {approving?.allocations?.length ? (
            <div className="rounded-md border divide-y text-sm">
              {approving.allocations.map((a) => (
                <div key={a.contract_id} className="flex justify-between gap-4 px-3 py-2">
                  <span className="truncate">{a.contract_name}</span>
                  <span className="font-medium">{formatCLP(a.amount_clp)}</span>
                </div>
              ))}
              <p className="px-3 py-2 text-xs text-muted-foreground">
                Para cambiar el reparto entre locales, edítalo en la solicitud antes de autorizar.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <ContractSearchSelect
                value={localId}
                onValueChange={setLocalId}
                contracts={contracts}
                placeholder="Local"
                triggerClassName="w-full"
              />
              {approving && localId !== approving.contract_id && (
                <p className="text-xs text-amber-600">
                  Al cambiar el local se quitan los FORMs de mantención y la distribución por CEBE del local anterior.
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setApproving(null)} disabled={!!busyId}>Cancelar</Button>
            <Button onClick={() => void handleApprove()} disabled={!!busyId || !localId}>
              {!!busyId && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Autorizar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RejectAuthorizationDialog
        open={!!rejecting}
        onOpenChange={(o) => { if (!o) setRejecting(null); }}
        lineName={rejecting ? nameOf(rejecting) : ""}
        consequence="pasará a Observadas"
        saving={!!busyId}
        onConfirm={(note) => void handleReject(note)}
      />
      <LineObservationDialog
        open={!!observation}
        onOpenChange={(o) => { if (!o) setObservation(null); }}
        lineName={observation ? nameOf(observation) : ""}
        note={observation?.observation_note}
        rejectedAt={observation?.observed_at}
      />
    </div>
  );
}
