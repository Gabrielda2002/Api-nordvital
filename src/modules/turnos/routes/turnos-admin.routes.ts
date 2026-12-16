import { Router } from "express";
import { TurnosAdminController } from "../controllers/turnos-admin.controller";
import { authenticate } from "@core/middlewares/authenticate.middleware";
import { authorizeRoles } from "@core/middlewares/authorize-roles.middleware";
import { ROLE_GROUPS, ROLE_IDS } from "@core/constants/roles";

const router = Router();

// Rutas administrativas protegidas por autenticación y roles de Gestión / Calidad
router.use(authenticate);
router.use(authorizeRoles([...ROLE_GROUPS.MANAGEMENT]));

const administrador = authorizeRoles([ROLE_IDS.ADMINISTRADOR]);

/**
 * @swagger
 * /turnos/admin/servicios:
 *   get:
 *     summary: Listar servicios de turnos activos e inactivos
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Catálogo de servicios
 *   post:
 *     summary: Crear un servicio de turnos activo
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string, minLength: 3, maxLength: 150 }
 *               code:
 *                 type: string
 *                 nullable: true
 *                 pattern: '^[A-Z][A-Z0-9_]{0,63}$'
 *               ticketPrefix:
 *                 type: string
 *                 nullable: true
 *                 pattern: '^[A-Z]{1,3}$'
 *     responses:
 *       201:
 *         description: Servicio creado
 */
router.get("/servicios", administrador, TurnosAdminController.listServicios);
router.post("/servicios", administrador, TurnosAdminController.createServicio);

/**
 * @swagger
 * /turnos/admin/servicios/{id}:
 *   put:
 *     summary: Editar nombre, código, prefijo de ticket y estado de un servicio de turnos
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, status]
 *             properties:
 *               name: { type: string, minLength: 3, maxLength: 150 }
 *               code:
 *                 type: string
 *                 nullable: true
 *                 pattern: '^[A-Z][A-Z0-9_]{0,63}$'
 *               ticketPrefix:
 *                 type: string
 *                 nullable: true
 *                 pattern: '^[A-Z]{1,3}$'
 *               status:
 *                 oneOf:
 *                   - { type: boolean }
 *                   - { type: integer, enum: [0, 1] }
 *                   - { type: string, enum: ["0", "1"] }
 *     responses:
 *       200:
 *         description: Servicio actualizado
 *       409:
 *         description: El servicio tiene sesiones activas o turnos sin resolver del día operativo
 */
router.put("/servicios/:id", administrador, TurnosAdminController.updateServicio);

/**
 * @swagger
 * /turnos/admin/atril/solicitudes:
 *   get:
 *     summary: Listar las solicitudes de atril pendientes de aprobación
 *     description: >-
 *       La IP del atril queda registrada automáticamente. El código no se
 *       devuelve aquí: el administrador lo lee en la pantalla del atril y lo
 *       ingresa al aprobar.
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Solicitudes pendientes con su IP y su fecha de expiración
 */
router.get("/atril/solicitudes", administrador, TurnosAdminController.listSolicitudesAtril);

/**
 * @swagger
 * /turnos/admin/atril/aprobar:
 *   post:
 *     summary: Aprobar un código de atril y vincularlo a una sede
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [code, headquarterId]
 *             properties:
 *               code:
 *                 type: string
 *                 description: Código de solicitud leído en la pantalla del atril.
 *               headquarterId:
 *                 type: integer
 *                 minimum: 1
 *                 description: Sede a la que se vincula el atril.
 *     responses:
 *       201:
 *         description: Atril aprobado, con la IP del equipo y la fecha de vinculación
 *       400:
 *         description: Código inválido, expirado o sin sede válida
 *       404:
 *         description: El código no existe o la sede no tiene configuración de turnos habilitada
 *       409:
 *         description: El código ya fue aprobado o la sede ya tiene un atril vinculado
 */
router.post("/atril/aprobar", administrador, TurnosAdminController.aprobarAtril);

/**
 * @swagger
 * /turnos/admin/atril:
 *   get:
 *     summary: Consultar el estado de atril de todas las sedes
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Estado de atril por sede, con su IP y sus fechas
 */
router.get("/atril", administrador, TurnosAdminController.listAtriles);

/**
 * @swagger
 * /turnos/admin/atril/{headquarterId}:
 *   delete:
 *     summary: Desvincular el atril de una sede y revocar su credencial
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: headquarterId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Atril desvinculado y credencial revocada
 *       400:
 *         description: El ID de sede no es válido
 *       404:
 *         description: La sede no tiene un atril vinculado
 */
router.delete("/atril/:headquarterId", administrador, TurnosAdminController.desvincularAtril);

/**
 * @swagger
 * /turnos/admin/sedes-config:
 *   get:
 *     summary: Obtener configuraciones de todas las sedes para el módulo de turnos
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lista de configuraciones de sedes
 */
router.get("/sedes-config", TurnosAdminController.getSedesConfig);

