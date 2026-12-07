-- Una OC no puede cargarse dos o más veces.
--
-- Una OC multilocal vive en varias filas de purchase_orders con el MISMO order_number, pero cada una
-- en un contrato DISTINTO. Dos filas activas con el mismo order_number en el mismo contrato son una
-- carga duplicada (suma el monto dos veces y el dashboard la mostraba como "Multilocal").
-- Este índice la impide en cualquier camino (carga masiva, Convertir solicitud, crear a mano).
--
-- ANTES de aplicar: correr diagnostico-oc-duplicadas.sql y depurar las duplicadas existentes
-- (eliminar la fila repetida). Si quedan duplicadas, esta migración se detiene con un mensaje claro
-- y NO cambia nada.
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
    GROUP BY order_number, contract_id
    HAVING count(*) > 1
  ) d;

  IF dup_count > 0 THEN
    RAISE EXCEPTION 'Hay % OC cargadas más de una vez en el mismo local. Depúralas antes de aplicar este índice (ver diagnostico-oc-duplicadas.sql).', dup_count;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_unique_order_per_contract
  ON public.purchase_orders (order_number, contract_id)
  WHERE deleted_at IS NULL AND contract_id IS NOT NULL AND btrim(order_number) <> '';
