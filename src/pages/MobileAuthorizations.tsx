import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { ChevronRight, Home, RefreshCw } from "lucide-react";
import { AuthorizationDetailSheet } from "@/components/mobile/AuthorizationDetailSheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/useAuth";
import { useEconomicIndicators } from "@/hooks/useEconomicIndicators";
import { loadPendingAuthorizations, type AuthorizationItem, type LocalOption } from "@/lib/pendingAuthorizations";
import { clearReturnPath } from "@/lib/returnPath";
import { cn, formatCLP } from "@/lib/utils";

type Kind = AuthorizationItem["kind"];

function ItemCard({ item, onOpen }: { item: AuthorizationItem; onOpen: () => void }) {
  const locals = item.allocations.length ? item.allocations.map((a) => a.contractName).join(", ") : item.localName;
  const detail = [item.category, item.supplierName, item.date ? format(parseISO(item.date), "dd MMM", { locale: es }) : item.year]
    .filter(Boolean)
    .join(" · ");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full rounded-xl border bg-card p-4 text-left shadow-sm active:bg-accent flex items-center gap-3"
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground truncate">{locals}</p>
        <p className="font-medium leading-snug line-clamp-2">{item.title}</p>
        <p className="text-xs text-muted-foreground truncate">{detail}</p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-lg font-bold">{formatCLP(item.amountClp)}</span>
          <Badge className={cn("text-white text-[10px]", item.status === "observed" ? "bg-red-500" : "bg-orange-500")}>
            {item.status === "observed" ? "Observada" : "Por autorizar"}
          </Badge>
        </div>
      </div>
      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** Vista de celular de "Solicita Autorización": ver y autorizar desde el iPhone. */
export default function MobileAuthorizations() {
  const { user, isAdmin, hasPermission } = useAuth();
  const { ufValue, loading: loadingUf } = useEconomicIndicators();
  const [items, setItems] = useState<AuthorizationItem[]>([]);
  const [locals, setLocals] = useState<LocalOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("capex");
  const [selected, setSelected] = useState<AuthorizationItem | null>(null);

  const load = useCallback(async () => {
    if (!(ufValue > 0)) return;
    setLoading(true);
    try {
      const data = await loadPendingAuthorizations(ufValue);
      setItems(data.items);
      setLocals(data.locals);
      setError(null);
    } catch (e) {
      console.error("Error al cargar las autorizaciones:", e);
      setError("No se pudo cargar. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setLoading(false);
    }
  }, [ufValue]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    clearReturnPath();
    // Nombre que propone el iPhone al "Agregar a pantalla de inicio".
    const previousTitle = document.title;
    document.title = "Autorizaciones";
    return () => { document.title = previousTitle; };
  }, []);

  // Al volver a la app en el iPhone, mostrar lo que haya llegado entretanto.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  const pendingCount = (k: Kind) => items.filter((i) => i.kind === k && i.status === "pending").length;
  const ofKind = items.filter((i) => i.kind === kind);
  const pending = ofKind.filter((i) => i.status === "pending");
  const observed = ofKind.filter((i) => i.status === "observed");
  const busy = loading || loadingUf;
  const errorMessage = !loadingUf && !(ufValue > 0)
    ? "No se pudo obtener el valor de la UF. Vuelve a abrir esta pantalla."
    : error;

  const section = (title: string, rows: AuthorizationItem[]) =>
    rows.length > 0 && (
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">
          {title} ({rows.length}) · {formatCLP(rows.reduce((sum, r) => sum + r.amountClp, 0))}
        </h2>
        {rows.map((item) => <ItemCard key={item.id} item={item} onOpen={() => setSelected(item)} />)}
      </section>
    );

  return (
    <div className="mx-auto max-w-xl min-h-[100dvh] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <header className="sticky top-0 z-10 border-b bg-background px-4 pt-3 pb-3 space-y-3">
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="icon" aria-label="Ir al Inicio">
            <Link to="/"><Home className="h-5 w-5" /></Link>
          </Button>
          <h1 className="flex-1 text-lg font-bold">Autorizaciones</h1>
          <Button variant="ghost" size="icon" aria-label="Actualizar" disabled={busy} onClick={() => void load()}>
            <RefreshCw className={cn("h-5 w-5", busy && "animate-spin")} />
          </Button>
        </div>
        <Tabs value={kind} onValueChange={(v) => setKind(v as Kind)}>
          <TabsList className="grid w-full grid-cols-2 h-11">
            <TabsTrigger value="capex" className="h-9">CAPEX ({pendingCount("capex")})</TabsTrigger>
            <TabsTrigger value="opex" className="h-9">OPEX ({pendingCount("opex")})</TabsTrigger>
          </TabsList>
        </Tabs>
      </header>

      <main className="px-4 py-4 space-y-6">
        {errorMessage && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{errorMessage}</p>
        )}
        {!isAdmin && !busy && (
          <p className="text-xs text-muted-foreground">Solo un administrador puede autorizar o rechazar.</p>
        )}
        {busy && items.length === 0 ? (
          <p className="py-12 text-center text-muted-foreground">Cargando…</p>
        ) : (
          <>
            {!errorMessage && pending.length === 0 && (
              <p className="py-8 text-center text-muted-foreground">No hay solicitudes {kind.toUpperCase()} por autorizar</p>
            )}
            {section("Pendientes", pending)}
            {section("Observadas", observed)}
          </>
        )}
      </main>

      <AuthorizationDetailSheet
        item={selected}
        locals={locals}
        ufValue={ufValue}
        isAdmin={isAdmin}
        canManage={isAdmin || hasPermission("purchase_orders", "edit")}
        userId={user?.id}
        onClose={() => setSelected(null)}
        onChanged={() => void load()}
      />
    </div>
  );
}
