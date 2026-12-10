import { Between, EntityManager, In, Not } from "typeorm";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@core/utils/custom-errors";
import { validateEntity } from "@core/utils/validation-helper";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { SesionAtencionServicio } from "../entities/SesionAtencionServicio";
import { Turno, TurnoStatus } from "../entities/Turno";
import { TurnoDayService } from "./turno-day.service";
import { CONFIRMATION_SERVICE_CODE } from "../constants/turno-confirmation";

interface ServiceCatalogInput {
  name: unknown;
  code?: unknown;
  ticketPrefix?: unknown;
}

function validateName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";

  if (name.length < 3 || name.length > 150) {
    throw new BadRequestError(
      "El nombre del servicio debe tener entre 3 y 150 caracteres",
    );
  }

  return name;
}

function normalizeCode(value: unknown): string | null {
  if (value == null || value === "") return null;
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(code)) {
    throw new BadRequestError(
      "El código del servicio debe usar letras mayúsculas, números o guion bajo",
    );
  }
  return code;
}

function normalizeTicketPrefix(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value === "string") return value.trim().toUpperCase();
  return value as string;
}

async function assertCanDeactivate(
  manager: EntityManager,
  serviceId: number,
): Promise<void> {

  const activeSession = await manager.exists(SesionAtencionServicio, {
    where: { serviceId, sesion: { isActive: true } },
  });

  if (activeSession) {
    throw new ConflictError(
      "No se puede desactivar un servicio utilizado por una sesión activa",
    );
  }
  const { start, end } = TurnoDayService.getRange();

  const unresolvedTurn = await manager.exists(Turno, {
    where: {
      serviceId,
      status: In([
        TurnoStatus.PENDIENTE,
        TurnoStatus.LLAMADO,
        TurnoStatus.EN_ATENCION,
      ]),
      createdAt: Between(start, end),
    },
  });

  if (unresolvedTurn) {
    throw new ConflictError(
      "No se puede desactivar un servicio que tiene turnos sin resolver del día",
    );
  }
}

export class TurnoServiceCatalogService {
  static list() {
    return ServicioAtencion.find({ order: { name: "ASC", id: "ASC" } });
  }

  static async create(input: ServiceCatalogInput) {
    const name = validateName(input.name);
    const code = normalizeCode(input.code);
    const ticketPrefix = normalizeTicketPrefix(input.ticketPrefix);
    if (code && await ServicioAtencion.findOne({ where: { code } })) {
      throw new ConflictError("El código del servicio ya está en uso");
    }
    const service = ServicioAtencion.create({
      name,
      code,
      ticketPrefix,
      status: true,
    });
    const entityToValidate =
      service instanceof ServicioAtencion
        ? service
        : Object.assign(new ServicioAtencion(), service);
    await validateEntity(entityToValidate);
    return ServicioAtencion.save(service);
  }

  static update(
    id: number,
    input: ServiceCatalogInput & { status: unknown },
  ) {
    const name = validateName(input.name);
    const status = input.status;
    const isActive = status === true || status === 1 || status === "1";

    if (!isActive && status !== false && status !== 0 && status !== "0") {
      throw new BadRequestError("El estado del servicio no es válido");
    }

    return ServicioAtencion.getRepository().manager.transaction(
      "READ COMMITTED",
      async (manager) => {

        const service = await manager.findOne(ServicioAtencion, {
          where: { id },
          lock: { mode: "pessimistic_write" },
        });

        if (!service)
          throw new NotFoundError("El servicio de atención no existe");

        const code =
          input.code === undefined ? service.code ?? null : normalizeCode(input.code);
        const ticketPrefix =
          input.ticketPrefix === undefined
            ? service.ticketPrefix ?? null
            : normalizeTicketPrefix(input.ticketPrefix);
        if (
          service.code === CONFIRMATION_SERVICE_CODE &&
          code !== CONFIRMATION_SERVICE_CODE
        ) {
          throw new ConflictError(
            "No se puede cambiar el código del servicio de confirmación de citas",
          );
        }
        if (
          code &&
          code !== service.code &&
          await manager.exists(ServicioAtencion, {
            where: { code, id: Not(id) },
          })
        ) {
          throw new ConflictError("El código del servicio ya está en uso");
        }
        if (service.status && !isActive) await assertCanDeactivate(manager, id);

        service.name = name;
        service.code = code;
        service.ticketPrefix = ticketPrefix;
        service.status = isActive;
        await validateEntity(service);
        return manager.save(service);
      },
    );
  }
}
