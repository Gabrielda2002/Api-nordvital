import { formatInTimeZone } from "date-fns-tz";
import { In } from "typeorm";
import { BadRequestError, NotFoundError } from "@core/utils/custom-errors";
import { validateEntity } from "@core/utils/validation-helper";
import { Sedes } from "../../catalog/entities/sedes";
import { TurnoClassification } from "../entities/TurnoClassification";
import { TurnoSiteClassification } from "../entities/TurnoSiteClassification";
import { TurnoDayService } from "./turno-day.service";

interface SiteClassificationInput {
  classificationId?: unknown;
  opensAt?: unknown;
  closesAt?: unknown;
}

function normalizeTime(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return value;
  const time = value.trim();
  if (!time) return null;
  return /^\d{2}:\d{2}$/.test(time) ? `${time}:00` : time;
}

function formatTime(value: string | null): string | null {
  return value ? value.slice(0, 5) : null;
}

export class TurnoSiteClassificationService {
  static getLocalTime(now: Date = new Date()): string {
    return formatInTimeZone(now, TurnoDayService.timeZone, "HH:mm:ss");
  }

  static isOpen(
    {
      opensAt,
      closesAt,
    }: Pick<TurnoSiteClassification, "opensAt" | "closesAt">,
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

  static async getAssignment(headquarterId: number) {
    const [headquarter, classifications, assignments] = await Promise.all([
      Sedes.findOne({ where: { id: headquarterId }, select: ["id", "name"] }),
      TurnoClassification.find({
        where: { isActive: true },
        order: { id: "ASC" },
      }),
      TurnoSiteClassification.find({
        where: { headquarterId },
        order: { classificationId: "ASC" },
      }),
    ]);

    if (!headquarter) {
      throw new NotFoundError("Sede no encontrada");
    }

    const assignmentById = new Map(
      assignments.map(
        (assignment) => [assignment.classificationId, assignment] as const,
      ),
    );

    return {
      headquarterId,
      assignedClassificationIds: assignments.map(
        ({ classificationId }) => classificationId,
      ),
      classifications: classifications.map((classification) => {
        const assignment = assignmentById.get(classification.id);
        return {
          id: classification.id,
          code: classification.code,
          name: classification.name,
          isAssigned: Boolean(assignment),
          opensAt: assignment ? formatTime(assignment.opensAt) : null,
          closesAt: assignment ? formatTime(assignment.closesAt) : null,
        };
      }),
    };
  }

  static async replaceAssignment(headquarterId: number, value: unknown) {
    if (!Array.isArray(value)) {
      throw new BadRequestError(
        "La lista de clasificaciones debe ser un arreglo",
      );
    }

    const entries = await Promise.all(
      value.map(async (item) => {
        if (!item || typeof item !== "object") {
          throw new BadRequestError("Una de las clasificaciones no es válida");
        }

        const input = item as SiteClassificationInput;
        const entry = Object.assign(new TurnoSiteClassification(), {
          headquarterId,
          classificationId: Number(input.classificationId),
          opensAt: normalizeTime(input.opensAt),
          closesAt: normalizeTime(input.closesAt),
        });
        await validateEntity(entry, { skipUndefinedProperties: true });
        return entry;
      }),
    );

    const classificationIds = entries.map(
      ({ classificationId }) => classificationId,
    );
    if (new Set(classificationIds).size !== classificationIds.length) {
      throw new BadRequestError("La lista contiene clasificaciones duplicadas");
    }

    return TurnoSiteClassification.getRepository().manager.transaction(
      "READ COMMITTED",
      async (manager) => {
        const headquarter = await manager.findOne(Sedes, {
          where: { id: headquarterId },
          lock: { mode: "pessimistic_write" },
        });
        if (!headquarter) {
          throw new NotFoundError("Sede no encontrada");
        }

        const activeClassifications =
          classificationIds.length > 0
            ? await manager.find(TurnoClassification, {
                where: { id: In(classificationIds), isActive: true },
                select: ["id", "code", "name"],
              })
            : [];
        if (activeClassifications.length !== classificationIds.length) {
          throw new BadRequestError(
            "Una o varias clasificaciones no existen o están inactivas",
          );
        }

        await manager.delete(TurnoSiteClassification, { headquarterId });
        if (entries.length > 0) {
          await manager.insert(
            TurnoSiteClassification,
            entries.map(({ classificationId, opensAt, closesAt }) => ({
              headquarterId,
              classificationId,
              opensAt,
              closesAt,
            })),
          );
        }

        const metaById = new Map(
          activeClassifications.map((item) => [item.id, item] as const),
        );

        return {
          headquarterId,
          classifications: entries.map((entry) => {
            const meta = metaById.get(entry.classificationId);
            return {
              classificationId: entry.classificationId,
              code: meta?.code ?? "",
              name: meta?.name ?? "",
              opensAt: formatTime(entry.opensAt),
              closesAt: formatTime(entry.closesAt),
            };
          }),
        };
      },
    );
  }

  static async getAvailableForSite(
    headquarterId: number,
    now: Date = new Date(),
  ): Promise<Array<Pick<TurnoClassification, "code" | "name">>> {
    const assignments = await TurnoSiteClassification.find({
      where: { headquarterId },
    });
    if (assignments.length === 0) return [];

    const localTime = this.getLocalTime(now);
    const openIds = assignments
      .filter((assignment) => this.isOpen(assignment, localTime))
      .map(({ classificationId }) => classificationId);
    if (openIds.length === 0) return [];

    return TurnoClassification.find({
      where: { id: In(openIds), isActive: true },
      select: { code: true, name: true },
      order: { id: "ASC" },
    });
  }
}
