import { createHash, randomBytes, randomInt } from "node:crypto";
import { IsNull, MoreThan, Not } from "typeorm";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@core/utils/custom-errors";
import { validateEntity } from "@core/utils/validation-helper";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { TurnoAtrilEvent, TurnoAtrilEventType } from "../entities/TurnoAtrilEvent";
import { TurnoAtrilRequest } from "../entities/TurnoAtrilRequest";
import { TurnoAtrilLink } from "../entities/TurnoAtrilLink";

/** Vigencia del código de solicitud, en minutos. */
const REQUEST_CODE_TTL_MINUTES = 10;

/** Longitud del código de solicitud que ve el atril. */
const REQUEST_CODE_LENGTH = 6;

/** Alfabeto sin caracteres ambiguos: no se confunde O con 0 ni I con 1. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type TurnoAtrilStatus = "UNLINKED" | "PENDING" | "LINKED";

/** Datos de la sede vinculada. */
export interface TurnoAtrilHeadquarterInfo {
  id: number;
  name: string;
  slug: string;
}

export interface TurnoAtrilRequestResult {
  code: string;
  requestedAt: Date;
  expiresAt: Date;
}

export interface TurnoAtrilEstadoResult {
  status: TurnoAtrilStatus;
  headquarter: TurnoAtrilHeadquarterInfo | null;
}

export interface TurnoAtrilCredencialResult {
  status: "LINKED";
  token: string;
  headquarter: TurnoAtrilHeadquarterInfo;
}

export interface TurnoAtrilPendienteResult {
  status: "PENDING";
}

export type TurnoAtrilReclamoResult = TurnoAtrilCredencialResult | TurnoAtrilPendienteResult;

/** Vinculación de atriles con sedes: anuncio, aprobación, credencial y revocación. */
export class TurnoAtrilService {
  /** Hash SHA-256 de un valor aleatorio de alta entropía. */
  static hash(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }

  /** Código de solicitud legible, sin caracteres ambiguos. */
  private static generateRequestCode(): string {
    let code = "";
    for (let i = 0; i < REQUEST_CODE_LENGTH; i++) {
      code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    }
    return code;
  }

  /** Credencial del atril: token opaco aleatorio de 32 bytes en hexadecimal. */
  private static generateDeviceToken(): string {
    return randomBytes(32).toString("hex");
  }

  /** Registra el anuncio de un atril y devuelve su código de solicitud. */
  static async requestLinkage(ipAddress: string): Promise<TurnoAtrilRequestResult> {
    const ip = String(ipAddress || "").trim();
    if (!ip) {
      throw new BadRequestError("No se pudo determinar la dirección IP del atril");
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + REQUEST_CODE_TTL_MINUTES * 60 * 1000);

    await TurnoAtrilRequest.update(
      { ipAddress: ip, approvedAt: IsNull(), expiresAt: MoreThan(now) },
      { expiresAt: now }
    );

    const code = this.generateRequestCode();
    const solicitud = new TurnoAtrilRequest();
    solicitud.codeHash = this.hash(code);
    solicitud.ipAddress = ip;
    solicitud.requestedAt = now;
    solicitud.expiresAt = expiresAt;
    await validateEntity(solicitud);
    await solicitud.save();

    await this.registerEvent(TurnoAtrilEventType.REQUESTED, {
      ipAddress: ip,
      detail: `code=${code}`,
    });

    return { code, requestedAt: now, expiresAt };
  }

  /** Solicitudes pendientes de aprobación, con la IP del atril y sin el código. */
  static async listPendingRequests(): Promise<
    Array<{
      id: number;
      ipAddress: string;
      requestedAt: Date;
      expiresAt: Date;
    }>
  > {
    const solicitudes = await TurnoAtrilRequest.find({
      where: { approvedAt: IsNull(), expiresAt: MoreThan(new Date()) },
      order: { requestedAt: "DESC" },
    });

    return solicitudes.map((solicitud) => ({
      id: solicitud.id,
      ipAddress: solicitud.ipAddress,
      requestedAt: solicitud.requestedAt,
      expiresAt: solicitud.expiresAt,
    }));
  }

