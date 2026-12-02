# Spec 009 - Locución de destinos de atención con Piper

**Estado:** aprobada por el usuario con las decisiones 1A, 2 (generación al guardar), 3A y 4A. Esta spec no autoriza desplegar, ejecutar migraciones en producción ni instalar software en producción.

## Objetivo

Permitir que las pantallas de turnos (TV) anuncien el destino de un llamado con el nombre real del módulo, por ejemplo «pasar a recepción principal», sin depender de `speechSynthesis`, que no existe en los navegadores de las TV de las sedes.

El backend genera el audio del destino con Piper cuando se crea o cambia el nombre de un módulo, lo guarda en el servidor y lo publica para que la TV lo reproduzca junto con los clips del código del turno.

## Contexto

- La prueba con clips WAV validó que el navegador de la TV reproduce audio con Web Audio (`AudioContext`), aunque no tenga síntesis de voz.
- En el servidor Ubuntu (x86_64, 2 CPU, 7,6 GiB de RAM, 54 GB libres) Piper generó una frase de prueba en 2,01 s con un pico de 187.772 KiB de memoria residente.
- La voz `es_MX-claude-high` fue aprobada por el usuario tras escucharla.

## Alcance

- Generación del audio de cada módulo activo a partir de su `name`.
- Regeneración cuando cambia el `name` o la voz configurada.
- Almacenamiento en disco del servidor y publicación por nginx.
- Endpoint o campo de API que indique a la TV la URL del audio del destino, o su ausencia.
- Generación inicial para los módulos que ya existen.
- Diagnóstico claro cuando falte un audio o falle la generación.

## Fuera de alcance

- Cambios en la reproducción de la TV: se tratan en la spec de frontend correspondiente.
- Clips de dígitos y letras del código del turno: son una biblioteca estática, no dependen de esta spec.
- Generación de audio durante cada llamado. El audio se genera al guardar el módulo, no al anunciarlo.
- Biometría, Twilio o cualquier uso de `voz-ia`. Solo se usa Piper y una voz.
- Cambios de esquema salvo que se decida lo contrario en **[DECISIÓN 3]**.

## Criterios de aceptación

### Generación

- **RF-1:** CUANDO se cree un módulo con nombre, EL SISTEMA generará el audio de su destino con la voz configurada.
- **RF-2:** CUANDO se cambie el nombre de un módulo, EL SISTEMA generará un audio nuevo y dejará de publicar el anterior.
- **RF-3:** CUANDO el nombre no cambie, EL SISTEMA no volverá a generar el audio.
- **RF-4:** EL SISTEMA normalizará el texto antes de sintetizarlo: quitará espacios sobrantes, mantendrá el prefijo «pasar a» y aplicará la misma limpieza de signos que usa el resto de la locución.
- **RF-5:** EL SISTEMA generará como máximo un audio a la vez, para no superar los recursos del servidor.
- **RF-6:** SI Piper no está instalado o la generación falla, ENTONCES EL SISTEMA registrará el error y no publicará un audio incompleto.

### Almacenamiento y publicación

- **RF-7:** EL SISTEMA guardará cada audio en un directorio fuera del código fuente, identificado por un nombre derivado del texto y la voz, de forma que un nombre distinto nunca reutilice el archivo de otro.
- **RF-8:** EL SISTEMA publicará los audios en una ruta estática que nginx sirva sin reescribir hacia la aplicación.
- **RF-9:** CUANDO un módulo no tenga audio disponible, EL SISTEMA informará la ausencia en la respuesta; la TV no debe reproducir el nombre de un módulo distinto ni el texto genérico si el audio falta.

### Integración con la API

- **RF-10:** CUANDO la TV consulte el estado de la sede, EL SISTEMA incluirá para cada módulo la URL de su audio o `null` si no está disponible.
- **RF-11:** CUANDO se consulte la configuración administrativa de módulos, EL SISTEMA indicará el estado del audio: `READY`, `PENDING`, `FAILED` o `MISSING`.
- **RF-12:** CUANDO se solicite regenerar el audio de un módulo, EL SISTEMA lo hará aunque el nombre no haya cambiado. Solo administradores pueden hacerlo.

### Operación

- **RF-13:** EL SISTEMA incluirá un comando o script para generar los audios de todos los módulos existentes.
- **RF-14:** EL SISTEMA registrará en el log el tiempo de generación y el resultado de cada audio.
- **RF-15:** EL SISTEMA no guardará ni enviará fuera del servidor el texto de los destinos más allá de lo necesario para la generación.
- **RF-16:** CUANDO cambie el nombre de un módulo, EL SISTEMA eliminará el audio anterior solo si ningún otro módulo lo referencia, porque los módulos con el mismo nombre comparten archivo.
- **RF-17:** EL SISTEMA incluirá un comando que elimine los audios que no referencia ningún módulo, incluidos los archivos temporales de una generación interrumpida.
- **RF-18:** CUANDO el sistema entregue la URL del audio, EL SISTEMA la construirá con el host y el protocolo por los que el cliente llegó a la API, de modo que no dependa de una variable de entorno mal configurada.

## Decisiones aprobadas

- **[DECISIÓN 1 - A] Si la generación falla, el módulo se guarda igual.** El audio queda en `FAILED`, y la TV anuncia solo el código del turno (por ejemplo «Turno G 025»), sin el destino.
- **[DECISIÓN 2 - generación al guardar] El audio se genera al crear o editar el módulo, nunca durante un llamado.** La generación se dispara al guardar el módulo y corre en segundo plano, de modo que la respuesta del guardado no espera los ~2 s de Piper. Mientras corre, el estado es `PENDING`.
- **[DECISIÓN 3 - A] El estado del audio se guarda en `turnos_modulos`.** Se requiere una migración con `announcement_audio_key` y `announcement_audio_status`. Se escribe en código, pero **no se ejecuta en producción** sin autorización aparte.
- **[DECISIÓN 4 - A] Una sola voz (`es_MX-claude-high`), configurada por variables de entorno.**

## Escenarios de prueba clave

| Escenario | Resultado esperado |
|---|---|
| Crear un módulo «Recepción principal» | Se genera un audio y la TV recibe su URL. |
| Cambiar el nombre de «Módulo 01» a «Módulo 1» | Se genera un audio nuevo; el anterior ya no se publica. |
| Editar otro campo sin cambiar el nombre | No se regenera el audio. |
| Piper no instalado | El módulo se guarda según **[DECISIÓN 1]**; el estado es `FAILED` y la TV no recibe URL. |
| Dos cambios de nombre seguidos | Solo se genera una vez por nombre final; no quedan archivos mezclados. |
| Módulo sin nombre válido | Se rechaza la operación por validación, sin generar audio. |
| Regenerar con un administrador | Se genera de nuevo el audio y se responde el nuevo estado. |
| Regenerar con un usuario de gestión | Se rechaza por permisos. |
| Ejecutar el script sobre módulos existentes | Cada módulo activo queda con audio `READY` o un error registrado. |
| Dos generaciones simultáneas | Se procesan en orden; el servidor no ejecuta dos Piper a la vez. |

## Dependencias

- Spec 002 (gestión de turnos) y spec 003 (turnos próximos en TV): definen los módulos y la respuesta de la TV.
- Spec 008 (administración por piso): los módulos ya pueden tener piso; esta spec no cambia esa asignación.
- Requiere instalar en el servidor el paquete `piper-tts` en un entorno aislado y descargar la voz `es_MX-claude-high`. Esa instalación es una tarea operativa autorizada aparte.
- Requiere una ruta estática en nginx para los audios generados.
