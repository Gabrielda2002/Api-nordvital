# Spec 010 - Emisión de turnos desde atriles sin geolocalización

**Estado:** aprobada por el usuario el 2026-12-03, con las decisiones 1, 2, 3 y 4, y el flujo de vinculación invertido por decisión 5. La escritura y ejecución de migraciones y los despliegues quedan a cargo del usuario; el agente solo las escribe y verifica su estado con `pnpm m:show`.

## Objetivo

Permitir que en algunas sedes, equipadas con atriles de pantalla (computadores pequeños, fijos, sin GPS, instalados dentro del recinto), los pacientes puedan solicitar turno igual que en la pasarela pública, sin que el sistema exija coordenadas de geolocalización.

La presencia del paciente en la sede se garantiza por una vía distinta: el atril está instalado dentro de la sede y solo opera si un usuario autorizado lo habilita desde la configuración de esa sede.

## Contexto

- La pasarela pública de turnos valida que el paciente esté físicamente en la sede, comparando las coordenadas que entrega el dispositivo contra la ubicación y el radio de tolerancia configurados para la sede.
- Los atriles no tienen GPS, por lo que no pueden entregar coordenadas y hoy quedan excluidos del circuito de turnos.
- No es posible inferir el dispositivo físico de una solicitud: la IP de un atril es la de la sede y el navegador no entrega un identificador confiable del equipo. Por eso la vinculación se hace de forma explícita y aprobada por un usuario autorizado.

### Principio de equivalencia

La emisión desde el atril es **exactamente el mismo proceso** que la emisión desde la pasarela pública. La única diferencia es la validación de ubicación: el atril no valida geolocalización porque no dispone de GPS.

Todo lo demás es idéntico: mismos datos requeridos, misma lista de servicios habilitados en la sede, mismas reglas de prioridad, clasificación, asignación de piso y cola, misma respuesta de conflicto por turno activo, mismo formato de respuesta y mismo mecanismo de consulta del turno emitido.

No existirá una lógica de emisión paralela, ni reglas duplicadas, ni una lista de servicios propia del atril.

## Alcance

- Anuncio de un atril no vinculado, con generación automática de un código de solicitud y registro automático de su dirección IP.
- Aprobación de esa vinculación por un usuario autorizado, desde la configuración de la sede.
- Emisión de turno desde el atril con las mismas reglas de la pasarela pública, sin validación de geolocalización.
- Desvinculación y revocación del atril desde la configuración de la sede.
- Registro de auditoría del anuncio, la aprobación, la desvinculación y de las emisiones originadas en un atril.

## Fuera de alcance

- **Emisión sin conexión (offline)**: el atril requiere conexión con el servidor. No habrá cola local ni sincronización diferida.
- **Más de un atril por sede**: cada sede admite como máximo un atril vinculado.
- **Exención de geolocalización a nivel de sede**: la web móvil de una sede con atril sigue validando las coordenadas del paciente.
- **Aplicación nativa o kiosco de sistema operativo**: la vista del atril se entrega como web.
- **Impresión de tickets**.
- **Cambios en la lógica de asignación de piso, colas o prioridades**: el atril reutiliza el circuito de emisión existente.
- **Modificación del módulo de inventario o de los dispositivos de la sede**.
- **Verificación física del atril**: el sistema acredita que un navegador autorizado opera en la sede, no que el equipo permanezca en ese punto físico.
- **Configuración manual de direcciones IP**: la dirección IP se toma y se registra automáticamente. Ningún usuario escribe una IP.

## Criterios de aceptación

### Anuncio del atril

- **RF-1:** CUANDO un atril sin vincular abra la vista de activación, ENTONCES EL SISTEMA generará un código de solicitud, lo mostrará en pantalla y registrará la dirección IP del equipo que lo solicitó.
- **RF-2:** EL SISTEMA mostrará el código de solicitud únicamente en la pantalla del atril que lo generó, y no lo expondrá en ninguna otra respuesta de la API.
- **RF-3:** SI el código de solicitud ha sido aprobado previamente, ENTONCES EL SISTEMA lo rechazará informando que ya fue aprobado.
- **RF-4:** SI el código de solicitud ha expirado, ENTONCES EL SISTEMA lo rechazará informando que expiró. La vigencia del código es de 10 minutos desde su emisión.
- **RF-5:** SI la sede ya tiene un atril vinculado y un usuario autorizado aprueba un nuevo código, ENTONCES EL SISTEMA exigirá la desvinculación del atril previo antes de permitir la vinculación del nuevo.
- **RF-6:** EL SISTEMA registrará en la auditoría el código de solicitud generado, con su dirección IP y el momento de su emisión.
- **RF-7:** EL SISTEMA registrará en la auditoría la vinculación efectiva, con la sede, la dirección IP del atril, el momento de la aprobación y el usuario que la autorizó.

