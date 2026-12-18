# Tareas — Eliminar los módulos de tickets de infraestructura y SST

**Estado:** implementada y verificada localmente el 2026-12-17. Pendientes las tareas del grupo 6, a cargo del usuario.

1. **Retiro de los módulos**
   - [x] Eliminar `src/modules/infrastructure-tickets/`.
   - [x] Eliminar `src/modules/sst-tickets/`.
   - [x] Eliminar `src/core/middlewares/multer-infrastructure-ticket.middleware.ts`.
   - [x] Eliminar `src/core/middlewares/multer-sst-ticket.middleware.ts`.
   - [x] Quitar los imports y el registro de las 8 rutas en `src/modules/index.ts`.
   - [x] Quitar los 6 imports y las 6 relaciones en `src/modules/auth/entities/usuarios.ts`.

2. **Migración `src/migrations/1797547106456-drop-infrastructure-and-sst-tickets-tables.ts`**
   - [x] Crear la migración que elimina las 8 tablas, con `down` que falla de forma explícita.
   - [x] Corregir el nombre a un timestamp de 13 dígitos, posterior al de las migraciones que crean las tablas.
   - [x] Simplificar `up` a `dropTable(name, true)` por tabla, en orden hijas → padres.

3. **Pruebas en `src/core/__tests__/removed-ticket-modules.test.ts`**
   - [x] Levantar la aplicación real en un puerto temporal con variables ficticias y cerrar servidor, Socket.IO y Redis al terminar.
   - [x] Las 50 operaciones retiradas responden `404` con sesión de Administrador (RF-1, RF-2).
   - [x] Swagger no contiene rutas con los 8 prefijos retirados (RF-3).
   - [x] `up` elimina exactamente las 8 tablas, hijas antes que padres (RF-4, RF-9).
   - [x] `up` termina sin error cuando no existe ninguna tabla (RF-5).
   - [x] El timestamp de la migración es posterior al de las dos que crean las tablas (RF-6).
   - [x] `down` rechaza con el mensaje que remite al respaldo (RF-7).
   - [x] `GET /tickets` sin sesión responde `401` (RF-8).
   - [x] `ROLE_IDS` conserva los valores 22, 23, 24 y 25 (RF-10).
   - [x] `POST /events` responde `201` con roles 24 y 25 y `403` con rol 22 (RF-11).
   - [x] `PUT /events/:id` con identificador inválido responde `400` con roles 24 y 25 y `403` con rol 22 (RF-11).

4. **Documentación**
   - [x] Quitar de `docs/QUICK_REFERENCE.md` el permiso genérico y la sección de tickets de infraestructura, conservando los roles 22 y 23 (RF-12).
   - [x] Crear `frontend-handoff.md` en la carpeta de esta spec con las 50 operaciones retiradas y la condición de publicar a la vez.

5. **Verificación**
   - [x] Registrar `src/core/__tests__/removed-ticket-modules.test.ts` en el script `test` de `package.json`.
   - [x] `npx tsc --noEmit`.
   - [x] `pnpm test`.
   - [x] `pnpm m:show`.
   - [x] Completar `## Evidencia` con los resultados reales.

6. **A cargo del usuario**
   - [ ] Mantener el cambio en una rama propia hasta que la nueva Mesa de Ayuda esté lista.
   - [ ] Desarrollo: respaldar las 8 tablas, ejecutar `pnpm m:run` y comprobar que ya no existen.
   - [ ] Producción: contar registros, respaldar las 8 tablas y las carpetas de adjuntos, y probar la restauración.
   - [ ] Producción: publicar backend y frontend junto con la nueva Mesa de Ayuda.
   - [ ] Producción: ejecutar la migración después de comprobar la aplicación.
   - [ ] Producción: borrar las carpetas de adjuntos `infrastructure-tickets` y `sst-tickets` (RF-13).

## Pendiente aplazado

Quitar los grupos `INFRA_MANAGEMENT`, `INFRA_ADMIN` y `SST_ADMIN` de `src/core/constants/roles.ts`. No forma parte de esta entrega: se hace solo cuando el usuario lo pida, después de comprobar que siguen sin uso.

## Evidencia

Resultados del 2026-12-17 en desarrollo, con valores ficticios para las variables obligatorias que faltan en `.env`.

- `npx tsc --noEmit`: sin errores (código de salida 0).
- `pnpm test`: 291 pruebas aprobadas, 0 fallidas, incluidas las 10 nuevas de `removed-ticket-modules.test.ts`.
- `pnpm m:show`: 162 migraciones aplicadas y 2 pendientes, en este orden: `AddTurnoSiteClassifications1797366900000` y `DropInfrastructureAndSstTicketsTables1797547106456`.
- Rutas retiradas: la spec y el plan hablan de 50 operaciones. Son 50 rutas registradas, pero `POST /sst-categories` estaba repetida, así que las operaciones distintas son 49. La lista de `frontend-handoff.md` coincide con las rutas del código original.
- Tiempo de `pnpm test`: pasó de 67 s a 3 min 16 s, porque la suite nueva carga la aplicación completa y `ts-node` revisa sus tipos. Sin esa revisión (`TS_NODE_TRANSPILE_ONLY=true`) las mismas 291 pruebas pasan en 36 s.

| Requisito | Evidencia |
| --- | --- |
| RF-1, RF-2 | Prueba: las 49 operaciones responden `404` con sesión de Administrador |
| RF-3 | Prueba: Swagger sin rutas de ambos módulos |
| RF-4, RF-9 | Prueba del SQL generado: solo las 8 tablas, hijas antes que padres. Falta comprobarlo en una base real |
| RF-5 | Prueba: `up` no ejecuta nada si las tablas no existen |
| RF-6 | Prueba del orden de las migraciones. No se construyó una base nueva completa |
| RF-7 | Prueba: `down` rechaza con el mensaje del respaldo |
| RF-8 | Prueba: `GET /tickets` sin sesión responde `401` |
| RF-10 | Prueba: los roles 22, 23, 24 y 25 se conservan |
| RF-11 | Pruebas: crear y editar eventos con roles 24 y 25; `403` con rol 22 |
| RF-12 | `docs/QUICK_REFERENCE.md` ya no describe los tickets de infraestructura |
| RF-13 | Pendiente: borrado de adjuntos en el servidor, a cargo del usuario |