/**
 * @swagger
 * /turnos/admin/sedes-config:
 *   post:
 *     summary: Guardar o actualizar configuración de una sede (slug, lat/lng, radio)
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [headquarterId, slug, latitude, longitude]
 *             properties:
 *               headquarterId: { type: integer }
 *               slug: { type: string }
 *               latitude: { type: number }
 *               longitude: { type: number }
 *               geoRadiusMeters: { type: integer }
 *               isEnabled: { type: boolean }
 *               isFloorRoutingEnabled: { type: boolean }
 *               averageServiceMinutes: { type: integer }
 *     responses:
 *       201:
 *         description: Configuración guardada con éxito
 *       409:
 *         description: No se puede cambiar el modo de enrutamiento con turnos sin resolver del día operativo
 */
router.post("/sedes-config", administrador, TurnosAdminController.saveSedeConfig);

/**
 * @swagger
 * /turnos/admin/sedes/{headquarterId}/servicios:
 *   get:
 *     summary: Consultar catálogo activo y servicios asignados a una sede
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: headquarterId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Catálogo activo con indicador de asignación y todos los IDs actualmente asignados
 *       404:
 *         description: Sede no encontrada
 */
router.get("/sedes/:headquarterId/servicios", TurnosAdminController.getServiciosSede);

/**
 * @swagger
 * /turnos/admin/sedes/{headquarterId}/servicios:
 *   put:
 *     summary: Reemplazar los servicios asignados a una sede
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: headquarterId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [serviceIds]
 *             properties:
 *               serviceIds:
 *                 type: array
 *                 items:
 *                   type: integer
 *     responses:
 *       200:
 *         description: Asignaciones guardadas
 *       400:
 *         description: Servicios inválidos, duplicados o inactivos
 *       409:
 *         description: Un servicio retirado tiene sesiones activas o turnos sin resolver del día operativo
 */
router.put("/sedes/:headquarterId/servicios", administrador, TurnosAdminController.saveServiciosSede);

/**
 * @swagger
 * /turnos/admin/sedes/{headquarterId}/clasificaciones:
 *   get:
 *     summary: Obtener el catálogo activo de clasificaciones y sus horarios asignados en una sede
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: headquarterId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Catálogo activo con indicador de asignación y franja horaria (HH:mm o null para jornada completa)
 *       404:
 *         description: Sede no encontrada
 */
router.get("/sedes/:headquarterId/clasificaciones", TurnosAdminController.getClasificacionesSede);

/**
 * @swagger
 * /turnos/admin/sedes/{headquarterId}/clasificaciones:
 *   put:
 *     summary: Reemplazar las clasificaciones y horarios asignados a una sede
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: headquarterId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [classifications]
 *             properties:
 *               classifications:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [classificationId]
 *                   properties:
 *                     classificationId:
 *                       type: integer
 *                     opensAt:
 *                       type: string
 *                       nullable: true
 *                       example: "07:00"
 *                     closesAt:
 *                       type: string
 *                       nullable: true
 *                       example: "12:00"
 *     responses:
 *       200:
 *         description: Clasificaciones y horarios de la sede guardados
 *       400:
 *         description: Clasificaciones inválidas, duplicadas, inactivas o franja horaria inválida
 *       404:
 *         description: Sede no encontrada
 */
router.put("/sedes/:headquarterId/clasificaciones", administrador, TurnosAdminController.saveClasificacionesSede);

/**
 * @swagger
 * /turnos/admin/pisos:
 *   get:
 *     summary: Listar los pisos de una sede
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: headquarterId
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Pisos de la sede ordenados por código
 *       404:
 *         description: Sede no encontrada
 *   post:
 *     summary: Crear un piso en una sede
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [headquarterId, code, name]
 *             properties:
 *               headquarterId: { type: integer }
 *               code: { type: string, maxLength: 20 }
 *               name: { type: string, maxLength: 100 }
 *     responses:
 *       201:
 *         description: Piso creado
 *       409:
 *         description: El código ya existe en la sede
 */
router.get("/pisos", TurnosAdminController.getPisos);
router.post("/pisos", administrador, TurnosAdminController.createPiso);

/**
 * @swagger
 * /turnos/admin/pisos/{id}:
 *   put:
 *     summary: Editar el código o nombre de un piso
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               code: { type: string, maxLength: 20 }
 *               name: { type: string, maxLength: 100 }
 *     responses:
 *       200:
 *         description: Piso actualizado
 *       400:
 *         description: Intento de cambiar la sede del piso
 *       409:
 *         description: El código ya existe en la sede
 *   delete:
 *     summary: Eliminar un piso sin ofertas, módulos ni turnos
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Piso eliminado
 *       409:
 *         description: El piso tiene ofertas, módulos o turnos asociados
 */
router.put("/pisos/:id", administrador, TurnosAdminController.updatePiso);
router.delete("/pisos/:id", administrador, TurnosAdminController.deletePiso);

