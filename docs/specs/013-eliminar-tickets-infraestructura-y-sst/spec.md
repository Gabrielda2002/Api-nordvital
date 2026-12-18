# Spec 013 — Eliminar los módulos de tickets de infraestructura y SST

**Estado:** Aprobada por el usuario el 2026-12-17.

## Objetivo

Retirar del sistema los módulos independientes de tickets de infraestructura y de tickets SST, que quedan obsoletos con la refactorización de la Mesa de Ayuda por niveles. Con esto se evita mantener tres sistemas de tickets paralelos. Corresponde al bloque B1 (Bloque 1) de ese plan general.

## Contexto

- Hoy existen tres sistemas de tickets separados: Sistemas (soporte), infraestructura y SST. Los dos últimos repiten la misma funcionalidad: tickets, categorías, comentarios y adjuntos.
- Cada módulo obsoleto expone 25 operaciones HTTP, 50 en total.
- Cualquier usuario puede crear tickets de infraestructura, según la guía de roles.
- En la base de datos de desarrollo, consultada el 2026-12-17, no hay tickets de infraestructura. Hay 5 tickets SST con 16 comentarios y 2 adjuntos, creados el 28 y 29 de abril de 2026. El volumen en producción no se ha verificado.
- Los roles de SST también autorizan la creación y edición de eventos del calendario, que no forma parte de este cambio.
- El código de este cambio se adelantó a la spec: ya está en la copia de trabajo, sin commit, y la eliminación de datos no se ha ejecutado en ningún ambiente conocido. Esta spec regulariza ese trabajo.

## Alcance

- Retiro de todas las operaciones de tickets, categorías, comentarios y adjuntos de infraestructura.
- Retiro de todas las operaciones de tickets, categorías, comentarios y adjuntos de SST.
- Eliminación definitiva de los datos almacenados de ambos módulos, con respaldo previo.
- Eliminación de los archivos adjuntos de ambos módulos guardados en el servidor, con respaldo previo.
- Retiro de las referencias a ambos módulos en la documentación de roles y permisos.

## Criterios de aceptación (EARS)

### Retiro de operaciones

- **RF-1:** CUANDO un cliente solicite cualquier operación del módulo de tickets de infraestructura, EL SISTEMA responderá con estado `404`.
- **RF-2:** CUANDO un cliente solicite cualquier operación del módulo de tickets SST, EL SISTEMA responderá con estado `404`.
- **RF-3:** EL SISTEMA excluirá de la documentación interactiva de la API las operaciones de ambos módulos.

### Eliminación de datos

- **RF-4:** CUANDO se aplique la actualización de base de datos, EL SISTEMA eliminará los tickets, categorías, comentarios y registros de adjuntos de ambos módulos.
- **RF-5:** SI alguno de los conjuntos de datos por eliminar no existe en el ambiente, ENTONCES EL SISTEMA completará la actualización sin error.
- **RF-6:** CUANDO se construya una base de datos nueva aplicando todas las actualizaciones en orden, EL SISTEMA terminará sin los datos ni estructuras de ambos módulos.
- **RF-7:** SI se intenta revertir la actualización, ENTONCES EL SISTEMA la rechazará con un mensaje que indique que los datos se recuperan desde un respaldo.

### Continuidad de lo demás

- **RF-8:** EL SISTEMA mantendrá sin cambios las operaciones del módulo de tickets de Sistemas.
- **RF-9:** EL SISTEMA conservará los datos de los usuarios que tenían tickets, comentarios o adjuntos en los módulos retirados.

### Permisos

- **RF-10:** EL SISTEMA conservará los roles Coordinador Infraestructura, Auxiliar Infraestructura, Coordinador SST y Auxiliar SST.
- **RF-11:** CUANDO un usuario con rol Coordinador SST o Auxiliar SST cree o edite un evento del calendario, EL SISTEMA lo autorizará igual que antes de este cambio.

### Documentación

- **RF-12:** EL SISTEMA dejará de describir los tickets de infraestructura en la guía rápida de roles.

### Archivos adjuntos

- **RF-13:** CUANDO se complete la publicación en un ambiente, EL SISTEMA no conservará en su almacenamiento archivos adjuntos de ambos módulos.

## Decisiones acordadas

- Los datos existentes se conservan solo en un respaldo y no se trasladan a la nueva Mesa de Ayuda — respuesta del usuario, 2026-12-17.
- La publicación en producción se hace junto con la nueva Mesa de Ayuda, para que los usuarios no se queden sin canal de solicitudes — respuesta del usuario, 2026-12-17.
- Los cuatro roles se conservan — los de SST se usan en eventos del calendario, y retirar roles afectaría a usuarios ya asignados.
- Los archivos adjuntos guardados en el servidor se incluyen en el respaldo y después se borran — respuesta del usuario, 2026-12-17.

## Escenarios de prueba clave

1. Dado el sistema actualizado, cuando se consulta el listado de tickets de infraestructura, entonces responde `404`.
2. Dado el sistema actualizado, cuando se intenta crear un ticket SST, entonces responde `404`.
3. Dado el sistema actualizado, cuando se consulta el módulo de tickets de Sistemas sin sesión, entonces responde `401`, lo que confirma que la operación sigue publicada.
4. Dado un ambiente con datos en ambos módulos, cuando se aplica la actualización, entonces no queda ningún dato de ellos y los usuarios relacionados siguen existiendo.
5. Dado un ambiente donde falta alguno de los conjuntos de datos, cuando se aplica la actualización, entonces termina sin error.
6. Dada una base de datos nueva, cuando se aplican todas las actualizaciones en orden, entonces no existen datos ni estructuras de ambos módulos.
7. Dada la actualización aplicada, cuando se intenta revertir, entonces falla con el mensaje que remite al respaldo.
8. Dado un usuario Auxiliar SST, cuando crea un evento del calendario, entonces la operación se autoriza.
9. Dado un ambiente con archivos adjuntos de ambos módulos, cuando se completa la publicación, entonces los archivos están en el respaldo y ya no están en el servidor.

## Dependencias y restricciones

- La publicación en producción depende de que la nueva Mesa de Ayuda esté disponible.
- Este cambio no debe llegar a la versión que se despliega en producción antes que la nueva Mesa de Ayuda: cualquier actualización de base de datos aplicada desde esa versión ejecutaría también la eliminación.
- El frontend debe retirar las pantallas y llamadas de ambos módulos en la misma publicación.
- En cada ambiente se requiere un respaldo comprobado de los datos y de los archivos adjuntos antes de eliminarlos, porque es irreversible.
- El respaldo, la actualización de base de datos, el borrado de los archivos adjuntos y los despliegues quedan a cargo del usuario.
- La constitución exige pruebas automatizadas del camino feliz y de al menos un caso de error.

## Fuera de alcance

- Construcción de la nueva Mesa de Ayuda por niveles.
- Traslado de tickets, comentarios o adjuntos a otro módulo.
- Cambios en el módulo de tickets de Sistemas.
- Eliminación, creación o reasignación de roles.
- Eliminación de notificaciones ya enviadas a los usuarios sobre tickets de los módulos retirados.
- Cambios en el frontend.
