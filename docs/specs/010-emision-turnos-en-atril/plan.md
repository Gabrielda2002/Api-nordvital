# Plan técnico — Emisión de turnos desde atriles sin geolocalización

La [especificación aprobada](spec.md) fija el comportamiento. Este plan define cómo se implementa.

Dos decisiones gobiernan todo el diseño.

La **sección 2.1 de la spec (principio de equivalencia)**: la emisión del atril no es un segundo camino de emisión. Es el mismo `POST /turnos/ticket`, con la misma lógica, y lo único que cambia es si se exige o no la validación de geolocalización. Por eso este plan **no crea un servicio de emisión para atriles**: reutiliza `TurnoIssuanceService.issue` y el cálculo de cola del controller público sin duplicarlos.

La **decisión 5 de la spec (el atril se anuncia y el administrador aprueba)**: el código de solicitud lo genera el propio atril y el administrador lo aprueba desde la configuración de la sede. Con el flujo inverso, el código se generaba desde el equipo del administrador y se canjeaba en el atril: al ser equipos distintos, sus direcciones IP no coinciden y cualquier comparación de IP rechazaría el canje legítimo. Con el flujo aprobado, la IP que se registra es siempre la del atril, se toma sola y el código solo sirve para quien tiene acceso físico al equipo.

## 1. Contrato HTTP

### 1.1 Rutas administrativas (nuevas)

Se agregan a `src/modules/turnos/routes/turnos-admin.routes.ts`, junto al resto de rutas de administración. El router ya aplica `authenticate` y `authorizeRoles([...ROLE_GROUPS.MANAGEMENT])` de forma global, y el Administrador está en ese grupo, así que las rutas quedan cubiertas por el filtro existente.

Estas rutas usan la constante `administrador` que el router ya define en la línea 13, `authorizeRoles([ROLE_IDS.ADMINISTRADOR])`. Con ese filtro combinado con el global, el rol efectivo es **solo Administrador**.

```ts
router.get("/atril/solicitudes", administrador, TurnosAdminController.listSolicitudesAtril);
router.post("/atril/aprobar", administrador, TurnosAdminController.aprobarAtril);
router.get("/atril", administrador, TurnosAdminController.listAtriles);
router.delete("/atril/:headquarterId", administrador, TurnosAdminController.desvincularAtril);
```

**No se agrega un grupo nuevo en `src/core/constants/roles.ts`** ni se modifica ese archivo: la combinación de roles queda expresada con la constante local del router, que es el patrón que ya usa el módulo.

**Cuando se amplíe el conjunto de roles**, habrá que mover estas cuatro rutas **por encima** del `router.use(authorizeRoles([...ROLE_GROUPS.MANAGEMENT]))` y darles su propia constante. Ese filtro global solo admite Administrador y Gerente, así que un rol como Coordinador quedaría bloqueado con `403` antes de llegar a la ruta. Queda anotado en `tasks.md` para que no se pierda cuando ocurra.

| Método y ruta | Rol mínimo | Uso |
|---|---|---|
| `GET /turnos/admin/atril/solicitudes` | Administrador | Solicitudes pendientes, con la IP del atril que las generó. |
| `POST /turnos/admin/atril/aprobar` | Administrador | Aprueba un código y vincula ese atril a una sede. |
| `GET /turnos/admin/atril` | Administrador | Estado de atril de todas las sedes: vinculada o no, fecha de vinculación y de revocación. |
| `DELETE /turnos/admin/atril/:headquarterId` | Administrador | Desvincula el atril y revoca su credencial. |

Formas de respuesta:

- Solicitudes pendientes: `{ requests: [{ id, ipAddress, requestedAt, expiresAt }] }`. **No incluye el código**: RF-2 lo deja únicamente en la pantalla del atril que lo generó, así que el administrador lo lee de allí y lo ingresa al aprobar.
- Aprobación: recibe `{ code, headquarterId }` y responde `{ message, headquarterId, ipAddress, linkedAt }`. Devuelve la IP del atril para que el administrador la contraste con la de su sede.
- Listado: `{ atrils: [{ headquarterId, headquarterName, isLinked, linkedAt, revokedAt, ipAddress }] }`. Nunca incluye el código de solicitud ni la credencial.
- Desvinculación: `{ message, headquarterId, revokedAt }`.

