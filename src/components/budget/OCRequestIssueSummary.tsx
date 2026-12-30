import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import type { OCRequestShareData } from "@/lib/ocRequestShare";

const clp = (value: number) => `$${Math.round(value).toLocaleString("es-CL")}`;
const day = (iso: string) => format(parseISO(iso), "dd MMM yyyy", { locale: es });

/** Lo que se va a solicitar, para revisarlo antes de "Solicitar OC". */
export function OCRequestIssueSummary({ data }: { data: OCRequestShareData }) {
  const rows: [string, string][] = [
    ["Local", data.contractNames.join(", ")],
    ["Fecha", day(data.requestDate)],
    ["Título", data.description],
    ["Proveedor", [data.supplierName, data.supplierRut].filter(Boolean).join(" · ")],
    ["Cotización", data.quotation ? data.quotation.fileName || "Adjunta" : ""],
  ];

  return (
    <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
      {rows.filter(([, value]) => value).map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4">
          <span className="text-muted-foreground">{label}</span>
          <span className="text-right font-medium break-words min-w-0">{value}</span>
        </div>
      ))}
      <div className="border-t pt-2 space-y-1">
        {data.lines.map((line, i) => (
          <div key={i} className="flex justify-between gap-4">
            <span className="min-w-0 break-words">
              {line.lineName}
              {data.lines.length > 1 && line.contractName ? ` — ${line.contractName}` : ""}
            </span>
            <span className="whitespace-nowrap">{clp(line.amountClp)}</span>
          </div>
        ))}
        <div className="flex justify-between gap-4 font-bold">
          <span>Total</span>
          <span>{clp(data.totalAmountClp)}</span>
        </div>
      </div>
      {data.payments.length > 0 && (
        <div className="border-t pt-2 space-y-1">
          <p className="text-muted-foreground">Plan de pagos</p>
          {data.payments.map((p, i) => (
            <div key={i} className="flex justify-between gap-4">
              <span className="min-w-0 break-words">{p.description}{p.dueDate ? ` (${day(p.dueDate)})` : ""}</span>
              <span className="whitespace-nowrap">{clp(p.amountClp)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
