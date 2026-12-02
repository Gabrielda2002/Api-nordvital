# Spec 008 — Administración de la configuración de turnos por piso

**Estado:** aprobada por el usuario. Esta spec no autoriza desplegar ni ejecutar migraciones.

## Objetivo

Permitir que la operación configure desde la API administrativa los pisos, las clasificaciones, las franjas por piso y servicio, la asignación de piso de los módulos y la activación del enrutamiento por piso, sin depender de SQL manual y sin dejar configuraciones inconsistentes.

## Alcance

- Alta, consulta y edición de pisos por sede.
- Administración del catálogo de clasificaciones.
- Configuración de servicios y franjas por piso.
- Asignación de piso a módulos.
- Activación y desactivación del enrutamiento por piso.
- Validaciones de integridad y rechazo de cambios peligrosos.

## Criterios de aceptación

### Pisos

- **RF-1:** CUANDO se cree un piso, EL SISTEMA exigirá sede, código y nombre.
- **RF-2:** SI el código ya existe en la misma sede, ENTONCES EL SISTEMA rechazará el alta o la edición e informará el conflicto.
- **RF-3:** CUANDO se consulten los pisos de una sede, EL SISTEMA devolverá solo los de esa sede con su código y nombre.
- **RF-4:** CUANDO se edite un piso, EL SISTEMA permitirá cambiar código y nombre.
- **RF-5:** SI se intenta cambiar la sede de un piso, ENTONCES EL SISTEMA rechazará la operación.
- **RF-6:** SI se intenta eliminar un piso con ofertas, módulos o turnos asociados, ENTONCES EL SISTEMA rechazará la eliminación sin modificar datos.
- **RF-7:** CUANDO se elimine un piso sin referencias, EL SISTEMA lo retirará del catálogo.

### Clasificaciones

- **RF-8:** CUANDO se consulten las clasificaciones para administración, EL SISTEMA devolverá también las inactivas.
- **RF-9:** CUANDO se cree una clasificación, EL SISTEMA exigirá código y nombre.
- **RF-10:** SI el código ya existe, ENTONCES EL SISTEMA rechazará el alta e informará el conflicto.
- **RF-11:** EL SISTEMA normalizará el código a mayúsculas y solo aceptará letras, números y guion bajo.
- **RF-12:** CUANDO se edite una clasificación, EL SISTEMA permitirá cambiar nombre y estado.
- **RF-13:** SI se intenta cambiar el código de una clasificación, ENTONCES EL SISTEMA rechazará la operación.
- **RF-14:** CUANDO se desactive una clasificación, EL SISTEMA dejará de ofrecerla en la configuración pública y conservará los turnos históricos.
- **RF-15:** SI se intenta eliminar una clasificación usada por turnos, ENTONCES EL SISTEMA rechazará la eliminación.
- **RF-16:** CUANDO se elimine una clasificación sin turnos, EL SISTEMA la retirará del catálogo.

### Servicios y franjas por piso

- **RF-17:** CUANDO se consulte la configuración de un piso, EL SISTEMA devolverá los servicios ofrecidos con su franja o la indicación de jornada completa.
- **RF-18:** CUANDO se configure una oferta piso-servicio, EL SISTEMA exigirá que el servicio esté activo y asignado a la sede del piso.
- **RF-19:** CUANDO se configure una franja, EL SISTEMA exigirá apertura y cierre en hora de 24 horas.
- **RF-20:** SI una franja tiene solo una de las dos horas, ENTONCES EL SISTEMA rechazará la configuración.
- **RF-21:** SI el cierre no es posterior a la apertura, ENTONCES EL SISTEMA rechazará la configuración.
- **RF-22:** CUANDO no se indiquen horas, EL SISTEMA interpretará la oferta como jornada completa.
- **RF-23:** CUANDO se guarde la configuración de servicios de un piso, EL SISTEMA aplicará el conjunto completo de forma atómica.
- **RF-24:** SI se intenta retirar una oferta con turnos sin resolver emitidos en el día operativo actual en ese piso y servicio, ENTONCES EL SISTEMA rechazará el retiro sin modificar la configuración.
- **RF-25:** SI se intenta retirar una oferta usada por una sesión activa en ese piso, ENTONCES EL SISTEMA rechazará el retiro.
- **RF-26:** SI se intenta ofrecer un servicio en un piso de otra sede, ENTONCES EL SISTEMA rechazará la operación.

### Módulos

- **RF-27:** CUANDO se cree o edite un módulo, EL SISTEMA aceptará un piso opcional.
- **RF-28:** SI el piso indicado no pertenece a la sede del módulo, ENTONCES EL SISTEMA rechazará la operación.
- **RF-29:** SI el módulo tiene una sesión de atención activa, ENTONCES EL SISTEMA rechazará el cambio de piso.
- **RF-30:** SI la sede tiene enrutamiento habilitado y el piso no tiene ofertas, ENTONCES EL SISTEMA rechazará la asignación del módulo.
- **RF-31:** CUANDO se consulte un módulo, EL SISTEMA devolverá su piso o la ausencia de piso.