Errores esperados: `400` para datos inválidos o código expirado, `403` para rol no autorizado, `404` para código inexistente o sede sin configuración de turnos habilitada, `409` para un código ya aprobado o cuando la sede ya tiene un atril vinculado.

### 1.2 Rutas públicas de atril (nuevas)

Se agregan a `src/modules/turnos/routes/turnos-public.routes.ts`. No exigen autenticación de usuario: la solicitud la hace el propio atril y la credencial viaja en la cookie.

| Método y ruta | Rol mínimo | Uso |
|---|---|---|
| `POST /turnos/atril/solicitar` | Público | El atril genera su código de solicitud y el backend registra su IP. |
| `GET /turnos/atril/estado` | Público | Indica si el navegador ya está vinculado y en qué estado está la solicitud. |
| `POST /turnos/atril/espera-aprobacion` | Público | El atril consulta si su solicitud ya fue aprobada y recibe la credencial. |

- Cuerpo de la solicitud: `{}`. El backend genera el código, lo devuelve y guarda su hash junto con la IP del solicitante.
- Respuesta de la solicitud: `{ code, expiresAt, requestedAt }`. El código aparece **únicamente** en esta respuesta, que es la que el atril muestra en su pantalla.
- Respuesta del estado: `{ status: "UNLINKED" | "PENDING" | "LINKED", headquarter: { id, name, slug } | null }`. En `PENDING` el atril ya tiene un código vigente y solo espera la aprobación; en `LINKED` ya puede emitir.
- Cuerpo de la espera: `{ code }`. El atril envía el código que tiene en pantalla; la API lo contrasta con su hash y con la IP del solicitante.

El atril **no recibe la credencial por un canal distinto**: la obtiene cuando su solicitud es aprobada. `POST /turnos/atril/espera-aprobacion` es la consulta que el atril hace cada pocos segundos mientras espera, y es la que fija la cookie de credencial cuando la aprobación ocurre. El atril no aprueba nada: solo espera.

La lista de servicios, tipos de documento y clasificaciones que necesita el formulario **no se duplica**: el frontend del atril reutiliza el endpoint público `GET /turnos/sedes/:slug/config` una vez que conoce el `slug` de la sede, que llega en la respuesta de estado.

### 1.3 Ruta de emisión (existente, se modifica)

`POST /turnos/ticket` no cambia de contrato ni de cuerpo. Cambia **cómo decide** si exige coordenadas:

| Situación | Comportamiento |
|---|---|
| Sin cookie de atril | Flujo actual intacto: exige coordenadas y valida el radio contra el slug enviado. |
| Con cookie de atril válida y IP coincidente | Emite sin exigir coordenadas, usando la sede de la vinculación. Si el cuerpo trae `slug` y no coincide con la sede vinculada, se rechaza con `400`. |
| Con cookie de atril válida pero IP distinta | Se rechaza con `403`: la IP del atril cambió y hace falta volver a aprobar (RF-23). |
| Con cookie de atril presente pero inválida o revocada | Se rechaza con `403` para que la vista del atril detecte que debe reactivarse. |

El campo `skipGeolocation` **no se toca**: sigue siendo exclusivo de desarrollo y no es el mecanismo del atril.

### 1.4 Credencial del atril

- Cookie `turno_atril_token`, `HttpOnly`, `Secure` en producción, `SameSite=Lax` en desarrollo y `SameSite=None` en producción, `Path=/api/v1/turnos`, sin caducidad propia: la vigencia la gobierna la vinculación.
- El valor es un token opaco aleatorio de 32 bytes en hexadecimal. Solo se persiste su hash SHA-256.
- El navegador del atril no lo lee nunca: viaja solo en la cookie, y el backend lo resuelve en cada emisión.

**Por qué cookie y no un token en el encabezado:** con un token en `localStorage` cualquier script de la página puede leerlo. La cookie `HttpOnly` evita esa clase de robo, que es el riesgo real en un equipo compartido. El costo es `SameSite`, resuelto con `None` en producción.

**Por qué `SameSite=None` en producción:** el proyecto sirve el frontend desde varios subdominios distintos del dominio de la API (`app`, `www`, `test`), y el CORS de `environment.config.ts` lo confirma. En ese escenario la cookie es cross-site y `Lax` la descartaría en el `POST` de emisión.

