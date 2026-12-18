# Plan técnico — Eliminar los módulos de tickets de infraestructura y SST

**Estado:** Aprobado por el usuario el 2026-12-17, sin quitar los grupos de roles sin uso.

La [especificación aprobada](spec.md) fija el comportamiento. Esta entrega retira los módulos `infrastructure-tickets` y `sst-tickets`, elimina sus 8 tablas con una migración manual irreversible y agrega pruebas automatizadas. Parte del código ya está en la copia de trabajo, sin commit; cada punto indica si está **hecho** o **pendiente**.

## 1. Modelo de datos y migración

### Tablas que se eliminan

`infrastructure_attachments`, `infrastructure_comments`, `infrastructure_tickets`, `infrastructure_categories`, `sst_attachments`, `sst_comments`, `sst_tickets` y `sst_categories`.

Ninguna otra tabla tiene llaves foráneas hacia ellas (comprobado en la base de desarrollo el 2026-12-17). No se modifican `usuarios`, `rol` ni los catálogos compartidos de estados, prioridades y sedes.

### Migración manual

Archivo: `src/migrations/1797547106456-drop-infrastructure-and-sst-tickets-tables.ts` (`DropInfrastructureAndSstTicketsTables1797547106456`)

- **Hecho:** nombre con timestamp de 13 dígitos. TypeORM ordena por los últimos 13 caracteres del nombre de la clase; con el anterior, de 14 dígitos, la eliminación quedaba antes de las migraciones que crean las tablas, y una base nueva las habría conservado.
- **Pendiente:** simplificar `up`. Basta `dropTable(name, true)` por tabla, en el orden hijas → padres: ya elimina las llaves foráneas propias y omite las tablas inexistentes. El recorrido manual de llaves foráneas es redundante.
- **Hecho:** `down` lanza `Migración irreversible: restaurar las tablas desde un respaldo.`
- Se conservan las migraciones históricas que crean las tablas (`1776367728690` y `1777320927390`): ya están aplicadas, y la segunda también crea los roles de SST.

MySQL confirma cada `DROP TABLE` de inmediato, sin transacción. Si la migración se interrumpe, se vuelve a ejecutar y omite las tablas ya eliminadas.

## 2. Contrato HTTP

Se retiran 50 operaciones, 25 por módulo. Todas responden `404`.

| Prefijo | Operaciones |
| --- | --- |
| `/infrastructure-tickets`, `/sst-tickets` | 7 por módulo |
| `/infrastructure-comments`, `/sst-comments` | 7 por módulo |
| `/infrastructure-attachments`, `/sst-attachments` | 6 por módulo |
| `/infrastructure-categories`, `/sst-categories` | 5 por módulo |

No hay rutas de reemplazo en esta entrega: las define la nueva Mesa de Ayuda. No cambian `/tickets` ni `/events`. La documentación Swagger se genera desde los archivos de rutas, así que las operaciones desaparecen con ellos.

Se creará `frontend-handoff.md` con la lista completa de operaciones retiradas y la condición de publicar a la vez.

## 3. Cambios por archivo

| Archivo | Cambio | Estado |
| --- | --- | --- |
| `src/modules/infrastructure-tickets/` | Eliminar la carpeta | Hecho |
| `src/modules/sst-tickets/` | Eliminar la carpeta | Hecho |
| `src/core/middlewares/multer-infrastructure-ticket.middleware.ts` | Eliminar | Hecho |
| `src/core/middlewares/multer-sst-ticket.middleware.ts` | Eliminar | Hecho |
| `src/modules/index.ts` | Quitar imports y registro de las 8 rutas | Hecho |
| `src/modules/auth/entities/usuarios.ts` | Quitar 6 imports y 6 relaciones | Hecho |
| `src/migrations/1797547106456-drop-infrastructure-and-sst-tickets-tables.ts` | Simplificar `up` | Pendiente |
| `docs/QUICK_REFERENCE.md` | Quitar el permiso genérico y la sección de tickets de infraestructura; conservar los roles 22 y 23 sin esa función | Pendiente |
| `src/core/__tests__/removed-ticket-modules.test.ts` | Nueva suite | Pendiente |
| `package.json` | Registrar la suite en el script `test` | Pendiente |
| `docs/specs/013-eliminar-tickets-infraestructura-y-sst/frontend-handoff.md` | Crear | Pendiente |

