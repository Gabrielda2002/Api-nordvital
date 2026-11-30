import { In, IsNull } from "typeorm";
import { Turno, TurnoStatus } from "../entities/Turno";
import { TurnoTracking } from "../entities/TurnoTracking";
import { TurnoDayService } from "./turno-day.service";
import { TurnoQueueService } from "./turno-queue.service";

type Classification = { code: string; name: string } | null;

export class TurnoAttentionPanelService {
  
  static async getQueue(
    headquarterId: number,
    floorId: number | null,
    serviceIds: number[],
    now: Date,
  ) {
    const turns = serviceIds.length
      ? await Turno.find({
          where: TurnoQueueService.pendingWhere(
            {
              headquarterId,
              floorId: floorId ?? IsNull(),
              serviceId: In(serviceIds),
            },
            now,
          ),
          relations: { patient: true, service: true, classification: true },
          select: {
            id: true,
            ticketCode: true,
            priority: true,
            serviceId: true,
            createdAt: true,
            queueEnteredAt: true,
            patient: { id: true, name: true },
            service: { id: true, name: true },
            classification: { id: true, code: true, name: true },
          },
        })
      : [];

    const counts = new Map<
      string | null,
      { classification: Classification; pendingCount: number }
    >();
    const pendingQueue = turns
      .sort(TurnoQueueService.compareQueueOrder)
      .map((turn) => {
        const classification = turn.classification
          ? { code: turn.classification.code, name: turn.classification.name }
          : null;
        const key = classification?.code ?? null;
        const group = counts.get(key) ?? { classification, pendingCount: 0 };
        group.pendingCount += 1;
        counts.set(key, group);

        return {
          turnoId: turn.id,
          ticketCode: turn.ticketCode,
          patientName: turn.patient?.name,
          serviceId: turn.serviceId,
          serviceName: turn.service?.name,
          classification,
          priority: turn.priority,
          waitingMinutes: Math.max(
            0,
            Math.floor(
              (now.getTime() - TurnoQueueService.entryTime(turn).getTime()) /
                60000,
            ),
          ),
        };
      });
    return {
      pendingQueue,
      pendingQueueCount: pendingQueue.length,
      pendingQueueByClassification: [...counts.values()],
    };
  }

  static async getCallHistory(
    headquarterId: number,
    moduloId: number,
    now: Date,
  ) {
    const { start, end } = TurnoDayService.getRange(now);
    const history = await TurnoTracking.createQueryBuilder("tracking")
      .innerJoin("tracking.turno", "turno")
      .select("tracking.turnoId", "turnoId")
      .addSelect("turno.ticketCode", "ticketCode")
      .addSelect("COUNT(*)", "callCount")
      .addSelect("MAX(tracking.createdAt)", "lastCalledAt")
      .where("turno.headquarterId = :headquarterId", { headquarterId })
      .andWhere("tracking.moduloId = :moduloId", { moduloId })
      .andWhere("tracking.status = :status", { status: TurnoStatus.LLAMADO })
      .andWhere("tracking.createdAt BETWEEN :start AND :end", { start, end })
      .groupBy("tracking.turnoId")
      .addGroupBy("turno.ticketCode")
      .orderBy("MAX(tracking.createdAt)", "DESC")
      .addOrderBy("MAX(tracking.id)", "DESC")
      .getRawMany<{
        turnoId: number;
        ticketCode: string;
        callCount: string;
        lastCalledAt: Date;
      }>();
    return history.map(({ turnoId, ticketCode, callCount, lastCalledAt }) => ({
      turnoId,
      ticketCode,
      callCount: Number(callCount),
      lastCalledAt,
    }));
  }

  static describePatient(turno: Turno) {
    return {
      name: turno.patient?.name,
      ...(turno.status === TurnoStatus.EN_ATENCION
        ? {
            documentNumber: turno.patient?.documentNumber ?? null,
            phoneNumber: turno.patient?.phoneNumber ?? null,
          }
        : {}),
    };
  }
}