### 1.5 Dirección IP del atril

- Se toma de `req.ip`. La aplicación ya tiene `app.set("trust proxy", 1)`, así que detrás de nginx el valor respeta `X-Forwarded-For` y corresponde al cliente real, no al proxy.
- Se registra en el anuncio, sin que ningún usuario escriba una IP. No hay rangos de red ni configuración manual.
- La IP se compara en la emisión contra la de la vinculación. Si no coinciden, la emisión se rechaza y el atril debe volver a anunciarse (RF-23).
- **Precondición de despliegue:** los pedestales se instalan con **IP estática**. Está resuelto en la operación de las sedes, no queda como pendiente de esta entrega. Gracias a eso, la dirección del atril es estable y la comparación de IP no bloquea el equipo por renovaciones de DHCP.

## 2. Persistencia

Una migración manual en `src/migrations/`, escrita en código. **La ejecuta el usuario**: el agente solo escribe el archivo y verifica el estado con `pnpm m:show`, sin correr `pnpm m:run` ni `pnpm m:revert`.

### 2.1 `turno_atril_requests`

Solicitudes pendientes de aprobación. Son efímeras: una vez aprobadas o vencidas, la fila queda como registro de auditoría.

| Columna | Tipo | Notas |
|---|---|---|
| `id` | `int` | PK auto incremental. |
| `code_hash` | `char(64)` | SHA-256 del código de solicitud. Único. |
| `ip_address` | `varchar(45)` | IP del atril que solicitó. Soporta IPv4 e IPv6. |
| `requested_at` | `datetime` | Momento de la solicitud. |
| `expires_at` | `datetime` | Ahora más 10 minutos. |
| `approved_at` | `datetime` | `null` mientras está pendiente. |
| `approved_by_user_id` | `int` | Usuario que aprobó (FK a `usuarios`). |
| `headquarter_id` | `int` | Sede a la que se vinculó. `null` mientras está pendiente. |
| `device_token_hash` | `char(64)` | SHA-256 de la credencial emitida al reclamarla. |

El hash del código **no se borra al aprobarse**: se marca `approved_at`. Así el backend distingue "código ya aprobado" de "código inexistente" y responde con el mensaje que pide la spec, sin exponer información a quien no tiene el código.

**El código nunca se persiste en claro.** RF-2 exige que solo se muestre en la pantalla del atril que lo generó, así que la tabla guarda únicamente su hash. La aprobación recibe el código que el administrador leyó en esa pantalla y lo busca por hash. El código en claro queda solo en la auditoría del anuncio (RF-6), que no se expone por la API.

### 2.2 `turno_atril_links`

Una fila por sede. La unicidad de `headquarter_id` es la garantía de "un atril por sede" a nivel de base de datos.

| Columna | Tipo | Notas |
|---|---|---|
| `id` | `int` | PK auto incremental. |
| `headquarter_id` | `int` | **Único**, con FK a `sedes`. Una fila por sede. |
| `request_id` | `int` | Solicitud que originó la vinculación (FK a `turno_atril_requests`). |
| `device_token_hash` | `char(64)` | SHA-256 de la credencial. `null` mientras no se emitió la credencial. |
| `ip_address` | `varchar(45)` | IP con la que se aprobó. Se compara en cada emisión. |
| `linked_at` | `datetime` | `null` si no está vinculado. |
| `revoked_at` | `datetime` | `null` si nunca se revocó. |
| `approved_by_user_id` | `int` | Usuario que aprobó (FK a `usuarios`). |
| `created_at` / `updated_at` | `datetime` | Marcas de tiempo. |

Índice único en `headquarter_id` e índice en `device_token_hash`.

### 2.3 `turno_atril_events`

Auditoría de la vinculación, exigida por RF-6, RF-7 y RF-30.

| Columna | Tipo | Notas |
|---|---|---|
| `id` | `int` | PK auto incremental. |
| `headquarter_id` | `int` | Sede. `null` en el anuncio, antes de aprobar. |
| `event_type` | `enum('ATRIL_REQUESTED','ATRIL_APPROVED','ATRIL_UNLINKED')` | Tipo de evento. |
| `user_id` | `int` | Usuario que ejecutó la acción (FK a `usuarios`). `null` en el anuncio. |
| `ip_address` | `varchar(45)` | IP del atril. |
| `detail` | `varchar(255)` | Detalle legible del evento. En el anuncio y la aprobación guarda `code=<código>`, como exige RF-6. |
| `created_at` | `datetime` | Momento del evento. |

