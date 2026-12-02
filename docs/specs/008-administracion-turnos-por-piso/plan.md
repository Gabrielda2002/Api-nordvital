# Plan técnico — Administración de turnos por piso

La [especificación aprobada](spec.md) fija el comportamiento. Esta entrega no requiere cambios de esquema: reutiliza `turno_floors`, `turno_floor_services`, `turno_classifications`, `turnos_modulos.floor_id` y `turno_sedes_config.is_floor_routing_enabled` creados por la spec 007. No se ejecutan migraciones.

## 1. Contrato administrativo

| Método y ruta | Rol mínimo | Uso |
|---|---|---|
| `GET /turnos/admin/pisos?headquarterId=7` | Gestión | Lista pisos de la sede. |
| `POST /turnos/admin/pisos` | Administrador | Crea un piso. |
| `PUT /turnos/admin/pisos/:id` | Administrador | Edita código y nombre. |
| `DELETE /turnos/admin/pisos/:id` | Administrador | Elimina un piso sin referencias. |
| `GET /turnos/admin/pisos/:id/servicios` | Gestión | Lista ofertas y franjas del piso. |
| `PUT /turnos/admin/pisos/:id/servicios` | Administrador | Reemplaza el conjunto de ofertas del piso. |
| `GET /turnos/admin/clasificaciones` | Gestión | Lista activas e inactivas. |
| `POST /turnos/admin/clasificaciones` | Administrador | Crea una clasificación. |
| `PUT /turnos/admin/clasificaciones/:id` | Administrador | Edita nombre y estado. |
| `DELETE /turnos/admin/clasificaciones/:id` | Administrador | Elimina una clasificación sin turnos. |
| `GET /turnos/admin/sedes-config` | Gestión | Agrega `isFloorRoutingEnabled` a la respuesta existente. |
| `POST /turnos/admin/sedes-config` | Administrador | Acepta y valida `isFloorRoutingEnabled`. |
| `GET /turnos/admin/modulos` | Gestión | Agrega `floorId` a la respuesta existente. |
| `POST /turnos/admin/modulos` | Administrador | Acepta `floorId` opcional. |
| `PUT /turnos/admin/modulos/:id` | Administrador | Acepta `floorId` opcional y valida sesión activa. |

Formas de respuesta:

- Piso: `{ id, headquarterId, code, name }` en el listado; las altas y ediciones responden `{ message, piso }`.
- Ofertas del piso: `{ floorId, headquarterId, services: [{ serviceId, serviceName, opensAt, closesAt }] }`, con `opensAt` y `closesAt` en `HH:mm` o `null` para jornada completa.
- Reemplazo de ofertas: recibe `{ services: [{ serviceId, opensAt?, closesAt? }] }` como estado final del piso y responde con la misma forma que la consulta de ofertas.
- Clasificación: `{ id, code, name, isActive }`.
- Módulo: agrega `floorId: number | null`; no se agrega un objeto `floor` para no duplicar la fuente.
- Configuración de sede: agrega `isFloorRoutingEnabled: boolean`.
- `GET /turnos/atencion/opciones`: restringe módulos, sesiones activas, asignaciones y configuración pública a la sede del usuario autenticado. Cada módulo incluye `floorId` y `floor: { id, code, name } | null`.
- `GET /turnos/atencion/estado-actual`: `session.modulo` incluye el objeto `floor: { id, code, name } | null`, además de `floorId`.

Errores esperados: `400` para datos inválidos, `404` para sede, piso, servicio o clasificación inexistente, `409` para duplicados y bloqueos por sesiones o turnos sin resolver.

## 2. Servicios de administración

Crear dos servicios para mantener los controllers como orquestadores HTTP:

- `src/modules/turnos/services/turno-floor-admin.service.ts`.
- `src/modules/turnos/services/turno-classification-admin.service.ts`.

### Pisos, ofertas y enrutamiento

- `listFloors(headquarterId)`.
- `createFloor(input)`.
- `updateFloor(id, input)`.
- `deleteFloor(id)`.
- `getFloorServices(floorId)`.
- `replaceFloorServices(floorId, services)`.
- `assertCanChangeRoutingMode(headquarterId, nextValue)`.
- `assertModuleFloor(headquarterId, floorId, moduloId?)`.

Validaciones y transacciones:

- Normalizar código de piso con `trim` y mayúsculas; longitud máxima 20. Nombre con `trim`, entre 1 y 100 caracteres.
- Verificar duplicados de código por sede antes de guardar y traducir la violación de unicidad de MySQL a `409`.
- La sede de un piso no se modifica en `updateFloor`; solo código y nombre.
- `deleteFloor` rechaza si existen ofertas, módulos o turnos de cualquier fecha que referencien el piso.
- `replaceFloorServices` corre en una transacción `READ COMMITTED` con bloqueo pesimista de la sede y del piso:
  - Todos los servicios deben existir, estar activos y estar asignados a la sede (`site_services`).
  - Rechazar `serviceId` duplicados en el payload.
  - Aceptar horas `HH:mm` o `HH:mm:ss` y normalizarlas a `HH:mm:ss` para MySQL; devolver `HH:mm`.
  - Exigir ambas horas o ninguna; rechazar cierre menor o igual a apertura. No se admiten franjas que crucen medianoche.
   - Detectar ofertas retiradas. Rechazar si hay turnos `PENDIENTE`, `LLAMADO` o `EN_ATENCION` emitidos en el día operativo actual en ese piso y servicio, o si una sesión activa del piso usa ese servicio.
  - Reemplazar el conjunto completo dentro de la misma transacción; si algo falla, no se modifica ninguna oferta.
