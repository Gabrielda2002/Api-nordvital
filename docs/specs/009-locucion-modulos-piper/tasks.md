# Tareas - Locución de destinos con Piper

**Estado:** implementada y verificada en el ambiente de desarrollo. Pendiente de revisión y despliegue autorizado.

1. **Decisiones**
   - [x] Fallo de generación: el módulo se guarda con `FAILED`.
   - [x] Generación al crear o editar el módulo, nunca durante un llamado.
   - [x] Estado en `turnos_modulos`.
   - [x] Voz fija por variables de entorno.

2. **Servidor (tarea operativa, requiere autorización)**
   - [ ] Crear el entorno aislado de Piper e instalar `piper-tts`.
   - [ ] Descargar la voz `es_MX-claude-high`.
   - [ ] Crear el directorio de audios con permisos para el backend.
   - [ ] Agregar la ruta `/audio/turnos/` en nginx y verificar cabeceras de caché.

3. **Servicio de locución**
   - [x] Implementar normalización del texto y nombre de archivo con hash.
   - [x] Implementar la invocación de Piper sin shell, con timeout y escritura atómica.
   - [x] Implementar la cola de una generación a la vez.
   - [x] Cubrir normalización, nombre, Piper ausente, timeout y cola con pruebas.

4. **Integración**
   - [x] Generar al crear un módulo con nombre, en segundo plano, sin esperar a Piper en la respuesta.
   - [x] Regenerar solo cuando cambie el nombre.
   - [x] Agregar `announcementAudioUrl` al estado de la TV.
   - [x] Agregar `announcementAudioUrl` al evento de socket de llamado y rellamado.
   - [x] Agregar el estado del audio a la respuesta administrativa.
   - [x] Agregar la ruta de regeneración con rol Administrador y su Swagger.

5. **Carga inicial y limpieza**
   - [x] Crear el script que genera los audios de módulos activos existentes.
   - [x] Ejecutarlo en ambiente de prueba y revisar el resultado.
   - [x] Eliminar el audio anterior del módulo cuando cambia su nombre y nadie más lo referencia.
   - [x] Crear el script que elimina los audios huérfanos y los temporales.

6. **Persistencia**
   - [x] Escribir la migración de `announcement_audio_key` y `announcement_audio_status`.
   - [x] Ejecutarla en la base de datos de desarrollo y verificar con `pnpm m:show`.
   - [ ] Ejecutarla en producción con autorización explícita.

7. **Verificación y salida**
   - [x] Ejecutar `npx tsc --noEmit` y `pnpm test`.
   - [x] Probar en desarrollo: generación real, URL servida y estado de la TV.
   - [ ] Probar en la TV de una sede con un llamado real.
   - [ ] Pedir autorización antes de cualquier despliegue en producción.

## Evidencia

- `npx tsc --noEmit`: sin errores.
- `pnpm test`: 216 pruebas aprobadas, 0 fallidas (6 nuevas en `turno-announcement-audio.test.ts`, 2 nuevas en `turno-admin.test.ts`).
- `pnpm m:show`: la migración `AddAnnouncementAudioToTurnosModulos20261202090000` quedó aplicada en la base de desarrollo.
- Generación real con Piper en desarrollo: 1,5 s para un módulo; audio de 2,56 s, 22.050 Hz, mono, 16 bits (110 KB).
- `pnpm turnos:audio`: audios generados para los módulos activos de la base de desarrollo.
- `GET /audio/turnos/<clave>.wav`: responde `200`, `Content-Type: audio/wav`, `Cache-Control: public, max-age=31536000, immutable`.
- `GET /api/v1/turnos/tv/sede-04/estado?floorId=5`: `announcementAudioUrl` presente en `activeTurns` y en `recentCalls`.
- Archivos nuevos: `turno-announcement-audio.service.ts`, `turno-announcement-audio.ts` (constantes), `generar-audios-modulos.ts`, `turno-announcement-audio.test.ts`, migración `20261202090000`.
- Archivos modificados: `ModuloAtencion.ts`, `turnos-admin.controller.ts`, `turnos-public.controller.ts`, `turnos-atencion.controller.ts`, `turnos-admin.routes.ts`, `turno-tv.service.ts`, `turno-socket.service.ts`, `environment.config.ts`, `app.ts`, `.env.example`, `package.json`.
- El evento de socket `turno:llamado` y `turno:rellamado` incluye `announcementAudioUrl` para que la TV lo reproduzca al anunciar.

## Notas de implementación

- El audio se publica desde la propia API en `/audio/turnos` con `express.static`; en producción nginx puede servirlo directamente o hacer proxy de esa ruta.
- El texto locutado es `Pasar a <nombre>.` con espacios normalizados y sin ceros a la izquierda del número final, para que "Módulo 01" se lea como "Módulo 1".
- El nombre del archivo es `<voz>-<hash SHA-256 del texto>.wav`. Textos iguales comparten archivo y nombres distintos nunca colisionan.
- Si el nombre del módulo cambia mientras se genera, el audio se descarta y el módulo queda en `PENDING` para que la siguiente generación lo cubra.
