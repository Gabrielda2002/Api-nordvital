# Plan técnico — Clasificaciones por sede y horarios

La [especificación aprobada](spec.md) fija el comportamiento. Esta entrega incorpora la tabla `turno_site_classifications` mediante migración manual, la entidad TypeORM correspondiente, un servicio de dominio para asignaciones y horarios por sede, la integración con la consulta pública y la emisión de turnos, y los endpoints administrativos con Swagger y pruebas automatizadas.

## 1. Modelo de datos y migración

### Entidad `TurnoSiteClassification`

Archivo: `src/modules/turnos/entities/TurnoSiteClassification.ts`

- Tabla: `turno_site_classifications` (motor `InnoDB`).
- Clave primaria compuesta: `(headquarter_id, classification_id)`.
- Columnas:
  - `headquarter_id` (`int`, PK, `headquarterId`)
  - `classification_id` (`int`, PK, `classificationId`)
  - `opens_at` (`time`, nullable, `opensAt`)
  - `closes_at` (`time`, nullable, `closesAt`)
  - `created_at` (`datetime`, default `CURRENT_TIMESTAMP`, `createdAt`)
- Validación de entidad (`class-validator`):
  - `headquarterId` y `classificationId` enteros positivos (`>= 1`).
  - Constraint `SiteClassificationHoursConstraint`: acepta `opensAt === null && closesAt === null` (jornada completa) o ambas horas válidas en formato `HH:mm:ss` (`00:00:00` a `23:59:59`) con `opensAt < closesAt`.
- Relaciones:
  - `ManyToOne` a `Sedes` (`headquarter_id -> headquarters.id`, `ON DELETE CASCADE`).
  - `ManyToOne` a `TurnoClassification` (`classification_id -> turno_classifications.id`, `ON DELETE RESTRICT`).

### Migración manual

Archivo: `src/migrations/1797369689640-add-turno-site-classifications.ts` (`AddTurnoSiteClassifications1797366900000`)

- `up`:
  1. Crea `turno_site_classifications` con PK compuesta `(headquarter_id, classification_id)`, índice `idx_turno_site_classifications_classification` sobre `classification_id` y llaves foráneas `fk_turno_site_classifications_site` (`ON DELETE CASCADE`) y `fk_turno_site_classifications_classification` (`ON DELETE RESTRICT`).
  2. Agrega la restricción `ck_turno_site_classifications_hours`:
     `(opens_at IS NULL AND closes_at IS NULL) OR (opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at >= '00:00:00' AND opens_at < closes_at AND closes_at <= '24:00:00')`.
  3. Precarga inicialmente todas las sedes ya registradas en `turno_sedes_config` con todas las clasificaciones activas (`turno_classifications.is_active = 1`) en jornada completa (`opens_at = NULL, closes_at = NULL`) mediante `INSERT IGNORE`.
- `down`:
  1. Elimina la tabla `turno_site_classifications`.

La migración no se ejecuta automáticamente; se verifica con `pnpm m:show`.

## 2. Contrato HTTP administrativo y público

### Nuevos endpoints administrativos

| Método y ruta | Rol mínimo | Uso |
|---|---|---|
| `GET /turnos/admin/sedes/:headquarterId/clasificaciones` | Gestión (`ROLE_GROUPS.MANAGEMENT`) | Devuelve catálogo activo y asignaciones actuales de la sede con su franja horaria. |
| `PUT /turnos/admin/sedes/:headquarterId/clasificaciones` | Administrador (`ROLE_IDS.ADMINISTRADOR`) | Reemplaza de forma atómica las clasificaciones y horarios de la sede. |

Formas de respuesta:

- `GET /turnos/admin/sedes/:headquarterId/clasificaciones`:
  ```json
  {
    "headquarterId": 7,
    "assignedClassificationIds": [1, 2],
    "classifications": [
      {
        "id": 1,
        "code": "ASIGNACION_CITAS",
        "name": "Asignación de citas",
        "isAssigned": true,
        "opensAt": "07:00",
        "closesAt": "12:00"
      },
      {
        "id": 2,
        "code": "CONFIRMACION_CITAS",
        "name": "Confirmación de citas",
        "isAssigned": true,
        "opensAt": null,
        "closesAt": null
      }
    ]
  }
  ```
- `PUT /turnos/admin/sedes/:headquarterId/clasificaciones`:
  - Cuerpo esperado: `{ classifications: [{ classificationId, opensAt?, closesAt? }] }`.
  - Acepta `HH:mm` o `HH:mm:ss` (normaliza a `HH:mm:ss` para MySQL) y `null`/`""`/omitido para jornada completa.
  - Respuesta `200`:
    ```json
    {
      "message": "Clasificaciones de sede actualizadas con éxito",
      "headquarterId": 7,
      "classifications": [
        {
          "classificationId": 1,
          "code": "ASIGNACION_CITAS",
          "name": "Asignación de citas",
          "opensAt": "07:00",
          "closesAt": "12:00"
        }
      ]
    }
    ```

### Comportamiento en endpoints existentes

