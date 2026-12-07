-- Una OC no puede cargarse dos o más veces en un mismo local con el mismo monto.
--
-- Una OC puede ser multilocal: varias filas de purchase_orders con el MISMO order_number, cada una en
-- un contrato (local) distinto, incluso con el mismo monto en cada local. Un mismo local también puede
-- tener más de una línea de la misma OC si los montos son distintos. Lo que NO se permite es la misma OC,
-- en el mismo local, con el mismo monto: suma el monto dos veces (y el dashboard la mostraba como
-- "Multilocal"). Este índice lo impide en cualquier camino (carga masiva, Convertir solicitud, a mano).
-- El monto se compara en CLP redondeado a peso.
--
-- ANTES de aplicar: depurar las duplicadas existentes (eliminar la fila repetida). Si quedan, esta
-- migración se detiene con un mensaje claro y NO cambia nada.
--
-- NOTA MIGRACIÓN: archivo nuevo, idempotente. Aplicar únicamente al Supabase nuevo (rama `migration`).
-- No mergear a `main` sin confirmación de Matias.

DO $$
DECLARE
  dup_count integer;
BEGIN
  SELECT count(*) INTO dup_count FROM (
    SELECT 1
    FROM public.purchase_orders
    WHERE deleted_at IS NULL AND coalesce(btrim(order_number), '') <> '' AND contract_id IS NOT NULL
    GROUP BY order_number, contract_id, coalesce(round(amount_clp), 0)
    HAVING count(*) > 1
  ) d;

  IF dup_count > 0 THEN
    RAISE EXCEPTION 'Hay % OC cargadas más de una vez en el mismo local con el mismo monto. Depúralas antes de aplicar este índice.', dup_count;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_unique_order_per_contract
  ON public.purchase_orders (order_number, contract_id, (coalesce(round(amount_clp), 0)))
  WHERE deleted_at IS NULL AND contract_id IS NOT NULL AND btrim(order_number) <> '';
