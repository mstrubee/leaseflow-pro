-- Rol equipo_desarrollo: puede editar el MONTO de solicitudes de OC que sean OPEX
-- y estén pendientes (status = 'pending'). Admin y creador conservan lo que ya tenían.
--
-- Una solicitud es OPEX con el mismo criterio que usa el frontend
-- (OCRequestsList.deriveBudgetType): tiene opex_master_id, o su presupuesto
-- (contract_budgets) es de tipo 'opex'.
--
-- Reversible: DROP POLICY / DROP TRIGGER / DROP FUNCTION de los 3 objetos de abajo.

-- 1) ¿La solicitud es OPEX?
--    SECURITY DEFINER para no depender del RLS de contract_budgets.
CREATE OR REPLACE FUNCTION public.is_opex_oc_request(_budget_id uuid, _opex_master_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _opex_master_id IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM public.contract_budgets b
        WHERE b.id = _budget_id AND b.budget_type = 'opex'
      );
$$;

REVOKE ALL ON FUNCTION public.is_opex_oc_request(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_opex_oc_request(uuid, uuid) TO authenticated;

-- 2) Permiso de UPDATE (se suma, con OR, a la política existente "creador o admin").
DROP POLICY IF EXISTS "Equipo desarrollo can update pending OPEX OC requests" ON public.oc_requests;
CREATE POLICY "Equipo desarrollo can update pending OPEX OC requests"
ON public.oc_requests
FOR UPDATE
TO authenticated
USING (
  public.has_role(auth.uid(), 'equipo_desarrollo'::app_role)
  AND status = 'pending'
  AND public.is_opex_oc_request(budget_id, opex_master_id)
)
WITH CHECK (
  public.has_role(auth.uid(), 'equipo_desarrollo'::app_role)
  AND status = 'pending'
  AND public.is_opex_oc_request(budget_id, opex_master_id)
);

-- 3) RLS no puede limitar columnas: este trigger asegura que equipo_desarrollo
--    solo cambie amount_uf / amount_clp (updated_at lo maneja otro trigger).
--    No afecta a admins, al creador de la solicitud ni a service_role (auth.uid() NULL).
CREATE OR REPLACE FUNCTION public.restrict_equipo_desarrollo_oc_request_updates()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR public.has_role(auth.uid(), 'admin'::app_role)
     OR OLD.created_by = auth.uid() THEN
    RETURN NEW;
  END IF;

  IF public.has_role(auth.uid(), 'equipo_desarrollo'::app_role) THEN
    IF (to_jsonb(NEW) - 'amount_uf' - 'amount_clp' - 'updated_at')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'amount_uf' - 'amount_clp' - 'updated_at') THEN
      RAISE EXCEPTION 'El rol equipo desarrollo solo puede modificar el monto de solicitudes de OC OPEX'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_restrict_equipo_desarrollo_oc_request_updates ON public.oc_requests;
CREATE TRIGGER trg_restrict_equipo_desarrollo_oc_request_updates
BEFORE UPDATE ON public.oc_requests
FOR EACH ROW
EXECUTE FUNCTION public.restrict_equipo_desarrollo_oc_request_updates();
