import { NextFunction, Request, Response } from "express";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { ModuloAtencion } from "../entities/ModuloAtencion";
import { Turno, TurnoPriority, TurnoStatus } from "../entities/Turno";
import { TurnoEncuesta } from "../entities/TurnoEncuesta";
import { BadRequestError, NotFoundError } from "@core/utils/custom-errors";
import { validateEntity } from "@core/utils/validation-helper";
import { startOfDay, endOfDay, parseISO } from "date-fns";
import { TurnoSiteServiceService } from "../services/turno-site-service.service";
import { TurnoSiteClassificationService } from "../services/turno-site-classification.service";
import { Sedes } from "../../catalog/entities/sedes";
import { TurnoServiceCatalogService } from "../services/turno-service-catalog.service";
import { TurnoFloorAdminService } from "../services/turno-floor-admin.service";
import { TurnoClassificationAdminService } from "../services/turno-classification-admin.service";
import { parseBooleanFlag } from "@core/utils/boolean-helper";
import { TurnoSocketService } from "../services/turno-socket.service";
import { TurnoAnnouncementAudioService } from "../services/turno-announcement-audio.service";
import { TurnoAudioStatus } from "../constants/turno-announcement-audio";
import { TurnoAtrilService } from "../services/turno-atril.service";

export class TurnosAdminController {
  static async listServicios(_req: Request, res: Response, next: NextFunction) {
    try {
      return res.json(await TurnoServiceCatalogService.list());
    } catch (error) {
      next(error);
    }
  }

  static async createServicio(req: Request, res: Response, next: NextFunction) {
    try {
      const service = await TurnoServiceCatalogService.create({
        name: req.body?.name,
        code: req.body?.code,
        ticketPrefix: req.body?.ticketPrefix,
      });
      return res.status(201).json(service);
    } catch (error) {
      next(error);
    }
  }