- `src/core/db/conexion.ts` no cambia: carga las entidades por patrón de carpeta.
- `src/core/constants/roles.ts` no cambia en esta entrega. Los grupos `INFRA_MANAGEMENT`, `INFRA_ADMIN` y `SST_ADMIN` quedan sin uso y se conservan por decisión del usuario (2026-12-17); se quitarán cuando lo pida. `SST_MANAGEMENT` no forma parte de ese pendiente: lo usan las rutas de eventos.

## 4. Estrategia de pruebas y verificación

Nueva suite `src/core/__tests__/removed-ticket-modules.test.ts`. Define variables de entorno ficticias antes de cargar la aplicación real, la levanta en un puerto temporal y no necesita base de datos. Al terminar cierra el servidor, Socket.IO y el cliente de Redis para que el proceso finalice.

Un ensayo previo con la aplicación real, sin base de datos, confirmó que es viable: 50 de 50 operaciones con `404`, `/tickets` sin sesión con `401` y ninguna operación retirada en Swagger.

| Requisito | Cobertura |
| --- | --- |
| RF-1, RF-2 | Las 50 operaciones, con sesión de Administrador, responden `404`. |
| RF-3 | La especificación Swagger generada no contiene rutas con los 8 prefijos. |
| RF-4, RF-9 | `up` elimina exactamente las 8 tablas, hijas antes que padres, y ninguna otra. Comprobación real al aplicarla en desarrollo. |
| RF-5 | `up` termina sin error cuando no existe ninguna tabla. |
| RF-6 | El timestamp que lee TypeORM es posterior al de las dos migraciones que crean las tablas. |
| RF-7 | `down` rechaza con el mensaje que remite al respaldo. |
| RF-8 | `GET /tickets` sin sesión responde `401`. |
| RF-10 | `ROLE_IDS` conserva los valores 22, 23, 24 y 25. |
| RF-11 | `POST /events` responde `201` con roles 24 y 25 (guardado simulado) y `403` con rol 22. `PUT /events/:id` con identificador inválido responde `400` con roles 24 y 25, es decir, supera la autorización, y `403` con rol 22. |
| RF-12 | Revisión de `docs/QUICK_REFERENCE.md`. |
| RF-13 | Comprobación manual en el servidor (sección 5). |

Verificación final: `npx tsc --noEmit`, `pnpm test` y `pnpm m:show`.

## 5. Respaldo, publicación y reversibilidad

Todo este apartado lo ejecuta el usuario.

### Integración

El cambio debe permanecer en una rama propia hasta que la nueva Mesa de Ayuda esté lista. No se integra antes en la rama desde la que se despliega producción: cualquier `pnpm m:run` desde esa versión ejecutaría también la eliminación.

### Desarrollo

1. Respaldar las 8 tablas con `mysqldump` (estructura y datos) y comprobar que el archivo contiene las 8.
2. Ejecutar `pnpm m:run`. También aplica `AddTurnoSiteClassifications1797366900000` si sigue pendiente.
3. Comprobar con `pnpm m:show` que no quedan pendientes y que las 8 tablas ya no existen.

### Producción

1. Contar los registros de las 8 tablas, para comparar con el respaldo.
2. Respaldar las 8 tablas y las carpetas `infrastructure-tickets` y `sst-tickets` del directorio de archivos subidos (`dist/uploads/` en la versión compilada). Guardar la copia fuera del servidor.
3. Restaurar el respaldo en una base temporal y comparar los conteos.
4. Publicar a la vez el backend y el frontend con la nueva Mesa de Ayuda.
5. Comprobar que la aplicación funciona y, solo entonces, ejecutar la migración. El código nuevo funciona con las tablas todavía presentes.
6. Borrar las dos carpetas de archivos adjuntos.

### Reversibilidad

- **Antes de la migración (pasos 1 a 4):** basta volver a publicar la versión anterior.
- **Después de la migración:** hay que restaurar el respaldo de las tablas y de las carpetas, quitar el registro de `DropInfrastructureAndSstTicketsTables1797547106456` de la tabla de migraciones y volver a publicar la versión anterior. `pnpm m:revert` falla a propósito.