### 2.4 `turnos.issue_channel`

Una columna para que la marca de emisión por atril sea **consultable**, no solo texto libre en el historial.

| Columna | Tipo | Notas |
|---|---|---|
| `issue_channel` | `enum('PUBLIC','ATRILE')` | `NOT NULL DEFAULT 'PUBLIC'`. Los turnos existentes quedan en `PUBLIC`. |

`PUBLIC` cubre tanto el móvil como cualquier emisión actual. `ATRILE` marca las emisiones hechas desde un atril vinculado.

### 2.5 Entidades

- `src/modules/turnos/entities/TurnoAtrilRequest.ts`
- `src/modules/turnos/entities/TurnoAtrilLink.ts`
- `src/modules/turnos/entities/TurnoAtrilEvent.ts`
- `Turno`: se agrega la propiedad `issueChannel` con la columna `issue_channel`.

Los nombres de tabla y de clase van en inglés, como el resto del módulo de turnos (`turno_classifications`, `turno_floors`, `turno_floor_services`).

## 3. Servicios

### 3.1 `TurnoAtrilService` (nuevo)

`src/modules/turnos/services/turno-atril.service.ts`. Toda la lógica de vinculación vive aquí; los controllers solo orquestan HTTP, como exige la constitución.

- `requestLinkage(ipAddress)`: genera un código aleatorio de 6 caracteres en mayúsculas sin caracteres ambiguos (`O`/`0`, `I`/`1`), persiste **solo su hash** con la IP del solicitante y vigencia de 10 minutos, registra el evento `ATRIL_REQUESTED` con el código en el detalle y devuelve el código **en texto plano, una única vez**.
- `listPendingRequests()`: solicitudes pendientes con su IP y su vencimiento, **sin el código** (RF-2).
- `approve(code, headquarterId, userId)`: busca la solicitud por hash del código; si no existe, `404`; si ya fue aprobada, `409`; si expiró, `400`; valida que la sede exista y tenga configuración de turnos habilitada (`404`); valida que la sede no tenga ya un atril vinculado (`409`); crea o reutiliza la vinculación con la IP de la solicitud, marca la solicitud como aprobada, registra `ATRIL_APPROVED` y devuelve la vinculación.
- `getStatus(token, ipAddress)`: estado del navegador para `GET /turnos/atril/estado`. Con credencial vigente devuelve `LINKED` y la sede; con una solicitud pendiente propia devuelve `PENDING`; sin ninguna de las dos, `UNLINKED`. Siempre con la misma forma: `{ status, headquarter }`.
- `claimCredential(code, ipAddress, currentToken)`: usado por la consulta de espera del atril. Exige el código y contrasta siempre la IP. Si la solicitud no fue aprobada devuelve `PENDING`; si expiró sin aprobarse, `400`. Si fue aprobada, verifica que la solicitud sea la que originó la vinculación vigente y emite la credencial **una sola vez**: si ya hay una credencial emitida, solo se la devuelve a quien la trae y a los demás les responde `409`.
- `resolveByToken(token, ipAddress)`: hashea el token, busca la vinculación con `device_token_hash` coincidente, `linked_at` no nulo y `revoked_at` nulo, y verifica que la IP coincida con la de la vinculación. Devuelve `null` si no resuelve o si no hay IP con la cual contrastar.
- `unlink(headquarterId, userId)`: marca `revoked_at`, limpia `device_token_hash` y `linked_at`, registra `ATRIL_UNLINKED`.
- `listStatus()`: estado por sede para la vista administrativa.

**Sobre el hash:** SHA-256 sin sal es correcto para estos valores. El código de solicitud y el token de dispositivo son cadenas aleatorias de alta entropía generadas por el servidor, no contraseñas elegidas por el usuario. Un atacante que consiga la base de datos no puede invertirlos ni volver a generar un token válido. `bcrypt` quedaría justificado para contraseñas de usuario, no aquí, y costaría una consulta por request de emisión.

**Sobre el canje:** es unidireccional: el atril pide, el administrador aprueba. El código no se usa para autorizar a nadie por sí solo: la emisión exige, además, la credencial y la IP coincidente.

