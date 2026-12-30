-- Solicitudes de OC OPEX: paso "Solicitar OC" entre "Aprobadas" y "Solicitudes de OC".
--
-- Antes: al autorizar una OPEX, pasaba directo a "Solicitudes de OC". Desde ahora:
--   * Una OPEX autorizada queda en "Solicita Autorización > OPEX > Aprobadas" (oc_requested_at vacío).
--   * Al descargar o enviar el formato con "Solicitar OC" se registra oc_requested_at y pasa a
--     "Solicitudes de OC". No se puede reversar (ni siquiera el admin; el admin sí puede eliminar).
--   * "Solicitar OC": admin o permiso `oc_request_issue` (se asigna aquí al rol "Equipo Desarrollo").
--   * Si cambia el monto o el proveedor, sigue volviendo a autorización (regla previa) y, al
--     aprobarse de nuevo, hay que volver a "Solicitar OC": el documento anterior ya no vale.
--
-- Solicitudes que ya existen: quedan como ya solicitadas (el DEFAULT las rellena al agregar la columna,
-- sin disparar triggers), así que siguen en "Solicitudes de OC". CAPEX nace siempre solicitada.
--
-- Reversión:
--   ALTER TABLE public.oc_requests DROP COLUMN oc_requested_at, DROP COLUMN oc_requested_by;
--   (y volver a crear guard_oc_request_authorization como en 20261229120000)
--   DELETE FROM public.user_permissions WHERE resource = 'oc_request_issue';
--   DELETE FROM public.profile_template_permissions WHERE resource = 'oc_request_issue';
--
-- NOTA: archivo nuevo, idempotente. Requiere 20261229120000. Aplicar solo en la DB oficial (ilcumthwzhmtumaklgvo).

ALTER TABLE public.oc_requests
  ADD COLUMN IF NOT EXISTS oc_requested_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS oc_requested_by uuid;

