-- Solicitudes de OC OPEX: pasan por "Solicita Autorización" antes de llegar a "Solicitudes de OC".
--
-- Antes: el OK de una solicitud OPEX se daba a mano, por correo. Desde ahora:
--   * Toda solicitud OPEX nueva nace 'pending' (la base lo fuerza, venga de donde venga).
--   * Solo un admin la autoriza ('approved') u observa ('observed').
--   * Una observada se puede volver a enviar ('pending') después de corregirla.
--   * Si cambia el monto o el proveedor de una OPEX ya aprobada y aún no convertida, vuelve a 'pending'.
--   * Ninguna solicitud sin aprobar puede marcarse como convertida en OC.
--
-- Solicitudes que ya existen: quedan 'approved' (su OK ya se dio por correo). CAPEX siempre 'approved':
-- su autorización ocurre antes, sobre la línea de presupuesto.
--
-- Sin usuario (auth.uid() NULL: service_role, SQL Editor, migraciones) no se restringe nada.
--
-- Reversión:
--   DROP TRIGGER IF EXISTS trg_oc_requests_authorization ON public.oc_requests;
--   DROP FUNCTION IF EXISTS public.guard_oc_request_authorization();
--   ALTER TABLE public.oc_requests DROP COLUMN authorization_status, DROP COLUMN observation_note,
--     DROP COLUMN observed_at, DROP COLUMN observed_by, DROP COLUMN authorized_at, DROP COLUMN authorized_by;
--   (y volver a crear verify_oc_request como en 20260915090000)
--
-- NOTA: archivo nuevo, idempotente. Aplicar solo en la DB oficial (ilcumthwzhmtumaklgvo).

ALTER TABLE public.oc_requests
  ADD COLUMN IF NOT EXISTS authorization_status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS observation_note text,
  ADD COLUMN IF NOT EXISTS observed_at timestamptz,
  ADD COLUMN IF NOT EXISTS observed_by uuid,
  ADD COLUMN IF NOT EXISTS authorized_at timestamptz,
  ADD COLUMN IF NOT EXISTS authorized_by uuid;

ALTER TABLE public.oc_requests DROP CONSTRAINT IF EXISTS oc_requests_authorization_status_check;
ALTER TABLE public.oc_requests
  ADD CONSTRAINT oc_requests_authorization_status_check
  CHECK (authorization_status IN ('pending', 'observed', 'approved'));

-- SECURITY DEFINER: necesita leer el tipo de presupuesto aunque las políticas de quien guarda no lo dejen.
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

  IF NEW.status = 'converted' AND OLD.status IS DISTINCT FROM 'converted' AND NEW.authorization_status <> 'approved' THEN
    RAISE EXCEPTION 'La solicitud de OC todavía no está autorizada'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_oc_request_authorization() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_oc_requests_authorization ON public.oc_requests;
CREATE TRIGGER trg_oc_requests_authorization
  BEFORE INSERT OR UPDATE ON public.oc_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_oc_request_authorization();

-- La verificación pública (QR) informa además si la solicitud sigue autorizada: un documento descargado
-- y después observado, o modificado, no puede verse como vigente. Cambia el tipo de retorno, por eso DROP.
DROP FUNCTION IF EXISTS public.verify_oc_request(uuid, text);
CREATE FUNCTION public.verify_oc_request(p_id uuid, p_code text)
RETURNS TABLE (
  is_valid boolean,
  request_number text,
  sequence_number integer,
  request_date date,
  amount_clp numeric,
  project_name text,
  line_name text,
  supplier_name text,
  status text,
  authorization_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.oc_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM public.oc_requests r WHERE r.id = p_id;

  IF NOT FOUND OR v_row.verification_code IS NULL OR v_row.verification_code <> upper(trim(p_code)) THEN
    RETURN QUERY SELECT false, NULL::text, NULL::integer, NULL::date, NULL::numeric, NULL::text, NULL::text,
      NULL::text, NULL::text, NULL::text;
    RETURN;
  END IF;

  RETURN QUERY SELECT
    true,
    v_row.request_number::text,
    v_row.sequence_number,
    v_row.request_date::date,
    v_row.amount_clp::numeric,
    v_row.project_name::text,
    v_row.line_name::text,
    v_row.supplier_name::text,
    v_row.status::text,
    v_row.authorization_status;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_oc_request(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_oc_request(uuid, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
