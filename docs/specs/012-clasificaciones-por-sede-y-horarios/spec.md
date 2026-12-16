# Spec 012 — Clasificaciones por sede y horarios

**Estado:** Aprobada por el usuario el 2026-12-15. La ejecución de migraciones y despliegues queda a cargo del usuario; el agente escribe la migración y verifica su estado con `pnpm m:show`.

## Objetivo

Permitir que cada sede configure qué clasificaciones de trámite ofrece para la emisión de turnos y en qué franja horaria diaria atiende cada una, garantizando que tanto la consulta pública como la emisión de turnos respeten dicha configuración sin interrumpir la operación de las sedes existentes.

## Contexto

- Actualmente el catálogo de clasificaciones de trámite es global: cualquier clasificación activa aparece disponible en todas las sedes durante todo el día, salvo la condición adicional de Confirmación de Citas cuando su servicio reservado no está disponible.
- En la operación real, no todas las sedes atienden las mismas clasificaciones ni todas las clasificaciones se habilitan durante la jornada completa.
- Las sedes ya cuentan con configuración individual de servicios y con franjas horarias diarias por piso y servicio (hora de apertura y cierre en formato de 24 horas o jornada completa). Este cambio extiende ese mismo modelo operativo de franja diaria a las clasificaciones asignadas por sede.

## Alcance

- Consulta administrativa de las clasificaciones asignadas a una sede junto con su horario configurado.
- Configuración atómica por sede de las clasificaciones habilitadas y su franja horaria diaria (o jornada completa).
- Filtrado en la configuración pública de cada sede (pasarela móvil y atril) para mostrar únicamente clasificaciones activas, asignadas a la sede y abiertas en la hora local actual.
- Validación en la emisión de turnos (pasarela móvil y atril) para exigir que la clasificación esté activa, asignada a la sede y dentro de su horario configurado.
- Regla de integridad en el catálogo global para impedir la eliminación de una clasificación mientras esté asignada a alguna sede.
- Precarga inicial de las sedes ya configuradas para turnos con todas las clasificaciones activas en jornada completa.

## Criterios de aceptación (EARS)

### Administración de clasificaciones por sede

- **RF-1:** CUANDO un usuario con acceso de gestión autorizado consulte las clasificaciones de una sede existente, EL SISTEMA devolverá el catálogo de clasificaciones activas indicando cuáles están asignadas a la sede junto con su horario configurado o la indicación de jornada completa.
- **RF-2:** SI se consulta o intenta modificar la configuración de clasificaciones de una sede inexistente, ENTONCES EL SISTEMA rechazará la solicitud informando que la sede no existe.
- **RF-3:** CUANDO un Administrador guarde la configuración de clasificaciones de una sede, EL SISTEMA reemplazará el conjunto completo de asignaciones de esa sede de forma atómica.
- **RF-4:** CUANDO un Administrador guarde la configuración de clasificaciones de una sede, EL SISTEMA aceptará únicamente clasificaciones existentes y activas del catálogo global.
- **RF-5:** SI la solicitud de configuración incluye una clasificación repetida, inexistente o inactiva, ENTONCES EL SISTEMA rechazará el cambio sin modificar las asignaciones actuales de la sede.
- **RF-6:** CUANDO un Administrador retire una clasificación de una sede o modifique su horario existiendo turnos sin resolver con esa clasificación en esa sede, EL SISTEMA permitirá el cambio sin alterar los turnos ya emitidos.
- **RF-7:** CUANDO un Administrador guarde una lista vacía de clasificaciones para una sede, EL SISTEMA retirará todas las clasificaciones asignadas a esa sede.

### Horarios por clasificación y sede

- **RF-8:** CUANDO se configure una franja horaria para una clasificación en una sede, EL SISTEMA exigirá hora de apertura y hora de cierre en formato de 24 horas.
- **RF-9:** SI una franja horaria incluye solo la hora de apertura o solo la hora de cierre, ENTONCES EL SISTEMA rechazará la configuración sin guardar cambios.
- **RF-10:** SI la hora de cierre no es estrictamente posterior a la hora de apertura dentro del mismo día, ENTONCES EL SISTEMA rechazará la configuración sin guardar cambios.
- **RF-11:** CUANDO no se indiquen horas de apertura ni de cierre para una clasificación asignada a una sede, EL SISTEMA interpretará que opera en jornada completa.
- **RF-12:** EL SISTEMA evaluará todas las franjas horarias en la hora local de la operación (`America/Bogota`).
- **RF-13:** MIENTRAS la hora local de la operación sea igual o posterior a la hora de apertura y estrictamente anterior a la hora de cierre, EL SISTEMA considerará abierta la clasificación en esa sede.

