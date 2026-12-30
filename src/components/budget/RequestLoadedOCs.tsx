import { useEffect, useState } from "react";
import { fetchRequestLoads, type RequestLoad } from "@/lib/ocRequestLoads";
import { formatCLP } from "@/lib/utils";

/** OC cargadas a una solicitud, cada una con su Orden CO. No muestra nada si no hay. */
export const RequestLoadedOCs = ({ requestId }: { requestId: string }) => {
  const [loads, setLoads] = useState<RequestLoad[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoads([]);
    setFailed(false);
    fetchRequestLoads([requestId])
      .then((rows) => !cancelled && setLoads(rows || []))
      .catch((error) => {
        console.error("No se pudieron leer las OC de la solicitud:", error);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [requestId]);

  if (failed) return <p className="text-sm text-destructive">No se pudieron leer las OC cargadas.</p>;
  if (loads.length === 0) return null;

  return (
    <div>
      <p className="text-xs text-muted-foreground mb-1">OC cargadas</p>
      <ul className="border rounded-md divide-y text-sm" data-testid="request-loaded-ocs">
        {loads.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2">
            <span>
              OC <strong>{l.order_number}</strong> · {l.co_number ? `CO ${l.co_number}` : "sin Orden CO"}
            </span>
            <span className="whitespace-nowrap">{formatCLP(l.amount_clp)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
