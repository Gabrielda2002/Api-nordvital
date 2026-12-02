import { TurnoStatus } from "../entities/Turno";
import { TurnoTracking } from "../entities/TurnoTracking";
import { TurnoAnnouncementAudioService, type AudioRequest } from "./turno-announcement-audio.service";

export class TurnoTvService {
  static getPatientDisplayName(name?: string | null): string {
    const [first, second, third] = (name ?? "").trim().split(/\s+/);
    return [first, third ?? second].filter(Boolean).join(" ");
  }

  /**
   * Historial de llamados de una sede. Con `floorId` se filtra por el piso donde
   * ocurrió cada llamado, no por el piso actual del turno.
   */
  static async getRecentCalls(
    headquarterId: number,
    { start, end }: { start: Date; end: Date },
    floorId?: number | null,
    request?: AudioRequest,
  ) {
    const query = TurnoTracking.createQueryBuilder("tracking")
      .innerJoin("tracking.turno", "turno")
      .leftJoin("tracking.modulo", "modulo")
      .leftJoin("turno.patient", "patient")
      .select([
        "tracking.id",
        "tracking.createdAt",
        "turno.id",
        "turno.ticketCode",
        "modulo.id",
        "modulo.code",
        "modulo.name",
        "modulo.announcementAudioKey",
        "patient.id",
        "patient.name",
      ])
      .where("turno.headquarterId = :headquarterId", { headquarterId })
      .andWhere("tracking.status = :calledStatus", { calledStatus: TurnoStatus.LLAMADO })
      .andWhere("tracking.createdAt BETWEEN :start AND :end", { start, end });
    if (floorId != null) {
      query.andWhere("tracking.floorId = :floorId", { floorId });
    }
    const calls = await query
      .andWhere((subquery) => {
        const latestCallQuery = subquery.subQuery()
          .select("recent.id")
          .from(TurnoTracking, "recent")
          .where("recent.turnoId = tracking.turnoId")
          .andWhere("recent.status = :calledStatus")
          .andWhere("recent.createdAt BETWEEN :start AND :end");
        if (floorId != null) {
          latestCallQuery.andWhere("recent.floorId = :floorId");
        }
        const latestCall = latestCallQuery
          .orderBy("recent.createdAt", "DESC")
          .addOrderBy("recent.id", "DESC")
          .limit(1)
          .getQuery();

        return `tracking.id = ${latestCall}`;
      })
      .orderBy("tracking.createdAt", "DESC")
      .addOrderBy("tracking.id", "DESC")
      // Los joins son muchos-a-uno: no multiplican las filas del historial.
      .limit(5)
      .getMany();

    return calls.map(({ turno, modulo, createdAt }) => ({
      ticketCode: turno.ticketCode,
      patientDisplayName: this.getPatientDisplayName(turno.patient?.name),
      moduloCode: modulo?.code ?? "",
      moduloName: modulo?.name ?? "",
      announcementAudioUrl: TurnoAnnouncementAudioService.getPublicUrl(
        modulo?.announcementAudioKey ?? null,
        request,
      ),
      calledAt: createdAt,
    }));
  }
}