  static async updateServicio(req: Request, res: Response, next: NextFunction) {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) {
        throw new BadRequestError("El ID del servicio no es válido");
      }
      const service = await TurnoServiceCatalogService.update(id, {
        name: req.body?.name,
        code: req.body?.code,
        ticketPrefix: req.body?.ticketPrefix,
        status: req.body?.status,
      });
      return res.json(service);
    } catch (error) {
      next(error);
    }
  }

  static async getServiciosSede(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      const headquarterId = Number(req.params.headquarterId);
      if (!Number.isInteger(headquarterId) || headquarterId <= 0) {
        throw new BadRequestError("El ID de sede no es válido");
      }
      return res.json(
        await TurnoSiteServiceService.getAssignment(headquarterId),
      );
    } catch (error) {
      next(error);
    }
  }

  static async saveServiciosSede(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      const headquarterId = Number(req.params.headquarterId);
      if (!Number.isInteger(headquarterId) || headquarterId <= 0) {
        throw new BadRequestError("El ID de sede no es válido");
      }
      const result = await TurnoSiteServiceService.replaceAssignment(
        headquarterId,
        req.body.serviceIds,
      );
      await TurnoSocketService.notificarCambioSesiones(headquarterId);
      return res.json({
        message: "Servicios de sede actualizados con éxito",
        ...result,
      });
    } catch (error) {
      next(error);
    }
  }

  static async getClasificacionesSede(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      const headquarterId = Number(req.params.headquarterId);
      if (!Number.isInteger(headquarterId) || headquarterId <= 0) {
        throw new BadRequestError("El ID de sede no es válido");
      }
      return res.json(
        await TurnoSiteClassificationService.getAssignment(headquarterId),
      );
    } catch (error) {
      next(error);
    }
  }

  static async saveClasificacionesSede(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      const headquarterId = Number(req.params.headquarterId);
      if (!Number.isInteger(headquarterId) || headquarterId <= 0) {
        throw new BadRequestError("El ID de sede no es válido");
      }
      const result = await TurnoSiteClassificationService.replaceAssignment(
        headquarterId,
        req.body?.classifications,
      );
      return res.json({
        message: "Clasificaciones de sede actualizadas con éxito",
        ...result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Obtiene la lista de configuraciones de sedes para turnos.
   */
  static async getSedesConfig(req: Request, res: Response, next: NextFunction) {
    try {
      const configs = await TurnoSedeConfig.find({
        relations: ["headquarter"],
        order: { id: "ASC" },
      });

      return res.json(
        configs.map((c) => ({
          id: c.id,
          headquarterId: c.headquarterId,
          headquarterName: c.headquarter?.name,
          slug: c.slug,
          latitude: Number(c.latitude),
          longitude: Number(c.longitude),
          geoRadiusMeters: c.geoRadiusMeters,
          isEnabled: c.isEnabled,
          isFloorRoutingEnabled: c.isFloorRoutingEnabled,
          averageServiceMinutes: c.averageServiceMinutes,
          updatedAt: c.updatedAt,
        })),
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * Crea o actualiza la configuración de geocercas y slug de una sede.
   */
  static async saveSedeConfig(req: Request, res: Response, next: NextFunction) {
    try {
      const {
        headquarterId,
        slug,
        latitude,
        longitude,
        geoRadiusMeters = 150,
        isEnabled = true,
        isFloorRoutingEnabled,
        averageServiceMinutes = 10,
      } = req.body;

      if (!headquarterId)
        throw new BadRequestError("El ID de sede es requerido");
      if (!slug) throw new BadRequestError("El slug de la sede es requerido");
      if (latitude === undefined || longitude === undefined) {
        throw new BadRequestError("La latitud y longitud son requeridas");
      }

      const parsedHeadquarterId = Number(headquarterId);
      if (!Number.isInteger(parsedHeadquarterId) || parsedHeadquarterId <= 0) {
        throw new BadRequestError("El ID de sede no es válido");
      }

      let config = await TurnoSedeConfig.findOne({
        where: { headquarterId: parsedHeadquarterId },
      });

      const nextFloorRoutingEnabled =
        isFloorRoutingEnabled === undefined
          ? (config?.isFloorRoutingEnabled ?? false)
          : parseBooleanFlag(isFloorRoutingEnabled);
      await TurnoFloorAdminService.assertCanChangeRoutingMode(
        parsedHeadquarterId,
        nextFloorRoutingEnabled,
      );

      if (!config) {
        config = new TurnoSedeConfig();
        config.headquarterId = parsedHeadquarterId;
      }

      config.slug = String(slug).trim().toLowerCase();
      config.latitude = Number(latitude);
      config.longitude = Number(longitude);
      config.geoRadiusMeters = Number(geoRadiusMeters);
      config.isEnabled = Boolean(isEnabled);
      config.isFloorRoutingEnabled = nextFloorRoutingEnabled;
      config.averageServiceMinutes = Number(averageServiceMinutes);

      await validateEntity(config);
      await config.save();
      await TurnoSocketService.notificarCambioSesiones(config.headquarterId);

      return res.status(201).json({
        message: "Configuración de sede guardada con éxito",
        config,
      });
    } catch (error) {
      next(error);
    }
  }

  /** Lista las solicitudes de atril pendientes de aprobación. */
  static async listSolicitudesAtril(
    _req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      const solicitudes = await TurnoAtrilService.listPendingRequests();
      return res.json({
        requests: solicitudes.map((solicitud) => ({
          id: solicitud.id,
          ipAddress: solicitud.ipAddress,
          requestedAt: solicitud.requestedAt,
          expiresAt: solicitud.expiresAt,
        })),
      });
    } catch (error) {
      next(error);
    }
  }

  /** Aprueba un código de solicitud y vincula ese atril a una sede. */
  static async aprobarAtril(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = Number(req.user?.id);
      if (!userId) throw new BadRequestError("Usuario no autenticado");

      const { code, headquarterId } = req.body ?? {};
      const result = await TurnoAtrilService.approve(
        code,
        headquarterId,
        userId,
      );

      return res.status(201).json({
        message: "Atril aprobado y vinculado a la sede",
        headquarterId: result.headquarterId,
        ipAddress: result.ipAddress,
        linkedAt: result.linkedAt,
      });
    } catch (error) {
      next(error);
    }
  }

  /** Lista el estado de atril de todas las sedes. */
  static async listAtriles(_req: Request, res: Response, next: NextFunction) {
    try {
      return res.json({ atrils: await TurnoAtrilService.listStatus() });
    } catch (error) {
      next(error);
    }
  }

  /** Desvincula el atril de una sede y revoca su credencial. */
  static async desvincularAtril(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      const userId = Number(req.user?.id);
      if (!userId) throw new BadRequestError("Usuario no autenticado");

      const headquarterId = Number(req.params.headquarterId);
      if (!Number.isSafeInteger(headquarterId) || headquarterId <= 0) {
        throw new BadRequestError("El ID de sede no es válido");
      }

      const result = await TurnoAtrilService.unlink(headquarterId, userId);
      return res.json({
        message: "Atril desvinculado y credencial revocada",
        headquarterId: result.headquarterId,
        revokedAt: result.revokedAt,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Obtiene los módulos físicos de una sede.
   */
  static async getModulos(req: Request, res: Response, next: NextFunction) {
    try {
      const { headquarterId } = req.query;

      const whereClause: Record<string, unknown> = {};
      if (headquarterId) {
        whereClause.headquarterId = Number(headquarterId);
      }

      const modulos = await ModuloAtencion.find({
        where: whereClause,
        relations: ["headquarter"],
        order: { code: "ASC" },
      });

      return res.json(
        modulos.map((m) => ({
          id: m.id,
          headquarterId: m.headquarterId,
          headquarterName: m.headquarter?.name,
          code: m.code,
          name: m.name,
          floorId: m.floorId ?? null,
          isActive: m.isActive,
          announcementAudioStatus: TurnoAnnouncementAudioService.getStatus(m),
          announcementAudioUrl: TurnoAnnouncementAudioService.getPublicUrl(
            m.announcementAudioKey,
            req,
          ),
        })),
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * Crea un nuevo módulo físico de atención.
   */
  static async createModulo(req: Request, res: Response, next: NextFunction) {
    try {
      const { headquarterId, floorId, code, name, isActive = true } = req.body;

      if (!headquarterId) throw new BadRequestError("La sede es requerida");
      if (!code)
        throw new BadRequestError("El código de ventanilla es requerido");
      if (!name)
        throw new BadRequestError("El nombre de ventanilla es requerido");

      const parsedHeadquarterId = Number(headquarterId);
      if (!Number.isInteger(parsedHeadquarterId) || parsedHeadquarterId <= 0) {
        throw new BadRequestError("El ID de sede no es válido");
      }

      const floor = await TurnoFloorAdminService.assertModuleFloor(
        parsedHeadquarterId,
        floorId,
      );

      const modulo = new ModuloAtencion();
      modulo.headquarterId = parsedHeadquarterId;
      modulo.floorId = floor?.id ?? null;
      modulo.code = String(code).trim().toUpperCase();
      modulo.name = String(name).trim();
      modulo.isActive = Boolean(isActive);

      await validateEntity(modulo);
      await modulo.save();
      await TurnoSocketService.notificarCambioSesiones(modulo.headquarterId);
      // El audio del destino se genera en segundo plano, nunca durante un llamado.
      void TurnoAnnouncementAudioService.enqueue(modulo.id, modulo.name).catch(
        () => undefined,
      );

      return res.status(201).json({
        message: "Módulo creado con éxito",
        modulo,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Actualiza un módulo físico de atención.
   */
  static async updateModulo(req: Request, res: Response, next: NextFunction) {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new BadRequestError("El ID del módulo no es válido");
      }

      const { code, name, isActive, floorId } = req.body;

      const existingModulo = await ModuloAtencion.findOne({ where: { id } });
      if (!existingModulo) throw new NotFoundError("Módulo no encontrado");

      const targetFloor =
        floorId === undefined
          ? undefined
          : await TurnoFloorAdminService.assertModuleFloor(
              existingModulo.headquarterId,
              floorId,
              {
                moduloId: id,
                currentFloorId: existingModulo.floorId ?? null,
              },
            );

      const modulo = await ModuloAtencion.getRepository().manager.transaction(
        "READ COMMITTED",
        async (manager) => {
          await manager.findOne(Sedes, {
            where: { id: existingModulo.headquarterId },
            lock: { mode: "pessimistic_write" },
          });
          const currentModulo = await manager.findOne(ModuloAtencion, {
            where: { id },
            lock: { mode: "pessimistic_write" },
          });
          if (!currentModulo) throw new NotFoundError("Módulo no encontrado");

          if (code) currentModulo.code = String(code).trim().toUpperCase();
          if (name) currentModulo.name = String(name).trim();
          if (isActive !== undefined)
            currentModulo.isActive = Boolean(isActive);
          if (targetFloor !== undefined) {
            currentModulo.floorId = targetFloor?.id ?? null;
          }

          await validateEntity(currentModulo);
          return manager.save(currentModulo);
        },
      );
      await TurnoSocketService.notificarCambioSesiones(modulo.headquarterId);
      if (modulo.name !== existingModulo.name) {
        // Solo se regenera el audio cuando cambió el nombre del destino.
        void TurnoAnnouncementAudioService.enqueue(
          modulo.id,
          modulo.name,
        ).catch(() => undefined);
      }

      return res.json({
        message: "Módulo actualizado con éxito",
        modulo,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Regenera el audio de destino de un módulo, aunque el nombre no haya cambiado.
   */
  static async regenerarModuloAudio(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new BadRequestError("El ID del módulo no es válido");
      }

      const modulo = await ModuloAtencion.findOne({ where: { id } });
      if (!modulo) throw new NotFoundError("Módulo no encontrado");

      const status = await TurnoAnnouncementAudioService.enqueue(
        modulo.id,
        modulo.name,
        true,
      );
      const updated = await ModuloAtencion.findOne({ where: { id } });

      return res.json({
        message:
          status === TurnoAudioStatus.READY
            ? "Audio de destino generado con éxito"
            : "No se pudo generar el audio de destino",
        status,
        announcementAudioUrl: TurnoAnnouncementAudioService.getPublicUrl(
          updated?.announcementAudioKey ?? null,
          req,
        ),
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Lista los pisos de una sede.
   */
  static async getPisos(req: Request, res: Response, next: NextFunction) {
    try {
      return res.json(
        await TurnoFloorAdminService.listFloors(req.query.headquarterId),
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * Crea un piso dentro de una sede.
   */
  static async createPiso(req: Request, res: Response, next: NextFunction) {
    try {
      const piso = await TurnoFloorAdminService.createFloor(req.body);
      await TurnoSocketService.notificarCambioSesiones(piso.headquarterId);

      return res.status(201).json({
        message: "Piso creado con éxito",
        piso,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Actualiza el código o nombre de un piso.
   */
  static async updatePiso(req: Request, res: Response, next: NextFunction) {
    try {
      const piso = await TurnoFloorAdminService.updateFloor(
        req.params.id,
        req.body,
      );
      await TurnoSocketService.notificarCambioSesiones(piso.headquarterId);

      return res.json({
        message: "Piso actualizado con éxito",
        piso,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Elimina un piso sin ofertas, módulos ni turnos asociados.
   */
  static async deletePiso(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await TurnoFloorAdminService.deleteFloor(req.params.id);
      await TurnoSocketService.notificarCambioSesiones(result.headquarterId);

      return res.json({ message: "Piso eliminado con éxito" });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Lista los servicios ofrecidos en un piso con sus franjas.
   */
  static async getPisoServicios(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      return res.json(
        await TurnoFloorAdminService.getFloorServices(req.params.id),
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * Reemplaza el conjunto de servicios y franjas de un piso.
   */
  static async savePisoServicios(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      const result = await TurnoFloorAdminService.replaceFloorServices(
        req.params.id,
        req.body?.services,
      );
      await TurnoSocketService.notificarCambioSesiones(result.headquarterId);

      return res.json({
        message: "Servicios del piso actualizados con éxito",
        ...result,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Lista el catálogo completo de clasificaciones, incluidas las inactivas.
   */
  static async listClasificaciones(
    _req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      return res.json(await TurnoClassificationAdminService.list());
    } catch (error) {
      next(error);
    }
  }

  /**
   * Crea una clasificación de turno.
   */
  static async createClasificacion(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      return res
        .status(201)
        .json(await TurnoClassificationAdminService.create(req.body));
    } catch (error) {
      next(error);
    }
  }

  /**
   * Actualiza el nombre o estado de una clasificación.
   */
  static async updateClasificacion(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      return res.json(
        await TurnoClassificationAdminService.update(req.params.id, req.body),
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * Elimina una clasificación sin turnos asociados.
   */
  static async deleteClasificacion(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    try {
      await TurnoClassificationAdminService.remove(req.params.id);
      return res.json({ message: "Clasificación eliminada con éxito" });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Genera el panel de métricas y KPIs de la operación de turnos.
   */
  static async getKpis(req: Request, res: Response, next: NextFunction) {
    try {
      const { headquarterId, startDate, endDate } = req.query;

      const fechaInicio = startDate
        ? startOfDay(parseISO(String(startDate)))
        : startOfDay(new Date());
      const fechaFin = endDate
        ? endOfDay(parseISO(String(endDate)))
        : endOfDay(new Date());

      const queryBuilder = Turno.createQueryBuilder("turno").where(
        "turno.created_at BETWEEN :fechaInicio AND :fechaFin",
        {
          fechaInicio,
          fechaFin,
        },
      );

      if (headquarterId) {
        queryBuilder.andWhere("turno.headquarter_id = :headquarterId", {
          headquarterId: Number(headquarterId),
        });
      }

      const turnos = await queryBuilder.getMany();

      const total = turnos.length;
      const finalizados = turnos.filter(
        (t) => t.status === TurnoStatus.FINALIZADO,
      ).length;
      const noAsistio = turnos.filter(
        (t) => t.status === TurnoStatus.NO_ASISTIO,
      ).length;
      const cancelados = turnos.filter(
        (t) => t.status === TurnoStatus.CANCELADO,
      ).length;
      const pendientes = turnos.filter(
        (t) => t.status === TurnoStatus.PENDIENTE,
      ).length;
      const enAtencion = turnos.filter(
        (t) => t.status === TurnoStatus.EN_ATENCION,
      ).length;

      // Calcular tiempo promedio de espera (minutos entre created_at y called_at)
      const turnosLlamados = turnos.filter((t) => t.calledAt && t.createdAt);
      const totalWaitSeconds = turnosLlamados.reduce((acc, t) => {
        const diffMs = (t.calledAt?.getTime() || 0) - t.createdAt.getTime();
        return acc + Math.max(0, diffMs / 1000);
      }, 0);
      const avgWaitMinutes =
        turnosLlamados.length > 0
          ? Math.round(totalWaitSeconds / turnosLlamados.length / 60)
          : 0;

      // Calcular tiempo promedio de atención (minutos entre started_at y finished_at)
      const turnosAtendidos = turnos.filter((t) => t.startedAt && t.finishedAt);
      const totalAttentionSeconds = turnosAtendidos.reduce((acc, t) => {
        const diffMs =
          (t.finishedAt?.getTime() || 0) - (t.startedAt?.getTime() || 0);
        return acc + Math.max(0, diffMs / 1000);
      }, 0);
      const avgAttentionMinutes =
        turnosAtendidos.length > 0
          ? Math.round(totalAttentionSeconds / turnosAtendidos.length / 60)
          : 0;

      // Calcular promedio NPS
      const turnoIds = turnos.map((t) => t.id);
      let avgNps = 0;
      if (turnoIds.length > 0) {
        const encuestaStats = await TurnoEncuesta.createQueryBuilder("encuesta")
          .select("AVG(encuesta.rating)", "avgRating")
          .where("encuesta.turno_id IN (:...turnoIds)", { turnoIds })
          .getRawOne();

        avgNps = encuestaStats?.avgRating
          ? Math.round(Number(encuestaStats.avgRating) * 10) / 10
          : 0;
      }

      return res.json({
        period: {
          startDate: fechaInicio,
          endDate: fechaFin,
        },
        counts: {
          total,
          finalizados,
          noAsistio,
          cancelados,
          pendientes,
          enAtencion,
        },
        percentages: {
          atendidosPct: total > 0 ? Math.round((finalizados / total) * 100) : 0,
          abandonoPct: total > 0 ? Math.round((noAsistio / total) * 100) : 0,
        },
        averages: {
          avgWaitMinutes,
          avgAttentionMinutes,
          avgNpsRating: avgNps,
        },
        byPriority: {
          general: turnos.filter((t) => t.priority === TurnoPriority.GENERAL)
            .length,
          prioritario: turnos.filter(
            (t) => t.priority === TurnoPriority.PRIORITARIO,
          ).length,
        },
      });
    } catch (error) {
      next(error);
    }
  }
}
