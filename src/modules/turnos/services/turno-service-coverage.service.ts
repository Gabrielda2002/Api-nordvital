import { ModuloAtencion } from "../entities/ModuloAtencion";
import { SesionAtencion } from "../entities/SesionAtencion";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { TurnoFloorService } from "../entities/TurnoFloorService";
import { TurnoQueueService } from "./turno-queue.service";

export class TurnoServiceCoverageService {
  static async getActiveAssignedServiceIds(headquarterId: number, floorId?: number | null): Promise<number[]> {
    if (floorId != null) {
      const offers = await TurnoFloorService.find({
        where: { headquarterId, floorId, siteService: { service: { status: true } } },
        select: ["serviceId"],
      });
      return offers.map(({ serviceId }) => serviceId);
    }
    const assignments = await TurnoSedeServicio.find({
      where: { headquarterId },
      relations: ["service"],
    });
    return assignments
      .filter(({ service }) => service?.status)
      .map(({ serviceId }) => serviceId);
  }

  static async hasCompleteCoverage(headquarterId: number, floorId?: number | null): Promise<boolean> {
    const floorScope = floorId == null ? {} : { floorId };
    const [activeServiceIds, activeModules, activeSessions] = await Promise.all([
      this.getActiveAssignedServiceIds(headquarterId, floorId),
      ModuloAtencion.find({
        where: { headquarterId, isActive: true, ...floorScope },
        select: ["id"],
      }),
      SesionAtencion.find({
        where: {
          headquarterId,
          isActive: true,
          modulo: { isActive: true, ...floorScope },
        },
        relations: ["modulo", "serviciosAsignados"],
      }),
    ]);

    return TurnoQueueService.hasCompleteServiceCoverage(
      activeServiceIds,
      activeModules.map(({ id }) => id),
      activeSessions.map((session) => ({
        moduloId: session.moduloId,
        serviceIds: session.serviciosAsignados.map(({ serviceId }) => serviceId),
      }))
    );
  }

  static async getQueueServiceIds(
    headquarterId: number,
    serviceId: number,
    floorId?: number | null,
  ): Promise<number[]> {
    if (!(await this.hasCompleteCoverage(headquarterId, floorId))) {
      return [serviceId];
    }
    return this.getActiveAssignedServiceIds(headquarterId, floorId);
  }
}