CREATE OR REPLACE FUNCTION public.guard_oc_request_authorization()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_admin boolean;
  v_is_opex boolean;
  v_amount_changed boolean;
  v_supplier_changed boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- OPEX = su presupuesto es OPEX, o no tiene presupuesto ni línea CAPEX.
  IF NEW.budget_id IS NOT NULL THEN
    SELECT b.budget_type::text = 'opex' INTO v_is_opex
      FROM public.contract_budgets b WHERE b.id = NEW.budget_id;
    v_is_opex := coalesce(v_is_opex, false);
  ELSE
    v_is_opex := NEW.budget_line_id IS NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.authorization_status := CASE WHEN v_is_opex THEN 'pending' ELSE 'approved' END;
    NEW.observation_note := NULL;
    NEW.observed_at := NULL;
    NEW.observed_by := NULL;
    NEW.authorized_at := NULL;
    NEW.authorized_by := NULL;
    NEW.oc_requested_at := CASE WHEN v_is_opex THEN NULL ELSE now() END;
    NEW.oc_requested_by := NULL;
    RETURN NEW;
  END IF;

  v_is_admin := public.has_role(auth.uid(), 'admin'::app_role);

  IF NEW.authorization_status IS DISTINCT FROM OLD.authorization_status THEN
    IF NOT v_is_admin AND NOT (OLD.authorization_status = 'observed' AND NEW.authorization_status = 'pending') THEN
      RAISE EXCEPTION 'Solo un administrador puede autorizar u observar una solicitud de OC'
        USING ERRCODE = '42501';
    END IF;
  ELSIF NOT v_is_admin AND (
       NEW.observation_note IS DISTINCT FROM OLD.observation_note
    OR NEW.observed_at IS DISTINCT FROM OLD.observed_at
    OR NEW.observed_by IS DISTINCT FROM OLD.observed_by
    OR NEW.authorized_at IS DISTINCT FROM OLD.authorized_at
    OR NEW.authorized_by IS DISTINCT FROM OLD.authorized_by
  ) THEN
    RAISE EXCEPTION 'Solo un administrador puede modificar la autorización de una solicitud de OC'
      USING ERRCODE = '42501';
  END IF;

  -- "Solicitar OC": se marca una sola vez, sobre una solicitud ya autorizada, y nunca se desmarca.
  IF NEW.oc_requested_at IS DISTINCT FROM OLD.oc_requested_at
     OR NEW.oc_requested_by IS DISTINCT FROM OLD.oc_requested_by
  THEN
    IF OLD.oc_requested_at IS NOT NULL OR NEW.oc_requested_at IS NULL THEN
      RAISE EXCEPTION 'La Solicitud de OC ya fue creada y no se puede reversar'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (v_is_admin OR public.has_permission(auth.uid(), 'oc_request_issue', 'edit')) THEN
      RAISE EXCEPTION 'No tienes permiso para Solicitar OC'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.authorization_status <> 'approved' OR NEW.authorization_status <> 'approved' THEN
      RAISE EXCEPTION 'La solicitud de OC todavía no está autorizada'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.oc_requested_at := now();
    NEW.oc_requested_by := auth.uid();
  END IF;

  -- Cambio de monto o proveedor en una OPEX aprobada y aún sin OC: vuelve a autorización.
  -- En pesos se compara el monto en pesos; en UF, el monto en UF. El proveedor se compara por nombre
  -- (borrar la ficha de un proveedor deja el nombre en la solicitud y no cuenta como cambio).
  IF OLD.authorization_status = 'approved' AND NEW.authorization_status = 'approved'
     AND NEW.status <> 'converted'
     AND (NEW.opex_master_id IS NOT NULL OR OLD.authorized_at IS NOT NULL OR (NEW.budget_id IS NOT NULL AND v_is_opex))
  THEN
    IF NEW.input_currency = 'UF' OR OLD.amount_clp IS NULL THEN
      v_amount_changed := round(NEW.amount_uf::numeric, 2) IS DISTINCT FROM round(OLD.amount_uf::numeric, 2);
    ELSE
      v_amount_changed := round(NEW.amount_clp::numeric) IS DISTINCT FROM round(OLD.amount_clp::numeric);
    END IF;
    v_supplier_changed :=
      lower(btrim(coalesce(NEW.supplier_name, ''))) IS DISTINCT FROM lower(btrim(coalesce(OLD.supplier_name, '')));
    IF v_amount_changed OR v_supplier_changed THEN
      NEW.authorization_status := 'pending';
    END IF;
  END IF;

  IF NEW.authorization_status IS DISTINCT FROM OLD.authorization_status THEN
    -- Todo cambio de autorización obliga a volver a "Solicitar OC".
    NEW.oc_requested_at := NULL;
    NEW.oc_requested_by := NULL;
    IF NEW.authorization_status = 'approved' THEN
      NEW.authorized_at := now();
      NEW.authorized_by := auth.uid();
      NEW.observation_note := NULL;
      NEW.observed_at := NULL;
      NEW.observed_by := NULL;
    ELSIF NEW.authorization_status = 'observed' THEN
      NEW.observed_at := now();
      NEW.observed_by := auth.uid();
      NEW.authorized_at := NULL;
      NEW.authorized_by := NULL;
    ELSE
      NEW.observation_note := NULL;
      NEW.observed_at := NULL;
      NEW.observed_by := NULL;
      NEW.authorized_at := NULL;
      NEW.authorized_by := NULL;
    END IF;
  END IF;

  IF NEW.status = 'converted' AND OLD.status IS DISTINCT FROM 'converted' THEN
    IF NEW.authorization_status <> 'approved' THEN
      RAISE EXCEPTION 'La solicitud de OC todavía no está autorizada'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.oc_requested_at IS NULL THEN
      RAISE EXCEPTION 'Falta "Solicitar OC" antes de cargar la OC de esta solicitud'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_oc_request_authorization() FROM PUBLIC, anon;

-- Permiso "Solicitar OC" para el rol "Equipo Desarrollo" y para quienes ya lo tienen asignado.
-- Quienes reciban el rol más adelante lo heredan desde la plantilla.
INSERT INTO public.profile_template_permissions (profile_id, resource, permission)
SELECT t.id, 'oc_request_issue', 'edit'
  FROM public.user_profile_templates t
 WHERE lower(btrim(t.name)) IN ('equipo desarrollo', 'equipo de desarrollo')
ON CONFLICT (profile_id, resource) DO UPDATE SET permission = EXCLUDED.permission;

INSERT INTO public.user_permissions (user_id, resource, permission)
SELECT p.id, 'oc_request_issue', 'edit'::public.permission_type
  FROM public.profiles p
  JOIN public.user_profile_templates t ON t.id = p.profile_template_id
 WHERE lower(btrim(t.name)) IN ('equipo desarrollo', 'equipo de desarrollo')
ON CONFLICT (user_id, resource) DO UPDATE SET permission = EXCLUDED.permission;

NOTIFY pgrst, 'reload schema';
