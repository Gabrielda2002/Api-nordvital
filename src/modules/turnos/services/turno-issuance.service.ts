import { randomUUID } from "node:crypto";
import { Between, EntityManager, In } from "typeorm";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "@core/utils/custom-errors";
import { validateEntity } from "@core/utils/validation-helper";
import { Pacientes } from "../../patients/entities/pacientes";
import { TipoDocumento } from "../../catalog/entities/tipo-documento";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { Sedes } from "../../catalog/entities/sedes";
import {
  Turno,
  TurnoIssueChannel,
  TurnoPriority,
  TurnoStatus,
} from "../entities/Turno";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { TurnoClassification } from "../entities/TurnoClassification";
import { TurnoSiteClassification } from "../entities/TurnoSiteClassification";
import { TurnoTracking } from "../entities/TurnoTracking";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { TurnoDayService } from "./turno-day.service";
import { TurnoQueueService } from "./turno-queue.service";
import { TurnoFloorRoutingService } from "./turno-floor-routing.service";
import { TurnoSiteClassificationService } from "./turno-site-classification.service";
import {
  CONFIRMATION_CLASSIFICATION_CODE,
  CONFIRMATION_SERVICE_CODE,
} from "../constants/turno-confirmation";

interface IssueTurnInput {
  headquarterId: number;
  serviceId?: unknown;
  priority: TurnoPriority;
  classification: unknown;
  documentNumber: string;
  documentTypeId?: unknown;
  name?: string;
  phoneNumber?: string;
  issueChannel?: TurnoIssueChannel;
}
export class TurnoIssuanceService {
  static resolveDocumentTypeId(documentTypeId: unknown): number {
    const id = Number(documentTypeId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadRequestError(
        "El tipo de documento es requerido y debe ser un ID válido",
      );
    }
    return id;
  }