**Sobre "un navegador por sede":** la fila única por sede cubre la regla de una vinculación por sede. La credencial se emite **una sola vez** por vinculación: si el atril ya tiene credencial y alguien reclama sin traerla, se rechaza con `409`. Así, un segundo equipo que se sepa el código no puede quedarse con el atril de otro. Copiar el token a mano a otro equipo sigue siendo posible para quien tenga acceso físico al atril; esa es la limitación documentada en la spec y no se resuelve sin atar el token a una huella del dispositivo, que sería frágil en equipos pequeños.

### 3.2 Modificaciones a servicios existentes

- `TurnoIssuanceService.issue`: el `IssueTurnInput` acepta `issueChannel?: "PUBLIC" | "ATRILE"`. El valor se escribe en `turnos.issue_channel` y en el `notes` del `TurnoTracking` de creación, que hoy dice siempre "Turno creado por paciente móvil". Con atril debe decir "Turno creado desde atril". **No cambia ninguna otra regla** de la emisión: ni validaciones, ni cola, ni piso, ni prioridad, ni el manejo del turno activo.
- `TurnoGeoService`: **no se modifica**. La validación de geolocalización se omite antes de invocarla, desde el controller, no dentro del servicio. Así el servicio sigue siendo el único dueño del cálculo de distancia y no gana un parámetro que lo convierta en un `if` de dos caminos.

### 3.3 Modificaciones al controller público

`TurnosPublicController.emitirTicket` cambia solo en el tramo previo a la validación geográfica:

1. Leer la cookie `turno_atril_token`.
2. Si no está, seguir exactamente el flujo actual.
3. Si está, resolver la vinculación con `TurnoAtrilService.resolveByToken`. Si no resuelve, `403`.
4. Si resuelve, verificar que el `slug` del cuerpo, si viene, corresponda a la sede vinculada; si no, `400`.
5. Omitir la llamada a `TurnoGeoService.validateRequest` y usar la sede vinculada en lugar de la del `slug`.
6. Pasar `issueChannel: "ATRILE"` a `TurnoIssuanceService.issue`.

El resto del método (cálculo de `aheadCount`, `estimatedWaitMinutes`, notificación de socket y respuesta `201`) queda **sin tocar**: es el mismo código y produce la misma respuesta que la pasarela pública, como exige RF-15, RF-16 y RF-19.

El controller público agrega tres métodos: `solicitarAtril`, `getEstadoAtril` y `esperarAprobacionAtril`.

## 4. Rutas y permisos

- `turnos-admin.routes.ts`: las cuatro rutas de atril usan la constante `administrador` que el router ya define. No se modifica `src/core/constants/roles.ts`.
- `turnos-public.routes.ts`: `POST /turnos/atril/solicitar`, `GET /turnos/atril/estado` y `POST /turnos/atril/espera-aprobacion` quedan sin `authenticate`, en el router público.

## 5. Configuración

No se agregan variables de entorno. La vigencia del código (10 minutos), la longitud del token y el intervalo de espera del atril son constantes del servicio, no configuración de despliegue. `JWT_SECRET` no interviene: la credencial del atril no es un JWT, porque una credencial de dispositivo debe ser revocable de inmediato.

## 6. Pruebas

Archivo nuevo `src/modules/turnos/__tests__/turno-atril.test.ts`.

Anuncio:

- El atril solicita y recibe un código, que se devuelve una sola vez.
- La IP del solicitante queda registrada sin que nadie la escriba.
- El código expira a los 10 minutos.
- El código nunca se persiste en claro ni aparece en el listado de pendientes.
- Un rol sin autorización no aprueba códigos ni consulta solicitudes.
- Un rol de Gestión (Gerente) tampoco opera el atril: el filtro `administrador` lo excluye.
- Sede inexistente o sin configuración de turnos habilitada: `404`.

Aprobación:

- Aprobar un código vigente vincula el atril a la sede y devuelve la IP.
- Aprobar dos veces el mismo código: `409`.
- Aprobar un código expirado: `400`.
- Aprobar para una sede que ya tiene atril: `409`.
- La vinculación persiste entre peticiones (no depende de memoria del proceso).
- El atril recibe la credencial cuando la aprobación ocurre.

Emisión:

