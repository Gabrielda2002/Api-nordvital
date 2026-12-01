import { Between, EntityManager, In, IsNull } from "typeorm";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@core/utils/custom-errors";
import { validateEntity } from "@core/utils/validation-helper";
import { Sedes } from "../../catalog/entities/sedes";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { ModuloAtencion } from "../entities/ModuloAtencion";
import { SesionAtencion } from "../entities/SesionAtencion";
import { Turno, TurnoStatus } from "../entities/Turno";
import { TurnoFloor } from "../entities/TurnoFloor";
import { TurnoFloorService } from "../entities/TurnoFloorService";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { TurnoDayService } from "./turno-day.service";

const UNRESOLVED_STATUSES = [
  TurnoStatus.PENDIENTE,
  TurnoStatus.LLAMADO,
  TurnoStatus.EN_ATENCION,
];

interface FloorInput {
  headquarterId?: unknown;
  code?: unknown;
  name?: unknown;
}

interface FloorServiceInput {
  serviceId?: unknown;
  opensAt?: unknown;
  closesAt?: unknown;
}

interface ModuleFloorOptions {
  moduloId?: number;
  currentFloorId?: number | null;
}

function normalizeId(value: unknown, label: string): number {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw new BadRequestError(`${label} no es válido`);
  }

  return id;
}

function normalizeFloorCode(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function normalizeFloorName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeTime(value: unknown): unknown {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return value;
  const time = value.trim();
  return /^\d{2}:\d{2}$/.test(time) ? `${time}:00` : time;
}

function formatTime(value: string | null): string | null {
  return value ? value.slice(0, 5) : null;
}

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: string }).code === "ER_DUP_ENTRY";
}

export class TurnoFloorAdminService {
  static async listFloors(headquarterIdValue: unknown) {
    const headquarterId = normalizeId(
      headquarterIdValue,
      "El ID de sede",
    );

    const headquarter = await Sedes.findOne({
      where: { id: headquarterId },
      select: ["id"],
    });
    if (!headquarter) throw new NotFoundError("Sede no encontrada");

    return TurnoFloor.find({
      where: { headquarterId },
      order: { code: "ASC" },
    });
  }

