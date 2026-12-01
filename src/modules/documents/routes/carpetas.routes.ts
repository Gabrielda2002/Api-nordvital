import { Router } from "express";
import { authorizeRoles } from "@core/middlewares/authorize-roles.middleware";
import { authenticate } from "@core/middlewares/authenticate.middleware";
import { createFolder, deleteFolder, downloadFolder, getAllFolders, getFolderById, getSgcFoldersFiles, searchSgcItems, moveFolder, updateFolder } from "../controllers/carpeta.controller";
import { validarId } from "@core/middlewares/validate-type-id.middleware";
import { getDepartmentUser } from "@core/middlewares/get-department-user.middleware";
import { ROLE_IDS, ROLE_GROUPS } from "@core/constants/roles";

const router = Router();


/**
 * @swagger
 * components:
 *   schemas:
 *     Carpeta:
 *       type: object
 *       properties:
 *         id:
 *           type: integer
 *         name:
 *           type: string
 *         path:
 *           type: string
 *         parentFolderId:
 *           type: integer
 *           nullable: true
 *         idMunicipio:
 *           type: integer
 *         userId:
 *           type: integer
 *         created_at:
 *           type: string
 *           format: date-time
 *         updated_at:
 *           type: string
 *           format: date-time
 */

/**
 * @swagger
 * /carpetas:
 *   get:
 *     summary: Obtiene todas las carpetas
 *     tags: [Carpetas]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lista de carpetas
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Carpeta'
 */
router.get('/carpetas',authenticate , authorizeRoles([...ROLE_GROUPS.COORDINADORES, ROLE_IDS.GERENTE, ROLE_IDS.AUDITOR, ROLE_IDS.CALIDAD, ROLE_IDS.AUXILIAR, ROLE_IDS.RADICADOR, ROLE_IDS.SIAU, ROLE_IDS.CONTRATACION, ROLE_IDS.MEDICO, ROLE_IDS.JEFE, ROLE_IDS.CIRUGIA, ROLE_IDS.PARAMEDICO]), getAllFolders);

/**
 * @swagger
 * /carpetas/{id}:
 *   get:
 *     summary: Obtiene una carpeta por ID
 *     tags: [Carpetas]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: integer
 *         required: true
 *         description: ID de la carpeta
 *     responses:
 *       200:
 *         description: Carpeta encontrada
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Carpeta'
 *       404:
 *         description: Carpeta no encontrada
 */
router.get('/carpetas/:id',authenticate , authorizeRoles([...ROLE_GROUPS.COORDINADORES, ROLE_IDS.GERENTE, ROLE_IDS.AUDITOR, ROLE_IDS.CALIDAD, ROLE_IDS.AUXILIAR, ROLE_IDS.RADICADOR, ROLE_IDS.SIAU, ROLE_IDS.CONTRATACION, ROLE_IDS.MEDICO, ROLE_IDS.JEFE, ROLE_IDS.CIRUGIA, ROLE_IDS.PARAMEDICO]), validarId, getFolderById);

/**
 * @swagger
 * /carpetas:
 *   post:
 *     summary: Crea una nueva carpeta
 *     tags: [Carpetas]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               folderName:
 *                 type: string
 *               municipio:
 *                 type: integer
 *               parentFolderId:
 *                 type: integer
 *                 nullable: true
 *               user_id:
 *                 type: integer
 *     responses:
 *       201:
 *         description: Carpeta creada
 *       409:
 *         description: La carpeta ya existe
 *       404:
 *         description: Carpeta padre no encontrada
 */
router.post('/carpetas', authenticate, authorizeRoles(ROLE_GROUPS.DOCUMENT_MANAGERS), getDepartmentUser, createFolder);

/**
 * @swagger
 * /carpetas/{id}:
 *   put:
 *     summary: Actualiza una carpeta existente
 *     tags: [Carpetas]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: integer
 *         required: true
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               parentFolderId:
 *                 type: integer
 *                 nullable: true
 *     responses:
 *       200:
 *         description: Carpeta actualizada
 *       404:
 *         description: Carpeta no encontrada
 *       409:
 *         description: Ya existe una carpeta con ese nombre
 */