  /** Aprueba un código de solicitud y vincula ese atril a la sede indicada. */
  static async approve(
    code: unknown,
    headquarterId: unknown,
    userId: number
  ): Promise<{ headquarterId: number; ipAddress: string; linkedAt: Date }> {
    const normalizedCode = String(code ?? "").trim().toUpperCase();
    if (!normalizedCode) {
      throw new BadRequestError("El código de solicitud es requerido");
    }

    const parsedHeadquarterId = Number(headquarterId);
    if (!Number.isInteger(parsedHeadquarterId) || parsedHeadquarterId <= 0) {
      throw new BadRequestError("El ID de sede no es válido");
    }

    const solicitud = await TurnoAtrilRequest.findOne({
      where: { codeHash: this.hash(normalizedCode) },
    });
    if (!solicitud) {
      throw new NotFoundError("El código de solicitud no es válido");
    }
    if (solicitud.approvedAt) {
      throw new ConflictError("El código de solicitud ya fue aprobado");
    }
    if (solicitud.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestError("El código de solicitud expiró");
    }

    const config = await TurnoSedeConfig.findOne({
      where: { headquarterId: parsedHeadquarterId, isEnabled: true },
    });
    if (!config) {
      throw new NotFoundError("La sede no tiene configuración de turnos habilitada");
    }

    const existing = await TurnoAtrilLink.findOne({
      where: { headquarterId: parsedHeadquarterId },
      relations: ["headquarter"],
    });
    if (existing && !existing.revokedAt) {
      throw new ConflictError(
        "La sede ya tiene un atril vinculado. Desvincule el anterior antes de aprobar uno nuevo."
      );
    }

    const linkedAt = new Date();
    solicitud.approvedAt = linkedAt;
    solicitud.approvedByUserId = userId;
    solicitud.headquarterId = parsedHeadquarterId;
    await validateEntity(solicitud);
    await solicitud.save();

    const vinculacion = existing ?? new TurnoAtrilLink();
    vinculacion.headquarterId = parsedHeadquarterId;
    vinculacion.requestId = solicitud.id;
    vinculacion.deviceTokenHash = null;
    vinculacion.ipAddress = solicitud.ipAddress;
    vinculacion.linkedAt = linkedAt;
    vinculacion.revokedAt = null;
    vinculacion.approvedByUserId = userId;
    await validateEntity(vinculacion);
    await vinculacion.save();

    await this.registerEvent(TurnoAtrilEventType.APPROVED, {
      headquarterId: parsedHeadquarterId,
      userId,
      ipAddress: solicitud.ipAddress,
      detail: `code=${normalizedCode}`,
    });

    return { headquarterId: parsedHeadquarterId, ipAddress: solicitud.ipAddress, linkedAt };
  }

  /** Estado del atril, resuelto por credencial o por IP solicitante. */
  static async getStatus(
    token: string | undefined,
    ipAddress: string
  ): Promise<TurnoAtrilEstadoResult> {
    const vinculacion = await this.resolveByToken(token, ipAddress);
    if (vinculacion) {
      return {
        status: "LINKED",
        headquarter: await this.describeVinculacion(vinculacion),
      };
    }

    const ip = String(ipAddress || "").trim();
    if (!ip) {
      return { status: "UNLINKED", headquarter: null };
    }

    const solicitud = await TurnoAtrilRequest.findOne({
      where: { ipAddress: ip },
      order: { requestedAt: "DESC" },
    });
    if (solicitud) {
      if (!solicitud.approvedAt) {
        if (solicitud.expiresAt.getTime() > Date.now()) {
          return { status: "PENDING", headquarter: null };
        }
      } else {
        const vigente = await TurnoAtrilLink.findOne({
          where: { headquarterId: solicitud.headquarterId ?? 0 },
        });
        if (vigente && !vigente.revokedAt && !vigente.deviceTokenHash) {
          return { status: "PENDING", headquarter: null };
        }
      }
    }

    return { status: "UNLINKED", headquarter: null };
  }

  /** Reclama la credencial de un atril ya aprobado; se emite una sola vez. */
  static async claimCredential(
    code: unknown,
    ipAddress: string,
    currentToken?: string
  ): Promise<TurnoAtrilReclamoResult> {
    const ip = String(ipAddress || "").trim();
    if (!ip) {
      throw new BadRequestError("No se pudo determinar la dirección IP del atril");
    }

    const normalizedCode = String(code ?? "").trim().toUpperCase();
    if (!normalizedCode) {
      throw new BadRequestError("El código de solicitud es requerido");
    }

    const solicitud = await TurnoAtrilRequest.findOne({
      where: { codeHash: this.hash(normalizedCode) },
    });
    if (!solicitud) {
      throw new NotFoundError("El código de solicitud no es válido");
    }

    if (solicitud.ipAddress !== ip) {
      throw new ForbiddenError("El código de solicitud pertenece a otro equipo");
    }

    if (!solicitud.approvedAt || !solicitud.headquarterId) {
      if (solicitud.expiresAt.getTime() <= Date.now()) {
        throw new BadRequestError("El código de solicitud expiró");
      }
      return { status: "PENDING" };
    }

    const vinculacion = await TurnoAtrilLink.findOne({
      where: { headquarterId: solicitud.headquarterId },
      relations: ["headquarter"],
    });
    if (!vinculacion || vinculacion.revokedAt) {
      throw new ForbiddenError("El atril no está vinculado a ninguna sede");
    }
    if (vinculacion.requestId !== solicitud.id) {
      throw new ForbiddenError("Esta solicitud ya no es la vinculación vigente del atril");
    }

    if (vinculacion.deviceTokenHash) {
      if (currentToken && this.hash(currentToken) === vinculacion.deviceTokenHash) {
        return {
          status: "LINKED",
          token: currentToken,
          headquarter: await this.describeVinculacion(vinculacion),
        };
      }
      throw new ConflictError(
        "Este atril ya tiene una credencial emitida. Pide al administrador que lo desvinculhe para volver a emitirla."
      );
    }

    const token = this.generateDeviceToken();
    const tokenHash = this.hash(token);

    const emitido = await TurnoAtrilLink.update(
      { id: vinculacion.id, deviceTokenHash: IsNull() },
      { deviceTokenHash: tokenHash }
    );
    if (emitido.affected !== 1) {
      throw new ConflictError(
        "La credencial de este atril se está emitiendo en este momento. Vuelve a consultar."
      );
    }

    solicitud.deviceTokenHash = tokenHash;
    await solicitud.save();

    return {
      status: "LINKED",
      token,
      headquarter: await this.describeVinculacion(vinculacion),
    };
  }

