# Plan técnico propuesto — Atención de turnos por piso

La [especificación aprobada](spec.md) fija el comportamiento. La entrega se divide por flujos para migrar sin perder la atención en curso.

## 1. Catálogo y configuración

- Separar el enum de clasificación en un catálogo con código único y nombre visible. Sembrar las cinco opciones aprobadas, vincular los turnos existentes y conservar `NULL` históricos. Mantener el código textual de clasificación en la API y publicar las opciones activas para el formulario.
- Crear un catálogo de pisos por sede y relacionarlo con módulos y turnos. Asociar la oferta piso–servicio con su franja de emisión opcional, sin alterar el catálogo global de servicios. Validar que piso y servicio correspondan a la misma sede operativa.
- Usar hora local del día operativo (`America/Bogota`) e intervalos con inicio incluido y fin excluido. Diferenciar «servicio no ofrecido» de «servicio ofrecido sin franja».
- Preparar migraciones de pisos aditivas y coordinar el reemplazo del enum. No asignar módulos ni turnos históricos a un piso inventado: validar un mapeo por sede y coordinar el corte cuando no haya pendientes imposibles de ubicar.

### Preparación y corte por sede

1. Para la migración de clasificaciones, sacar de servicio la API anterior durante el corte. La migración verifica que ningún turno con código previo quede sin `classification_id` antes de eliminar el enum. Iniciar la API nueva antes de reabrir el servicio; la versión anterior no puede usar ese esquema. La reversión recrea el enum y rellena sus valores antes de retirar la llave foránea; se bloquea si hay códigos nuevos en uso.
2. Relevar una fila por módulo con **sede, código de módulo y piso**; una fila por oferta con **sede, piso, servicio y franja**, o sin horas para toda la jornada. Verificar que cada oferta corresponda a un servicio ya asignado a la sede. Confirmar horarios y cobertura con operación antes de cargar datos.
3. Mantener `floor_id` nulo para turnos y módulos previos hasta validar el mapeo real; esta tanda no cambia enrutamiento ni expone gestión de pisos. Antes de activar una sede, verificar que todos los módulos activos tengan piso, coordinar el corte de pendientes y configurar las TV. Ensayar las restricciones de horario en MySQL 8.0.16 o posterior, donde `CHECK` se aplica.

## 2. Emisión y transferencias

- Centralizar en un servicio la elegibilidad y el reparto de pisos. Reutilizar el criterio en emisión y transferencia, con preferencia por el piso actual solo en transferencia. Verificar la franja dentro de la operación, no solo al cargar las opciones del formulario.
- Resolver asignación y desempate de forma consistente ante solicitudes simultáneas. Usar pendientes del servicio y contar solo módulos activos con sesiones que puedan atenderlo. Si ninguno está activo, no dividir por cero ni bloquear la emisión; aplicar el reparto acordado sin capacidad activa.
- Separar la fecha original del ticket de la hora de ingreso a la cola. Reusar esta última en el despacho, la posición y la espera del piso. Persistir cambios de piso, servicio y nueva antigüedad en la misma transacción de transferencia.
- Después de confirmar una transferencia, actualizar el ticket y refrescar las colas que cambiaron. Registrar el piso del llamado en el historial para que mover un turno o un módulo no cambie el registro anterior.

### Activación y compatibilidad de la tanda 2

- `turno_sedes_config.is_floor_routing_enabled` inicia en `false`. No habilitarlo en ninguna sede hasta verificar mapeo, franjas, sesión de módulos y TV por piso de las tandas siguientes. No cambiar el modo con turnos pendientes o activos de esa sede.
- El **bloqueo de sede** que ya usan emisión y transferencia protege el cálculo compartido y el cursor persistido por sede–servicio. En empate, se elige el siguiente piso por ID desde el cursor y se vuelve al primero al agotar la lista.
- El ticket expone `floor` (`id`, `code`, `name`) y `queueEnteredAt`. La fecha original se conserva; si no hay fecha de ingreso registrada, se usa la de emisión. `ticket:actualizado` incluye servicio y piso tras la transferencia.
- Fuera de franja, la API rechaza una solicitud directa de emisión o transferencia aunque el formulario se haya cargado antes del cierre. No se cambia el catálogo ni se bloquea el llamado de pendientes previamente admitidos.

