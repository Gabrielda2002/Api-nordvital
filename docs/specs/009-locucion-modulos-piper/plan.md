# Plan técnico - Locución de destinos con Piper

La [especificación](spec.md) fija el comportamiento y ya está aprobada con las decisiones 1A, generación al guardar, 3A y 4A. Las migraciones se escriben en código, pero no se ejecutan en producción sin autorización aparte.

## 1. Piezas

- **Servicio de locución** (`src/modules/turnos/services/turno-announcement-audio.service.ts`): normaliza el texto, calcula el nombre del archivo, invoca Piper, escribe el WAV y devuelve el estado.
- **Cola de generación**: una sola ejecución a la vez, para respetar los recursos del servidor (2 CPU y unos 183 MiB por proceso).
- **Script de carga inicial** (`scripts/` del backend): genera los audios de los módulos activos existentes.
- **Script de limpieza** (`scripts/` del backend): elimina los audios que no referencia ningún módulo.
- **Ruta estática en nginx**: sirve el directorio de audios generados con caché de un año, porque cada nombre de archivo es inmutable.

## 2. Nombre y ubicación del archivo

- Texto del destino: `pasar a <nombre normalizado>` (con puntuación final).
- Nombre del archivo: `<voz>-<hash SHA-256 del texto, primeros 16 caracteres>.wav`.
- Directorio: definido por variable de entorno (por ejemplo `TURNO_AUDIO_DIR`), fuera del repositorio.
- Como el nombre depende del texto, un cambio de nombre produce un archivo distinto y el anterior queda huérfano. Al regenerar, el servicio borra el audio anterior del módulo solo cuando ningún otro módulo lo referencia (los módulos con el mismo nombre comparten archivo). Un script periódico elimina los huérfanos restantes y los temporales.

## 3. Generación

- Invocación de Piper con `child_process.spawn`, sin shell, pasando el texto por `stdin` para evitar inyección.
- Argumentos: modelo `.onnx`, `--length_scale`, `--noise_scale`, `--noise_w`, `--sentence_silence` y `-f <archivo temporal>`. Los valores son los mismos de la prueba aprobada.
- Escritura en un archivo temporal y renombrado atómico al terminar, para que nginx nunca sirva un WAV incompleto.
- Tiempo máximo de espera (por ejemplo 15 s); si se excede, se mata el proceso y se marca `FAILED`.
- Variables de entorno: `PIPER_BIN`, `PIPER_VOICE_MODEL`, `TURNO_AUDIO_DIR`, `TURNO_AUDIO_BASE_URL`.

## 4. Puntos de integración

- `turnos-admin.controller.ts`: al crear o editar un módulo, comparar el nombre anterior y, si cambió, marcar el audio como `PENDING` y encolar la generación en segundo plano. Si la generación falla, el módulo queda guardado con `FAILED` (decisión 1A).
- `turno-tv.service.ts`: agregar `announcementAudioUrl` (o `null`) a cada módulo del estado de la sede.
- `turnos-admin.routes.ts`: agregar la ruta de regeneración con rol Administrador y actualizar Swagger.

## 5. Persistencia

- Migración que agrega `announcement_audio_key` y `announcement_audio_status` a `turnos_modulos`. Se escribe en código; su ejecución en producción requiere autorización aparte y se revisa con `pnpm m:show`.

## 6. Pruebas

- Normalización y nombre de archivo: nombres con acentos, espacios múltiples y signos.
- Cambio de nombre frente a edición sin cambio de nombre.
- Piper ausente o con código de salida distinto de cero: estado `FAILED` y sin URL publicada.
- Timeout de generación: el proceso se elimina y no queda archivo temporal.
- Cola: dos solicitudes seguidas se procesan en serie.
- Permisos de regeneración.
- Respuesta de la TV con URL o `null`.
- Se usan mocks del proceso y del sistema de archivos; no se llama a Piper real en las pruebas.

## 7. Operación en el servidor

1. Crear un entorno aislado para Piper: `python3 -m venv /opt/piper-venv` e instalar `piper-tts`.
2. Descargar la voz `es_MX-claude-high` en un directorio de modelos.
3. Crear el directorio de audios con permisos para el usuario del backend.
4. Agregar la ruta en nginx, por ejemplo `location /audio/turnos/ { alias /ruta/audios/; expires 1y; }`.
5. Ejecutar la carga inicial de módulos existentes y revisar el resultado.
6. Verificar `curl -I` sobre un audio generado.

## 8. Activación y reversión

- Desplegar primero sin generación automática y verificar que la TV ignora `announcementAudioUrl` cuando es `null`.
- Activar la generación en ambiente de prueba con una sede de prueba.
- Reversión: desactivar la variable `TURNO_AUDIO_ENABLED` (si se agrega) o revertir el despliegue. Los archivos generados se pueden dejar en disco sin afectar la operación.
- No ejecutar en producción sin autorización explícita del usuario.
