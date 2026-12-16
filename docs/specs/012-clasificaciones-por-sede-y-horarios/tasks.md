# Tareas — Clasificaciones por sede y horarios

**Estado:** implementada, migrada y verificada. Pendiente de integración frontend y pruebas end-to-end.

1. **Modelo de datos y migración**
   - [x] Crear la entidad `TurnoSiteClassification` con validaciones de IDs y franja horaria (`opensAt`/`closesAt`).
   - [x] Crear la migración `1797369689640-add-turno-site-classifications.ts` con tabla `turno_site_classifications`, llaves foráneas, restricción `CHECK` y precarga inicial para sedes configuradas.

2. **Servicio de dominio y reglas de negocio**
   - [x] Crear `TurnoSiteClassificationService` con `getAssignment`, `replaceAssignment`, `getAvailableForSite`, `isOpen` y `getLocalTime`.
   - [x] Actualizar `TurnoClassificationAdminService.remove` para rechazar la eliminación si la clasificación está asignada a una o más sedes.
   - [x] Actualizar `TurnoIssuanceService.issue` para validar asignaciones y horario de clasificación por sede en la emisión (móvil y atril).

3. **Controladores, rutas y Swagger**
   - [x] Actualizar `TurnosPublicController.getSedeConfig` para usar `TurnoSiteClassificationService.getAvailableForSite`.
   - [x] Agregar `getClasificacionesSede` y `saveClasificacionesSede` en `TurnosAdminController`.
   - [x] Registrar `GET` y `PUT /turnos/admin/sedes/:headquarterId/clasificaciones` con permisos y documentación Swagger en `turnos-admin.routes.ts`.

4. **Pruebas y verificación**
   - [x] Crear suite `src/modules/turnos/__tests__/turno-site-classification.test.ts` y registrarla en `package.json`.
   - [x] Actualizar mocks de emisión y configuración pública en `turno-public.test.ts`, `turno-atril.test.ts` y `turno-realtime.test.ts`.
   - [x] Ejecutar `npx tsc --noEmit`, `pnpm test` y `pnpm m:show`.
   - [x] Ejecutar `pnpm m:run` en el ambiente autorizado.

## Evidencia

- `npx tsc --noEmit`: sin errores (código de salida 0).
- `pnpm test`: 281 pruebas aprobadas, 0 fallidas (incluidas 18 pruebas nuevas en `turno-site-classification.test.ts`).
- `pnpm m:show`: 176 migraciones aplicadas y 1 pendiente al final de la secuencia (`[ ] AddTurnoSiteClassifications1797366900000`).
- Archivos nuevos:
  - `docs/specs/012-clasificaciones-por-sede-y-horarios/spec.md`
  - `docs/specs/012-clasificaciones-por-sede-y-horarios/plan.md`
  - `docs/specs/012-clasificaciones-por-sede-y-horarios/tasks.md`
  - `src/modules/turnos/entities/TurnoSiteClassification.ts`
  - `src/migrations/1797369689640-add-turno-site-classifications.ts`
  - `src/modules/turnos/services/turno-site-classification.service.ts`
  - `src/modules/turnos/__tests__/turno-site-classification.test.ts`
- Archivos modificados:
  - `src/modules/turnos/services/turno-classification-admin.service.ts`
  - `src/modules/turnos/services/turno-issuance.service.ts`
  - `src/modules/turnos/controllers/turnos-public.controller.ts`
  - `src/modules/turnos/controllers/turnos-admin.controller.ts`
  - `src/modules/turnos/routes/turnos-admin.routes.ts`
  - `src/modules/turnos/__tests__/turno-public.test.ts`
  - `src/modules/turnos/__tests__/turno-atril.test.ts`
  - `src/modules/turnos/__tests__/turno-realtime.test.ts`
  - `package.json`
