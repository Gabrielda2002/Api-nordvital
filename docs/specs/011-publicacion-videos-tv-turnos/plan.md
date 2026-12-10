# Plan técnico — Publicación estática de videos institucionales para TV de turnos

La [especificación aprobada](spec.md) fija el comportamiento y el contrato backend acordado (Engram `#792`) define la integración sin crear endpoints ni modificar el módulo de turnos.

## 1. Configuración de entorno

En `src/core/config/environment.config.ts`, junto a `turnoAudio`, se agrega `turnoMedia`:

```ts
public readonly turnoMedia = {
  enabled: process.env.TURNO_MEDIA_ENABLED === "true",
  outputDir: process.env.TURNO_MEDIA_DIR || "",
};
```

En `.env.example` se documentan las variables con la característica deshabilitada por defecto:

```env
# Contenido institucional de la TV (MP4)
TURNO_MEDIA_ENABLED=false
TURNO_MEDIA_DIR=./storage/turnos-media
```

`storage/` ya se encuentra excluido en `.gitignore`, por lo que los videos de desarrollo no entran al repositorio ni al artefacto `dist/`.

## 2. Montaje estático HTTP

En `src/app.ts`, inmediatamente después del bloque existente de `/audio/turnos` (después de `cors`, `limiter` y `helmet({ crossOriginResourcePolicy: false })`), se monta `/media/turnos` de forma condicional:

```ts
if (config.turnoMedia.enabled && config.turnoMedia.outputDir) {
  app.use(
    "/media/turnos",
    express.static(config.turnoMedia.outputDir, {
      immutable: true,
      maxAge: "1y",
      fallthrough: false,
      index: false,
    }),
  );
}
```

Decisiones de esta configuración:
- `express.static` soporta nativamente `Accept-Ranges: bytes` y respuestas `206 Partial Content` ante cabeceras `Range`.
- `immutable: true` junto con `maxAge: "1y"` produce `Cache-Control: public, max-age=31536000, immutable`.
- `fallthrough: false` devuelve `404` cuando un archivo no existe (en lugar de pasar al siguiente middleware o responder error inesperado).
- `index: false` devuelve `404` cuando se solicita `/media/turnos` o `/media/turnos/` sin listar el directorio.
- Al montarse después de `helmet({ crossOriginResourcePolicy: false })`, el navegador en el origen del frontend puede cargar los `<video>` sin bloqueo CORP y sin cambios en CORS.
- El limitador global es de 250 req/min; con la caché de 1 año en el navegador el tráfico de medios es mínimo. Si en operación aparecieran respuestas `429`, se evaluará excluir `/media/turnos` en una tarea aparte.

## 3. Restricciones

- No se modifica `src/modules/turnos/`.
- No se agregan dependencias a `package.json`.
- No se crean endpoints de API ni migraciones.
- La edición de `.env`, la copia de los 7 archivos MP4 y la configuración/reinicio en producción quedan a cargo del usuario.

## 4. Operación manual (desarrollo y producción)

- **Desarrollo:** crear `storage/turnos-media/`, copiar los 7 MP4 comprimidos, configurar `TURNO_MEDIA_ENABLED=true` y `TURNO_MEDIA_DIR=./storage/turnos-media` en `.env` y reiniciar el backend.
- **Producción:** subir los MP4 a un directorio fuera del repositorio (p. ej. `/var/www/api-nordvital/storage/turnos-media`), definir `TURNO_MEDIA_ENABLED=true` y `TURNO_MEDIA_DIR=/ruta/absoluta` en `.env` y reiniciar PM2. Opcionalmente en nginx:

```nginx
location /media/turnos/ {
  alias /ruta/absoluta/;
  expires 1y;
  add_header Cache-Control "public, immutable";
  try_files $uri =404;
}
```

## 5. Estrategia de pruebas

Crear `src/core/__tests__/turno-media-static.test.ts` (y registrarlo en el script `test` de `package.json`) para verificar:
1. Lectura de `config.turnoMedia` en `environment.config.ts` habilitada y deshabilitada.
2. Respuesta `200`, `Content-Type: video/mp4`, `Accept-Ranges: bytes`, `Cache-Control: public, max-age=31536000, immutable` y ausencia de `Cross-Origin-Resource-Policy` al montar el middleware tras `helmet({ crossOriginResourcePolicy: false })`.
3. Respuesta `206` con `Content-Range` y longitud exacta ante `Range: bytes=0-1023`.
4. Respuesta `404` para archivo inexistente, raíz `/media/turnos`, `/media/turnos/` y cuando la característica está deshabilitada.
