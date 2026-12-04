# Tareas — Emisión de turnos desde atriles sin geolocalización

**Estado:** secciones 2 a 6 implementadas y verificadas. Pendiente la verificación manual en desarrollo (sección 9) y la revisión con el frontend (sección 7).

Las tareas siguen el orden del plan: primero la persistencia, después los servicios, después la integración HTTP, después las pruebas.

**Las migraciones las ejecuta el usuario.** El agente escribe el archivo de migración y verifica el estado con `pnpm m:show`, pero no corre `pnpm m:run` ni `pnpm m:revert`. Los despliegues también quedan a cargo del usuario.

## 1. Decisiones

- [x] Un atril por sede, garantizado con unicidad en base de datos.
- [x] La exención de geolocalización aplica solo al atril vinculado, no a toda la sede.
- [x] Por ahora solo el rol Administrador aprueba, consulta y desvincula. El conjunto queda abierto para ampliarlo cuando se solicite.
- [x] Mismo proceso de emisión que la pasarela pública; la única diferencia es la validación de ubicación.
- [x] El atril se anuncia y el administrador aprueba; la IP se registra sola y se muestra al aprobar.
- [x] Código de solicitud válido por 10 minutos.
- [x] Credencial del atril sin caducidad propia; termina por desvinculación.
- [x] El atril requiere conexión con el servidor; sin cola local.

## 2. Persistencia

- [x] Escribir la migración con `turno_atril_requests`, `turno_atril_links`, `turno_atril_events` y `turnos.issue_channel`.
- [x] Verificar la migración con `pnpm m:show` antes y después de que el usuario la ejecute.
- [x] Reportar el resultado de `pnpm m:show` al usuario. La ejecución de `pnpm m:run` y `pnpm m:revert` la realiza el usuario.
- [x] Crear `TurnoAtrilRequest` con sus validaciones de `class-validator`.
- [x] Crear `TurnoAtrilLink`.
- [x] Crear `TurnoAtrilEvent`.
- [x] Agregar `issueChannel` a la entidad `Turno`.

## 3. Servicio de atril

- [x] Implementar `TurnoAtrilService.requestLinkage` con generación del código, hash SHA-256, registro automático de la IP, vigencia de 10 minutos y evento `ATRIL_REQUESTED`.
- [x] Implementar `TurnoAtrilService.listPendingRequests` para la vista del administrador, **sin el código** (RF-2).
- [x] Implementar `TurnoAtrilService.approve` con los rechazos por código inexistente, ya aprobado y expirado, validación de sede habilitada, bloqueo de sede ya vinculada y evento `ATRIL_APPROVED`.
- [x] Implementar `TurnoAtrilService.getStatus` con los tres estados `UNLINKED`, `PENDING` y `LINKED`.
- [x] Implementar `TurnoAtrilService.claimCredential` para la consulta de espera, con verificación de IP y emisión única de la credencial.
- [x] Implementar `TurnoAtrilService.resolveByToken` con verificación de la IP vinculada.
- [x] Implementar `TurnoAtrilService.unlink` con revocación inmediata y evento `ATRIL_UNLINKED`.
- [x] Implementar `TurnoAtrilService.listStatus` para la vista administrativa.

## 4. Emisión

- [x] Agregar `issueChannel` opcional al input de `TurnoIssuanceService.issue` y escribirlo en `turnos.issue_channel`.
- [x] Ajustar el `notes` del `TurnoTracking` de creación según el canal de emisión.
- [x] Resolver la cookie de atril en `TurnosPublicController.emitirTicket` y omitir la validación geográfica solo cuando la vinculación resuelve.
- [x] Rechazar con `400` cuando el `slug` del cuerpo no corresponda a la sede vinculada.
- [x] Rechazar con `403` cuando la cookie de atril no resuelve o la IP cambió.
- [x] Dejar intacto el resto del controller y el campo `skipGeolocation`.

## 5. Rutas y permisos

- [x] Usar en `turnos-admin.routes.ts` la constante `administrador` que el router ya define. No se modifica `src/core/constants/roles.ts`.
- [x] Registrar las cuatro rutas de atril con el middleware `administrador`, junto al resto de rutas de administración del router.
- [x] Agregar `GET /turnos/admin/atril/solicitudes`, `POST /turnos/admin/atril/aprobar`, `GET /turnos/admin/atril` y `DELETE /turnos/admin/atril/:headquarterId` con su Swagger.
- [x] Agregar `POST /turnos/atril/solicitar`, `GET /turnos/atril/estado` y `POST /turnos/atril/espera-aprobacion` en el router público con su Swagger.
- [x] Implementar los tres métodos públicos del atril, fijando la cookie `HttpOnly` al recibir la credencial.
**Cuando se amplíe el conjunto de roles con acceso al atril:** hay que mover estas cuatro rutas **por encima** del `router.use(authorizeRoles([...ROLE_GROUPS.MANAGEMENT]))` del router y darles su propia constante con los roles nuevos. Ese filtro global solo admite Administrador y Gerente, así que un rol como Coordinador quedaría bloqueado con `403` antes de llegar a la ruta. La decisión 3 de la spec deja el conjunto de roles abierto para ese momento.


## 6. Pruebas

