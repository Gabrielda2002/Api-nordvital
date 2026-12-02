# Tareas — Administración de turnos por piso

**Estado:** implementada y verificada. Pendiente de revisión y despliegue autorizado.

1. **Pisos**
   - [x] Crear el servicio de administración con listado, alta, edición y eliminación de pisos.
   - [x] Validar sede, código único por sede, nombre y sede inmutable en la edición.
   - [x] Bloquear la eliminación si existen ofertas, módulos o turnos asociados.
   - [x] Exponer las rutas y el Swagger con acceso de lectura para Gestión y escritura para Administrador.
   - [x] Cubrir alta, duplicado, edición, cambio de sede y eliminación bloqueada con pruebas.

2. **Clasificaciones**
   - [x] Exponer el listado administrativo con activas e inactivas.
   - [x] Implementar alta con código normalizado y único.
   - [x] Implementar edición de nombre y estado, con código inmutable.
   - [x] Bloquear la eliminación si la clasificación tiene turnos.
   - [x] Verificar que desactivar la retire de la configuración pública sin afectar turnos históricos.
   - [x] Cubrir alta, duplicado, código inválido, cambio de código y eliminación bloqueada con pruebas.

3. **Ofertas y franjas**
   - [x] Exponer la consulta de servicios ofrecidos por piso con sus franjas.
   - [x] Implementar el reemplazo atómico del conjunto de ofertas.
   - [x] Validar servicio activo y asignado a la sede, duplicados, horas completas y cierre posterior a la apertura.
   - [x] Bloquear el retiro de ofertas con turnos sin resolver del día operativo o sesiones activas en el piso.
   - [x] Normalizar horas a `HH:mm:ss` para MySQL y devolver `HH:mm`.
   - [x] Cubrir los casos de error y el reemplazo atómico con pruebas.

4. **Módulos y activación por sede**
   - [x] Agregar `floorId` a las respuestas de módulos.
   - [x] Aceptar `floorId` opcional en alta y edición, validando sede y sesión activa.
   - [x] Exigir ofertas en el piso destino cuando la sede ya enruta por piso.
   - [x] Agregar `isFloorRoutingEnabled` a la configuración de sede.
   - [x] Bloquear el cambio de modo con turnos sin resolver del día operativo.
   - [x] Exigir módulos activos con piso y al menos una oferta para habilitar.
   - [x] Notificar a las sesiones después de cada cambio de configuración.
   - [x] Cubrir las validaciones de activación con pruebas.

5. **Verificación y salida**
   - [x] Ejecutar `npx tsc --noEmit`.
   - [x] Ejecutar `pnpm test` y confirmar que no hay regresiones.
   - [x] Ejecutar `pnpm m:show` y confirmar que no se agregaron migraciones.
   - [x] Revisar Swagger y documentar el contrato administrativo para el frontend.
   - [ ] Probar una sede sin pisos y una sede multipiso en un ambiente autorizado antes de habilitar producción.

## Evidencia

- `npx tsc --noEmit`: sin errores.
- `pnpm test`: 184 pruebas aprobadas, 0 fallidas (27 pruebas nuevas en `turno-admin-floors.test.ts`).
- `pnpm m:show`: 173 migraciones aplicadas, ninguna pendiente; no se agregaron migraciones.
- `git diff --check`: sin errores de espacio.
- Archivos nuevos: `turno-floor-admin.service.ts`, `turno-classification-admin.service.ts`, `turno-admin-floors.test.ts`.
- Archivos modificados: `turnos-admin.controller.ts`, `turnos-admin.routes.ts`, `package.json` (registro de la nueva suite).
- Sin cambios de entidades ni de esquema.

## Extensión vigente — Opciones de sesión limitadas por sede y piso visible

- [x] Resolver la sede del usuario autenticado y limitar las opciones de atención a esa sede.
- [x] Filtrar por sede módulos activos, sesiones activas, asignaciones de servicios y configuración pública.
- [x] Incluir `floorId` y el resumen `floor: { id, code, name } | null` en cada módulo disponible.
- [x] Incluir el resumen del piso de la sesión activa en `estado-actual`.
- [x] Rechazar la consulta de opciones si el usuario no existe o está inactivo.
- [x] Actualizar contrato SDD, Swagger y pruebas de regresión.

**Verificación local:** 3 pruebas focalizadas de opciones/estado: aprobadas. Suite completa: 205 pruebas aprobadas. `npx tsc --noEmit`, `pnpm build` y `git diff --check`: salida 0. No hay cambios de esquema ni migraciones asociados a esta extensión.