router.put('/carpetas/:id',authenticate , authorizeRoles(ROLE_GROUPS.DOCUMENT_MANAGERS), validarId, updateFolder);

/**
 * @swagger
 * /carpetas/{id}:
 *   delete:
 *     summary: Elimina una carpeta
 *     tags: [Carpetas]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: integer
 *         required: true
 *     responses:
 *       204:
 *         description: Carpeta eliminada
 *       404:
 *         description: Carpeta no encontrada
 *       400:
 *         description: La carpeta tiene archivos o subcarpetas
 */
router.delete('/carpetas/:id',authenticate , authorizeRoles(ROLE_GROUPS.DOCUMENT_MANAGERS), validarId, deleteFolder);

/**
 * @swagger
 * /sistema-calidad/{id}:
 *   get:
 *     summary: Obtiene carpetas y archivos del sistema de calidad
 *     tags: [Carpetas]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: integer
 *         required: false
 *       - in: query
 *         name: Municipio
 *         schema:
 *           type: integer
 *         required: true
 *     responses:
 *       200:
 *         description: Lista de carpetas y archivos
 *       404:
 *         description: Carpeta no encontrada
 */
/**
 * @swagger
 * /sistema-calidad/search:
 *   get:
 *     summary: Busca carpetas y archivos en las secciones autorizadas del sistema de calidad
 *     tags: [Carpetas]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: q
 *         required: true
 *         schema:
 *           type: string
 *           minLength: 2
 *         description: Texto de búsqueda por nombre de carpeta o archivo
 *     responses:
 *       200:
 *         description: Resultados de búsqueda con rutas y breadcrumbs
 *       400:
 *         description: El término de búsqueda no cumple la longitud mínima
 */
router.get('/sistema-calidad/search', authenticate, authorizeRoles(ROLE_GROUPS.ALL), getDepartmentUser, searchSgcItems);
router.get('/sistema-calidad' , authenticate , authorizeRoles(ROLE_GROUPS.ALL), getDepartmentUser, getSgcFoldersFiles);
router.get('/sistema-calidad/:id' , authenticate , authorizeRoles(ROLE_GROUPS.ALL), getDepartmentUser, getSgcFoldersFiles);

/**
 * @swagger
 * /carpetas/{id}/move:
 *   put:
 *     summary: Mueve una carpeta a otra ubicación
 *     tags: [Carpetas]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: integer
 *         required: true
 *         description: ID de la carpeta a mover
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - municipio
 *               - section
 *             properties:
 *               newParentId:
 *                 type: integer
 *                 nullable: true
 *                 description: ID de la carpeta destino (null para mover a raíz)
 *               municipio:
 *                 type: integer
 *                 description: ID del municipio
 *               section:
 *                 type: string
 *                 description: Sección del sistema de gestión de calidad
 *     responses:
 *       200:
 *         description: Carpeta movida exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Carpeta'
 *       400:
 *         description: Error en los datos proporcionados o no se puede mover la carpeta a una subcarpeta de sí misma
 *       404:
 *         description: Carpeta no encontrada o carpeta destino no encontrada
 *       409:
 *         description: Ya existe una carpeta con el mismo nombre en la nueva ubicación
 */
router.put('/carpetas/:id/move', authenticate, authorizeRoles(ROLE_GROUPS.DOCUMENT_MANAGERS), validarId, moveFolder);

/**
 * @swagger
 * /carpetas/{id}/download:
 *   get:
 *     summary: Descarga una carpeta con su contenido en formato ZIP
 *     tags: [Carpetas]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         schema:
 *           type: integer
 *         required: true
 *         description: ID de la carpeta a descargar
 *     responses:
 *       200:
 *         description: Archivo ZIP descargado
 *         content:
 *           application/zip:
 *             schema:
 *               type: string
 *               format: binary
 *       404:
 *         description: Carpeta no encontrada
 *       500:
 *         description: Error al crear el archivo ZIP
 */
router.get('/carpetas/:id/download', authenticate, authorizeRoles(ROLE_GROUPS.DOCUMENT_MANAGERS), validarId, downloadFolder);

export default router;
