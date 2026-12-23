-- Solicitudes de OC: cualquier perfil con permiso de gestionar OC puede avanzar la solicitud.
--
-- Problema: la única política de UPDATE sobre oc_requests ("Users can update their own OC
-- requests") solo deja actualizar a quien CREÓ la solicitud o a un admin. Un usuario con rol
-- "Equipo Desarrollo" (permiso `purchase_orders` edit/all asignado en Admin > Roles) sí puede
-- insertar la OC en purchase_orders, pero el UPDATE posterior que marca la solicitud como
-- "converted" (y las ediciones desde Ver/Editar Solicitud) afecta 0 filas si no la creó. RLS no
-- devuelve error en ese caso: la OC queda creada y la solicitud sigue "pending".
--
-- Solución: política ADITIVA (las políticas permisivas se combinan con OR). No se toca la
-- política existente: el creador y el admin conservan exactamente lo que ya tenían.
-- Mismo criterio que usan las políticas de purchase_orders (has_permission ya cubre 'all' y
-- admin internamente). Solo UPDATE: DELETE sigue siendo exclusivo del admin.
--
-- Reversión:
--   DROP POLICY IF EXISTS "OC managers can update OC requests" ON public.oc_requests;
--
-- NOTA MIGRACIÓN: archivo nuevo, idempotente. Aplicar únicamente al Supabase nuevo (rama `migration`).
-- No mergear a `main` sin confirmación de Matias.

DROP POLICY IF EXISTS "OC managers can update OC requests" ON public.oc_requests;
CREATE POLICY "OC managers can update OC requests"
ON public.oc_requests
FOR UPDATE
TO authenticated
USING (public.has_permission(auth.uid(), 'purchase_orders', 'edit'))
WITH CHECK (public.has_permission(auth.uid(), 'purchase_orders', 'edit'));
