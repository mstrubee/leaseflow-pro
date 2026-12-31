# Changelog

## [Unreleased] — rama `migration`

### «Enviar por correo» prepara un borrador de Outlook (2026-12-31)
- Descarga un correo (.eml) para OC@gplanet.cl con asunto, mensaje y firma del usuario, y la Solicitud de OC y el
  presupuesto como adjuntos separados. Se abre y se envía desde Outlook. Reemplaza el envío desde el servidor.
- El asunto lleva la línea y el local; el mensaje menciona el local y su CEBE.
- Después de enviar se cierra el cuadro, y también la ventana de la solicitud si se compartió desde ella.

### Al crear una solicitud desde la línea (2026-12-31)
- El presupuesto se recarga y muestra el estado "OC Solicitada" y el nuevo disponible.
- La descarga viene en ZIP con la cotización.
- El detalle de línea lista las cotizaciones adjuntas a sus solicitudes.

### Montos de las líneas en las solicitudes de OC (2026-12-31)
- Usan el monto que muestra el presupuesto (no el guardado) y muestran "Autorizado" y "Disponible" por separado.
- El detalle de línea muestra lo que cada solicitud realmente reserva (las antiguas aparecían en $0).

### Elegir el año del presupuesto al crear una solicitud (2026-12-31)
- "Nueva Solicitud de OC" (desde Órdenes de Compra y desde la ficha del contrato) y "Nueva OC" de Órdenes de Compra
  tienen el selector "Año del presupuesto". Antes solo se podía cambiar con el filtro "Año" de la pantalla de atrás.

### Solicitudes de OC: una OC por cada Orden CO (2026-12-30)
- Si los contratos de una solicitud CAPEX suman 2 o más Órdenes CO, se sube una OC (PDF, número y monto) por cada una.
  Muestra el tope de la Orden CO y avisa si queda pasada (no bloquea).
- La solicitud sigue pendiente hasta que las OC cubran el monto (o se cierre a mano) y solo reserva lo que falta.
- Con una sola Orden CO nada cambia en pantalla; la OC queda vinculada a ella. Las OC anteriores no cuentan en los topes.
- **Requiere** aplicar `20261231120000_purchase_orders_request_co_link.sql`; sin ella la app funciona como antes.

### Solicitudes de OC OPEX: paso "Solicitar OC" desde "Aprobadas" (2026-12-30)
- Al autorizar, la solicitud OPEX queda en "Solicita Autorización > OPEX > Aprobadas" y ya no pasa sola a "Solicitudes
  de OC". El botón "Solicitar OC" muestra la información, deja descargar o enviar por email y advierte que no se puede
  reversar; recién entonces pasa a "Solicitudes de OC".
- "Solicitar OC": admin y rol "Equipo Desarrollo" (permiso nuevo `oc_request_issue`). Las solicitudes anteriores no cambian.
- **Requiere** aplicar `20261230120000_oc_requests_issue_step.sql`; sin ella la app funciona como antes.

### Solicitudes de OC: reservan el monto de sus líneas y las marcan "OC Solicitada" (2026-12-29)
- Las Solicitudes pendientes no descontaban del disponible CAPEX en "+ Solicitud OC" ni en el árbol del presupuesto,
  y las líneas quedaban "Sin estado": se podía volver a pedir sobre ellas.
- Ahora descuentan en todos los selectores y en "Disp.", se vuelve a validar al guardar, y las líneas quedan en
  "OC Solicitada" (se libera al eliminar; pasa a "Con OC" al convertir). Las antiguas "Sin estado" se marcan al abrir
  el presupuesto CAPEX del local (usuario con permiso de editar presupuesto). Sin migración.

### Requerimientos de OC: eliminar pendientes; "Solicitar OC" siempre CAPEX (2026-12-29)
- Botón para eliminar un Requerimiento de OC Pendiente desde `/purchase-orders`, con el permiso nuevo "Eliminar
  requerimientos de OC pendientes" (Admin > Roles). Libera sus líneas CAPEX y borra plan de pagos y distribución.
- Corregido: "Solicitar OC" podía guardar como OPEX líneas CAPEX cuando el año visto no tenía CAPEX para el local.

### Autorizaciones desde el celular (2026-12-29)
- Nueva vista `/autorizar`: "Solicita Autorización" (CAPEX y OPEX) pensada para iPhone, para revisar, autorizar y
  rechazar. Usa las mismas reglas que el escritorio. Sin migración.

### Solicitudes de OC OPEX con autorización previa (2026-12-29)
- Las solicitudes OPEX nuevas pasan por "Solicita Autorización > OPEX" (autorizar confirmando el local, u observar y
  reenviar) antes de llegar a "Solicitudes de OC > OPEX". Ambas pestañas se separan en CAPEX y OPEX.
