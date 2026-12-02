import { io } from "../../../app";
import Logger from "@core/utils/logger-wrapper";
import { Turno, TurnoPriority, TurnoStatus } from "../entities/Turno";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { SesionAtencion } from "../entities/SesionAtencion";
import { TurnoQueueService } from "./turno-queue.service";
import { In, IsNull } from "typeorm";
import { TurnoServiceCoverageService } from "./turno-service-coverage.service";
import { TurnoFloor } from "../entities/TurnoFloor";

export interface TurnoLlamadoEventPayload {
  turnoId: number;
  ticketCode: string;
  ticketToken: string;
  priority: TurnoPriority;
  moduloCode: string;
  moduloName: string;
  /** Audio del destino generado con Piper, o null si no está disponible. */
  announcementAudioUrl?: string | null;
  userName: string;
  serviceName: string;
  callCount: number;
  calledAt: Date;
  floorId?: number | null;
}

export interface TurnoEstadoEventPayload {
  turnoId: number;
  ticketToken: string;
  ticketCode: string;
  status: TurnoStatus;
  moduloCode?: string | null;
  moduloName?: string | null;
  aheadCount?: number;
  estimatedWaitMinutes?: number | null;
  floor?: Pick<TurnoFloor, "id" | "code" | "name"> | null;
  service?: { id: number; name: string };
  updatedAt: Date;
}

export interface TurnoRetiradoEventPayload {
  turnoId: number;
  ticketCode: string;
  status: TurnoStatus;
  headquarterId: number;
  moduloCode?: string | null;
  moduloName?: string | null;
  floorId?: number | null;
  updatedAt: Date;
}

export interface ColaActualizadaEventPayload {
  headquarterId: number;
  floorId?: number | null;
  pendingCount: number;
  priorityPendingCount: number;
  lastCalledCode?: string | null;
  updatedAt: Date;
}

export class TurnoSocketService {
  /**
   * Las sedes con enrutamiento por piso usan una sala de TV por piso. Las sedes
   * sin ese modo conservan la sala histórica de la sede.
   */
  static getTvRoom(headquarterId: number, floorId?: number | null): string {
    return floorId == null
      ? `sede_${headquarterId}_tv`
      : `sede_${headquarterId}_floor_${floorId}_tv`;
  }

  static async notificarCambioSesiones(headquarterId: number): Promise<void> {
    const config = await TurnoSedeConfig.findOne({ where: { headquarterId } });
    const floorIds = config?.isFloorRoutingEnabled
      ? (await TurnoFloor.find({ where: { headquarterId }, select: ["id"] })).map(({ id }) => id)
      : [null];
    await Promise.all(floorIds.map(async (floorId) => {
      const activeServiceIds = await TurnoServiceCoverageService.getActiveAssignedServiceIds(headquarterId, floorId);
      if (!activeServiceIds.length) return;
      const complete = await TurnoServiceCoverageService.hasCompleteCoverage(headquarterId, floorId);
      const serviceIds = complete ? activeServiceIds.slice(0, 1) : activeServiceIds;
      await Promise.all(serviceIds.map((serviceId) => this.notificarAvanceCola(headquarterId, serviceId, floorId)));
    }));
  }

  /**
   * Emite el evento de llamado de turno a la sala general de la sede
   * y a la sala dedicada de pantallas TV (para que la TV reproduzca el anuncio por voz).
   */
  static emitTurnoLlamado(headquarterId: number, payload: TurnoLlamadoEventPayload): void {
    if (!io) {
      Logger.warn("[TurnoSocketService] Socket.io no inicializado al emitir turno:llamado");
      return;
    }

    const sedeRoom = `sede_${headquarterId}`;
    const tvRoom = this.getTvRoom(headquarterId, payload.floorId);
    const ticketRoom = `ticket_${payload.ticketToken}`;

    io.to(sedeRoom).emit("turno:llamado", payload);
    io.to(tvRoom).emit("turno:llamado", payload);
    io.to(ticketRoom).emit("ticket:llamado", payload);

    Logger.info(
      `[TurnoSocketService] Evento turno:llamado emitido para ${payload.ticketCode} a salas ${sedeRoom}, ${tvRoom} y ${ticketRoom}`
    );
  }

  /**
   * Emite el evento de rellamado a las pantallas de sala y al ticket individual.
   */
  static emitTurnoRellamado(headquarterId: number, payload: TurnoLlamadoEventPayload): void {
    if (!io) {
      Logger.warn("[TurnoSocketService] Socket.io no inicializado al emitir turno:rellamado");
      return;
    }

    const sedeRoom = `sede_${headquarterId}`;
    const tvRoom = this.getTvRoom(headquarterId, payload.floorId);
    const ticketRoom = `ticket_${payload.ticketToken}`;

    io.to(sedeRoom).emit("turno:rellamado", payload);
    io.to(tvRoom).emit("turno:rellamado", payload);
    io.to(ticketRoom).emit("ticket:rellamado", payload);

    Logger.info(
      `[TurnoSocketService] Evento turno:rellamado (${payload.callCount}) emitido para ${payload.ticketCode}`
    );
  }

