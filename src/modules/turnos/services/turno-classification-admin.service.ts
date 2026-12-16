import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@core/utils/custom-errors";
import { validateEntity } from "@core/utils/validation-helper";
import { Turno } from "../entities/Turno";
import { TurnoClassification } from "../entities/TurnoClassification";
import { TurnoSiteClassification } from "../entities/TurnoSiteClassification";

function normalizeCode(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeActive(value: unknown): unknown {
  if (value === 1 || value === "1") return true;
  if (value === 0 || value === "0") return false;
  return value;
}

function normalizeId(value: unknown): number {
  const id = Number(value);

  if (!Number.isInteger(id) || id <= 0) {
    throw new BadRequestError("El ID de la clasificación no es válido");
  }

  return id;
}

export class TurnoClassificationAdminService {
  static list() {
    return TurnoClassification.find({ order: { id: "ASC" } });
  }

  static async create(input: {
    code?: unknown;
    name?: unknown;
    isActive?: unknown;
  }) {
    const code = normalizeCode(input.code);
    const classification = Object.assign(new TurnoClassification(), {
      code,
      name: normalizeName(input.name),
      isActive: normalizeActive(
        input.isActive === undefined ? true : input.isActive,
      ),
    });
    await validateEntity(classification);

    const existing = await TurnoClassification.findOne({ where: { code } });
    if (existing) {
      throw new ConflictError(
        `La clasificación con código "${code}" ya existe`,
      );
    }

    try {
      return await TurnoClassification.save(classification);
    } catch (error) {
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") {
        throw new ConflictError(
          `La clasificación con código "${code}" ya existe`,
        );
      }
      throw error;
    }
  }

  static async update(
    idValue: unknown,
    input: { code?: unknown; name?: unknown; isActive?: unknown },
  ) {
    const id = normalizeId(idValue);

    return TurnoClassification.getRepository().manager.transaction(
      "READ COMMITTED",
      async (manager) => {
        const classification = await manager.findOne(TurnoClassification, {
          where: { id },
          lock: { mode: "pessimistic_write" },
        });

        if (!classification) {
          throw new NotFoundError("La clasificación no existe");
        }

        if (input.code !== undefined) {
          const requestedCode = normalizeCode(input.code);

          if (requestedCode !== classification.code) {
            throw new BadRequestError(
              "El código de la clasificación no se puede modificar",
            );
          }
        }

        if (input.name !== undefined) {
          classification.name = normalizeName(input.name);
        }
        if (input.isActive !== undefined) {
          Object.assign(classification, {
            isActive: normalizeActive(input.isActive),
          });
        }

        await validateEntity(classification);
        return manager.save(classification);
      },
    );
  }

  static async remove(idValue: unknown) {
    const id = normalizeId(idValue);

    return TurnoClassification.getRepository().manager.transaction(
      "READ COMMITTED",
      async (manager) => {
        const classification = await manager.findOne(TurnoClassification, {
          where: { id },
          lock: { mode: "pessimistic_write" },
        });

        if (!classification) {
          throw new NotFoundError("La clasificación no existe");
        }

        const usedByTurn = await manager.findOne(Turno, {
          where: { classificationId: id },
          select: ["id"],
        });

        if (usedByTurn) {
          throw new ConflictError(
            "No se puede eliminar una clasificación usada por turnos",
          );
        }

        const assignedToSite = await manager.findOne(TurnoSiteClassification, {
          where: { classificationId: id },
          select: ["headquarterId"],
        });

        if (assignedToSite) {
          throw new ConflictError(
            "No se puede eliminar una clasificación asignada a una o más sedes",
          );
        }

        await manager.remove(classification);
      },
    );
  }
}