### Consulta pública (pasarela móvil y atril)

- **RF-14:** CUANDO se consulte la configuración pública de una sede, EL SISTEMA devolverá únicamente las clasificaciones activas del catálogo global que estén asignadas a esa sede y abiertas en el momento de la consulta.
- **RF-15:** MIENTRAS una clasificación asignada a una sede se encuentre fuera de su franja horaria, EL SISTEMA la ocultará de la configuración pública de esa sede.
- **RF-16:** CUANDO una sede no tenga clasificaciones asignadas o ninguna esté abierta en el momento de la consulta, EL SISTEMA devolverá una lista vacía de clasificaciones en su configuración pública.
- **RF-17:** SI la clasificación Confirmación de Citas está asignada y abierta en la sede pero su servicio reservado no está disponible según las reglas vigentes de sede y pisos, ENTONCES EL SISTEMA no la incluirá en la configuración pública.

### Emisión de turnos (pasarela móvil y atril)

- **RF-18:** SI se solicita emitir un turno en una sede que no tiene clasificaciones asignadas, ENTONCES EL SISTEMA rechazará la emisión sin crear el turno.
- **RF-19:** SI se solicita emitir un turno con una clasificación que no está asignada a la sede, ENTONCES EL SISTEMA rechazará la emisión sin crear el turno.
- **RF-20:** SI se solicita emitir un turno con una clasificación asignada a la sede fuera de su franja horaria en el momento de la solicitud, ENTONCES EL SISTEMA rechazará la emisión informando que la clasificación no está disponible en ese horario.
- **RF-21:** EL SISTEMA aplicará exactamente las mismas reglas de asignación y horario de clasificaciones por sede tanto en la pasarela móvil como en el atril.

### Integridad con el catálogo global y estado inicial

- **RF-22:** MIENTRAS una clasificación esté inactiva en el catálogo global, EL SISTEMA la excluirá de la configuración pública aunque permanezca asignada a la sede.
- **RF-23:** SI se solicita emitir un turno con una clasificación inactiva en el catálogo global, ENTONCES EL SISTEMA rechazará la emisión aunque permanezca asignada a la sede.
- **RF-24:** CUANDO se desactive una clasificación en el catálogo global, EL SISTEMA conservará sus asignaciones por sede sin eliminarlas.
- **RF-25:** SI un Administrador intenta eliminar del catálogo global una clasificación asignada a una o más sedes, ENTONCES EL SISTEMA rechazará la eliminación informando el conflicto sin modificar datos.
- **RF-26:** CUANDO se incorpore esta funcionalidad por primera vez, EL SISTEMA precargará en cada sede ya configurada para turnos todas las clasificaciones activas del catálogo global en jornada completa.
- **RF-27:** CUANDO se cree una nueva clasificación en el catálogo global después de la precarga inicial, EL SISTEMA la mantendrá sin asignaciones automáticas en ninguna sede.
- **RF-28:** CUANDO se configure una sede nueva para turnos después de la precarga inicial, EL SISTEMA la iniciará sin clasificaciones asignadas.

### Permisos

- **RF-29:** EL SISTEMA restringirá la modificación de las clasificaciones y horarios por sede exclusivamente al rol Administrador.
- **RF-30:** EL SISTEMA restringirá la consulta administrativa de clasificaciones y horarios por sede a los roles con acceso de gestión autorizados.

## Decisiones acordadas

1. **Modelo horario:** Una sola franja diaria por clasificación y sede (apertura y cierre en formato de 24 horas en `America/Bogota`, o sin horas para jornada completa), igual que las franjas vigentes de servicios por piso.
2. **Transición inicial:** Las sedes que ya operan con configuración de turnos se precargan con todas las clasificaciones activas en jornada completa; a partir de ahí la regla es estricta (una sede sin asignaciones no ofrece clasificaciones ni emite turnos).
3. **Visibilidad fuera de horario:** Las clasificaciones fuera de su franja horaria se ocultan de la configuración pública (y cualquier intento de emisión fuera de horario se rechaza).
4. **Cambios con operación en curso:** Retirar una clasificación de una sede o modificar su horario siempre se permite aunque haya turnos en curso con esa clasificación; los turnos ya emitidos continúan su flujo normal y el cambio aplica solo a nuevas emisiones.
5. **Altas posteriores:** Después de la precarga inicial, toda nueva clasificación del catálogo global y toda sede nueva inician sin asignaciones automáticas y se configuran manualmente.
6. **Eliminación en catálogo global:** No se puede eliminar del catálogo global una clasificación que siga asignada a una o más sedes; debe retirarse primero de esas sedes.