- Con cookie válida e IP coincidente: emite sin coordenadas, con `issue_channel = ATRILE` y la misma forma de respuesta que la emisión pública.
- Con cookie válida e IP distinta: `403` y no emite.
- Con cookie válida y `slug` de otra sede: `400`.
- Sin cookie: exige coordenadas, como hoy. La prueba usa el validador real, no un mock, para comprobar el rechazo.
- Con cookie revocada: `403` y no emite.
- Paciente con turno activo: mismo `409` con `activeTicket` que la emisión pública.
- Sede deshabilitada: rechaza la emisión.

Credencial:

- La credencial se emite una sola vez por vinculación.
- Un segundo equipo que se sabe el código no puede quedarse con la credencial: `409`.
- Una solicitud que ya no es la vinculación vigente no puede reclamar: `403`.

Auditoría:

- Se registran `ATRIL_REQUESTED`, `ATRIL_APPROVED` y `ATRIL_UNLINKED` con su sede, su IP y su usuario.

Se actualizan las pruebas existentes de `turno-public.test.ts` si el cambio del tramo geográfico altera sus expectativas, y se agrega una prueba en `turno-geo.test.ts` que confirme que `TurnoGeoService` **no** cambió.

## 7. Frontend

La vista de atril vive en el repositorio de frontend. Este plan deja el contrato y las reglas de integración en `frontend-handoff.md` dentro de esta misma carpeta de spec:

- La cookie de credencial es `HttpOnly`: el frontend no la lee ni la envía a mano. Solo debe llamar a la API con `credentials: include` si el frontend y la API están en sitios distintos.
- El frontend del atril **no pide geolocalización** y no envía `userLatitude` ni `userLongitude`.
- La vista de atril muestra el código de solicitud y queda esperando; sondea el estado hasta que la aprobación ocurra.
- Ante un `403` de credencial, la vista del atril vuelve a la pantalla de espera.
- Tras emitir, muestra el turno y el botón «Siguiente paciente» que limpia el formulario (RF-24, RF-25, RF-26).

## 8. Verificación y salida

1. `npx tsc --noEmit`.
2. `pnpm test`.
3. `pnpm m:show` para reportar el estado de las migraciones. La ejecución (`pnpm m:run`) y la reversión (`pnpm m:revert`) las realiza el usuario.
4. Prueba manual en desarrollo: abrir la vista de atril en un navegador, anotar el código, aprobarlo desde la configuración de la sede y verificar que el atril queda habilitado para emitir.
5. Emitir un turno y verificar en la base de datos que `issue_channel = ATRILE` y que existen los eventos de auditoría.
6. Verificar que desde un navegador **sin** cookie de atril el flujo público sigue exigiendo coordenadas.
7. Verificar que un atril con la IP cambiada es rechazado hasta que se vuelva a aprobar.
8. Reversión: desvincular el atril desde la vista administrativa revoca la credencial de inmediato. La migración se revierte con `pnpm m:revert`, a cargo del usuario.

## 9. Riesgos

| Riesgo | Mitigación |
|---|---|
| La dirección IP del atril cambia y el atril queda bloqueado | Los pedestales se instalan con IP estática, precondición ya resuelta en la operación de las sedes. Si aun así cambiara, el atril vuelve a la pantalla de espera y un administrador lo aprueba de nuevo. |
| La cookie `SameSite=None` exige HTTPS en producción | El atril se despliega en un entorno con TLS. En desarrollo se usa `Lax`, suficiente porque `localhost` es mismo sitio. |
| El CORS debe admitir credenciales | `environment.config.ts` habilita los subdominios del proyecto; se verifica que las respuestas incluyan los headers correctos para el origen del atril. |
| Divergencia entre la emisión del atril y la pública | El principio de equivalencia de la spec y el hecho de que ambos compartan `POST /turnos/ticket` y `TurnoIssuanceService.issue` hacen que la divergencia sea difícil de introducir. Las pruebas cubren la igualdad de la respuesta. |
| Exceso de confianza en el atril | El sistema acredita que un navegador autorizado opera en la sede, no que el equipo permanezca en ese punto físico. Está documentado como limitación en la spec. |
| Un atacante con acceso físico al atril puede usarlo | El código de solicitud solo sirve en el equipo que lo generó, y el administrador ve la IP antes de aprobar. Es la mejor garantía posible sin atar la credencial a una huella del dispositivo. |
