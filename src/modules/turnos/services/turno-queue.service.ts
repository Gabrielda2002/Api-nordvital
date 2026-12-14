import { Turno, TurnoPriority, TurnoStatus } from "../entities/Turno";
import { TurnoTracking } from "../entities/TurnoTracking";
import { BadRequestError, ConflictError, NotFoundError } from "@core/utils/custom-errors";
import { validateEntity } from "@core/utils/validation-helper";
import { Between, EntityManager, FindOptionsWhere, IsNull } from "typeorm";
import { TurnoDayService } from "./turno-day.service";

export type TurnoAction =
  | "LLAMAR"
  | "RELLAMAR"
  | "INICIAR"
  | "FINALIZAR"
  | "NO_ASISTIO"
  | "TRANSFERIR"
  | "CANCELAR";

export interface QueuePositionResult {
  aheadCount: number;
  estimatedWaitMinutes: number | null;
}

export interface QueueServiceCoverageSession {
  moduloId: number;
  serviceIds: number[];
}

type QueueEntry = Pick<Turno, "id" | "priority" | "createdAt" | "queueEnteredAt">;

export class TurnoQueueService {
  static entryTime(turno: Pick<Turno, "createdAt" | "queueEnteredAt">): Date {
    return turno.queueEnteredAt ?? turno.createdAt;
  }

  static pendingWhere(scope: FindOptionsWhere<Turno>, day = new Date()): FindOptionsWhere<Turno>[] {
    const { start, end } = TurnoDayService.getRange(day);
    const status = TurnoStatus.PENDIENTE;
    return [
      { ...scope, status, queueEnteredAt: Between(start, end) },
      { ...scope, status, queueEnteredAt: IsNull(), createdAt: Between(start, end) },
    ];
  }

  static hasCompleteServiceCoverage(
    activeServiceIds: number[],
    activeModuleIds: number[],
    sessions: QueueServiceCoverageSession[]
  ): boolean {
    if (activeServiceIds.length === 0 || activeModuleIds.length === 0) return false;

    const servicesByModule = new Map<number, Set<number>>();
    for (const session of sessions) {
      const assignedServices = servicesByModule.get(session.moduloId) ?? new Set<number>();
      for (const serviceId of session.serviceIds) assignedServices.add(serviceId);
      servicesByModule.set(session.moduloId, assignedServices);
    }

    return activeModuleIds.every((moduleId) => {
      const assignedServices = servicesByModule.get(moduleId);
      if (!assignedServices) return false;
      return activeServiceIds.every((serviceId) => assignedServices.has(serviceId));
    });
  }

  /**
   * Resuelve el prefijo visible exacto del ticket según prioridad y prefijo del servicio.
   * Ej: General LAB -> LAB, Prioritario LAB -> PLAB, General sin prefijo -> G, Prioritario sin prefijo -> P.
   */
  static resolveTicketPrefix(
    priority: TurnoPriority,
    ticketPrefix?: string | null,
  ): string {
    const normalizedPrefix = ticketPrefix?.trim().toUpperCase() || null;
    return normalizedPrefix
      ? (priority === TurnoPriority.PRIORITARIO ? `P${normalizedPrefix}` : normalizedPrefix)
      : (priority === TurnoPriority.PRIORITARIO ? "P" : "G");
  }

  /**
   * Genera el código alfanumérico visible del ticket según la prioridad y correlativo.
   * Ej: General LAB #5 -> LAB-005, Prioritario LAB #5 -> PLAB-005,
   * Prioritario sin prefijo #5 -> P-005, General sin prefijo #12 -> G-012.
   */
  static generateTicketCode(
    priority: TurnoPriority,
    dailyNumber: number,
    ticketPrefix?: string | null,
  ): string {
    const prefix = this.resolveTicketPrefix(priority, ticketPrefix);
    const formattedNumber = String(dailyNumber).padStart(3, "0");
    return `${prefix}-${formattedNumber}`;
  }

  /**
   * Comparador determinista de prioridad según la Ley 1171 de Colombia:
   * 1. Turno PRIORITARIO precede a GENERAL sin importar hora de llegada.
   * 2. Misma prioridad desempata por orden de ingreso a la cola vigente.
   */
  static compareQueueOrder(
    a: QueueEntry,
    b: QueueEntry
  ): number {
    if (a.priority !== b.priority) {
      return a.priority === TurnoPriority.PRIORITARIO ? -1 : 1;
    }

    const timeDiff = TurnoQueueService.entryTime(a).getTime() - TurnoQueueService.entryTime(b).getTime();
    if (timeDiff !== 0) {
      return timeDiff;
    }

    return a.id - b.id;
  }

  /**
   * Calcula cuántos turnos en estado PENDIENTE están por delante del turno consultado.
   */
  static calculateAheadCount(
    myTurn: QueueEntry,
    pendingTurns: QueueEntry[]
  ): number {
    return pendingTurns.filter((turn) => {
      if (turn.id === myTurn.id) return false;
      return this.compareQueueOrder(turn, myTurn) < 0;
    }).length;
  }

  /**
   * Calcula el tiempo estimado de espera en minutos basado en los turnos precedentes
   * y la cantidad de asesores atendiendo activamente.
   */
  static calculateEstimatedWaitMinutes(
    aheadCount: number,
    averageServiceMinutes: number = 10,
    activeAdvisorsCount: number = 1
  ): number | null {
    if (activeAdvisorsCount <= 0) return null;
    if (aheadCount <= 0) return 0;
    return Math.ceil((aheadCount * averageServiceMinutes) / activeAdvisorsCount);
  }