## Escenarios de prueba clave

| Escenario | Resultado esperado |
|---|---|
| Consultar clasificaciones de una sede existente | Devuelve el catálogo activo indicando qué clasificaciones están asignadas a la sede y su horario o jornada completa. |
| Consultar o guardar clasificaciones de una sede inexistente | Se rechaza informando que la sede no existe. |
| Guardar clasificaciones con un elemento repetido, inexistente o inactivo | Se rechaza sin modificar las asignaciones previas de la sede. |
| Guardar una franja con solo hora de apertura o solo hora de cierre | Se rechaza sin guardar cambios. |
| Guardar una franja con apertura 18:00 y cierre 08:00 o iguales | Se rechaza por no ser un intervalo válido del mismo día. |
| Guardar una clasificación asignada sin horas | Se guarda como jornada completa y permanece abierta todo el día. |
| Consultar configuración pública dentro de la franja (incluyendo hora exacta de apertura) | La clasificación aparece disponible. |
| Consultar configuración pública en la hora exacta de cierre o fuera de franja | La clasificación no aparece en la respuesta pública. |
| Emitir un turno (móvil o atril) en una sede sin clasificaciones asignadas | Se rechaza sin crear el turno. |
| Emitir un turno (móvil o atril) con una clasificación no asignada a la sede | Se rechaza sin crear el turno. |
| Emitir un turno (móvil o atril) con una clasificación asignada pero fuera de horario | Se rechaza informando que no está disponible en ese horario. |
| Retirar una clasificación o cambiar su horario con turnos pendientes del día en esa sede | Se permite el cambio; los turnos ya emitidos no se alteran y nuevas emisiones respetan la nueva configuración. |
| Confirmación de Citas asignada y abierta, pero sin servicio reservado disponible | No se incluye en la configuración pública y se rechaza su emisión. |
| Desactivar globalmente una clasificación asignada a una sede | Deja de ofrecerse y de emitirse en la sede, pero su asignación se conserva. |
| Intentar eliminar del catálogo global una clasificación sin turnos pero asignada a una sede | Se rechaza informando conflicto sin eliminarla. |
| Precarga inicial al incorporar la funcionalidad | Las sedes ya configuradas para turnos quedan con todas las clasificaciones activas en jornada completa. |
| Crear una nueva clasificación o configurar una sede nueva tras la precarga | No se crean asignaciones automáticas. |
| Usuario sin rol Administrador intenta modificar clasificaciones de una sede | Se rechaza por permisos. |

## Dependencias y restricciones

- Reutiliza las reglas vigentes del catálogo de clasificaciones (Spec 008), las reglas de Confirmación de Citas y servicios por sede (Spec 005) y el principio de equivalencia entre pasarela móvil y atril (Spec 010).
- Todas las horas se interpretan en zona horaria `America/Bogota` con intervalo semiabierto `[apertura, cierre)`.
- Esta spec cubre únicamente el comportamiento del backend; la interfaz administrativa y ajustes visuales de frontend corresponden a una unidad separada.

## Fuera de alcance

- Múltiples franjas horarias en un mismo día para una misma clasificación y sede (por ejemplo, jornada mañana y jornada tarde separadas).
- Horarios diferenciados por día de la semana, días festivos o excepciones por fecha calendario.
- Franjas horarias que crucen la medianoche.
- Horarios globales en el catálogo de clasificaciones independientes de la sede.
- Mostrar al paciente en la pasarela pública las clasificaciones cerradas o sus horarios próximos de apertura.
- Restringir sesiones de asesores, colas de atención, transferencias o enrutamiento por pisos según la clasificación del turno.
- Cambios en la interfaz de usuario (frontend administrativo, pasarela móvil o pantalla de atril).
- Ejecución de migraciones o despliegues como parte de la aprobación de esta spec.