  /**
   * Emite la actualización de estado a la sala personal del ticket del paciente
   * (mantiene la vista móvil sincronizada).
   */
  static emitTicketEstado(payload: TurnoEstadoEventPayload): void {
    if (!io) {
      Logger.warn("[TurnoSocketService] Socket.io no inicializado al emitir ticket:actualizado");
      return;
    }

    const ticketRoom = `ticket_${payload.ticketToken}`;
    io.to(ticketRoom).emit("ticket:actualizado", payload);

    Logger.info(
      `[TurnoSocketService] Evento ticket:actualizado emitido a sala ${ticketRoom} (estado: ${payload.status})`
    );
  }

  /**
   * Emite actualización general de métricas de la cola a la sede
   */
  static emitColaActualizada(payload: ColaActualizadaEventPayload): void {
    if (!io) {
      Logger.warn("[TurnoSocketService] Socket.io no inicializado al emitir cola:actualizada");
      return;
    }

    const sedeRoom = `sede_${payload.headquarterId}`;
    io.to(sedeRoom).emit("cola:actualizada", payload);
    io.to(this.getTvRoom(payload.headquarterId, payload.floorId)).emit("cola:actualizada", payload);

    Logger.info(
      `[TurnoSocketService] Evento cola:actualizada emitido a ${sedeRoom} (pendientes: ${payload.pendingCount})`
    );
  }

  /**
   * Notifica a la pantalla TV y a la sede que un turno en pantalla ya no está activo
   * (fue FINALIZADO, NO_ASISTIO o CANCELADO) para que la TV lo retire de su panel de llamados.
   */
  static emitTurnoRetirado(headquarterId: number, payload: TurnoRetiradoEventPayload): void {
    if (!io) {
      Logger.warn("[TurnoSocketService] Socket.io no inicializado al emitir turno:retirado");
      return;
    }

    const sedeRoom = `sede_${headquarterId}`;
    const tvRoom = this.getTvRoom(headquarterId, payload.floorId);

    io.to(sedeRoom).emit("turno:retirado", payload);
    io.to(tvRoom).emit("turno:retirado", payload);

    Logger.info(
      `[TurnoSocketService] Evento turno:retirado emitido para ${payload.ticketCode} (${payload.status}) a salas ${sedeRoom} y ${tvRoom}`
    );
  }

  static emitTurnoActualizado(headquarterId: number, payload: TurnoRetiradoEventPayload): void {
    if (!io) return;
    io.to(`sede_${headquarterId}`).emit("turno:actualizado", payload);
    io.to(this.getTvRoom(headquarterId, payload.floorId)).emit("turno:actualizado", payload);
  }

  /**
   * Recalcula la posición en cola y tiempo estimado para todos los turnos PENDIENTES
   * de un servicio y emite 'ticket:actualizado' a la sala privada de cada paciente.
   */
  static async notificarAvanceCola(
    headquarterId: number,
    serviceId: number,
    floorId?: number | null,
  ): Promise<void> {
    try {
      if (!io) return;

      const now = new Date();
      const floorScope = floorId == null ? {} : { floorId };
      const [pendingCount, priorityPendingCount] = await Promise.all([
        Turno.count({ where: TurnoQueueService.pendingWhere({ headquarterId, ...floorScope }, now) }),
        Turno.count({ where: TurnoQueueService.pendingWhere({ headquarterId, ...floorScope, priority: TurnoPriority.PRIORITARIO }, now) }),
      ]);
      this.emitColaActualizada({
        headquarterId,
        floorId: floorId ?? null,
        pendingCount,
        priorityPendingCount,
        updatedAt: new Date(),
      });

      const queueServiceIds = await TurnoServiceCoverageService.getQueueServiceIds(
        headquarterId,
        serviceId,
        floorId,
      );
      const pendingTurns = queueServiceIds.length === 0 ? [] : await Turno.find({
        where: TurnoQueueService.pendingWhere({
          headquarterId,
          serviceId: In(queueServiceIds),
          floorId: floorId ?? IsNull(),
        }, now),
      });
      if (pendingTurns.length === 0) return;

      const config = await TurnoSedeConfig.findOne({
        where: { headquarterId, isEnabled: true },
      });
      const avgMinutes = config?.averageServiceMinutes || 10;

      const sortedQueue = [...pendingTurns].sort(TurnoQueueService.compareQueueOrder);
      const activeSessionsByService = new Map<number, number>(await Promise.all(
        [...new Set(sortedQueue.map(({ serviceId: turnServiceId }) => turnServiceId))].map(async (turnServiceId) => [
          turnServiceId,
          await SesionAtencion.count({
            where: {
              headquarterId,
              isActive: true,
              modulo: { isActive: true, ...(floorId == null ? {} : { floorId }) },
              serviciosAsignados: { serviceId: turnServiceId },
            },
          }),
        ] as const)
      ));

      for (const turno of sortedQueue) {
        const aheadCount = TurnoQueueService.calculateAheadCount(turno, sortedQueue);
        const estimatedWaitMinutes = TurnoQueueService.calculateEstimatedWaitMinutes(
          aheadCount,
          avgMinutes,
          activeSessionsByService.get(turno.serviceId) ?? 0
        );

        this.emitTicketEstado({
          turnoId: turno.id,
          ticketToken: turno.ticketToken,
          ticketCode: turno.ticketCode,
          status: turno.status,
          aheadCount,
          estimatedWaitMinutes,
          updatedAt: new Date(),
        });
      }
    } catch (error) {
      Logger.error(`[TurnoSocketService] Error al notificar avance de cola: ${error}`);
    }
  }
}