  /** Vinculación vigente de una credencial, si la IP sigue coincidiendo. */
  static async resolveByToken(
    token: string | undefined,
    ipAddress: string
  ): Promise<TurnoAtrilLink | null> {
    const vinculacion = await this.findVinculacionByToken(token);
    if (!vinculacion) {
      return null;
    }
    const ip = String(ipAddress || "").trim();
    if (!ip || vinculacion.ipAddress !== ip) {
      return null;
    }
    return vinculacion;
  }

  /** Desvincula el atril de una sede y revoca su credencial. */
  static async unlink(
    headquarterId: number,
    userId: number
  ): Promise<{ headquarterId: number; revokedAt: Date }> {
    const vinculacion = await TurnoAtrilLink.findOne({
      where: { headquarterId },
      relations: ["headquarter"],
    });
    if (!vinculacion || vinculacion.revokedAt) {
      throw new NotFoundError("La sede no tiene un atril vinculado");
    }

    const revokedAt = new Date();
    vinculacion.revokedAt = revokedAt;
    vinculacion.deviceTokenHash = null;
    vinculacion.linkedAt = null;
    await validateEntity(vinculacion);
    await vinculacion.save();

    await this.registerEvent(TurnoAtrilEventType.UNLINKED, {
      headquarterId,
      userId,
      ipAddress: vinculacion.ipAddress,
    });

    return { headquarterId, revokedAt };
  }

  /** Estado de atril de todas las sedes, para la vista administrativa. */
  static async listStatus(): Promise<
    Array<{
      headquarterId: number;
      headquarterName: string;
      isLinked: boolean;
      ipAddress: string | null;
      linkedAt: Date | null;
      revokedAt: Date | null;
      approvedByUserId: number | null;
    }>
  > {
    const vinculaciones = await TurnoAtrilLink.find({
      relations: ["headquarter"],
      order: { headquarterId: "ASC" },
    });

    return vinculaciones.map((vinculacion) => ({
      headquarterId: vinculacion.headquarterId,
      headquarterName: vinculacion.headquarter?.name ?? "",
      isLinked: !vinculacion.revokedAt && Boolean(vinculacion.deviceTokenHash),
      ipAddress: vinculacion.ipAddress ?? null,
      linkedAt: vinculacion.linkedAt ?? null,
      revokedAt: vinculacion.revokedAt ?? null,
      approvedByUserId: vinculacion.approvedByUserId ?? null,
    }));
  }

  /** Vinculación vigente de un token, con la sede cargada. */
  private static async findVinculacionByToken(
    token: string | undefined
  ): Promise<TurnoAtrilLink | null> {
    if (!token) {
      return null;
    }
    return TurnoAtrilLink.findOne({
      where: {
        deviceTokenHash: this.hash(token),
        revokedAt: IsNull(),
        linkedAt: Not(IsNull()),
      },
      relations: ["headquarter"],
    });
  }

  /** Datos de la sede vinculada, para la vista del atril. */
  private static async describeVinculacion(
    vinculacion: TurnoAtrilLink
  ): Promise<TurnoAtrilHeadquarterInfo> {
    return {
      id: vinculacion.headquarterId,
      name: vinculacion.headquarter?.name ?? "Nordvital IPS",
      slug: await this.resolveSlug(vinculacion),
    };
  }

  /** Slug de la sede. */
  private static async resolveSlug(vinculacion: TurnoAtrilLink): Promise<string> {
    const config = await TurnoSedeConfig.findOne({
      where: { headquarterId: vinculacion.headquarterId },
    });
    return config?.slug ?? "";
  }

  /** Registra un evento de auditoría del atril. */
  private static async registerEvent(
    eventType: TurnoAtrilEventType,
    data: {
      headquarterId?: number;
      userId?: number;
      ipAddress?: string;
      detail?: string;
    }
  ): Promise<void> {
    const evento = new TurnoAtrilEvent();
    evento.eventType = eventType;
    evento.headquarterId = data.headquarterId ?? null;
    evento.userId = data.userId ?? null;
    evento.ipAddress = data.ipAddress ?? null;
    evento.detail = data.detail ?? eventType;
    await validateEntity(evento);
    await evento.save();
  }
}