## 3. Panel de atención y TV

- Extender el estado de atención con identificador del pendiente, clasificación, servicio y conteos del conjunto elegible. Agrupar llamados y rellamados por turno y módulo dentro del día operativo. Mantener documento y celular fuera de las proyecciones de cola e historial.
- Reusar la transacción de reclamo para el llamado automático y manual. Para manual, verificar sesión, sede, piso, servicios y estado pendiente bajo el mismo control de concurrencia; mantener el bloqueo si el colaborador ya tiene un turno activo.
- Entregar documento y celular solo en la vista del turno en atención y al usuario asignado; no incluirlos en eventos.
- Extender el estado público de TV y los grupos de notificación para identificar el piso de manera explícita. Usar el piso del evento para historial y el piso vigente para activos/próximos. Coordinar con el frontend la configuración y suscripción de cada pantalla antes de activar sedes multipiso.

### Contrato del panel

- `GET /turnos/atencion/estado-actual`: `pendingQueue` conserva el orden del despacho e incluye `turnoId`, `serviceId`, `serviceName` y `classification` (`{ code, name }` o `null`). `pendingQueueCount` es el total para «Todas». Aplicar el filtro en la interfaz, usando `pendingQueueByClassification` para los conteos; la clasificación `null` representa turnos sin clasificación.
- `POST /turnos/atencion/accion`: `{ "action": "LLAMAR" }` es el llamado automático; `{ "action": "LLAMAR", "turnoId": 42 }` es manual. Un turno seleccionado que dejó de ser elegible devuelve `409`, sin llamar a otro en su lugar.
- `callHistory` lista `{ turnoId, ticketCode, callCount, lastCalledAt }` por módulo y día operativo, sin filtrar por colaborador. El contacto solo aparece en `turno.patient` al iniciar la atención y en `activeTurn.patient` mientras esté en atención para el responsable.

### Contrato de TV por piso

- `GET /turnos/tv/:slug/estado?floorId=22`: en sedes con enrutamiento por piso el parámetro es obligatorio y debe pertenecer a la sede; en sedes sin ese modo se omite y se conserva el comportamiento histórico. La respuesta incluye `floor` y `tvRoom`.
- `activeTurns` y `upcomingTurns` se filtran por el piso vigente del turno. Los próximos se ordenan por `COALESCE(queueEnteredAt, createdAt)`, por lo que una transferencia reinicia la antigüedad en destino.
- `recentCalls` se filtra por `turno_tracking.floor_id` del llamado, no por el piso actual del turno. Así una transferencia conserva en la pantalla de origen los llamados que ocurrieron allí.
- Cada TV se suscribe a `sede_<sede>_floor_<piso>_tv`. Las sedes sin enrutamiento conservan `sede_<sede>_tv`. Los eventos `turno:llamado`, `turno:rellamado`, `turno:retirado`, `turno:actualizado` y `cola:actualizada` incluyen `floorId` y solo se emiten a la sala del piso correspondiente, además de la sala general de la sede y la sala privada del ticket cuando aplica.
- Al transferir, la TV de origen recibe `turno:retirado` con el piso anterior y la de destino recibe `turno:actualizado` con el piso nuevo. `cola:actualizada` informa conteos del piso, no de toda la sede.

## Verificación y salida

- Ejecutar pruebas focalizadas, `pnpm test`, `npx tsc --noEmit` y `pnpm m:show`.
- Probar migración y concurrencia en MySQL de pruebas acordado; no ejecutar cambios de esquema ni usar datos de producción sin autorización.
- Verificar un flujo público, panel de atención y dos pantallas de pisos distintos. Comprobar límites de horario, reparto concurrente, doble reclamo, información personal y transferencias rechazadas sin cambios.
- El rollback de atención/TV puede retirar el consumo de los campos nuevos. Para retirar persistencia, verificar antes que el enum anterior no pierda clasificaciones nuevas y que los turnos activos puedan continuar; no degradar silenciosamente códigos ni pisos.