- `assertModuleFloor` valida que el piso exista y pertenezca a la sede del módulo. Si el módulo ya tiene una sesión activa, rechaza el cambio de piso. Si el enrutamiento está habilitado, exige que el piso destino tenga al menos una oferta.
- `assertCanChangeRoutingMode` bloquea el cambio si hay turnos sin resolver emitidos en la sede durante el día operativo actual (`America/Bogota`). Al habilitar, exige que todos los módulos activos tengan piso y que exista al menos un piso con una oferta. Al deshabilitar, no borra datos.
- Después de cada escritura que afecte las opciones del panel, invocar `notificarCambioSesiones(headquarterId)`.

### Clasificaciones

- `listClassifications()`.
- `createClassification(input)`.
- `updateClassification(id, input)`.
- `deleteClassification(id)`.

Validaciones:

- Normalizar el código con `trim` y mayúsculas; aceptar solo `[A-Z0-9_]`, entre 2 y 64 caracteres.
- Nombre con `trim`, entre 1 y 100 caracteres.
- Rechazar códigos duplicados con `409` antes de guardar y traducir la violación de unicidad de MySQL.
- El código es inmutable: si `PUT` incluye un código distinto, responder `400`.
- Desactivar una clasificación no borra turnos; la configuración pública ya filtra `isActive = true`.
- `deleteClassification` rechaza si existe cualquier turno con `classification_id`; si no hay turnos, elimina.

## 3. Configuración existente que se mantiene

- Al retirar un servicio de una sede o desactivarlo globalmente, filtrar los turnos sin resolver por `createdAt` usando `TurnoDayService.getRange()`. Mantener la validación de sesiones activas y la eliminación en cascada de ofertas al retirar la asignación de sede.
- `POST /turnos/admin/sedes-config` sigue aceptando `slug`, `latitude`, `longitude`, `geoRadiusMeters`, `isEnabled` y `averageServiceMinutes`; agrega `isFloorRoutingEnabled`.
- `site_services.floor_routing_cursor` es un cursor interno del reparto; no se expone ni se configura desde la administración.
- El `floorId` de cada pantalla de TV es configuración operativa del frontend; no se persiste desde esta API.

## 4. Cambios por archivo

- `src/modules/turnos/services/turno-floor-admin.service.ts`: pisos, ofertas, franjas y guardas de activación.
- `src/modules/turnos/services/turno-classification-admin.service.ts`: catálogo de clasificaciones.
- `src/modules/turnos/controllers/turnos-admin.controller.ts`: métodos de pisos, ofertas y clasificaciones; extensión de configuración de sede y módulos.
- `src/modules/turnos/routes/turnos-admin.routes.ts`: rutas nuevas y Swagger; lecturas para Gestión y escrituras con `administrador`.
- `src/modules/turnos/__tests__/turno-admin-floors.test.ts`: pruebas nuevas con ejecutor simulado y mocks, sin abrir conexión MySQL.
- No se modifican entidades ni migraciones.

## 5. Pruebas

- Pisos: alta válida, código duplicado en la misma sede, mismo código en otra sede, edición, cambio de sede rechazado, eliminación libre y eliminación bloqueada por oferta, módulo o turno.
- Clasificaciones: listado con inactivas, alta válida, código duplicado, código inválido, edición de nombre y estado, cambio de código rechazado, desactivación y eliminación bloqueada por turnos.
- Ofertas: servicio no asignado a la sede, servicio inactivo, `serviceId` duplicado, franja incompleta, cierre anterior a apertura, jornada completa, reemplazo atómico y retiro bloqueado por turno sin resolver o sesión activa.
- Módulos: `floorId` nulo, piso de otra sede, piso sin ofertas con enrutamiento habilitado y cambio de piso con sesión activa.
- Activación: `isFloorRoutingEnabled` en la respuesta, habilitación con módulo sin piso, habilitación sin ofertas, cambio de modo con turnos sin resolver y deshabilitación sin pérdida de datos.
- Verificación final: `npx tsc --noEmit`, `pnpm test` y `pnpm m:show` para confirmar que no se agregaron migraciones.

## 6. Activación y reversión

- Desplegar solo código; no hay DDL.
- La reversión retira las rutas y los servicios de administración. Los datos de pisos, ofertas, clasificaciones y asignaciones permanecen y siguen siendo compatibles con la spec 007.
- Antes de habilitar una sede: cargar pisos y ofertas, asignar todos los módulos activos, verificar panel y TV por piso y recién entonces activar `isFloorRoutingEnabled`.
- No habilitar sedes en producción ni ejecutar migraciones sin autorización.
