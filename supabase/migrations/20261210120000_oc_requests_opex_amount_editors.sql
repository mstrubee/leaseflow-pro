-- Solicitudes de OC OPEX: el permiso "Editar montos OC OPEX" (resource `opex_edit_amounts`) permite
-- actualizar el monto de una Solicitud OPEX aunque quien edita no la haya creado.
--
-- Contexto: la política original de UPDATE sobre oc_requests solo deja actualizar al creador o a un admin
-- (y 20261207130000 agregó a quien tiene `purchase_orders` edit). Sin esta política, un usuario con el
-- permiso nuevo pero sin `purchase_orders` edit no podría guardar el cambio: RLS no devuelve error, afecta
-- 0 filas.
--
-- Alcance: solo Solicitudes OPEX (misma definición que la pantalla: sin presupuesto CAPEX y con categoría
-- OPEX en opex_master_id). Los Requerimientos de OC (oc_quotations) son solo CAPEX y no cambian.
-- has_permission() ya cubre el permiso 'all' y al admin internamente.
-- RLS no permite restringir por columna: quien tiene el permiso puede actualizar cualquier campo de esas
-- solicitudes, igual que el creador. La pantalla solo expone la edición del monto.
--
-- Política ADITIVA (las permisivas se combinan con OR): no se toca ninguna política existente. DELETE sigue
-- siendo exclusivo del admin.
--
-- Reversión:
--   DROP POLICY IF EXISTS "OPEX amount editors can update OPEX OC requests" ON public.oc_requests;
--
-- NOTA: archivo nuevo, idempotente. Aplicar solo en la DB oficial (ilcumthwzhmtumaklgvo). El permiso en
-- sí no necesita migración: user_permissions.resource es texto libre.

DROP POLICY IF EXISTS "OPEX amount editors can update OPEX OC requests" ON public.oc_requests;
CREATE POLICY "OPEX amount editors can update OPEX OC requests"
ON public.oc_requests
FOR UPDATE
TO authenticated
USING (
  budget_id IS NULL
  AND opex_master_id IS NOT NULL
  AND public.has_permission(auth.uid(), 'opex_edit_amounts', 'edit')
)
WITH CHECK (
  budget_id IS NULL
  AND opex_master_id IS NOT NULL
  AND public.has_permission(auth.uid(), 'opex_edit_amounts', 'edit')
);
