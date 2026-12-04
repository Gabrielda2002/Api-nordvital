# Handoff de frontend — Vista de atril de turnos

Este documento describe el contrato entre la API y la vista de atril. La vista vive en el repositorio de frontend; la API queda descrita en [spec.md](spec.md) y [plan.md](plan.md).

## 1. Qué es un atril

Un equipo fijo, sin GPS, instalado dentro de la sede. La vista de atril es una página web que corre en ese equipo. La diferencia con la pasarela pública es una sola: **el atril no envía coordenadas y la API no le exige estar dentro del radio**.

Todo lo demás es idéntico. La misma lista de servicios de la sede, los mismos datos de paciente, el mismo tipo de turno, la misma respuesta y el mismo seguimiento del turno.

## 2. Flujo de la vista de atril

```
1. Apertura        → GET  /turnos/atril/estado
2. Sin vincular    → POST /turnos/atril/solicitar       {}
                    → muestra el código y espera
3. Esperando       → POST /turnos/atril/espera-aprobacion  { code }   (sondeo)
4. Aprobado        → recibe la cookie y pasa al formulario
5. Cargar servicios→ GET  /turnos/sedes/:slug/config
6. Emitir turno   → POST /turnos/ticket                { slug, classification, serviceId, documentNumber, documentTypeId, name, phoneNumber }
7. Siguiente      → limpiar formulario, volver al paso 6
```

El atril **nunca aprueba**. Solo anuncia su código y espera. La aprobación la hace un Administrador desde la configuración de la sede.

### 2.1 Consulta del estado

`GET /turnos/atril/estado`

Responde `200` con uno de tres estados:

```json
{ "status": "LINKED",  "headquarter": { "id": 7, "name": "Sede Norte", "slug": "sede-norte" } }
{ "status": "PENDING", "headquarter": null }
{ "status": "UNLINKED", "headquarter": null }
```

- `LINKED`: el atril está habilitado. La vista arranca en el formulario.
- `PENDING`: el atril ya tiene un código vigente y está esperando la aprobación.
- `UNLINKED`: no hay ni solicitud ni vinculación. La vista debe pedir un código.

No recibe parámetros: **la cookie de credencial y la IP identifican al atril**.

### 2.2 Solicitar la vinculación

`POST /turnos/atril/solicitar`

Cuerpo vacío: `{}`. El backend genera el código, registra **la IP del propio atril** y la devuelve.

Respuesta `201`:

```json
{ "code": "K7MQ2X", "expiresAt": "2026-12-03T10:10:00.000Z", "requestedAt": "2026-12-03T10:00:00.000Z" }
```

El código se muestra en la pantalla del atril. El atril lo conserva porque lo necesita para el sondeo de la aprobación.

Si se llama de nuevo, se genera un código nuevo y el anterior queda invalidado: el atril siempre muestra el más reciente.

### 2.3 Esperar la aprobación

`POST /turnos/atril/espera-aprobacion`

Cuerpo: `{ "code": "K7MQ2X" }`, con el código que el atril tiene en pantalla. La API lo contrasta con su hash y con la dirección IP del solicitante.

La vista la llama cada pocos segundos mientras espera.

- Si la solicitud sigue pendiente: `200` con `{ "status": "PENDING", "headquarter": null }`.
- Si fue aprobada: `200` con `{ "status": "LINKED", "headquarter": { id, name, slug } }` y **fija la cookie de credencial** (`turno_atril_token`, `HttpOnly`). A partir de ahí la vista ya puede emitir.
- `400` si el código expiró sin ser aprobado: la vista vuelve al paso 2 y muestra un código nuevo.
- `403` si la solicitud no corresponde a ese equipo o el atril fue desvinculado.
- `404` si el código no existe.
- `409` si el atril ya tiene una credencial emitida y quien pregunta no la trae. Es el caso de un segundo equipo con el mismo código: la credencial no se vuelve a emitir.

La cookie nunca la lee el frontend: no la copia, no la guarda en `localStorage` y no la envía a mano.

La cookie es **persistente** (un año) y la API la renueva en cada emisión. Sobrevive al reinicio del equipo y al cierre del navegador, así que el atril no pierde la vinculación por perder la sesión.

### 2.4 Datos del formulario

La vista **reutiliza el endpoint público `GET /turnos/sedes/:slug/config`**, con el `slug` que devuelve el estado o la aprobación. Trae la lista de servicios de la sede, los tipos de documento y las clasificaciones: exactamente los mismos que muestra la web móvil.

No hay un endpoint de configuración propio para el atril.

### 2.5 Emisión

`POST /turnos/ticket`

**El cuerpo es el mismo que usa la pasarela pública.** La vista de atril no tiene un payload alternativo.

