import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { OCRequestIssueSummary } from "@/components/budget/OCRequestIssueSummary";
import { Mail, Download, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { buildDraftEml, ocRequestEmailBody, ocRequestEmailSubject, OC_REQUEST_EMAIL_TO } from "@/lib/ocRequestEmail";
import { buildOCRequestPdf, ocRequestPdfFileName, downloadOCRequestPdf, pickSaveLocation, type OCRequestShareData, type SaveTarget } from "@/lib/ocRequestShare";
import { fetchQuotationFile } from "@/lib/ocRequestQuotation";
import { buildOCRequestZip, ocRequestZipFileName, type QuotationFile } from "@/lib/ocRequestZip";

/** Tope de espera para bajar la cotización: pasado esto se ofrece solo el PDF (y se avisa). */
const QUOTATION_TIMEOUT_MS = 25_000;

const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });

type QuotationState =
  | { status: "none" }
  | { status: "loading" }
  | { status: "ready"; file: QuotationFile }
  | { status: "failed" };

const LAST_METHOD_KEY = "oc_request_share_last_method";
type ShareMethod = "email" | "download";

function getLastMethod(): ShareMethod {
  try {
    const v = localStorage.getItem(LAST_METHOD_KEY);
    return v === "email" || v === "download" ? v : "email";
  } catch {
    return "email";
  }
}

function rememberMethod(method: ShareMethod) {
  try {
    localStorage.setItem(LAST_METHOD_KEY, method);
  } catch {
    // localStorage puede fallar en modo privado — no es crítico, se pierde
    // solo la preferencia recordada, el resto del flujo sigue funcionando.
  }
}

interface ShareOCRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: OCRequestShareData | null;
  /** false = no pide elegir Con Migo/Sin Migo (uso en Ver/Editar Solicitud, ya se eligió al crearla). Default true. */
  requireMigoChoice?: boolean;
  /** id en oc_requests — con requireMigoChoice se usa para persistir la elección apenas se hace. */
  requestId?: string;
  /**
   * Modo "Solicitar OC": muestra la información de la solicitud, pide confirmar que no se puede
   * reversar y, solo cuando el documento ya salió (descargado o enviado), lo registra.
   */
  onIssue?: () => Promise<void>;
  /** Tras preparar el correo: para cerrar además la ventana desde la que se compartió. */
  onSent?: () => void;
}

/** Qué pidió hacer el usuario; en "Solicitar OC" espera la confirmación. */
type ShareAction = "direct" | "picker" | "email";

/**
 * Se abre justo después de crear una Solicitud de OC, desde cualquiera de
 * los 3 puntos donde se crean (OCRequestDialog, OCRequestsList,
 * CentralizedOrderCreator). Prepara el correo como borrador para Outlook
 * (con la Solicitud y el presupuesto adjuntos, ver lib/ocRequestEmail) o
 * permite descargar los archivos.
 *
 * "La vía debe ser mediante email": la única forma de ENVIAR es correo. Lo
 * envía el propio usuario desde su Outlook, así queda en sus «Enviados».
 */
type MigoChoice = "con" | "sin" | null;