- `GET /turnos/sedes/:slug/config`: mantiene el mismo contrato de respuesta, pero `classifications` devuelve solo clasificaciones activas, asignadas a la sede y abiertas en la hora local actual (`America/Bogota`), manteniendo además el filtro vigente de `CONFIRMACION_CITAS` según disponibilidad de su servicio reservado.
- `POST /turnos/ticket` (móvil y atril): rechaza con `400` si la sede no tiene clasificaciones configuradas, si la clasificación no está asignada a la sede o si está fuera de horario en ese momento.
- `DELETE /turnos/admin/clasificaciones/:id`: rechaza con `409` si la clasificación está asignada a una o más sedes (además de mantener el rechazo si tiene turnos asociados).

Errores esperados: `400` por datos, IDs o franjas inválidas, duplicados o clasificaciones inactivas/fuera de horario; `403` por permisos; `404` por sede inexistente; `409` al eliminar una clasificación asignada a sedes o usada por turnos.

## 3. Servicio de dominio y cambios por archivo

### Nuevo servicio: `src/modules/turnos/services/turno-site-classification.service.ts`

- `getLocalTime(now = new Date())`: obtiene hora local `HH:mm:ss` en `TurnoDayService.timeZone` (`America/Bogota`).
- `isOpen({ opensAt, closesAt }, localTime)`: `true` si ambas son `null`, o si `localTime >= opensAt && localTime < closesAt`.
- `getAssignment(headquarterId)`: valida existencia de `Sedes`, consulta clasificaciones activas y asignaciones de la sede, y retorna el catálogo anotado con `isAssigned`, `opensAt` y `closesAt` (`HH:mm` o `null`).
- `replaceAssignment(headquarterId, value)`:
  - Valida que `value` sea un arreglo, valida cada elemento con `validateEntity(TurnoSiteClassification)` antes de abrir transacción y rechaza `classificationId` duplicados.
  - En transacción `READ COMMITTED` con bloqueo pesimista (`pessimistic_write`) sobre `Sedes`, valida que la sede exista y que todas las clasificaciones solicitadas existan y estén activas (`isActive = true`).
  - Reemplaza el conjunto de forma atómica (`delete` + `insert`), permitiendo retirar o editar horarios aunque existan turnos en curso del día.
- `getAvailableForSite(headquarterId, now = new Date())`: consulta asignaciones de la sede, filtra las abiertas según `isOpen` en `localTime` y retorna las clasificaciones activas (`isActive: true`) ordenadas por `id ASC`.

### Archivos a modificar

- `src/modules/turnos/services/turno-classification-admin.service.ts`: en `remove`, verificar también si existe algún registro en `TurnoSiteClassification` con `classificationId` y lanzar `ConflictError`.
- `src/modules/turnos/services/turno-issuance.service.ts`: dentro de la transacción de `issue`, validar que la sede tenga clasificaciones configuradas, que `classification.id` esté asignada a la sede y que esté abierta en el `now` de la emisión.
- `src/modules/turnos/controllers/turnos-public.controller.ts`: en `getSedeConfig`, usar `TurnoSiteClassificationService.getAvailableForSite(config.headquarterId)`.
- `src/modules/turnos/controllers/turnos-admin.controller.ts`: agregar `getClasificacionesSede` y `saveClasificacionesSede`.
- `src/modules/turnos/routes/turnos-admin.routes.ts`: registrar `GET` y `PUT /sedes/:headquarterId/clasificaciones` con Swagger y actualizar el `409` en `DELETE /clasificaciones/:id`.
- `package.json`: registrar la nueva suite `src/modules/turnos/__tests__/turno-site-classification.test.ts` en el script `test`.

## 4. Estrategia de pruebas y verificación

- Nueva suite `src/modules/turnos/__tests__/turno-site-classification.test.ts`:
  - Consulta administrativa (catálogo activo con asignadas/no asignadas, franjas formateadas a `HH:mm` y sede inexistente).
  - Guardado atómico (reemplazo, lista vacía, duplicados, inexistentes/inactivas, franja incompleta, cierre <= apertura, jornada completa, retiro con turnos en curso sin bloquear).
  - Evaluación horaria en `America/Bogota` (`apertura - 1s`, `apertura`, `cierre - 1s`, `cierre`, jornada completa).
  - Consulta pública (`getSedeConfig`): filtra inactivas, no asignadas, fuera de horario y combinación con servicio reservado de Confirmación de Citas.
  - Emisión (`TurnoIssuanceService.issue`): sede sin clasificaciones, clasificación no asignada, clasificación fuera de horario, clasificación abierta en ambos canales (público y atril).
  - Catálogo global (`TurnoClassificationAdminService.remove`): bloquea eliminación si la clasificación está asignada a una sede.
  - Permisos de rutas (`GET` Gestión, `PUT` solo Administrador) y verificación del esquema + SQL de precarga de la migración `AddTurnoSiteClassifications1797366900000`.
- Actualizar mocks existentes en `turno-public.test.ts` y `turno-atril.test.ts` para incluir `TurnoSiteClassification` en las pruebas de emisión.
- Verificación final obligatoria:
  - `npx tsc --noEmit`
  - `pnpm test`
  - `pnpm m:show`