La diferencia: **no se envían `userLatitude`, `userLongitude` ni `skipGeolocation`**. La API deduce la sede de la cookie y omite la validación de distancia.

Respuesta `201` con la misma forma de la pasarela pública: `token`, `ticketCode`, `priority`, `dailyNumber`, `classification`, `floor`, `status`, `aheadCount`, `estimatedWaitMinutes`, `queueEnteredAt`, `headquarter`, `service`, `createdAt`.

Respuesta `409` con `{ message, activeTicket }` cuando el paciente ya tiene un turno activo. La vista muestra ese turno, igual que la web.

## 3. Reglas de integración

1. **La cookie es `HttpOnly`.** El frontend no la ve. Si el frontend y la API están en sitios distintos (por ejemplo `app.nordvitalips.com` contra `test.nordvitalips.com`), las peticiones deben enviarse con `credentials: "include"`. Si están en el mismo sitio, funciona sin tocar nada.
2. **No pedir geolocalización.** La vista de atril no debe solicitar permisos de ubicación al navegador ni enviar coordenadas.
3. **Ante un `403` en la emisión**, puede ser que la credencial quedó revocada o que la **IP del atril cambió**. En ambos casos la vista vuelve a la pantalla de espera y vuelve a pedir un código.
4. **Ante un `409` en la emisión**, el paciente ya tiene turno: mostrar el turno activo, no un error.
5. **Ante un `409` en la espera de aprobación**, el atril ya tiene una credencial emitida y este navegador no la trae. La vista debe avisar que hace falta que un Administrador desvincule el atril para poder emitir de nuevo.
6. **Ante un error de red**, no se emitió nada. Mostrar un mensaje al paciente indicando que no fue posible solicitar el turno, y no limpiar los datos del formulario para que pueda reintentar.
7. **No limpiar el formulario solo.** Tras una emisión exitosa, el turno queda visible hasta que el usuario pulse «Siguiente paciente».
8. **El sondeo de espera debe ser conservador** (por ejemplo, cada 5 segundos) y detenerse en cuanto la aprobación ocurra.

## 4. Comportamiento de la pantalla

- Al abrir, si el estado es `LINKED`, arranca en el formulario.
- Al abrir, si el estado es `UNLINKED` o `PENDING`, muestra la pantalla de espera con el código.
- Al emitir, muestra el código del turno generado.
- Mientras haya un turno visible, muestra el botón **«Siguiente paciente»**.
- Al pulsar «Siguiente paciente», limpia los datos del paciente y vuelve al formulario inicial.

La limpieza es responsabilidad del frontend: el backend no guarda datos de paciente en el navegador.

El código de solicitud se conserva en la pantalla mientras el atril espera la aprobación, porque es lo que envía en el sondeo. Una vez vinculada, la vista deja de mostrarlo: la credencial viaja sola en la cookie.

## 5. Permisos del administrador

Las rutas de configuración del atril no están en el flujo del paciente. Las consume la pantalla administrativa:

| Método y ruta | Rol mínimo | Uso |
|---|---|---|
| `GET /turnos/admin/atril/solicitudes` | Administrador | Solicitudes pendientes con la IP del atril que las generó. |
| `POST /turnos/admin/atril/aprobar` | Administrador | Aprueba un código y vincula el atril a una sede. |
| `GET /turnos/admin/atril` | Administrador | Estado de atril de todas las sedes. |
| `DELETE /turnos/admin/atril/:headquarterId` | Administrador | Desvincula el atril y revoca su credencial. |

**La vista de aprobación debe mostrar la IP del atril** antes de aprobar. Ese es el control que permite al administrador detectar que la solicitud no viene del equipo esperado. Ningún usuario escribe una IP: la registra el sistema.

El código se devuelve **únicamente** en la respuesta de `POST /turnos/atril/solicitar`, en el atril. La API no lo expone en ninguna otra respuesta, tampoco en `GET /turnos/admin/atril/solicitudes`: el administrador **lo lee de la pantalla del atril** y lo ingresa en el formulario de aprobación. Ese es el punto de RF-2: el código solo sirve para quien tiene acceso físico al equipo.

## 6. Lo que este flujo no cubre

- **Sin conexión:** si el servidor no responde, no hay emisión. No hay cola local.
- **Un atril por sede:** una sede no admite dos atriles. Para reemplazarlo, hay que desvincular el anterior.
- **Una credencial por atril:** la credencial se emite una sola vez. Si la vista pierde la cookie, tiene que pedirle a un Administrador que desvincule el atril para volver a emitirla.
- **IP inestable:** los pedestales se instalan con IP estática, así que no debería cambiar. Si aun así cambia, el atril deja de poder emitir hasta que un administrador lo apruebe de nuevo.
- **La vista de atril no es la web móvil.** La web móvil sigue exigiendo geolocalización, incluso en una sede con atril.