export function ShareOCRequestDialog({ open, onOpenChange, data, requireMigoChoice = true, requestId, onIssue, onSent }: ShareOCRequestDialogProps) {
  const [recipientEmail, setRecipientEmail] = useState(OC_REQUEST_EMAIL_TO);
  const [confirmAction, setConfirmAction] = useState<ShareAction | null>(null);
  const [sending, setSending] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [lastMethod] = useState<ShareMethod>(getLastMethod);
  const [migoChoice, setMigoChoice] = useState<MigoChoice>(null);
  const [quotation, setQuotation] = useState<QuotationState>({ status: "none" });

  // La cotización se baja AL ABRIR el diálogo, no al hacer clic en Descargar: así,
  // al hacer clic, ya está lista y el selector "Guardar como" se abre dentro del
  // gesto del usuario (ver downloadOCRequestPdf). Bajarla al hacer clic tardaba más
  // que la ventana que permite abrir el selector y la descarga no salía.
  const quotationRef = data?.quotation ?? null;
  const quotationKey = quotationRef ? `${quotationRef.storagePath ?? ""}|${quotationRef.driveUrl ?? ""}` : "";
  useEffect(() => {
    if (!open || !quotationRef) {
      setQuotation({ status: "none" });
      return;
    }
    let cancelled = false;
    setQuotation({ status: "loading" });
    withTimeout(fetchQuotationFile(quotationRef), QUOTATION_TIMEOUT_MS).then((file) => {
      if (cancelled) return;
      if (file) {
        setQuotation({ status: "ready", file });
      } else {
        setQuotation({ status: "failed" });
        toast.warning("No se pudo obtener la cotización adjunta; se descargará solo la Solicitud de OC.");
      }
    });
    return () => { cancelled = true; };
    // quotationKey identifica la cotización; quotationRef cambia de identidad en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, quotationKey]);

  // Al cerrar (también tras descargar o enviar) no queda nada para la siguiente solicitud.
  useEffect(() => {
    if (open) return;
    setRecipientEmail(OC_REQUEST_EMAIL_TO);
    setMigoChoice(null);
    setConfirmAction(null);
  }, [open]);

  const handleClose = (isOpen: boolean) => {
    if (sending || downloading) return;
    onOpenChange(isOpen);
  };

  /** Se llama solo cuando el documento ya salió. Si no se puede registrar, sigue en "Aprobadas". */
  const registerIssue = async () => {
    if (!onIssue) return;
    try {
      await onIssue();
      toast.success('Solicitud de OC creada: pasó a "Solicitudes de OC > OPEX"');
    } catch (err: any) {
      console.error("No se pudo registrar la Solicitud de OC:", err);
      toast.error(`El documento se generó, pero no se pudo registrar la solicitud: ${err?.message ?? "error"}. Sigue en "Aprobadas"; vuelve a intentarlo.`);
    }
  };

  const handleMigoChoice = (choice: "con" | "sin") => {
    setMigoChoice(choice);
    if (requestId) {
      supabase.from("oc_requests").update({ migo_choice: choice }).eq("id", requestId)
        .then(({ error }) => {
          if (error) console.error("Error al guardar Con Migo/Sin Migo:", error);
        });
    }
  };

  const shareData = (): OCRequestShareData => ({
    ...data!,
    migoChoice: requireMigoChoice ? migoChoice : data!.migoChoice,
  });

  const buildBlob = async (): Promise<Blob> => {
    const doc = await buildOCRequestPdf(shareData());
    return doc.output("blob");
  };

  /**
   * Lo que se descarga: si la solicitud trae cotización y se pudo obtener, un ZIP con
   * la Solicitud (PDF) + la cotización; si no, solo el PDF.
   */
  const buildDownload = async (quotationFile: QuotationFile | null): Promise<{ blob: Blob; fileName: string; zipped: boolean }> => {
    const pdfBlob = await buildBlob();
    const pdfFileName = ocRequestPdfFileName(data!);
    if (quotationFile) {
      const zip = await buildOCRequestZip({ blob: pdfBlob, fileName: pdfFileName }, quotationFile);
      return { blob: zip, fileName: ocRequestZipFileName(pdfFileName), zipped: true };
    }
    return { blob: pdfBlob, fileName: pdfFileName, zipped: false };
  };

  /**
   * @param mode "direct" = descarga normal del navegador (a su carpeta de descargas, con su
   *   barra de descargas); es lo que hace el botón principal porque siempre funciona.
   *   "picker" = abre el selector "Guardar como": en algunos Edge se cierra con "cancelado"
   *   aunque se elija carpeta y no guarda nada (reportado por el usuario), por eso es opcional.
   */
  const handleDownload = async (mode: "direct" | "picker") => {
    if (!data) return;
    const direct = mode === "direct";
    setDownloading(true);
    let target: SaveTarget | null = null;
    try {
      const quotationFile = quotation.status === "ready" ? quotation.file : null;
      const pdfFileName = ocRequestPdfFileName(data);
      const targetName = quotationFile ? ocRequestZipFileName(pdfFileName) : pdfFileName;

      // Lo PRIMERO del clic: abrir el selector "Guardar como". Solo se puede mientras
      // dura el gesto del usuario (~5 s); armar el archivo antes lo dejaba fuera de ese
      // plazo y la descarga no salía. El archivo se arma después y se escribe en el destino.
      target = direct ? { status: "unsupported" } : await pickSaveLocation(targetName);
      if (target.status === "cancelled") {
        // Antes volvía a esta pantalla en silencio y no se sabía si había pasado algo.
        toast.info("Guardado cancelado", {
          description: "Si no cancelaste tú, usa el botón «Descargar» (va directo a tu carpeta de descargas).",
        });
        return;
      }

      const { blob, fileName, zipped } = await buildDownload(quotationFile);
      const result = await downloadOCRequestPdf(blob, fileName, target);
      rememberMethod("download");
      const what = zipped ? "ZIP" : "PDF";
      if (result === "fallback") {
        toast.warning(`No se pudo guardar el ${what} en la carpeta elegida; se descargó con la descarga normal del navegador (revisa tu carpeta Descargas).`);
      } else {
        toast.success(result === "saved" ? `${what} guardado: ${fileName}` : `${what} descargado: ${fileName}`);
      }
      await registerIssue();
      onOpenChange(false);
    } catch (err: any) {
      console.error("Error al descargar la Solicitud de OC:", err);
      // El selector ya creó un archivo vacío en la carpeta elegida: mejor esfuerzo por quitarlo.
      if (target?.status === "ready") {
        try { await target.handle.remove?.(); } catch { /* sin permiso o no soportado */ }
      }
      // Con el detalle del error: antes el mensaje genérico no permitía saber qué falló.
      toast.error(`No se pudo generar el archivo para descargar: ${err?.name ?? "Error"}${err?.message ? ` – ${err.message}` : ""}`);
    } finally {
      setDownloading(false);
    }
  };

  const isValidEmail = () => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim());

  /** Nombre con que se firma el correo: el del usuario conectado. */
  const loadSenderName = async (): Promise<string> => {
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return "";
    const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", auth.user.id).maybeSingle();
    return profile?.full_name || auth.user.email || "";
  };

  /** Descarga el correo ya armado (.eml), con la Solicitud y el presupuesto como adjuntos separados. */
  const handleSend = async () => {
    if (!data) return;

    setSending(true);
    try {
      const pdf = { fileName: ocRequestPdfFileName(data), blob: await buildBlob() };
      const budget = quotation.status === "ready" ? quotation.file : null;
      const eml = await buildDraftEml({
        to: recipientEmail.trim(),
        subject: ocRequestEmailSubject(data),
        body: ocRequestEmailBody(data, { senderName: await loadSenderName(), withQuotation: !!data.quotation }),
        attachments: budget ? [pdf, budget] : [pdf],
      });
      await downloadOCRequestPdf(eml, pdf.fileName.replace(/\.pdf$/i, "") + ".eml", { status: "unsupported" });

      rememberMethod("email");
      if (budget) {
        toast.success("Correo preparado: ábrelo desde tus descargas y presiona «Enviar».");
      } else {
        toast.warning("Correo preparado SIN presupuesto. Adjúntalo a mano antes de enviar.", { duration: 10_000 });
      }
      await registerIssue();
      onOpenChange(false);
      onSent?.();
    } catch (err: any) {
      console.error("Error al preparar el correo de la Solicitud de OC:", err);
      toast.error(`No se pudo preparar el correo: ${err?.message ?? "error"}. Usa «Descargar» y adjunta los archivos a mano.`);
    } finally {
      setSending(false);
    }
  };

  const runAction = (action: ShareAction) => {
    if (action === "email") void handleSend();
    else void handleDownload(action);
  };

  /** Con "Solicitar OC" primero se advierte; la acción corre desde el clic de "Confirmar". */
  const requestAction = (action: ShareAction) => {
    if (action === "email" && !isValidEmail()) {
      toast.error("Ingresa un correo válido");
      return;
    }
    if (onIssue) setConfirmAction(action);
    else runAction(action);
  };

  const busy = sending || downloading;
  const preparingQuotation = quotation.status === "loading";
  const actionsDisabled = busy || (requireMigoChoice && migoChoice === null);
  // Descargar y enviar esperan a que termine de bajar la cotización: la llevan adjunta.
  const downloadDisabled = actionsDisabled || preparingQuotation;
  const willZip = !!data?.quotation && quotation.status !== "failed";

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className={onIssue ? "max-w-lg max-h-[90vh] overflow-y-auto" : "max-w-md"}>
        <DialogHeader>
          <DialogTitle>{onIssue ? "Solicitar OC" : "Compartir Solicitud de OC"}</DialogTitle>
        </DialogHeader>

        {onIssue && data && <OCRequestIssueSummary data={data} />}

        <div className="space-y-2">
          <Label htmlFor="oc-request-share-email">Correo del destinatario</Label>
          <Input
            id="oc-request-share-email"
            type="email"
            placeholder="nombre@empresa.cl"
            value={recipientEmail}
            onChange={(e) => setRecipientEmail(e.target.value)}
            disabled={busy}
            autoFocus
          />
          <p className="text-xs text-muted-foreground">
            «Enviar por correo» descarga el correo ya armado con los archivos adjuntos: ábrelo y presiona «Enviar» en Outlook.
            {willZip && " «Descargar ZIP» entrega la Solicitud de OC y la cotización comprimidas."}
          </p>
        </div>

        {requireMigoChoice && (
          <div className="space-y-2">
            <Label>Migo</Label>
            <div className="flex gap-2">
              <Button
                type="button"
                variant={migoChoice === "con" ? "default" : "outline"}
                onClick={() => handleMigoChoice("con")}
                disabled={busy}
                className="flex-1"
              >
                Con Migo
              </Button>
              <Button
                type="button"
                variant={migoChoice === "sin" ? "default" : "outline"}
                onClick={() => handleMigoChoice("sin")}
                disabled={busy}
                className="flex-1"
              >
                Sin Migo
              </Button>
            </div>
            {migoChoice === null && (
              <p className="text-xs text-muted-foreground">
                Elige una opción para habilitar la descarga o el envío.
              </p>
            )}
          </div>
        )}

        <DialogFooter className="flex-col sm:flex-row gap-2 sm:gap-2">
          <Button
            variant={lastMethod === "download" ? "default" : "outline"}
            onClick={() => requestAction("direct")}
            disabled={downloadDisabled}
            className="w-full sm:w-auto"
          >
            {downloading || preparingQuotation ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Download className="h-4 w-4 mr-1" />}
            {preparingQuotation ? "Preparando cotización…" : willZip ? "Descargar ZIP" : "Descargar PDF"}
          </Button>
          <Button
            variant={lastMethod === "email" ? "default" : "outline"}
            onClick={() => requestAction("email")}
            disabled={downloadDisabled}
            className="w-full sm:w-auto"
          >
            {sending ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Mail className="h-4 w-4 mr-1" />}
            Enviar por correo
          </Button>
        </DialogFooter>

        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto p-0 text-xs text-muted-foreground self-center"
          onClick={() => requestAction("picker")}
          disabled={downloadDisabled}
        >
          Elegir carpeta para guardar…
        </Button>

        <AlertDialog open={confirmAction !== null} onOpenChange={(o) => { if (!o) setConfirmAction(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Vas a crear la solicitud de OC, esto no se puede reversar</AlertDialogTitle>
              <AlertDialogDescription>
                {confirmAction === "email"
                  ? `Se enviará a ${recipientEmail.trim()} y la solicitud pasará a "Solicitudes de OC".`
                  : 'Se descargará el archivo y la solicitud pasará a "Solicitudes de OC".'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={() => { if (confirmAction) runAction(confirmAction); }}>
                Confirmar
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
