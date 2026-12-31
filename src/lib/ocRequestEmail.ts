import { fileToBase64 } from "@/lib/fileBase64";
import type { OCRequestShareData } from "@/lib/ocRequestShare";

/**
 * Correo de la Solicitud de OC como borrador .eml: al abrirlo, Outlook de escritorio lo muestra
 * listo para enviar. Una página web no puede abrir el correo del usuario y adjuntarle archivos.
 */

export const OC_REQUEST_EMAIL_TO = "OC@gplanet.cl";

export interface EmlAttachment {
  fileName: string;
  blob: Blob;
}

export interface OCRequestEmailLocal {
  name: string;
  cebe?: string | null;
}

/** Lo que el correo necesita de los datos de la solicitud. */
export type OCRequestEmailData = Pick<
  OCRequestShareData,
  "lines" | "contractNames" | "contractCebe" | "cebeByCompany" | "emailLocals"
>;

const listInSpanish = (items: string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}` : items[0] ?? "";

/** Locales de la solicitud con su CEBE, sin repetir la palabra "Local" si el nombre ya la trae. */
function localsOf(data: OCRequestEmailData): OCRequestEmailLocal[] {
  const bare = (name: string) => name.trim().replace(/^local\s+/i, "");
  if (data.emailLocals?.length) return data.emailLocals.map((l) => ({ ...l, name: bare(l.name) }));

  const names = [...new Set(data.contractNames.filter(Boolean))];
  const lineCebes = (contractName: string | null) =>
    [...new Set(
      data.lines
        .filter((l) => contractName === null || l.contractName === contractName)
        .map((l) => l.cebe)
        .filter(Boolean),
    )].join(", ");
  return names.map((name) => ({
    name: bare(name),
    cebe: names.length > 1
      ? lineCebes(name)
      : data.contractCebe || data.cebeByCompany?.map((c) => c.cebes).join(", ") || lineCebes(null),
  }));
}

/** La primera línea es la principal (desde la que se creó la solicitud). */
export function ocRequestEmailSubject(data: OCRequestEmailData): string {
  const lines = [...new Set(data.lines.map((l) => l.lineName))];
  const locals = localsOf(data).map((l) => l.name);
  const where = locals.length ? `, ${locals.length > 1 ? "Locales" : "Local"} ${listInSpanish(locals)}` : "";
  return `Solicitud OC - ${lines[0] ?? ""}${lines.length > 1 ? " y Otros" : ""}${where}`;
}

export function ocRequestEmailBody(
  data: OCRequestEmailData,
  { senderName, withQuotation }: { senderName: string; withQuotation: boolean },
): string {
  const locals = localsOf(data);
  // Con varios locales se indica cuál, para que no se repitan ítems iguales sin distinguirse.
  const items = [...new Set(
    data.lines.map((l) => (locals.length > 1 && l.contractName ? `${l.lineName} (${l.contractName})` : l.lineName)),
  )];
  const attached = withQuotation ? "la Solicitud de OC y el presupuesto correspondiente" : "la Solicitud de OC correspondiente";
  const where = locals.length === 0
    ? ""
    : locals.length === 1
      ? ` al local ${locals[0].name}${locals[0].cebe ? `, CEBE ${locals[0].cebe}` : ""}`
      : ` a los locales ${listInSpanish(locals.map((l) => (l.cebe ? `${l.name} (CEBE ${l.cebe})` : l.name)))}`;
  return [
    "Estimados,",
    `Adjunto ${attached}${where}, para la generación de OC por el siguiente detalle:`,
    "",
    ...items.map((item) => `* ${item}`),
    "",
    "",
    "Saludos Cordiales.",
    "",
    senderName,
    "",
  ].join("\r\n");
}

const utf8Base64 = (text: string): string => {
  let binary = "";
  new TextEncoder().encode(text).forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
};

/** Cabecera con acentos (RFC 2047), en trozos cortos sin cortar caracteres. */
function encodeHeader(value: string): string {
  const chunks: string[] = [""];
  let bytes = 0;
  for (const char of value) {
    const size = new TextEncoder().encode(char).length;
    if (bytes + size > 45) {
      chunks.push("");
      bytes = 0;
    }
    chunks[chunks.length - 1] += char;
    bytes += size;
  }
  return chunks.map((chunk) => `=?UTF-8?B?${utf8Base64(chunk)}?=`).join("\r\n ");
}

/** Sin acentos ni comillas: algunas versiones de Outlook muestran mal esos nombres de adjunto. */
const safeFileName = (name: string): string =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._ ()-]/g, "_");

const wrap76 = (base64: string): string => base64.replace(/.{76}/g, "$&\r\n");

export async function buildDraftEml(draft: {
  to: string;
  subject: string;
  body: string;
  attachments: EmlAttachment[];
}): Promise<Blob> {
  const boundary = `----=_OC_${Date.now().toString(36)}`;
  const parts = [
    [
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      wrap76(utf8Base64(draft.body)),
    ].join("\r\n"),
  ];
  for (const { fileName, blob } of draft.attachments) {
    const name = safeFileName(fileName);
    const type = blob.type || "application/octet-stream";
    parts.push([
      `Content-Type: ${type}; name="${name}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${name}"`,
      "",
      wrap76(await fileToBase64(new File([blob], name, { type }))),
    ].join("\r\n"));
  }
  const message = [
    "X-Unsent: 1", // Outlook lo abre como borrador, no como correo recibido.
    `To: ${draft.to.replace(/[\r\n]/g, "")}`,
    `Subject: ${encodeHeader(draft.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    ...parts.map((part) => `--${boundary}\r\n${part}`),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return new Blob([message], { type: "message/rfc822" });
}
