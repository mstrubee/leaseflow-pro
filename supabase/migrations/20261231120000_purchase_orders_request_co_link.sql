-- Varias OC por Solicitud de OC, cada una asociada a una Orden CO.
--
-- Hasta ahora una solicitud solo podía apuntar a UNA OC (oc_requests.purchase_order_id) y las
-- Órdenes CO quedaban como texto en la solicitud. Ahora cada OC guarda de qué solicitud viene y a
-- qué Orden CO se carga, para sumar lo gastado contra el tope de la CO.
--
--  * co_number es una copia: si la Orden CO se borra del contrato, la OC conserva el número.
--  * Las OC anteriores quedan con los tres campos en NULL (no cuentan contra ningún tope).
--
-- Idempotente. Aplicar solo al Supabase nuevo (rama `migration`). No mergear a `main`.
-- No necesita GRANT: son columnas nuevas en una tabla existente y rigen sus políticas RLS.

ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS oc_request_id uuid REFERENCES public.oc_requests(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS co_order_id uuid REFERENCES public.contract_co_orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS co_number text;

CREATE INDEX IF NOT EXISTS idx_purchase_orders_oc_request
  ON public.purchase_orders (oc_request_id) WHERE oc_request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_purchase_orders_co_order
  ON public.purchase_orders (co_order_id) WHERE co_order_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