- El formato con QR solo se descarga con la solicitud autorizada; la página de verificación avisa si ya no lo está.
- "Nueva OC" y "Carga Masiva" quedan solo para admin.
- **Requiere** aplicar `20261229120000_oc_requests_opex_authorization.sql`; sin ella la app funciona como antes.

### OPEX — planificación del año siguiente y categorías por año (2026-10-20)
- Botón "Planificar Presupuesto 2027" en `/opex` (ADMIN): análisis por categoría, mes, local y proveedor, OPEX agregado
  (general o desde un contrato vigente), edición directa del monto general, exclusión (tarjado) de líneas con "Excluidas".
- Categorías por año: fusionar, renombrar y retirar **desde 2027** (el 2026 no se toca), con deshacer y el paso
  "Aplicar categorías 2027" después del cierre. Detalle, orden de aplicación y reversión en `docs/opex-categorias-2027.md`.
- Los selectores de OC, proveedores, plantilla y carga Excel de presupuesto muestran solo las categorías vigentes en el
  año de la fecha de la OC; un trigger en `purchase_orders` lo exige en la base. Mensajes de error en español.
- Planificación: buscador de categorías con selección acumulada, retiros separados de las fusiones y edición de una
  fusión (nombre, agregar y quitar categorías) con deshacer de la fusión completa.
- Deshacer una fusión o renombre siempre se permite antes de "Aplicar categorías 2027": los montos de la categoría creada
  (OPEX agregado, OC, presupuesto, adicionales, proveedores) vuelven a la categoría original que se elija en un diálogo.
- Planificación: las OC OPEX del año base que no tenían categoría (fila "Sin categoría", que no se podía fusionar ni editar)
  se cuentan ahora en «Obras Civiles (en General)», solo para planificar: la OC no se modifica. En "Líneas" cada
  OC lo indica (la fila de la categoría no lleva leyenda). Sin migración.
- Planificación, "Por categoría": las columnas «Categoría» y «Total 2027» ordenan al hacer clic (A-Z / Z-A y mayor a
  menor / menor a mayor). Por defecto, alfabético; "Sin categoría" siempre al final.
- Desde 2027 una OC de OPEX no puede crearse (ni quedar) sin categoría: lo exige un trigger en la base y los formularios
  (crear y editar OC, convertir solicitud). La importación masiva de OC (Excel de SAP, sin categoría) pide elegir una
  categoría para toda la importación y la asigna a las OC con fecha desde 2027; las anteriores se importan igual que antes.
- Migraciones nuevas: `20261016120000`, `20261016180000`, `20261020120000`, `20261021120000`, `20261021180000`, `20261106120000`.

### Etapa 5 — Refactoring (2026-06-29)
- Eliminado sistema visual de permisos Lovable-era: `SelectableElement`, `FloatingPermissionSelector`, `PermissionSelectionContext`
- Limpiados 11 archivos de imports y wrappers vacíos (-834 líneas)
- Eliminada página `Welcome.tsx` que no tenía ruta en el router

### Etapa 3 — Datos (2026-06-29)
- Eliminadas 5 tablas `geoloc_sync_*` de la DB oficial (artefactos del sync Lovable, todas vacías)

### Etapa 2 — Infraestructura (2026-06-29)
- Eliminados `GeoLocSyncDialog` y `useGeoLocSync`: dependencias funcionales de Lovable via `window.parent.postMessage`
- Eliminado botón "Ver Backend" que apuntaba al Supabase de Lovable
- `.env` / `.env.production` removidos del tracking de Git, añadidos a `.gitignore`
- Creado `.env.example` con variables documentadas
- `lovable-tagger` removido de devDependencies y `vite.config.ts`
- Claves localStorage `lovable.*` renombradas a `geoplanet.*`
- `StorageMonitor`: "Lovable Cloud" → "Supabase"
- `googleDriveOAuth`: eliminadas URLs `lovable.app` y `lovableproject.com`
- `bun.lock` / `bun.lockb` eliminados (proyecto usa npm)
- `tmp-patent-upload-probe.txt` eliminado del repo
- `package.json` name: `"vite_react_shadcn_ts"` → `"leaseflow-pro"`

### Sistema de Roles (2026-06-29)
- `hasPermission` implementado en `TeamKPIDashboard` con visibilidad por sub-KPI
- Renombre sistemático "perfil de permisos" → "Rol" en toda la UI
- `ProfileManager.tsx` renombrado a `RoleManager.tsx`
- Corregido bug de asignación de roles: política RLS faltante en tabla `profiles`
- `RoleManager` ahora se refresca automáticamente tras guardar un usuario
- Selector de rol de plantilla ahora visible para todos los usuarios (incluyendo admin)
- Removido selector `app_role` (admin/user/operador_terreno) de `UserFormDialog`
- Removido badge de `app_role` del listado de usuarios en AdminPanel
- Removido botón "Ver Backend" del AdminPanel