  private static normalizeClassification(classification: unknown): string {
    const value =
      typeof classification === "string" ? classification.trim() : "";
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(value)) {
      throw new BadRequestError(
        "La clasificación del trámite es requerida y debe ser válida",
      );
    }
    return value;
  }

  private static resolveRequestedServiceId(
    serviceId: unknown,
    classificationCode: string,
  ): number | null {
    if (classificationCode === CONFIRMATION_CLASSIFICATION_CODE) return null;
    const id = Number(serviceId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadRequestError("El servicio de atención es requerido");
    }
    return id;
  }

  private static async findPatient(
    manager: EntityManager,
    input: IssueTurnInput,
  ): Promise<Pacientes> {
    const documentNumber = input.documentNumber.trim();
    let patient = await manager.findOne(Pacientes, {
      where: { documentNumber },
      lock: { mode: "pessimistic_write" },
    });
    if (patient) return patient;

    const documentTypeId = this.resolveDocumentTypeId(input.documentTypeId);
    const name = input.name?.trim();
    const phoneNumber = input.phoneNumber?.trim();
    if (!name) throw new BadRequestError("El nombre del paciente es requerido");
    if (!phoneNumber)
      throw new BadRequestError("El número celular es requerido");

    // Una identidad nueva aún no tiene fila para bloquear; serializar su alta por tipo.
    const documentType = await manager.findOne(TipoDocumento, {
      where: { id: documentTypeId, status: true },
      lock: { mode: "pessimistic_write" },
    });
    if (!documentType)
      throw new NotFoundError("El tipo de documento no existe o está inactivo");
    patient = await manager.findOne(Pacientes, {
      where: { documentNumber },
      lock: { mode: "pessimistic_write" },
    });
    if (patient) return patient;

    patient = manager.create(Pacientes, {
      documentNumber,
      documentTypeId,
      name,
      phoneNumber,
      email: null,
      address: null,
      agreementId: null,
      ipsPrimaryId: null,
      status: true,
    });
    // Solo turnos permite posponer el perfil; las altas y ediciones habituales siguen completas.
    await validateEntity(patient, { groups: ["turno-registration"] });
    return manager.save(patient);
  }

  // El método issue() crea un turno para un paciente, validando que no tenga turnos activos en el día y que la sede esté habilitada para turnos. Si el paciente no existe, se crea uno nuevo. Se utiliza una transacción para garantizar la consistencia de los datos.
  static async issue(input: IssueTurnInput): Promise<{
    created: boolean;
    turno: Turno;
    service: ServicioAtencion;
  }> {
    const classificationCode = this.normalizeClassification(
      input.classification,
    );
    const requestedServiceId = this.resolveRequestedServiceId(
      input.serviceId,
      classificationCode,
    );
    return Turno.getRepository().manager.transaction(
      "READ COMMITTED",
      async (manager) => {
        const classification = await manager.findOne(TurnoClassification, {
          where: { code: classificationCode, isActive: true },
          lock: { mode: "pessimistic_read" },
        });
        if (!classification) {
          throw new BadRequestError(
            "La clasificación del trámite no existe o está inactiva",
          );
        }
        const confirmationService =
          classificationCode === CONFIRMATION_CLASSIFICATION_CODE
            ? await manager.findOne(ServicioAtencion, {
                where: {
                  code: CONFIRMATION_SERVICE_CODE,
                  status: true,
                },
                lock: { mode: "pessimistic_read" },
              })
            : null;
        if (
          classificationCode === CONFIRMATION_CLASSIFICATION_CODE &&
          !confirmationService
        ) {
          throw new BadRequestError(
            "El servicio de confirmación de citas no está disponible",
          );
        }
        const resolvedServiceId =
          confirmationService?.id ?? (requestedServiceId as number);
        const patient = await this.findPatient(manager, input);
        const config = await manager.findOne(TurnoSedeConfig, {
          where: { headquarterId: input.headquarterId, isEnabled: true },
          lock: { mode: "pessimistic_write" },
        });
        if (!config)
          throw new NotFoundError("La sede no está habilitada para turnos");
        const headquarter = await manager.findOne(Sedes, {
          where: { id: input.headquarterId },
          lock: { mode: "pessimistic_write" },
        });
        if (!headquarter)
          throw new NotFoundError("La sede no está habilitada para turnos");

        const now = new Date();
        const siteClassifications = await manager.find(
          TurnoSiteClassification,
          {
            where: { headquarterId: input.headquarterId },
          },
        );
        if (siteClassifications.length === 0) {
          throw new BadRequestError(
            "La sede no tiene clasificaciones de trámite configuradas",
          );
        }
        const classificationAssignment = siteClassifications.find(
          ({ classificationId }) => classificationId === classification.id,
        );
        if (!classificationAssignment) {
          throw new BadRequestError(
            "La clasificación seleccionada no está habilitada para esta sede",
          );
        }
        const localTime = TurnoSiteClassificationService.getLocalTime(now);
        if (
          !TurnoSiteClassificationService.isOpen(
            classificationAssignment,
            localTime,
          )
        ) {
          throw new BadRequestError(
            "La clasificación seleccionada no está disponible en este horario",
          );
        }

        const siteAssignments = await manager.find(TurnoSedeServicio, {
          where: { headquarterId: input.headquarterId },
        });
        if (siteAssignments.length === 0) {
          throw new BadRequestError(
            "La sede no tiene servicios de atención configurados",
          );
        }
        const assignment = siteAssignments.find(
          ({ serviceId }) => serviceId === resolvedServiceId,
        );
        if (!assignment) {
          throw new BadRequestError(
            classificationCode === CONFIRMATION_CLASSIFICATION_CODE
              ? "El servicio de confirmación de citas no está habilitado para esta sede"
              : "El servicio seleccionado no está habilitado para esta sede",
          );
        }
        const service =
          confirmationService ??
          (await manager.findOne(ServicioAtencion, {
            where: { id: resolvedServiceId, status: true },
            lock: { mode: "pessimistic_read" },
          }));
        if (!service)
          throw new BadRequestError(
            "El servicio seleccionado no existe o está inactivo",
          );
        if (
          classificationCode !== CONFIRMATION_CLASSIFICATION_CODE &&
          service.code === CONFIRMATION_SERVICE_CODE
        ) {
          throw new BadRequestError(
            "El servicio de confirmación de citas está reservado para su clasificación",
          );
        }

        const { start, end } = TurnoDayService.getRange(now);
        const issueChannel = input.issueChannel ?? TurnoIssueChannel.PUBLIC;
        const activeTurn = await manager.findOne(Turno, {
          where: {
            patientId: patient.id,
            status: In([
              TurnoStatus.PENDIENTE,
              TurnoStatus.LLAMADO,
              TurnoStatus.EN_ATENCION,
            ]),
            createdAt: Between(start, end),
          },
          relations: ["service", "headquarter", "floor"],
        });
        if (activeTurn) {
          return {
            created: false,
            turno: activeTurn,
            service: activeTurn.service ?? service,
          };
        }

        const floor = config.isFloorRoutingEnabled
          ? await TurnoFloorRoutingService.assignFloor(manager, assignment, now)
          : null;
        const ticketPrefix = TurnoQueueService.resolveTicketPrefix(
          input.priority,
          service.ticketPrefix,
        );
        const dailyNumber = await TurnoQueueService.getNextDailyNumber(
          input.headquarterId,
          start,
          manager,
          ticketPrefix,
        );
        const turno = manager.create(Turno, {
          headquarterId: input.headquarterId,
          serviceId: service.id,
          service,
          patientId: patient.id,
          ticketToken: randomUUID(),
          ticketCode: TurnoQueueService.generateTicketCode(
            input.priority,
            dailyNumber,
            service.ticketPrefix,
          ),
          dailyNumber,
          priority: input.priority,
          classificationId: classification.id,
          classification,
          floorId: floor?.id ?? null,
          floor,
          queueEnteredAt: floor ? now : null,
          status: TurnoStatus.PENDIENTE,
          callCount: 0,
          issueChannel,
        });
        await validateEntity(turno);
        await manager.save(turno);
        await manager.save(
          manager.create(TurnoTracking, {
            turnoId: turno.id,
            status: turno.status,
            floorId: turno.floorId,
            notes:
              issueChannel === TurnoIssueChannel.ATRILE
                ? "Turno creado desde atril"
                : "Turno creado por paciente móvil",
          }),
        );
        return { created: true, turno, service };
      },
    );
  }

  static async cancel(token: string, reason?: string): Promise<Turno> {
    return Turno.getRepository().manager.transaction(async (manager) => {
      const turno = await manager.findOne(Turno, {
        where: { ticketToken: token },
        lock: { mode: "pessimistic_write" },
      });
      if (!turno) throw new NotFoundError("Ticket no encontrado");
      if (
        turno.status !== TurnoStatus.PENDIENTE &&
        turno.status !== TurnoStatus.LLAMADO
      ) {
        throw new ConflictError(
          "Solo puedes cancelar un turno pendiente o llamado",
        );
      }
      turno.status = TurnoStatus.CANCELADO;
      turno.finishedAt = new Date();
      await manager.save(turno);
      await manager.save(
        manager.create(TurnoTracking, {
          turnoId: turno.id,
          status: turno.status,
          moduloId: turno.currentModuloId,
          userId: turno.currentUserId,
          notes: reason?.trim()
            ? `Cancelado por el paciente: ${reason.trim()}`
            : "Cancelado voluntariamente por el paciente",
        }),
      );
      return turno;
    });
  }
}