### Activación por sede

- **RF-32:** CUANDO se consulte la configuración de una sede, EL SISTEMA informará si el enrutamiento por piso está habilitado.
- **RF-33:** CUANDO se habilite el enrutamiento por piso, EL SISTEMA exigirá que todos los módulos activos de la sede tengan piso.
- **RF-34:** SI se intenta habilitar el enrutamiento y no existe al menos un piso con una oferta, ENTONCES EL SISTEMA rechazará la activación.
- **RF-35:** SI la sede tiene turnos emitidos en el día operativo actual (`America/Bogota`) que siguen pendientes, llamados o en atención, ENTONCES EL SISTEMA rechazará cambiar el modo de enrutamiento.
- **RF-36:** CUANDO se deshabilite el enrutamiento, EL SISTEMA conservará pisos, ofertas y asignaciones.
- **RF-37:** CUANDO se modifique la configuración de sede, piso u oferta, EL SISTEMA notificará a las sesiones de la sede.
- **RF-38:** EL SISTEMA interpretará las franjas en la hora local de la operación.
- **RF-39:** EL SISTEMA restringirá las escrituras al rol Administrador.
- **RF-40:** CUANDO un usuario autenticado consulte las opciones para iniciar atención, EL SISTEMA devolverá únicamente los módulos, sesiones activas, servicios asignados y configuración pública de su sede, e incluirá el piso de cada módulo.
- **RF-41:** CUANDO se consulte el estado de la sesión activa, EL SISTEMA devolverá el piso asociado al módulo junto con su identificador, código y nombre.

## Escenarios de prueba clave

| Escenario | Resultado esperado |
|---|---|
| Crear un piso con un código ya usado en la misma sede | Se rechaza y no se crea un duplicado. |
| Crear el mismo código en dos sedes distintas | Se permite; la unicidad es por sede. |
| Eliminar un piso con un módulo asignado | Se rechaza y el piso permanece. |
| Crear una clasificación con un código ya existente | Se rechaza y no se crea un duplicado. |
| Intentar cambiar el código de una clasificación | Se rechaza y el código original permanece. |
| Desactivar una clasificación usada por turnos | Deja de aparecer en la configuración pública y los turnos históricos la conservan. |
| Eliminar una clasificación con turnos | Se rechaza y la clasificación permanece. |
| Ofrecer un servicio de otra sede en un piso | Se rechaza sin modificar ofertas. |
| Franja con apertura 18:00 y cierre 08:00 | Se rechaza por no ser un intervalo del mismo día. |
| Franja con solo apertura | Se rechaza sin guardar cambios. |
| Retirar una oferta con un turno pendiente del día operativo en ese piso | Se rechaza y la configuración anterior queda intacta. |
| Asignar a un módulo un piso de otra sede | Se rechaza sin modificar el módulo. |
| Cambiar de piso un módulo con sesión activa | Se rechaza y la sesión continúa en su piso. |
| Habilitar el enrutamiento con un módulo activo sin piso | Se rechaza y el modo sigue deshabilitado. |
| Habilitar el enrutamiento con turnos pendientes del día operativo actual en la sede | Se rechaza y el modo sigue deshabilitado. |
| Habilitar el enrutamiento con turnos pendientes solo de días anteriores | Se permite si se cumplen los demás requisitos. |
| Deshabilitar el enrutamiento sin turnos sin resolver | Se permite y se conservan pisos, ofertas y asignaciones. |
| Consultar opciones de atención desde una sede distinta a la del usuario | No se exponen módulos, servicios ni sesiones de otras sedes. |
| Consultar opciones o estado con un módulo en un piso | El módulo incluye `floorId` y `floor: { id, code, name }`; si no tiene piso, `floor` es `null`. |

## Dependencias y pendientes

- Depende de la spec 007: reutiliza los pisos, ofertas, franjas, clasificaciones, la asignación de piso de módulos y el modo de enrutamiento ya definidos.
- Al retirar un servicio de un piso o sede, o desactivarlo del catálogo, solo bloquean los turnos sin resolver emitidos en el día operativo actual (`America/Bogota`) en el alcance de la operación. Las sesiones activas siguen bloqueando sin importar su fecha. Al retirar un servicio de una sede, sus ofertas se eliminan en cascada.
- La carga del mapeo real de módulos, servicios y horarios sigue siendo una tarea operativa; esta spec entrega las herramientas, no los datos.

## Fuera de alcance

- Cambiar las reglas de asignación, prioridad, emisión, transferencia, panel o TV.
- Migrar o asignar automáticamente pisos a datos históricos.
- Mover turnos entre pisos desde la administración.
- Gestionar usuarios o roles.
- Horarios distintos por día de la semana o franjas que crucen medianoche.
- Habilitar sedes o ejecutar migraciones como parte de esta aprobación.