- [x] Cubrir el anuncio: código único, IP registrada, expiración y reutilización de una solicitud vigente.
- [x] Cubrir que el código no se persiste en claro ni se expone en el listado de pendientes.
- [x] Cubrir la aprobación: código vigente, código ya aprobado, código expirado y sede ya vinculada.
- [x] Cubrir que un rol sin autorización no aprueba códigos ni consulta solicitudes.
- [x] Cubrir que un rol de Gestión (Gerente) queda excluido: el middleware `administrador` debe rechazarlo.
- [x] Cubrir el estado `UNLINKED`, `PENDING` y `LINKED`.
- [x] Cubrir que la vinculación persiste entre peticiones y que un segundo equipo no se vincula a la misma sede.
- [x] Cubrir la emisión sin coordenadas con cookie válida e IP coincidente, y la marca `ATRILE`.
- [x] Cubrir el `400` por `slug` de otra sede, el `403` por cookie revocada y el `403` por IP distinta.
- [x] Cubrir que sin cookie se exigen coordenadas, con el validador real y no un mock.
- [x] Cubrir el `409` de turno activo idéntico al de la emisión pública.
- [x] Cubrir la sede deshabilitada.
- [x] Cubrir que la credencial se emite una sola vez y que un segundo equipo no puede quedarse con ella.
- [x] Cubrir que una solicitud que ya no es la vinculación vigente no puede reclamar la credencial.
- [x] Cubrir los tres eventos de auditoría.
- [x] Confirmar que `TurnoGeoService` no cambió y actualizar las pruebas públicas si cambió alguna expectativa.
- [x] Ejecutar `npx tsc --noEmit` y `pnpm test`.

## 7. Frontend (handoff)

- [x] Redactar `frontend-handoff.md` con el contrato, la regla de `credentials: include`, la omisión de geolocalización y el manejo de `403` y `409`.
- [ ] Revisar con el equipo de frontend la pantalla de espera, la emisión y el botón «Siguiente paciente».
- [ ] Revisar con el equipo de frontend la vista de aprobación, que debe mostrar la IP del atril y pedir el código leído de la pantalla del atril.

## 8. Operación

- [x] Los pedestales se instalan con IP estática. Precondición ya resuelta en la operación de las sedes.
- [x] Verificar la configuración de CORS y credenciales para el origen del atril. La vista de atril se sirve desde el mismo origen que las vistas de toma de turnos que ya existen, con el slug de sede, así que no necesita un origen propio: los dominios del frontend ya están en `config.cors.allowedOrigins` y responden `200` con `Access-Control-Allow-Credentials: true`. El slug es parte de la ruta, no del origen, así que CORS no interviene.

## 9. Verificación y salida

- [ ] Probar en desarrollo el anuncio, la aprobación y la emisión desde un navegador limpio.
- [ ] Verificar en la base de datos `issue_channel = ATRILE` y los eventos de auditoría.
- [ ] Verificar que el flujo público sin cookie de atril sigue exigiendo coordenadas.
- [ ] Verificar que un atril con la IP cambiada es rechazado hasta que se vuelva a aprobar.
- [ ] Verificar que la desvinculación revoca la credencial de inmediato.
- [ ] Entregar el resumen de la entrega para que el usuario ejecute la migración y el despliegue.

## Notas de implementación

- La credencial del atril es un token opaco aleatorio de 32 bytes, del que solo se persiste el hash SHA-256. No es un JWT, porque una credencial de dispositivo debe poder revocarse de inmediato.
- El hash del código de solicitud no se borra al aprobarlo: se marca `approved_at`. Así el backend distingue "código ya aprobado" de "código inexistente" y responde con el mensaje que exige la spec.
- **El código de solicitud nunca se persiste en claro.** RF-2 dice que solo se muestra en la pantalla del atril que lo generó, así que la base guarda únicamente el hash y la API no lo devuelve en ninguna otra respuesta, tampoco en el listado administrativo de pendientes. El administrador lo lee de la pantalla del atril y lo ingresa al aprobar. El código en claro queda en la auditoría del anuncio (RF-6), que no se expone por la API.
- La credencial **se emite una sola vez por vinculación**, con un compare-and-set sobre `device_token_hash`. Si el atril ya tiene credencial y alguien reclama sin traerla, se responde `409`: un segundo equipo que se sepa el código no puede quedarse con el atril de otro (RF-12). Para reemitir hay que desvincular y volver a aprobar.
- Solo la solicitud que originó la vinculación vigente puede reclamar la credencial. Una solicitud anterior ya sustituida se rechaza con `403`.
- La IP se compara **siempre**: si no se puede determinar, la operación se rechaza en lugar de aceptarse sin contraste.
- La IP se toma de `req.ip`. La aplicación ya tiene `app.set("trust proxy", 1)`, así que detrás de nginx el valor corresponde al cliente real.
- El atril reutiliza `POST /turnos/ticket`. No hay un segundo endpoint de emisión ni un segundo servicio de emisión.
- `TurnoGeoService` no se modifica. La omisión de la validación ocurre antes de invocarlo, desde el controller.
- En las pruebas hay que aislar `app.ts` de la caché de require antes de cargar el controller público, como hace `turno-realtime.test.ts`. Sin ese stub, la app levanta el servidor, abre la conexión a Redis y el proceso de pruebas nunca termina.
- Las tablas y las entidades del atril van en inglés (`turno_atril_requests`, `turno_atril_links`, `turno_atril_events`), como el resto del módulo de turnos.
- La vista de atril no tiene subdominio propio: es la misma vista de toma de turnos que ya existe, con el slug de la sede. La única diferencia es que el atril vinculado omite la validación de ubicación. Por eso CORS no necesita cambios: el origen es el mismo y el slug es parte de la ruta.
- Un origen no permitido por CORS se rechaza con `403`, no con `500`: es un rechazo de política, no un fallo del servidor. Antes llenaba el log de errores como si fuera una caída.
