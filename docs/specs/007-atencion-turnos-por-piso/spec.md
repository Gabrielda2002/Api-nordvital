# Spec 007 — Atención de turnos por piso

**Estado:** aprobada por el usuario. El plan técnico asociado no implica autorización para desplegar ni ejecutar migraciones.

## Objetivo

Indicar al paciente en qué piso esperar al recibir su ticket y permitir que el colaborador gestione la cola de su piso sin perder el orden automático ni el historial de su módulo.

## Alcance

- Configuración por sede de pisos, módulos, servicios y horarios de ingreso.
- Asignación del piso al emitir, atención y transferencias entre colas.
- Vista del colaborador con filtros de clasificación, historial y datos del paciente solo durante la atención.
- Estado y avisos de TV separados por piso.

## Criterios de aceptación

### Pisos, horarios y emisión

- **RF-1:** EL SISTEMA asociará cada módulo a un piso de su sede; cada piso corresponde a una sala de espera.
- **RF-2:** MIENTRAS exista una franja para un servicio en un piso, EL SISTEMA solo admitirá ingresos durante esa franja diaria, compartida por las clasificaciones de ese servicio.
- **RF-3:** DONDE un servicio habilitado no tenga franja configurada para el piso, EL SISTEMA permitirá ingresar durante toda la jornada.
- **RF-4:** CUANDO haya varios pisos abiertos para el servicio con módulos activos elegibles, EL SISTEMA asignará el de menor carga por módulo activo.
- **RF-5:** SI ningún piso abierto para el servicio tiene módulos activos elegibles, ENTONCES EL SISTEMA asignará el piso abierto con menos pendientes de ese servicio.
- **RF-6:** CUANDO dos o más pisos elegibles empaten en carga, EL SISTEMA alternará entre ellos.
- **RF-7:** CUANDO se emita un turno, EL SISTEMA informará el piso de espera en el ticket.
- **RF-8:** MIENTRAS no haya un módulo disponible para atender al paciente en su piso, EL SISTEMA mostrará la espera estimada como no disponible.
- **RF-9:** CUANDO cierre una franja, EL SISTEMA dejará de admitir emisiones y transferencias entrantes en esa cola.
- **RF-10:** MIENTRAS queden pendientes en una cola cuya franja terminó, EL SISTEMA mantendrá disponibles esos turnos para llamado automático y manual.

### Atención y pantallas

- **RF-11:** CUANDO se abra el panel de atención, EL SISTEMA mostrará todos los pendientes elegibles del colaborador en una sola lista, con prioridad primero, conteos por clasificación y el servicio actual de cada turno.
- **RF-12:** CUANDO el colaborador seleccione una clasificación, EL SISTEMA mostrará únicamente sus filas, sin modificar los conteos de la cola completa.
- **RF-13:** CUANDO el colaborador pulse **Llamar siguiente**, EL SISTEMA reclamará el pendiente elegible de su piso y servicios por prioridad y luego por orden de ingreso, sin aplicar el filtro visible.
- **RF-14:** CUANDO el colaborador pulse **Llamar** en una fila elegible, EL SISTEMA reclamará ese turno aunque haya otros de mayor prioridad.
- **RF-15:** SI dos módulos intentan reclamar el mismo turno, ENTONCES EL SISTEMA lo asignará a un solo módulo.
- **RF-16:** MIENTRAS el turno esté en atención, EL SISTEMA mostrará documento y celular únicamente a su colaborador a cargo.
- **RF-17:** EL SISTEMA omitirá documento y celular de la cola, del turno recién llamado, del historial y de la TV.
- **RF-18:** CUANDO se consulte el historial diario de un módulo, EL SISTEMA mostrará una fila por turno con el total de llamados desde el módulo y la hora del último, sin excluir llamados de colaboradores anteriores.
- **RF-19:** CUANDO se consulte una TV, EL SISTEMA mostrará activos, próximos y hasta cinco últimos turnos llamados exclusivamente en su piso.
- **RF-20:** CUANDO un módulo llame o rellame un turno, EL SISTEMA limitará el aviso a las pantallas del piso correspondiente.

### Transferencias

- **RF-21:** CUANDO el servicio de destino admita ingresos en el piso actual, EL SISTEMA mantendrá ese piso.
- **RF-22:** CUANDO el piso actual no admita el destino, EL SISTEMA buscará otro piso de la misma sede que sí lo admita y aplicará la regla de reparto.
- **RF-23:** CUANDO se complete una transferencia, EL SISTEMA actualizará el servicio y piso del ticket sin cambiar su código.
- **RF-24:** CUANDO un turno se transfiera, EL SISTEMA tomará la hora de transferencia como nueva antigüedad en destino, incluso si se mantiene el piso.
- **RF-25:** SI ningún piso admite el destino, ENTONCES EL SISTEMA rechazará la transferencia sin cambiar servicio, piso ni estado de origen.
- **RF-26:** CUANDO un turno cambie de piso, EL SISTEMA conservará sus llamados anteriores en el historial del piso donde ocurrieron.

## Escenarios de prueba clave

| Escenario | Resultado esperado |
|---|---|
| Muestras: turno emitido a las 9:29; franja cierra a las 9:30 | A las 9:30 o después no ingresan nuevos turnos ni transferencias para muestras; el pendiente sigue siendo llamable. |
| Franja abierta sin módulos activos | Se emite el turno, se informa el piso y no hay estimación. Cuando se abre el módulo, la antigüedad cuenta desde la emisión. |
| Filtro activo con un prioritario de otra categoría | **Llamar siguiente** puede seleccionar el prioritario; **Llamar** en una fila toma el turno elegido. |
| Tres llamados desde el mismo módulo | Una fila con tres llamados en ese módulo; una TV de otro piso no recibe esos avisos. |
| Transferencia a las 9:00 y otro turno de igual prioridad espera en destino desde las 8:30 | Se conserva el código; el turno de las 8:30 queda primero. |
| Solicitar el detalle antes y después de **Atender** | Documento y celular solo se incluyen para el colaborador a cargo después de iniciar atención. |

## Dependencias y pendientes

- El catálogo de clasificación debe admitir las tres opciones existentes, **Autorizaciones** y **Cita no programada**. La administración del catálogo queda fuera de esta entrega hasta acordar su alcance.
- [NECESITA ACLARACIÓN: ¿«4:00» corresponde a las 16:00 en el piso 2 de la Sede 07 Torre?] Esto bloquea cargar ese horario real, no preparar la funcionalidad.

## Fuera de alcance

- Salas de espera compartidas, franjas distintas por día de la semana y lógica exclusiva para la Torre.
- Cambiar las reglas de prioridad o exigir una sesión activa para emitir.
- Habilitar la configuración en producción o ejecutar migraciones como parte de esta aprobación.