  /**
   * Validador de la máquina de estados del ciclo de vida del turno.
   * Garantiza que solo ocurran transiciones legales.
   */
  static validateTransition(
    currentStatus: TurnoStatus,
    action: TurnoAction
  ): TurnoStatus {
    switch (action) {
      case "LLAMAR":
        if (currentStatus !== TurnoStatus.PENDIENTE) {
          throw new ConflictError(
            `No se puede llamar un turno que está en estado "${currentStatus}". Solo aplica para turnos en "PENDIENTE".`
          );
        }
        return TurnoStatus.LLAMADO;

      case "RELLAMAR":
        if (currentStatus !== TurnoStatus.LLAMADO) {
          throw new ConflictError(
            `Solo se puede rellamar un turno en estado "LLAMADO". El estado actual es "${currentStatus}".`
          );
        }
        return TurnoStatus.LLAMADO;

      case "INICIAR":
        if (currentStatus !== TurnoStatus.LLAMADO) {
          throw new ConflictError(
            `Para iniciar atención el turno debe estar en estado "LLAMADO". El estado actual es "${currentStatus}".`
          );
        }
        return TurnoStatus.EN_ATENCION;

      case "FINALIZAR":
        if (currentStatus !== TurnoStatus.EN_ATENCION) {
          throw new ConflictError(
            `Solo se puede finalizar un turno que se encuentra "EN_ATENCION". El estado actual es "${currentStatus}".`
          );
        }
        return TurnoStatus.FINALIZADO;

      case "NO_ASISTIO":
        if (currentStatus !== TurnoStatus.LLAMADO) {
          throw new ConflictError(
            `Solo se puede marcar no asistió sobre un turno que ha sido "LLAMADO". El estado actual es "${currentStatus}".`
          );
        }
        return TurnoStatus.NO_ASISTIO;

      case "TRANSFERIR":
        if (currentStatus !== TurnoStatus.EN_ATENCION) {
          throw new ConflictError(
            `Solo se puede transferir un turno que está "EN_ATENCION". El estado actual es "${currentStatus}".`
          );
        }
        return TurnoStatus.TRANSFERIDO;

      case "CANCELAR":
        if (currentStatus !== TurnoStatus.LLAMADO && currentStatus !== TurnoStatus.EN_ATENCION) {
          throw new ConflictError(
            `Solo se puede cancelar un turno llamado o en atención. El estado actual es "${currentStatus}".`
          );
        }
        return TurnoStatus.CANCELADO;

      default:
        throw new BadRequestError(`Acción de turno desconocida: "${action}"`);
    }
  }

  /**
   * Obtiene el siguiente número correlativo diario para la sede y el prefijo visible indicado.
   * Se reinicia automáticamente a las 00:00 de cada día.
   */
  static async getNextDailyNumber(
    headquarterId: number,
    targetDate: Date = new Date(),
    manager: EntityManager = Turno.getRepository().manager,
    ticketPrefix?: string | null,
  ): Promise<number> {
    const { start: dayStart, end: dayEnd } = TurnoDayService.getRange(targetDate);
    const normalizedPrefix = ticketPrefix?.trim().toUpperCase() || null;

    const query = manager.createQueryBuilder(Turno, "turno")
      .where("turno.headquarter_id = :headquarterId", { headquarterId })
      .andWhere("turno.created_at BETWEEN :dayStart AND :dayEnd", {
        dayStart,
        dayEnd,
      });

    if (normalizedPrefix) {
      query.andWhere("turno.ticket_code LIKE :prefixPattern", {
        prefixPattern: `${normalizedPrefix}-%`,
      });
    }

    const lastTurno = await query
      .orderBy("turno.daily_number", "DESC")
      .getOne();

    return (lastTurno?.dailyNumber || 0) + 1;
  }

  /**
   * Bloquea un pendiente elegible: el siguiente por prioridad y FIFO,
   * o el turno solicitado explícitamente.
   */
  static async getNextInQueue(
    manager: EntityManager,
    headquarterId: number,
    serviceIds: number[],
    floorId: number | null = null,
    turnoId?: number,
  ): Promise<Turno | null> {
    if (!serviceIds || serviceIds.length === 0) {
      return null;
    }

    const { start, end } = TurnoDayService.getRange();
    const query = manager.createQueryBuilder(Turno, "turno")
      .where("turno.headquarter_id = :headquarterId", { headquarterId })
      .andWhere("turno.service_id IN (:...serviceIds)", { serviceIds })
      .andWhere("turno.status = :status", { status: TurnoStatus.PENDIENTE })
      .andWhere("COALESCE(turno.queueEnteredAt, turno.createdAt) BETWEEN :start AND :end", { start, end })
      .andWhere(floorId == null ? "turno.floorId IS NULL" : "turno.floorId = :floorId", { floorId })
      .setLock("pessimistic_write");
    if (turnoId !== undefined) {
      return query.andWhere("turno.id = :turnoId", { turnoId }).getOne();
    }
    return query
      .orderBy("CASE WHEN turno.priority = 'PRIORITARIO' THEN 1 ELSE 2 END", "ASC")
      .addOrderBy("COALESCE(turno.queueEnteredAt, turno.createdAt)", "ASC")
      .addOrderBy("turno.id", "ASC")
      .getOne();
  }

  /**
   * Registra una transición de estado inmutable en el historial de trazabilidad.
   */
  static async recordTracking(
    turnoId: number,
    status: string,
    moduloId?: number | null,
    userId?: number | null,
    notes?: string | null,
    floorId?: number | null,
  ): Promise<TurnoTracking> {
    const tracking = new TurnoTracking();
    tracking.turnoId = turnoId;
    tracking.status = status;
    tracking.moduloId = moduloId || null;
    tracking.userId = userId || null;
    tracking.notes = notes || null;
    tracking.floorId = floorId ?? null;

    await validateEntity(tracking);
    return await tracking.save();
  }
}