### Aprobación por parte del administrador

- **RF-8:** EL SISTEMA proporcionará una pantalla de activación que muestre el código de solicitud y espere la aprobación.
- **RF-9:** CUANDO un usuario con rol Administrador apruebe un código de solicitud, ENTONCES EL SISTEMA vinculará el atril que lo generó a la sede elegida por ese usuario.
- **RF-10:** CUANDO un atril quede vinculado a una sede, ENTONCES EL SISTEMA conservará esa vinculación ante reinicios del dispositivo y cierre de sesión del navegador.
- **RF-11:** SI un usuario autorizado aprueba un código de solicitud para una sede que ya tiene un atril vinculado, ENTONCES EL SISTEMA rechazará la aprobación por conflicto de vinculación.
- **RF-12:** EL SISTEMA habilitará la credencial en un único navegador por sede. Un segundo equipo no podrá vincularse a la misma sede.
- **RF-13:** EL SISTEMA mostrará al usuario que aprueba el código la dirección IP del atril que lo generó, sin que este tenga que registrarla manualmente.

### Emisión desde el atril

- **RF-14:** CUANDO un navegador vinculado a una sede solicite la emisión de un turno, ENTONCES EL SISTEMA emitirá el turno sin exigir coordenadas de geolocalización.
- **RF-15:** EL SISTEMA emitirá el turno usando la misma lista de servicios habilitados en la sede que aplica la pasarela pública. El atril no define una lista propia de servicios.
- **RF-16:** EL SISTEMA exigirá en el atril los mismos datos de paciente y servicio que exige la pasarela pública: número de documento, tipo de documento, nombre, teléfono y servicio.
- **RF-17:** SI un navegador no vinculado solicita la emisión de un turno, ENTONCES EL SISTEMA exigirá las coordenadas de geolocalización y validará la distancia contra la sede.
- **RF-18:** SI la sede del atril vinculado tiene deshabilitada la emisión de turnos, ENTONCES EL SISTEMA rechazará la solicitud.
- **RF-19:** SI el paciente ya tiene un turno activo, ENTONCES EL SISTEMA devolverá la misma respuesta de conflicto con el turno activo que la pasarela pública devuelve.
- **RF-20:** CUANDO un turno se emita desde un atril, ENTONCES EL SISTEMA registrará la sede de origen y la marca de emisión por atril en la auditoría del turno.
- **RF-21:** SI el atril no logra contactar al servidor, ENTONCES EL SISTEMA no emitirá ningún turno y la interfaz informará al paciente que no fue posible solicitar el turno.
- **RF-22:** SI el servidor rechaza la solicitud de activación o de emisión por credencial inválida o revocada, ENTONCES EL SISTEMA conservará el estado de atril no vinculado y no emitirá el turno.
- **RF-23:** SI la dirección IP del atril cambia después de la vinculación, ENTONCES EL SISTEMA rechazará la emisión hasta que un usuario autorizado vuelva a aprobar el atril. Los pedestales se instalan con dirección IP estática, por lo que este caso es una protección ante fallos de configuración y no un escenario de operación habitual.

### Comportamiento de la pantalla del atril

- **RF-24:** CUANDO el atril emite un turno, ENTONCES la interfaz mostrará el turno generado con su código.
- **RF-25:** MIENTRAS haya un turno emitido visible en pantalla, ENTONCES la interfaz mostrará un botón «Siguiente paciente».
- **RF-26:** CUANDO se pulse el botón «Siguiente paciente», ENTONCES la interfaz limpiará los datos del paciente y volverá a mostrar el formulario inicial.
- **RF-27:** MIENTRAS el atril esté esperando la aprobación, ENTONCES la interfaz mostrará el código de solicitud y el estado de espera.

### Desvinculación

- **RF-28:** CUANDO un usuario con rol Administrador desvincula un atril de una sede, ENTONCES EL SISTEMA revocará de inmediato la credencial del navegador vinculado a esa sede.
- **RF-29:** SI un navegador cuya credencial fue revocada intenta emitir un turno, ENTONCES EL SISTEMA rechazará la solicitud.
- **RF-30:** EL SISTEMA registrará en la auditoría la desvinculación, con la sede, el momento y el usuario que la ejecutó.

## Roles autorizados

