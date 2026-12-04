import { Router } from "express";
import { TurnosPublicController } from "../controllers/turnos-public.controller";

const router = Router();

/**
 * @swagger
 * /turnos/atril/solicitar:
 *   post:
 *     summary: Anunciar un atril y obtener su código de solicitud
 *     description: >-
 *       La IP del equipo queda registrada sola. El código se muestra en la
 *       pantalla del atril y un administrador lo aprueba.
 *     tags: [Turnos - Atril]
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       201:
 *         description: Código de solicitud generado, con su vigencia de 10 minutos
 *       400:
 *         description: No se pudo determinar la dirección IP del atril
 */
router.post("/atril/solicitar", TurnosPublicController.solicitarAtril);

/**
 * @swagger
 * /turnos/atril/estado:
 *   get:
 *     summary: Consultar si el atril está vinculado a una sede
 *     description: >-
 *       Responde UNLINKED, PENDING o LINKED. La cookie y la IP identifican al atril.
 *     tags: [Turnos - Atril]
 *     responses:
 *       200:
 *         description: >-
 *           Estado del atril. Incluye headquarter con id, name y slug cuando
 *           está vinculado, y null en PENDING y UNLINKED.
 */
router.get("/atril/estado", TurnosPublicController.getEstadoAtril);

/**
 * @swagger
 * /turnos/atril/espera-aprobacion:
 *   post:
 *     summary: Esperar la aprobación del administrador y recibir la credencial
 *     description: >-
 *       El atril sondea este endpoint hasta que se aprueba su código. La
 *       credencial llega en una cookie HttpOnly.
 *     tags: [Turnos - Atril]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [code]
 *             properties:
 *               code:
 *                 type: string
 *                 description: Código de solicitud mostrado en la pantalla del atril.
 *     responses:
 *       200:
 *         description: PENDING mientras el administrador no aprueba; LINKED con la sede al aprobarse
 *       400:
 *         description: Falta el código de solicitud o no se pudo determinar la IP
 *       403:
 *         description: El código pertenece a otro equipo o el atril fue desvinculado
 *       404:
 *         description: El código de solicitud no es válido
 *       409:
 *         description: El atril ya tiene una credencial emitida
 */
router.post("/atril/espera-aprobacion", TurnosPublicController.esperaAprobacionAtril);

/**
 * @swagger
 * /turnos/sedes/{slug}/config:
 *   get:
 *     summary: Obtener configuración pública de una sede para turnos
 *     tags: [Turnos - Público]
 *     parameters:
 *       - in: path
 *         name: slug
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Configuración de sede, servicios activos asignados, documentTypes activos y classifications activas (code, name, requiresServiceSelection). El servicio interno de confirmación no aparece como selección manual. Si la sede enruta por piso, solo incluye servicios y clasificaciones automáticas con al menos un piso abierto para emisión.
 *       404:
 *         description: Sede no encontrada o no habilitada
 */
router.get("/sedes/:slug/config", TurnosPublicController.getSedeConfig);

/**
 * @swagger
 * /turnos/pacientes/verificar:
 *   post:
 *     summary: Verificar existencia de un paciente por número de documento
 *     tags: [Turnos - Público]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [documentNumber]
 *             properties:
 *               documentNumber:
 *                 type: string
 *     responses:
 *       200:
 *         description: exists, patient (fullName, documentNumber, phoneNumber, documentTypeId) y activeTurn (ticketToken, ticketCode, status, serviceName, headquarterName) o null
 */
router.post("/pacientes/verificar", TurnosPublicController.verificarPaciente);

/**
 * @swagger
 * /turnos/ticket:
 *   post:
 *     summary: Emitir un nuevo ticket digital previa validación de geolocalización
 *     description: >-
 *       Si el documento ya está registrado, se usan sus datos guardados y documentTypeId, name y phoneNumber se ignoran.
 *       Si no está registrado, se crea un paciente activo y documentTypeId, name y phoneNumber son obligatorios.
 *       Correo, dirección, convenio e IPS primaria quedan pendientes como null; no modifica el perfil de pacientes existentes.
 *     tags: [Turnos - Público]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [slug, classification, documentNumber]
 *             properties:
 *               slug:
 *                 type: string
 *               serviceId:
 *                 type: integer
 *                 description: Obligatorio excepto cuando classification es CONFIRMACION_CITAS; en ese caso se ignora y la API asigna el servicio reservado de la sede.
 *               classification:
 *                 type: string
 *                 description: Código de una clasificación activa devuelta en la configuración pública.
 *                 example: ASIGNACION_CITAS
 *               documentNumber:
 *                 type: string
 *               documentTypeId:
 *                 type: integer
 *                 minimum: 1
 *               name:
 *                 type: string
 *               phoneNumber:
 *                 type: string
 *               priority:
 *                 type: string
 *                 enum: [GENERAL, PRIORITARIO]
 *                 default: GENERAL
 *               userLatitude:
 *                 type: number
 *                 description: Obligatoria salvo omisión explícita en desarrollo
 *               userLongitude:
 *                 type: number
 *                 description: Obligatoria salvo omisión explícita en desarrollo
 *               skipGeolocation:
 *                 type: boolean
 *                 default: false
 *                 description: Solo true con NODE_ENV=development; se rechaza en otros entornos
 *     responses:
 *       201:
 *         description: Ticket emitido con su clasificación, queueEnteredAt y floor (id, code, name; null sin enrutamiento). La posición y estimación consideran la cola del piso asignado si aplica; estimatedWaitMinutes es null sin asesor activo para ese servicio.
 *       403:
 *         description: Ubicación fuera del radio permitido u omisión solicitada fuera de desarrollo
 *       400:
 *         description: Sede sin servicios configurados, servicio no asignado, confirmación no configurada o emisión cerrada en todos los pisos para ese servicio
 *       409:
 *         description: Paciente con turno activo del día en cualquier sede o servicio; incluye activeTicket recuperable
 */