  static async createFloor(input: FloorInput) {
    const floor = Object.assign(new TurnoFloor(), {
      headquarterId: Number(input.headquarterId),
      code: normalizeFloorCode(input.code),
      name: normalizeFloorName(input.name),
    });
    await validateEntity(floor);
    const { headquarterId, code } = floor;

    try {
      return await TurnoFloor.getRepository().manager.transaction(
        "READ COMMITTED",
        async (manager) => {
          const headquarter = await manager.findOne(Sedes, {
            where: { id: headquarterId },
            lock: { mode: "pessimistic_write" },
          });
          if (!headquarter) throw new NotFoundError("Sede no encontrada");

          const existing = await manager.findOne(TurnoFloor, {
            where: { headquarterId, code },
          });
          if (existing) {
            throw new ConflictError(
              `Ya existe un piso con el código "${code}" en la sede`,
            );
          }

          return manager.save(floor);
        },
      );
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new ConflictError(
          `Ya existe un piso con el código "${code}" en la sede`,
        );
      }
      throw error;
    }
  }

  static async updateFloor(idValue: unknown, input: FloorInput) {
    const id = normalizeId(idValue, "El ID del piso");

    if (
      input.headquarterId === undefined &&
      input.code === undefined &&
      input.name === undefined
    ) {
      throw new BadRequestError("No hay cambios para aplicar al piso");
    }

    try {
      return await TurnoFloor.getRepository().manager.transaction(
        "READ COMMITTED",
        async (manager) => {
          const floor = await manager.findOne(TurnoFloor, {
            where: { id },
            lock: { mode: "pessimistic_write" },
          });
          if (!floor) throw new NotFoundError("Piso no encontrado");

          if (input.headquarterId !== undefined) {
            const requestedHeadquarterId = normalizeId(
              input.headquarterId,
              "El ID de sede",
            );
            if (requestedHeadquarterId !== floor.headquarterId) {
              throw new BadRequestError(
                "La sede de un piso no se puede modificar",
              );
            }
          }

          if (input.code !== undefined) floor.code = normalizeFloorCode(input.code);
          if (input.name !== undefined) floor.name = normalizeFloorName(input.name);
          await validateEntity(floor);

          if (input.code !== undefined) {
            const { code } = floor;
            const duplicate = await manager.findOne(TurnoFloor, {
              where: { headquarterId: floor.headquarterId, code },
            });
            if (duplicate && duplicate.id !== floor.id) {
              throw new ConflictError(
                `Ya existe un piso con el código "${code}" en la sede`,
              );
            }
          }

          return manager.save(floor);
        },
      );
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new ConflictError(
          "Ya existe un piso con ese código en la sede",
        );
      }
      throw error;
    }
  }

  static async deleteFloor(idValue: unknown) {
    const id = normalizeId(idValue, "El ID del piso");

    return TurnoFloor.getRepository().manager.transaction(
      "READ COMMITTED",
      async (manager) => {
        const floor = await manager.findOne(TurnoFloor, {
          where: { id },
          lock: { mode: "pessimistic_write" },
        });
        if (!floor) throw new NotFoundError("Piso no encontrado");

        const [offers, modules, turns] = await Promise.all([
          manager.count(TurnoFloorService, { where: { floorId: id } }),
          manager.count(ModuloAtencion, { where: { floorId: id } }),
          manager.count(Turno, { where: { floorId: id } }),
        ]);

        if (offers > 0 || modules > 0 || turns > 0) {
          throw new ConflictError(
            "No se puede eliminar un piso con ofertas, módulos o turnos asociados",
          );
        }

        const headquarterId = floor.headquarterId;
        await manager.remove(floor);
        return { id, headquarterId };
      },
    );
  }

  static async getFloorServices(floorIdValue: unknown) {
    const floorId = normalizeId(floorIdValue, "El ID del piso");
    const floor = await TurnoFloor.findOne({ where: { id: floorId } });
    if (!floor) throw new NotFoundError("Piso no encontrado");

    const offers = await TurnoFloorService.find({
      where: { floorId },
      order: { serviceId: "ASC" },
    });
    const serviceIds = offers.map(({ serviceId }) => serviceId);
    const services = serviceIds.length
      ? await ServicioAtencion.find({
          where: { id: In(serviceIds) },
          select: ["id", "name"],
        })
      : [];
    const serviceNames = new Map(
      services.map(({ id, name }) => [id, name] as const),
    );

    return {
      floorId,
      headquarterId: floor.headquarterId,
      services: offers.map((offer) => ({
        serviceId: offer.serviceId,
        serviceName: serviceNames.get(offer.serviceId) ?? "",
        opensAt: formatTime(offer.opensAt),
        closesAt: formatTime(offer.closesAt),
      })),
    };
  }

  static async replaceFloorServices(
    floorIdValue: unknown,
    value: unknown,
  ) {
    const floorId = normalizeId(floorIdValue, "El ID del piso");

    if (!Array.isArray(value)) {
      throw new BadRequestError(
        "La lista de servicios del piso debe ser un arreglo",
      );
    }

    const services = await Promise.all(value.map(async (item) => {
      if (!item || typeof item !== "object") {
        throw new BadRequestError(
          "Uno de los servicios del piso no es válido",
        );
      }

      const input = item as FloorServiceInput;
      const offer = Object.assign(new TurnoFloorService(), {
        floorId,
        serviceId: Number(input.serviceId),
        opensAt: normalizeTime(input.opensAt),
        closesAt: normalizeTime(input.closesAt),
      });
      await validateEntity(offer, { skipUndefinedProperties: true });
      return offer;
    }));

    const serviceIds = services.map(({ serviceId }) => serviceId);
    if (new Set(serviceIds).size !== serviceIds.length) {
      throw new BadRequestError(
        "La lista contiene servicios duplicados",
      );
    }

    return TurnoFloor.getRepository().manager.transaction(
      "READ COMMITTED",
      async (manager) => {
        const floor = await manager.findOne(TurnoFloor, {
          where: { id: floorId },
          lock: { mode: "pessimistic_write" },
        });
        if (!floor) throw new NotFoundError("Piso no encontrado");

        const headquarterId = floor.headquarterId;
        let activeServices: ServicioAtencion[] = [];

        if (serviceIds.length > 0) {
          const [siteServices, active] = await Promise.all([
            manager.find(TurnoSedeServicio, {
              where: { headquarterId, serviceId: In(serviceIds) },
              select: ["serviceId"],
            }),
            manager.find(ServicioAtencion, {
              where: { id: In(serviceIds), status: true },
              select: ["id", "name"],
            }),
          ]);

          if (siteServices.length !== serviceIds.length) {
            throw new BadRequestError(
              "Uno o varios servicios no están asignados a la sede",
            );
          }
          if (active.length !== serviceIds.length) {
            throw new BadRequestError(
              "Uno o varios servicios no existen o están inactivos",
            );
          }

          activeServices = active;
        }

        const currentOffers = await manager.find(TurnoFloorService, {
          where: { floorId },
        });
        const requestedIds = new Set(serviceIds);
        const removedIds = currentOffers
          .map(({ serviceId }) => serviceId)
          .filter((serviceId) => !requestedIds.has(serviceId));

        if (removedIds.length > 0) {
          const { start, end } = TurnoDayService.getRange();
          const unresolvedTurn = await manager.findOne(Turno, {
            where: {
              headquarterId,
              floorId,
              serviceId: In(removedIds),
              status: In(UNRESOLVED_STATUSES),
              createdAt: Between(start, end),
            },
            select: ["id"],
          });
          if (unresolvedTurn) {
            throw new ConflictError(
              "No se puede retirar un servicio con turnos sin resolver del día en el piso",
            );
          }

          const activeSessions = await manager.find(SesionAtencion, {
            where: {
              headquarterId,
              isActive: true,
              modulo: { floorId },
            },
            relations: ["serviciosAsignados"],
          });
          const usedBySession = activeSessions.some((session) =>
            session.serviciosAsignados.some(({ serviceId }) =>
              removedIds.includes(serviceId),
            ),
          );
          if (usedBySession) {
            throw new ConflictError(
              "No se puede retirar un servicio utilizado por una sesión activa en el piso",
            );
          }
        }

        await manager.delete(TurnoFloorService, { floorId });
        if (services.length > 0) {
          await manager.insert(
            TurnoFloorService,
            services.map(({ serviceId, opensAt, closesAt }) => ({
              floorId,
              headquarterId,
              serviceId,
              opensAt,
              closesAt,
            })),
          );
        }

        const serviceNames = new Map(
          activeServices.map(({ id, name }) => [id, name] as const),
        );

        return {
          floorId,
          headquarterId,
          services: services.map((service) => ({
            serviceId: service.serviceId,
            serviceName: serviceNames.get(service.serviceId) ?? "",
            opensAt: formatTime(service.opensAt),
            closesAt: formatTime(service.closesAt),
          })),
        };
      },
    );
  }

  static async assertCanChangeRoutingMode(
    headquarterIdValue: unknown,
    nextValue: boolean,
  ) {
    const headquarterId = normalizeId(
      headquarterIdValue,
      "El ID de sede",
    );

    return TurnoFloor.getRepository().manager.transaction(
      "READ COMMITTED",
      async (manager) => {
        const headquarter = await manager.findOne(Sedes, {
          where: { id: headquarterId },
          lock: { mode: "pessimistic_write" },
        });
        if (!headquarter) throw new NotFoundError("Sede no encontrada");

        const config = await manager.findOne(TurnoSedeConfig, {
          where: { headquarterId },
        });
        const currentValue = config?.isFloorRoutingEnabled ?? false;

        if (currentValue === nextValue) return;

        const { start, end } = TurnoDayService.getRange();
        const unresolvedTurn = await manager.findOne(Turno, {
          where: {
            headquarterId,
            status: In(UNRESOLVED_STATUSES),
            createdAt: Between(start, end),
          },
          select: ["id"],
        });
        if (unresolvedTurn) {
          throw new ConflictError(
            "No se puede cambiar el enrutamiento por piso con turnos sin resolver del día en la sede",
          );
        }

        if (!nextValue) return;

        const modulesWithoutFloor = await manager.find(ModuloAtencion, {
          where: {
            headquarterId,
            isActive: true,
            floorId: IsNull(),
          },
          select: ["id", "code"],
        });
        if (modulesWithoutFloor.length > 0) {
          const codes = modulesWithoutFloor.map(({ code }) => code).join(", ");
          throw new ConflictError(
            `Todos los módulos activos deben tener piso antes de habilitar el enrutamiento: ${codes}`,
          );
        }

        const offer = await manager.findOne(TurnoFloorService, {
          where: { headquarterId },
          select: ["floorId"],
        });
        if (!offer) {
          throw new ConflictError(
            "Debe existir al menos un piso con una oferta de servicio para habilitar el enrutamiento",
          );
        }
      },
    );
  }

  static async assertModuleFloor(
    headquarterIdValue: unknown,
    floorIdValue: unknown,
    options: ModuleFloorOptions = {},
  ): Promise<TurnoFloor | null> {
    const headquarterId = normalizeId(
      headquarterIdValue,
      "El ID de sede",
    );

    const currentFloorId = options.currentFloorId ?? null;
    const hasFloor = floorIdValue !== undefined && floorIdValue !== null;
    const floorId = hasFloor ? normalizeId(floorIdValue, "El ID del piso") : null;

    if (currentFloorId !== floorId && options.moduloId) {
      const activeSession = await SesionAtencion.findOne({
        where: { moduloId: options.moduloId, isActive: true },
      });
      if (activeSession) {
        throw new ConflictError(
          "No se puede cambiar el piso de un módulo con sesión activa",
        );
      }
    }

    if (floorId === null) return null;

    const floor = await TurnoFloor.findOne({ where: { id: floorId } });
    if (!floor || floor.headquarterId !== headquarterId) {
      throw new NotFoundError("Piso no encontrado en la sede");
    }

    if (currentFloorId === floorId) return floor;

    const config = await TurnoSedeConfig.findOne({
      where: { headquarterId },
    });
    if (config?.isFloorRoutingEnabled) {
      const offer = await TurnoFloorService.findOne({
        where: { floorId },
      });
      if (!offer) {
        throw new ConflictError(
          "El piso no tiene ofertas configuradas para el enrutamiento por piso",
        );
      }
    }

    return floor;
  }
}