- **Administrador**: puede aprobar la vinculación de un atril, ver el estado del atril y desvincularlo.
- Cualquier otro rol no puede operar la configuración del atril.

## Decisiones aprobadas

- **[DECISIÓN 1 - un atril por sede] Cada sede admite un único atril vinculado.** Si la sede ya tiene uno, se debe desvincular antes de aprobar un atril nuevo. La credencial habilita un solo navegador y una sola sede: un segundo equipo no puede vincularse a la misma sede.
- **[DECISIÓN 2 - la exención es del atril, no de la sede] La validación de geolocalización se omite únicamente para el navegador vinculado al atril.** La web móvil de esa misma sede sigue validando las coordenadas del paciente.
- **[DECISIÓN 3 - por ahora solo Administrador] El rol Administrador gestiona la aprobación de la vinculación, la consulta del estado y la desvinculación del atril.** El conjunto de roles queda abierto: cuando se solicite ampliarlo, se agregarán los roles correspondientes sin cambiar el comportamiento del atril.
- **[DECISIÓN 4 - mismo proceso de emisión] La emisión del atril es exactamente la misma que la de la pasarela pública; la única diferencia es que no valida geolocalización.** No hay una lista propia de servicios ni reglas duplicadas. Los datos exigidos, la lista de servicios de la sede, la respuesta de conflicto por turno activo y el formato de respuesta son los mismos.
- **[DECISIÓN 5 - el atril se anuncia y el administrador aprueba] El código de solicitud lo genera el propio atril y el administrador lo aprueba.** Con el flujo inverso, el código se generaba desde el equipo del administrador y el canje ocurría en el atril: al ser equipos distintos, sus direcciones IP no coinciden, de modo que cualquier comparación de IP rechazaría siempre el canje legítimo. Con este flujo, la dirección IP que se registra es siempre la del atril, se toma de forma automática y sin que ningún usuario escriba una IP, y el código solo sirve si quien lo lee tiene acceso físico al equipo. La aprobación muestra la IP al administrador para que la contraste con la de su sede.

### Parámetros fijados

- **Vigencia del código de solicitud:** 10 minutos. Superado ese plazo, el código queda expirado y el sistema lo rechaza.
- **Expiración de la credencial del navegador:** no expira por tiempo. Rige mientras la vinculación esté vigente y termina únicamente por desvinculación.
- **Dirección IP:** se registra automáticamente en el anuncio y se muestra al administrador en la aprobación. No hay configuración manual de IP ni rangos de red. Los pedestales se instalan con dirección IP estática.

## Escenarios de prueba clave

| Escenario | Resultado esperado |
|---|---|
| Un atril sin vincular abre la vista de activación | Se genera un código de solicitud, se muestra en su pantalla y se registra su IP |
| El administrador aprueba ese código | El atril queda vinculado a la sede elegida y la vinculación sobrevive al reinicio |
| El mismo código se aprueba por segunda vez | Se rechaza indicando que ya fue aprobado |
| Se aprueba un código pasado más de 10 minutos | Se rechaza indicando que expiró |
| Un rol sin autorización intenta aprobar el código | Se rechaza por permisos |
| El administrador intenta aprobar un segundo atril en la misma sede | Se exige desvincular el anterior |
| El atril espera la aprobación | Su pantalla muestra el código y el estado de espera |
| El atril emite un turno | Se emite sin coordenadas, con la misma respuesta de la pasarela pública, y queda auditado como emisión por atril |
| Un celular en la misma sede con atril emite un turno | Se exige geolocalización y se valida la distancia |
| La IP del atril cambia tras la vinculación | Se rechaza la emisión hasta que se vuelva a aprobar |
| El paciente ya tiene un turno activo | Se devuelve la misma respuesta de conflicto de la pasarela pública |
| La sede del atril tiene deshabilitados los turnos | Se rechaza la emisión |
| Administrador desvincula el atril y luego el navegador intenta emitir | Se rechaza por credencial revocada |
| El atril emite y se pulsa «Siguiente paciente» | Los datos del paciente se limpian y vuelve el formulario inicial |
| El servidor está inaccesible desde el atril | No se emite turno y el paciente ve un mensaje de error |

## Dependencias

- Spec 002 (gestión de turnos): define el circuito de emisión de tickets que el atril reutiliza sin duplicarlo.
- Spec 005 (servicios por sede y colas prioritarias): define la lista de servicios habilitados en la sede que el atril usa sin cambios.
- La configuración de sede existente (`turno_sedes_config`) es el punto de partida para asociar el atril a su sede.