/**
 * @swagger
 * /turnos/admin/pisos/{id}/servicios:
 *   get:
 *     summary: Listar los servicios y franjas ofrecidos en un piso
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Servicios del piso con apertura y cierre en HH:mm o null
 *       404:
 *         description: Piso no encontrado
 *   put:
 *     summary: Reemplazar el conjunto de servicios y franjas de un piso
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [services]
 *             properties:
 *               services:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [serviceId]
 *                   properties:
 *                     serviceId: { type: integer }
 *                     opensAt: { type: string, nullable: true, example: "08:00" }
 *                     closesAt: { type: string, nullable: true, example: "17:00" }
 *     responses:
 *       200:
 *         description: Servicios del piso reemplazados
 *       400:
 *         description: Servicio inactivo, no asignado a la sede, duplicado o franja inválida
 *       409:
 *         description: El retiro afecta turnos sin resolver del día operativo o sesiones activas
 */
router.get("/pisos/:id/servicios", TurnosAdminController.getPisoServicios);
router.put("/pisos/:id/servicios", administrador, TurnosAdminController.savePisoServicios);

/**
 * @swagger
 * /turnos/admin/clasificaciones:
 *   get:
 *     summary: Listar el catálogo de clasificaciones, incluidas las inactivas
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Clasificaciones ordenadas por ID
 *   post:
 *     summary: Crear una clasificación de turno
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [code, name]
 *             properties:
 *               code: { type: string, maxLength: 64, example: "ASIGNACION_CITAS" }
 *               name: { type: string, maxLength: 100 }
 *               isActive: { type: boolean, default: true }
 *     responses:
 *       201:
 *         description: Clasificación creada
 *       409:
 *         description: El código ya existe
 */
router.get("/clasificaciones", TurnosAdminController.listClasificaciones);
router.post("/clasificaciones", administrador, TurnosAdminController.createClasificacion);

/**
 * @swagger
 * /turnos/admin/clasificaciones/{id}:
 *   put:
 *     summary: Editar el nombre o estado de una clasificación
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string, maxLength: 100 }
 *               isActive: { type: boolean }
 *     responses:
 *       200:
 *         description: Clasificación actualizada
 *       400:
 *         description: Intento de cambiar el código
 *   delete:
 *     summary: Eliminar una clasificación sin turnos ni sedes asignadas
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Clasificación eliminada
 *       409:
 *         description: La clasificación está usada por turnos o asignada a alguna sede
 */
router.put("/clasificaciones/:id", administrador, TurnosAdminController.updateClasificacion);
router.delete("/clasificaciones/:id", administrador, TurnosAdminController.deleteClasificacion);

/**
 * @swagger
 * /turnos/admin/modulos:
 *   get:
 *     summary: Obtener módulos físicos de atención
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: headquarterId
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Lista de módulos de atención de la sede
 */
router.get("/modulos", TurnosAdminController.getModulos);

/**
 * @swagger
 * /turnos/admin/modulos:
 *   post:
 *     summary: Crear un nuevo módulo físico de atención
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [headquarterId, code, name]
 *             properties:
 *               headquarterId:
 *                 type: integer
 *               floorId:
 *                 type: integer
 *                 nullable: true
 *               code:
 *                 type: string
 *               name:
 *                 type: string
 *               isActive:
 *                 type: boolean
 *     responses:
 *       201:
 *         description: Módulo creado con éxito
 *       404:
 *         description: Piso no encontrado en la sede
 */
router.post("/modulos", administrador, TurnosAdminController.createModulo);

/**
 * @swagger
 * /turnos/admin/modulos/{id}:
 *   put:
 *     summary: Actualizar un módulo físico de atención
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               isActive:
 *                 type: boolean
 *               floorId:
 *                 type: integer
 *                 nullable: true
 *               code:
 *                 type: string
 *               name:
 *                 type: string
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Módulo actualizado
 *       409:
 *         description: El módulo tiene una sesión activa
 */
router.put("/modulos/:id", administrador, TurnosAdminController.updateModulo);

/**
 * @swagger
 * /turnos/admin/modulos/{id}/audio:
 *   post:
 *     summary: Regenerar el audio de destino de un módulo
 *     description: >
 *       Genera con Piper el audio que la TV reproduce al anunciar el turno
 *       ("pasar a <nombre del módulo>"). Se ejecuta aunque el nombre no haya
 *       cambiado. Si la generación falla, el módulo queda con estado FAILED
 *       y la TV anuncia solo el código del turno.
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Resultado de la generación
 *       404:
 *         description: Módulo no encontrado
 */
router.post(
  "/modulos/:id/audio",
  administrador,
  TurnosAdminController.regenerarModuloAudio,
);

/**
 * @swagger
 * /turnos/admin/kpis:
 *   get:
 *     summary: Obtener indicadores clave de rendimiento (KPIs) y métricas de turnos
 *     tags: [Turnos - Administración]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: headquarterId
 *         schema:
 *           type: integer
 *       - in: query
 *         name: startDate
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: endDate
 *         schema:
 *           type: string
 *           format: date
 *     responses:
 *       200:
 *         description: Métricas operativas, tiempos promedio de espera y NPS
 */
router.get("/kpis", TurnosAdminController.getKpis);

export default router;
