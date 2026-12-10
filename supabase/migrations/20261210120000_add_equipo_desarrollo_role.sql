-- Nuevo rol "equipo_desarrollo" (se asigna desde Panel Admin > Usuarios).
-- Se comporta como un usuario normal (módulos según user_permissions); la única
-- diferencia es que puede editar el monto de solicitudes de OC OPEX pendientes
-- (ver migración siguiente).
--
-- IMPORTANTE: va en su propio archivo. Un valor de enum recién creado no puede
-- usarse en la misma transacción que lo crea.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'equipo_desarrollo';
