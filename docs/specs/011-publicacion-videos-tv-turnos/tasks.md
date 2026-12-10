# Tareas — Publicación estática de videos institucionales para TV de turnos

**Estado:** secciones 1, 2 y 3 implementadas y verificadas (`npx tsc --noEmit`, `pnpm test` 256/256 y `pnpm build`). Pendiente operación manual en desarrollo y producción (sección 4).

**La configuración de `.env`, la copia de los archivos MP4 y los despliegues quedan a cargo del usuario.**

## 1. Especificación y entorno de ejemplo

- [x] Redactar y aprobar `docs/specs/011-publicacion-videos-tv-turnos/spec.md`.
- [x] Documentar `TURNO_MEDIA_ENABLED` y `TURNO_MEDIA_DIR` en `.env.example`.

## 2. Configuración y montaje estático

- [x] Agregar `turnoMedia` (`enabled`, `outputDir`) en `src/core/config/environment.config.ts` junto a `turnoAudio`.
- [x] Montar `express.static` en `/media/turnos` en `src/app.ts` junto a `/audio/turnos` (`immutable: true`, `maxAge: "1y"`, `fallthrough: false`, `index: false`).
- [x] Confirmar que no se modificó `src/modules/turnos/` ni se agregaron dependencias en `package.json`.

## 3. Pruebas automatizadas y verificación

- [x] Crear `src/core/__tests__/turno-media-static.test.ts` cubriendo configuración, `200` con cabeceras MP4/caché/CORP, `206` con `Range`, `404` en archivo inexistente, `404` en raíz sin listado y `404` cuando está deshabilitado.
- [x] Registrar `src/core/__tests__/turno-media-static.test.ts` en el script `test` de `package.json`.
- [x] Ejecutar `npx tsc --noEmit`, `pnpm test` y `pnpm build`.

## 4. Operación manual en desarrollo y producción (usuario)

- [ ] Crear `storage/turnos-media/` en desarrollo y copiar los 7 archivos MP4 esperados.
- [ ] Configurar `TURNO_MEDIA_ENABLED=true` y `TURNO_MEDIA_DIR=./storage/turnos-media` en `.env` local y reiniciar el backend.
- [ ] En producción, subir los 7 MP4 fuera del repo, configurar `TURNO_MEDIA_ENABLED=true` y `TURNO_MEDIA_DIR=/ruta/absoluta` en `.env` y reiniciar PM2 (y opcionalmente configurar `location /media/turnos/` en nginx).
