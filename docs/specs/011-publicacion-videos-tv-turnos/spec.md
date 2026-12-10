# Spec 011 - Publicación estática de videos institucionales para TV de turnos

**Estado:** aprobada por el usuario el 2026-12-09. La configuración de `.env`, la copia de los videos MP4 y los despliegues quedan a cargo del usuario.

## Objetivo

Publicar los videos institucionales que reproducen las pantallas de turnos (TV) como archivos estáticos accesibles bajo la ruta pública `/media/turnos`, manteniendo los archivos multimedia fuera del repositorio de código y del artefacto de compilación.

## Contexto

- La spec frontend 011 (*contenido institucional en TV de turnos*) requiere reproducir un conjunto inicial de 7 videos institucionales en formato MP4 (~80–100 MB en total) desde la misma base URL del backend que ya consume la TV.
- Catálogo inicial esperado:
  - `asistencia-consulta-sin-acompanante.mp4`
  - `dia-mundial-salud-visual.mp4`
  - `navidad-nordvital.mp4`
  - `rutas-de-atencion-en-salud.mp4`
  - `servicios-particulares.mp4`
  - `siau-coosalud.mp4`
  - `silencio-en-sala.mp4`
- La publicación sigue el mismo enfoque operativo de activación condicional por entorno usado para otros recursos estáticos de las pantallas de turnos.

## Alcance

- Publicación estática de archivos de video bajo `/media/turnos/<archivo>` cuando la característica esté habilitada y cuente con un directorio configurado.
- Soporte de descarga completa (`200`), peticiones por rango de bytes (`206`) y cabeceras de caché inmutable de un año.
- Respuesta `404` ante archivos inexistentes, acceso a la raíz del directorio o característica deshabilitada.
- Compatibilidad con carga desde el origen del frontend sin cambios en la política de orígenes permitidos.

## Fuera de alcance

- Endpoints de API para listar, subir, editar o eliminar videos.
- Cambios en la lógica o rutas del módulo de turnos.
- Cambios en el frontend de la pantalla de turnos (cubiertos por la spec frontend 011).
- Inclusión de archivos MP4 en el repositorio o en el artefacto de compilación.
- Cambios en la base de datos o migraciones.
- Incorporación de nuevas dependencias.
- Exclusión del limitador global de peticiones (solo se evaluará aparte si en operación aparecen respuestas `429`).
- Configuración del entorno local/producción y copia de archivos MP4 al servidor (a cargo del usuario).

## Criterios de aceptación

- **RF-1:** DONDE la publicación de videos institucionales esté habilitada con un directorio configurado, EL SISTEMA publicará los archivos de video bajo la ruta pública `/media/turnos/<archivo>`.
- **RF-2:** CUANDO un cliente solicite con `GET` un video `.mp4` existente en `/media/turnos/<archivo>.mp4`, EL SISTEMA responderá con estado `200`.
- **RF-3:** CUANDO un cliente solicite un video `.mp4` existente en `/media/turnos/<archivo>.mp4`, EL SISTEMA entregará el tipo de contenido `video/mp4`.
- **RF-4:** CUANDO un cliente solicite un video existente en `/media/turnos/<archivo>.mp4`, EL SISTEMA incluirá la cabecera `Accept-Ranges: bytes`.
- **RF-5:** CUANDO un cliente solicite un video existente en `/media/turnos/<archivo>.mp4`, EL SISTEMA incluirá la cabecera `Cache-Control: public, max-age=31536000, immutable`.
- **RF-6:** CUANDO un cliente solicite un fragmento de un video existente mediante la cabecera `Range`, EL SISTEMA responderá con estado `206` devolviendo únicamente el rango solicitado.
- **RF-7:** SI un cliente solicita un archivo inexistente bajo `/media/turnos/`, ENTONCES EL SISTEMA responderá con estado `404`.
- **RF-8:** SI un cliente solicita la ruta `/media/turnos` o `/media/turnos/` sin especificar un archivo, ENTONCES EL SISTEMA responderá con estado `404` en lugar de listar el contenido del directorio.
- **RF-9:** SI la publicación de videos institucionales está deshabilitada o carece de directorio configurado, ENTONCES EL SISTEMA responderá con estado `404` ante cualquier solicitud bajo `/media/turnos`.
- **RF-10:** CUANDO la pantalla de turnos solicite un video desde el origen del frontend, EL SISTEMA permitirá su carga sin bloqueo por política de recursos de origen cruzado.
- **RF-11:** EL SISTEMA mantendrá los archivos de video excluidos del repositorio de código fuente y del artefacto de compilación.

## Escenarios de prueba clave

| Escenario | Resultado esperado |
|---|---|
| `GET /media/turnos/<archivo>.mp4` con archivo existente y característica habilitada | Respuesta `200`, `Content-Type: video/mp4`, `Accept-Ranges: bytes` y `Cache-Control: public, max-age=31536000, immutable`. |
| `GET /media/turnos/<archivo>.mp4` con cabecera `Range: bytes=0-1023` | Respuesta `206` devolviendo únicamente el rango de bytes solicitado. |
| `GET /media/turnos/inexistente.mp4` | Respuesta `404`. |
| `GET /media/turnos` o `GET /media/turnos/` sin archivo | Respuesta `404`, sin listar el contenido del directorio. |
| Solicitud bajo `/media/turnos/...` con publicación deshabilitada o sin directorio configurado | Respuesta `404`. |
| Carga del video desde el origen del frontend | El navegador carga el recurso sin bloqueo por política de recursos de origen cruzado. |

## Dependencias

- Spec frontend 011 (contenido institucional en TV de turnos).
- Disponibilidad operativa de los 7 archivos MP4 comprimidos en el directorio configurado por el usuario.