router.post("/ticket", TurnosPublicController.emitirTicket);

/**
 * @swagger
 * /turnos/ticket/{token}:
 *   get:
 *     summary: Consultar estado en vivo del ticket para el celular del paciente
 *     tags: [Turnos - Público]
 *     parameters:
 *       - in: path
 *         name: token
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Posición en la cola vigente con prioritarios primero. Incluye floor (id, code, name; null sin enrutamiento) y queueEnteredAt, que cambia al transferir sin cambiar createdAt ni el código.
 *       404:
 *         description: Ticket no encontrado
 */
router.get("/ticket/:token", TurnosPublicController.getTicketEstado);

/**
 * @swagger
 * /turnos/ticket/{token}/encuesta:
 *   post:
 *     summary: Registrar encuesta NPS de satisfacción post-atención
 *     tags: [Turnos - Público]
 *     parameters:
 *       - in: path
 *         name: token
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [rating]
 *             properties:
 *               rating:
 *                 type: integer
 *                 minimum: 1
 *                 maximum: 5
 *               comment:
 *                 type: string
 *     responses:
 *       201:
 *         description: Encuesta registrada con éxito
 *       400:
 *         description: Turno no finalizado o calificación inválida
 *       409:
 *         description: Encuesta ya registrada previamente
 */
router.post("/ticket/:token/encuesta", TurnosPublicController.registrarEncuesta);

/**
 * @swagger
 * /turnos/ticket/{token}/cancelar:
 *   post:
 *     summary: Cancelar voluntariamente un turno por parte del paciente
 *     tags: [Turnos - Público]
 *     parameters:
 *       - in: path
 *         name: token
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reason:
 *                 type: string
 *     responses:
 *       200:
 *         description: Turno cancelado con éxito
 *       404:
 *         description: Ticket no encontrado
 *       409:
 *         description: Estado distinto de PENDIENTE o LLAMADO; incluye conflicto con inicio de atención
 */
router.post("/ticket/:token/cancelar", TurnosPublicController.cancelarTicket);

/**
 * @swagger
 * /turnos/tv/{slug}/estado:
 *   get:
 *     summary: Obtener turnos activos, próximos y llamados recientes de una pantalla de sala (TV)
 *     description: >-
 *       En sedes con enrutamiento por piso, `floorId` es obligatorio y todo el estado se limita a ese piso.
 *       Los activos y próximos usan el piso vigente del turno; el historial usa el piso donde ocurrió cada llamado,
 *       por lo que una transferencia conserva los llamados anteriores en la pantalla de origen.
 *       La TV debe unirse a `tvRoom` para recibir `turno:llamado`, `turno:rellamado`, `turno:retirado`,
 *       `turno:actualizado` y `cola:actualizada` solo de su piso.
 *     tags: [Turnos - Público]
 *     parameters:
 *       - in: path
 *         name: slug
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: floorId
 *         required: false
 *         description: Piso de la pantalla. Obligatorio cuando la sede tiene enrutamiento por piso; debe pertenecer a la sede.
 *         schema:
 *           type: integer
 *           minimum: 1
 *     responses:
 *       200:
 *         description: Turnos llamados/en atención, hasta cinco próximos pendientes en orden de ingreso a la cola e historial reciente del piso.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 floor:
 *                   type: object
 *                   nullable: true
 *                   description: Piso de la pantalla; `null` en sedes sin enrutamiento por piso.
 *                   properties:
 *                     id:
 *                       type: integer
 *                     code:
 *                       type: string
 *                     name:
 *                       type: string
 *                 tvRoom:
 *                   type: string
 *                   description: Sala Socket.IO a la que debe suscribirse esta pantalla, por ejemplo `sede_7_floor_22_tv`.
 *                 activeTurns:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       patientDisplayName:
 *                         type: string
 *                         description: Primera y tercera palabra del nombre registrado. Si hay menos de tres, se muestran las disponibles; vacío si falta el nombre.
 *                 recentCalls:
 *                   type: array
 *                   maxItems: 5
 *                   description: Últimos turnos distintos llamados hoy (America/Bogota) en el piso de la pantalla, del más reciente al más antiguo. Un rellamado actualiza la entrada. Vacío si no hubo llamados.
 *                   items:
 *                     type: object
 *                     required: [ticketCode, patientDisplayName, moduloCode, moduloName, calledAt]
 *                     properties:
 *                       ticketCode:
 *                         type: string
 *                       patientDisplayName:
 *                         type: string
 *                         description: Nombre de visualización abreviado con la misma regla que activeTurns.
 *                       moduloCode:
 *                         type: string
 *                         description: Código del módulo desde el que se llamó; vacío si ya no está disponible.
 *                       moduloName:
 *                         type: string
 *                         description: Nombre del módulo desde el que se llamó; vacío si ya no está disponible.
 *                       calledAt:
 *                         type: string
 *                         format: date-time
 *                         description: Fecha y hora del último llamado. La TV calcula el tiempo transcurrido.
 *       400:
 *         description: Falta el piso de la pantalla, el identificador no es válido o la sede no opera por pisos
 *       404:
 *         description: Sede no encontrada o no habilitada, o piso ajeno a la sede
 */
router.get("/tv/:slug/estado", TurnosPublicController.getTvEstado);

export default router;
