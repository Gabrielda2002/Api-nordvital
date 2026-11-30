import { formatInTimeZone } from "date-fns-tz";
import { EntityManager, In } from "typeorm";
import { BadRequestError } from "@core/utils/custom-errors";
import { SesionAtencion } from "../entities/SesionAtencion";
import { Turno, TurnoStatus } from "../entities/Turno";
import { TurnoFloor } from "../entities/TurnoFloor";
import { TurnoFloorService } from "../entities/TurnoFloorService";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { TurnoDayService } from "./turno-day.service";

export class TurnoFloorRoutingService {
  
  static isOpen(
    { opensAt, closesAt }: Pick<TurnoFloorService, "opensAt" | "closesAt">,
    localTime: string,
  ): boolean {
    if (opensAt == null && closesAt == null) return true;
    return (
      opensAt != null &&
      closesAt != null &&
      localTime >= opensAt &&
      localTime < closesAt
    );
  }

  static async getOpenServiceIds(
    headquarterId: number,
    now = new Date(),
  ): Promise<Set<number>> {
    const localTime = formatInTimeZone(
      now,
      TurnoDayService.timeZone,
      "HH:mm:ss",
    );
    const offers = await TurnoFloorService.find({ where: { headquarterId } });
    return new Set(
      offers
        .filter((offer) => this.isOpen(offer, localTime))
        .map(({ serviceId }) => serviceId),
    );
  }

  static describeFloor(floor?: TurnoFloor | null) {
    return floor ? { id: floor.id, code: floor.code, name: floor.name } : null;
  }

  static async queueFloorId(
    headquarterId: number,
    floorId?: number | null,
    manager?: EntityManager,
  ): Promise<number | null> {
    if (floorId == null) return null;
    const options = {
      where: { headquarterId },
      select: { isFloorRoutingEnabled: true },
    };
    const config = manager
      ? await manager.findOne(TurnoSedeConfig, options)
      : await TurnoSedeConfig.findOne(options);
    return config?.isFloorRoutingEnabled ? floorId : null;
  }

  // Ambos flujos toman el bloqueo de la sede antes de leer carga y guardar el cursor.
  static async assignFloor(
    manager: EntityManager,
    assignment: TurnoSedeServicio,
    now: Date,
    preferredFloorId?: number | null,
  ): Promise<TurnoFloor> {
    const { headquarterId, serviceId } = assignment;
    const localTime = formatInTimeZone(
      now,
      TurnoDayService.timeZone,
      "HH:mm:ss",
    );
    const offers = await manager.find(TurnoFloorService, {
      where: { headquarterId, serviceId },
      relations: { floor: true },
      order: { floorId: "ASC" },
    });
    const open = offers.filter((offer) => this.isOpen(offer, localTime));
    if (!open.length) {
      throw new BadRequestError(
        "El servicio no admite ingresos en ningún piso en este horario",
      );
    }

    const preferred = open.find(({ floorId }) => floorId === preferredFloorId);
    if (preferred) return preferred.floor;
    if (open.length === 1) return open[0].floor;

    const floorIds = open.map(({ floorId }) => floorId);
    const { start, end } = TurnoDayService.getRange(now);
    const [sessions, counts] = await Promise.all([
      manager.find(SesionAtencion, {
        where: {
          headquarterId,
          isActive: true,
          modulo: { isActive: true, floorId: In(floorIds) },
          serviciosAsignados: { serviceId },
        },
        relations: { modulo: true },
      }),
      manager
        .createQueryBuilder(Turno, "turno")
        .select("turno.floorId", "floorId")
        .addSelect("COUNT(*)", "pending")
        .where(
          "turno.headquarterId = :headquarterId AND turno.serviceId = :serviceId",
          { headquarterId, serviceId },
        )
        .andWhere(
          "turno.status = :status AND turno.floorId IN (:...floorIds)",
          { status: TurnoStatus.PENDIENTE, floorIds },
        )
        .andWhere(
          "COALESCE(turno.queueEnteredAt, turno.createdAt) BETWEEN :start AND :end",
          { start, end },
        )
        .groupBy("turno.floorId")
        .getRawMany<{ floorId: number; pending: string }>(),
    ]);

    const modulesByFloor = new Map<number, Set<number>>();
    for (const session of sessions) {
      const floorId = session.modulo?.floorId;
      if (floorId == null) continue;
      const modules = modulesByFloor.get(floorId) ?? new Set<number>();
      modules.add(session.moduloId);
      modulesByFloor.set(floorId, modules);
    }
    const pendingByFloor = new Map(
      counts.map(({ floorId, pending }) => [Number(floorId), Number(pending)]),
    );
    const hasCapacity = modulesByFloor.size > 0;
    const candidates = open
      .filter(({ floorId }) => !hasCapacity || modulesByFloor.has(floorId))
      .map(({ floor, floorId }) => ({
        floor,
        load:
          (pendingByFloor.get(floorId) ?? 0) /
          (modulesByFloor.get(floorId)?.size ?? 1),
      }));
    const minLoad = Math.min(...candidates.map(({ load }) => load));
    const tied = candidates.filter(({ load }) => load === minLoad);
    const lastFloorId = assignment.floorRoutingCursor ?? 0;
    const chosen = (tied.find(({ floor }) => floor.id > lastFloorId) ?? tied[0])
      .floor;
    await manager.update(
      TurnoSedeServicio,
      { headquarterId, serviceId },
      { floorRoutingCursor: chosen.id },
    );
    return chosen;
  }
}
