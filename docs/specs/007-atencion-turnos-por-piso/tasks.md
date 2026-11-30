# Tareas — Atención de turnos por piso

**Estado:** tandas 1, 2, 3 y 4 implementadas y verificadas localmente; migraciones pendientes de ensayo y aplicación. Cada bloque incluye pruebas y documentación de su contrato.

1. **Catálogo y configuración**
   - [x] Preparar la migración al catálogo y mantener el contrato de códigos existente.
   - [x] Incorporar pisos, catálogo de ofertas por piso y franjas; validar integridad por sede.
   - [x] Documentar cómo relevar el mapeo real de módulos y activar sedes existentes sin inventar pisos.
2. **Emisión y transferencia**
   - [x] Exponer disponibilidad y asignar piso al emitir, también cuando no haya módulos activos.
   - [x] Registrar la entrada en cola; actualizar turno y destino en transferencias de forma atómica.
   - [x] Probar apertura, cierre, empates concurrentes simulados, transferencia rechazada y orden en destino.
3. **Panel de atención**
   - [x] Exponer la cola con clasificación, conteos y servicio actual.
   - [x] Agregar selección manual sin cambiar el orden automático ni permitir reclamo doble.
   - [x] Agrupar historial por módulo y mostrar contacto únicamente desde **Atender**.
4. **Pantallas y verificación**
   - [x] Aislar el estado y los avisos de TV por piso; verificar historial tras una transferencia.
   - [x] Actualizar Swagger y documentar los cambios que debe consumir el frontend.
   - [x] Ejecutar pruebas, verificación de tipos y revisión de migraciones; acordar ambiente MySQL para el ensayo.

**Configuración real pendiente:** confirmar la hora de cierre de la segunda franja del piso 2 de la Torre y verificar los servicios y módulos asignados antes de activarla.

## Evidencia de la tanda 1

- `pnpm test`: 139 pruebas aprobadas, con pruebas de contrato y de migración mediante ejecutor simulado y metadatos MySQL de TypeORM sin conexión. Se comprueba que el enum se retira solo después de migrar los datos.
- `npx tsc --noEmit`: aprobado. `pnpm m:show`: las dos migraciones de la tanda están pendientes.
- No se ejecutó un cambio de esquema en MySQL; queda pendiente el ensayo del corte en un entorno autorizado.
- Reversión limitada a los cambios de catálogo, configuración pública y entidades de pisos. La migración de catálogo impide volver al enum si hay turnos con códigos nuevos; la de pisos impide retirar el esquema mientras haya pisos configurados. Ver [preparación y corte](plan.md#preparación-y-corte-por-sede).

## Evidencia de la tanda 2

- `pnpm test`: 146 pruebas aprobadas, incluidas emisión concurrente simulada, horario de Bogotá, capacidad por piso, transferencia sin cambios cuando no hay destino y SQL de despacho generado por TypeORM con ejecutor simulado. `npx tsc --noEmit`: aprobado.
- `pnpm m:show`: las tres migraciones de 007 siguen pendientes. No se probaron migraciones ni concurrencia sobre MySQL real.
- La activación queda en `false`. La reversión de la tanda 2 restaura los consumidores de emisión, transferencias y colas, sin retirar el catálogo ni los pisos de la tanda 1. La migración de enrutamiento bloquea su reversión ante una sede activa o datos de ingreso/historial existentes.

## Evidencia de la tanda 4

- `pnpm test`: 157 pruebas aprobadas. Pruebas focalizadas de TV y atención: 51 aprobadas. `npx tsc --noEmit`: aprobado.
- La TV exige `floorId` en sedes con enrutamiento, valida que el piso pertenezca a la sede y filtra activos, próximos e historial. Los próximos usan la hora de ingreso a la cola y el historial usa el piso del llamado, comprobado con SQL MySQL generado por TypeORM y ejecutor simulado.
- Llamado, rellamado, retiro, actualización y métricas de cola usan la sala `sede_<sede>_floor_<piso>_tv`. En una transferencia, origen recibe el retiro y destino la actualización; la sala histórica `sede_<sede>_tv` queda para sedes sin enrutamiento.
- `pnpm m:show`: las tres migraciones de 007 siguen pendientes. No se agregó ni ejecutó una migración en esta tanda. El ensayo con MySQL real y dos pantallas queda pendiente de un ambiente autorizado.
- La reversión consiste en volver a las salas de TV por sede y retirar el parámetro `floorId`; no cambia datos, migraciones ni la cola automática.

## Evidencia de la tanda 3

- Pruebas focalizadas `turno-public.test.ts` y `turno-realtime.test.ts`: 83 aprobadas. `pnpm test`: 151 aprobadas. `npx tsc --noEmit`: aprobado.
- Se comprobó el SQL MySQL del llamado manual y el historial con ejecutor simulado. La colisión de dos módulos y la privacidad del contacto se probaron con sesiones y respuestas controladas. El ensayo con MySQL y concurrencia real queda pendiente.
- `pnpm m:show`: siguen pendientes las tres migraciones previas de 007; no se agregó ni ejecutó una migración en esta tanda.
- La reversión consiste en retirar las extensiones del panel y del llamado manual sin tocar pisos, datos ni la cola automática de la tanda 2.
