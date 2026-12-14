import { Router } from "express";
import { TurnosAtencionController } from "../controllers/turnos-atencion.controller";
import { authenticate } from "@core/middlewares/authenticate.middleware";
import { authorizeRoles } from "@core/middlewares/authorize-roles.middleware";
import { ROLE_IDS } from "@core/constants/roles";

const router = Router();

// La operación de turnos está disponible para Administrador y Radicador.
router.use(authenticate);
router.use(authorizeRoles([ROLE_IDS.ADMINISTRADOR, ROLE_IDS.RADICADOR]));

/**
 * @swagger
 * /turnos/atencion/opciones:
 *   get:
 *     summary: Obtener módulos y servicios activos para iniciar una sesión
 *     tags: [Turnos - Atención Asesor]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: >-
 *          Módulos activos de todas las sedes ordenados por nombre de sede y código de módulo, con su
 *          disponibilidad, floorId y el resumen floor ({ id, code, name } o null). servicesByHeadquarter
 *          incluye los servicios habilitados para cada sede. Cada módulo incluye headquarterSlug, null si no
 *          hay configuración pública habilitada.
 */
router.get("/opciones", TurnosAtencionController.getOpcionesSesion);

/**
 * @swagger
 * /turnos/atencion/sesion/iniciar:
 *   post:
 *     summary: Iniciar sesión de atención de un asesor en un módulo físico
 *     tags: [Turnos - Atención Asesor]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [moduloId, serviceIds]
 *             properties:
 *               moduloId:
 *                 type: integer
 *               serviceIds:
 *                 type: array
 *                 items:
 *                   type: integer
 *     responses:
 *       201:
 *         description: Sesión iniciada con éxito
 *       409:
 *         description: Módulo ocupado por otro asesor
 *       400:
 *         description: Servicio inactivo o no asignado a la sede del módulo
 */
router.post("/sesion/iniciar", TurnosAtencionController.iniciarSesion);

/**
 * @swagger
 * /turnos/atencion/sesion/cerrar:
 *   post:
 *     summary: Cerrar sesión activa del asesor y liberar el módulo
 *     tags: [Turnos - Atención Asesor]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Sesión cerrada con éxito
 *       409:
 *         description: No se puede cerrar sesión con un turno llamado o en atención
 */
router.post("/sesion/cerrar", TurnosAtencionController.cerrarSesion);

/**
 * @swagger
 * /turnos/atencion/estado-actual:
 *   get:
 *     summary: Obtener turno activo, cola elegible e historial del módulo
 *     tags: [Turnos - Atención Asesor]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: >-
 *           Cola del día por sede, piso y servicios de la sesión, con prioritarios primero.
 *           session.modulo incluye floorId y floor ({ id, code, name } o null).
 *           pendingQueue incluye turnoId, servicio y classification (code, name o null).
 *           pendingQueueByClassification contiene los totales para filtrar sin cambiar el orden.
 *           callHistory incluye una fila por turno llamado en el módulo, con callCount y lastCalledAt.
 *           activeTurn.patient incluye documento y celular solo durante EN_ATENCION.
 */
router.get("/estado-actual", TurnosAtencionController.getEstadoActual);

/**
 * @swagger
 * /turnos/atencion/accion:
 *   post:
 *     summary: Ejecutar una acción de turno; LLAMAR toma el siguiente o un pendiente elegido
 *     tags: [Turnos - Atención Asesor]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action:
 *                 type: string
 *                 enum: [LLAMAR, RELLAMAR, INICIAR, FINALIZAR, NO_ASISTIO, TRANSFERIR, CANCELAR]
 *               turnoId:
 *                 type: integer
 *                 minimum: 1
 *                 description: Con LLAMAR, selecciona ese pendiente elegible; al omitirlo se usa la cola automática por prioridad y antigüedad.
 *               newServiceId:
 *                 type: integer
 *               notes:
 *                 type: string
 *                 description: Opcional en FINALIZAR (observación de cierre; si se omite o viene vacía se registra "Atención finalizada con éxito"). Obligatorio en CANCELAR (motivo de cancelación).
 *     responses:
 *       200:
 *         description: >-
 *           Acción procesada. INICIAR devuelve el contacto del paciente al asesor a cargo.
 *           TRANSFERIR devuelve el piso de destino si aplica; conserva el código y reingresa en la nueva cola.
 *       409:
 *         description: Conflicto de sesión, turno activo o turno seleccionado ya no disponible en la cola
 *       400:
 *         description: ID de llamado manual inválido o servicio de destino sin ingreso habilitado. Una transferencia rechazada no modifica el turno de origen.
 */
router.post("/accion", TurnosAtencionController.ejecutarAccion);

export default router;
