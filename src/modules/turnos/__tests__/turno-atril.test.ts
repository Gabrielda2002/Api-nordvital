import { describe, it, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Module } from "node:module";
import { DataSource, EntityManager, QueryRunner, Repository } from "typeorm";
import { NextFunction, Request, Response } from "express";
import { TurnoAtrilService } from "../services/turno-atril.service";
import { TurnoGeoService } from "../services/turno-geo.service";
import { TurnoIssuanceService } from "../services/turno-issuance.service";
import { TurnoQueueService } from "../services/turno-queue.service";
import { TurnoServiceCoverageService } from "../services/turno-service-coverage.service";
import { Turno, TurnoIssueChannel, TurnoPriority, TurnoStatus } from "../entities/Turno";
import { TurnoAtrilEvent, TurnoAtrilEventType } from "../entities/TurnoAtrilEvent";
import { TurnoAtrilRequest } from "../entities/TurnoAtrilRequest";
import { TurnoAtrilLink } from "../entities/TurnoAtrilLink";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { TurnoTracking } from "../entities/TurnoTracking";
import { TurnoClassification } from "../entities/TurnoClassification";
import { TurnoSiteClassification } from "../entities/TurnoSiteClassification";
import { SesionAtencion } from "../entities/SesionAtencion";
import { Pacientes } from "../../patients/entities/pacientes";
import { Sedes } from "../../catalog/entities/sedes";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { TipoDocumento } from "../../catalog/entities/tipo-documento";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@core/utils/custom-errors";
import { AddTurnoAtril1796320877525 } from "../../../migrations/1796320877525-add-turno-atril";

// Aislar el servidor HTTP: sin este stub la app levanta el servidor y abre
// Redis, y el proceso de pruebas nunca termina.
const appPath = require.resolve("../../../app");
const previousApp = require.cache[appPath];
const appStub = new Module(appPath);
appStub.exports = { io: { to: () => ({ emit: () => undefined }) } };
require.cache[appPath] = appStub;
const { TurnoSocketService } = require("../services/turno-socket.service") as typeof import("../services/turno-socket.service");
const { TurnosPublicController } = require("../controllers/turnos-public.controller") as typeof import("../controllers/turnos-public.controller");
const { TurnosAdminController } = require("../controllers/turnos-admin.controller") as typeof import("../controllers/turnos-admin.controller");
const { default: adminRouter } = require("../routes/turnos-admin.routes") as typeof import("../routes/turnos-admin.routes");
if (previousApp) require.cache[appPath] = previousApp;
else delete require.cache[appPath];

const IP_ATRIL = "192.168.1.50";
const IP_OTRO = "10.0.0.9";
const CODIGO = "K7MQ2X";

function solicitudVigente(overrides: Partial<TurnoAtrilRequest> = {}): TurnoAtrilRequest {
  return Object.assign(new TurnoAtrilRequest(), {
    id: 1,
    codeHash: TurnoAtrilService.hash(CODIGO),
    ipAddress: IP_ATRIL,
    requestedAt: new Date(),
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    approvedAt: null,
    approvedByUserId: null,
    headquarterId: null,
    deviceTokenHash: null,
    ...overrides,
  });
}

function vinculacionVigente(overrides: Partial<TurnoAtrilLink> = {}): TurnoAtrilLink {
  return Object.assign(new TurnoAtrilLink(), {
    id: 1,
    headquarterId: 7,
    requestId: 1,
    deviceTokenHash: null,
    ipAddress: IP_ATRIL,
    linkedAt: new Date(),
    revokedAt: null,
    approvedByUserId: 3,
    headquarter: { id: 7, name: "Sede Norte" },
    ...overrides,
  });
}

/** Captura los eventos de auditoría que registra el servicio. */
function capturarEventos(t: TestContext): TurnoAtrilEvent[] {
  const eventos: TurnoAtrilEvent[] = [];
  t.mock.method(TurnoAtrilEvent.prototype, "save", async function (this: TurnoAtrilEvent) {
    eventos.push(this);
    return this;
  });
  return eventos;
}

describe("Anuncio del atril", () => {
  it("genera un código de 6 caracteres sin caracteres ambiguos y registra la IP solo", async (t) => {
    const guardadas: TurnoAtrilRequest[] = [];
    const actualizados: unknown[] = [];
    t.mock.method(TurnoAtrilRequest, "update", async (_criteria: unknown, values: unknown) => {
      actualizados.push(values);
      return { affected: 1 };
    });
    t.mock.method(TurnoAtrilRequest.prototype, "save", async function (this: TurnoAtrilRequest) {
      guardadas.push(this);
      return this;
    });
    const eventos = capturarEventos(t);

    const resultado = await TurnoAtrilService.requestLinkage(IP_ATRIL);

    assert.match(resultado.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    assert.equal(guardadas.length, 1);
    assert.equal(guardadas[0].ipAddress, IP_ATRIL);
    assert.equal(guardadas[0].codeHash, TurnoAtrilService.hash(resultado.code));
    assert.equal(guardadas[0].approvedAt ?? null, null);
    // El código nunca se persiste en claro (RF-2): solo su hash.
    assert.equal((guardadas[0] as unknown as Record<string, unknown>).code, undefined);
    // La vigencia es de 10 minutos.
    const minutos = (resultado.expiresAt.getTime() - resultado.requestedAt.getTime()) / 60000;
    assert.equal(Math.round(minutos), 10);
    // Se invalidan las solicitudes pendientes anteriores de la misma IP.
    assert.equal(actualizados.length, 1);
    assert.deepEqual(actualizados[0], { expiresAt: resultado.requestedAt });
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0].eventType, TurnoAtrilEventType.REQUESTED);
    assert.equal(eventos[0].ipAddress, IP_ATRIL);
    assert.equal(eventos[0].userId, null);
    // RF-6: la auditoría conserva el código generado.
    assert.equal(eventos[0].detail, `code=${resultado.code}`);
  });

  it("rechaza el anuncio sin dirección IP", async (t) => {
    t.mock.method(TurnoAtrilRequest.prototype, "save", async () => assert.fail("No debe guardar"));
    await assert.rejects(TurnoAtrilService.requestLinkage(""), BadRequestError);
  });

  it("no expone el código en la lista de solicitudes pendientes", async (t) => {
    t.mock.method(TurnoAtrilRequest, "find", async () => [solicitudVigente()]);

    const pendientes = await TurnoAtrilService.listPendingRequests();

    assert.equal(pendientes.length, 1);
    assert.equal(pendientes[0].ipAddress, IP_ATRIL);
    assert.equal((pendientes[0] as unknown as Record<string, unknown>).code, undefined);
  });
});

describe("Aprobación del atril", () => {
  it("aprueba un código vigente y vincula el atril a la sede indicada", async (t) => {
    const solicitud = solicitudVigente();
    const vinculaciones: TurnoAtrilLink[] = [];
    t.mock.method(TurnoAtrilRequest, "findOne", async () => solicitud);
    t.mock.method(TurnoAtrilRequest.prototype, "save", async function (this: TurnoAtrilRequest) {
      return this;
    });
    t.mock.method(TurnoSedeConfig, "findOne", async () => Object.assign(new TurnoSedeConfig(), { headquarterId: 7, isEnabled: true }));
    t.mock.method(TurnoAtrilLink, "findOne", async () => null);
    t.mock.method(TurnoAtrilLink.prototype, "save", async function (this: TurnoAtrilLink) {
      vinculaciones.push(this);
      return this;
    });
    const eventos = capturarEventos(t);

    const resultado = await TurnoAtrilService.approve(CODIGO, 7, 3);

    assert.equal(resultado.headquarterId, 7);
    assert.equal(resultado.ipAddress, IP_ATRIL);
    assert.equal(vinculaciones.length, 1);
    assert.equal(vinculaciones[0].headquarterId, 7);
    assert.equal(vinculaciones[0].ipAddress, IP_ATRIL);
    assert.equal(vinculaciones[0].requestId, solicitud.id);
    assert.ok(vinculaciones[0].linkedAt);
    assert.equal(vinculaciones[0].revokedAt, null);
    assert.equal(vinculaciones[0].approvedByUserId, 3);
    // La credencial se emite después, cuando el atril la reclama.
    assert.equal(vinculaciones[0].deviceTokenHash, null);
    assert.ok(solicitud.approvedAt);
    assert.equal(solicitud.headquarterId, 7);
    assert.equal(solicitud.approvedByUserId, 3);
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0].eventType, TurnoAtrilEventType.APPROVED);
    assert.equal(eventos[0].headquarterId, 7);
    assert.equal(eventos[0].userId, 3);
  });

  it("rechaza un código inexistente, uno ya aprobado y uno expirado", async (t) => {
    t.mock.method(TurnoAtrilRequest.prototype, "save", async () => assert.fail("No debe guardar"));

    t.mock.method(TurnoAtrilRequest, "findOne", async () => null);
    await assert.rejects(TurnoAtrilService.approve(CODIGO, 7, 3), NotFoundError);

    t.mock.method(TurnoAtrilRequest, "findOne", async () =>
      solicitudVigente({ approvedAt: new Date(), headquarterId: 7 })
    );
    await assert.rejects(TurnoAtrilService.approve(CODIGO, 7, 3), ConflictError);

    t.mock.method(TurnoAtrilRequest, "findOne", async () =>
      solicitudVigente({ expiresAt: new Date(Date.now() - 1000) })
    );
    await assert.rejects(TurnoAtrilService.approve(CODIGO, 7, 3), BadRequestError);
  });

  it("exige desvincular antes de aprobar un segundo atril en la misma sede", async (t) => {
    t.mock.method(TurnoAtrilRequest, "findOne", async () => solicitudVigente());
    t.mock.method(TurnoSedeConfig, "findOne", async () => Object.assign(new TurnoSedeConfig(), { headquarterId: 7, isEnabled: true }));
    t.mock.method(TurnoAtrilLink, "findOne", async () => vinculacionVigente({ deviceTokenHash: TurnoAtrilService.hash("tok") }));
    t.mock.method(TurnoAtrilLink.prototype, "save", async () => assert.fail("No debe guardar"));

    await assert.rejects(TurnoAtrilService.approve(CODIGO, 7, 3), ConflictError);
  });

  it("rechaza aprobar en una sede sin configuración de turnos habilitada", async (t) => {
    t.mock.method(TurnoAtrilRequest, "findOne", async () => solicitudVigente());
    t.mock.method(TurnoSedeConfig, "findOne", async () => null);
    t.mock.method(TurnoAtrilLink.prototype, "save", async () => assert.fail("No debe guardar"));

    await assert.rejects(TurnoAtrilService.approve(CODIGO, 7, 3), NotFoundError);
  });
});

describe("Reclamo de la credencial", () => {
  it("informa PENDING mientras el administrador no aprueba", async (t) => {
    t.mock.method(TurnoAtrilRequest, "findOne", async () => solicitudVigente());
    const reclamo = await TurnoAtrilService.claimCredential(CODIGO, IP_ATRIL);
    assert.deepEqual(reclamo, { status: "PENDING" });
  });

  it("rechaza el reclamo de un código que expiró sin ser aprobado", async (t) => {
    t.mock.method(TurnoAtrilRequest, "findOne", async () =>
      solicitudVigente({ expiresAt: new Date(Date.now() - 1000) })
    );
    await assert.rejects(TurnoAtrilService.claimCredential(CODIGO, IP_ATRIL), BadRequestError);
  });

  it("exige el código y la IP del atril", async (t) => {
    t.mock.method(TurnoAtrilRequest, "findOne", async () => solicitudVigente());
    await assert.rejects(TurnoAtrilService.claimCredential("", IP_ATRIL), BadRequestError);
    await assert.rejects(TurnoAtrilService.claimCredential(CODIGO, ""), BadRequestError);
  });

  it("emite la credencial tras la aprobación y la vincula a la sede", async (t) => {
    const solicitud = solicitudVigente({ approvedAt: new Date(), headquarterId: 7 });
    const vinculacion = vinculacionVigente();
    t.mock.method(TurnoAtrilRequest, "findOne", async () => solicitud);
    t.mock.method(TurnoAtrilRequest.prototype, "save", async function (this: TurnoAtrilRequest) {
      return this;
    });
    t.mock.method(TurnoAtrilLink, "findOne", async () => vinculacion);
    t.mock.method(TurnoAtrilLink, "update", async () => ({ affected: 1 }));
    t.mock.method(TurnoSedeConfig, "findOne", async () => Object.assign(new TurnoSedeConfig(), { headquarterId: 7, slug: "sede-norte" }));

    const reclamo = await TurnoAtrilService.claimCredential(CODIGO, IP_ATRIL);

    assert.equal(reclamo.status, "LINKED");
    if (reclamo.status !== "LINKED") return;
    assert.equal(reclamo.token.length, 64);
    assert.deepEqual(reclamo.headquarter, { id: 7, name: "Sede Norte", slug: "sede-norte" });
    assert.equal(solicitud.deviceTokenHash, TurnoAtrilService.hash(reclamo.token));
  });

  it("devuelve la misma credencial si el atril ya la trae, sin emitir otra", async (t) => {
    const token = "a".repeat(64);
    const solicitud = solicitudVigente({ approvedAt: new Date(), headquarterId: 7 });
    const vinculacion = vinculacionVigente({ deviceTokenHash: TurnoAtrilService.hash(token) });
    t.mock.method(TurnoAtrilRequest, "findOne", async () => solicitud);
    t.mock.method(TurnoAtrilLink, "findOne", async () => vinculacion);
    t.mock.method(TurnoAtrilLink, "update", async () => assert.fail("No debe reemitir la credencial"));
    t.mock.method(TurnoSedeConfig, "findOne", async () => Object.assign(new TurnoSedeConfig(), { headquarterId: 7, slug: "sede-norte" }));

    const reclamo = await TurnoAtrilService.claimCredential(CODIGO, IP_ATRIL, token);

    assert.equal(reclamo.status, "LINKED");
    if (reclamo.status !== "LINKED") return;
    assert.equal(reclamo.token, token);
  });

  it("impide que un segundo equipo se quede con la credencial ya emitida", async (t) => {
    const solicitud = solicitudVigente({ approvedAt: new Date(), headquarterId: 7 });
    t.mock.method(TurnoAtrilRequest, "findOne", async () => solicitud);
    t.mock.method(TurnoAtrilLink, "findOne", async () =>
      vinculacionVigente({ deviceTokenHash: TurnoAtrilService.hash("ya-emitida") })
    );
    t.mock.method(TurnoAtrilLink, "update", async () => assert.fail("No debe reemitir la credencial"));

    await assert.rejects(TurnoAtrilService.claimCredential(CODIGO, IP_ATRIL), ConflictError);
  });

  it("rechaza el reclamo desde otra IP", async (t) => {
    t.mock.method(TurnoAtrilRequest, "findOne", async () =>
      solicitudVigente({ approvedAt: new Date(), headquarterId: 7 })
    );
    await assert.rejects(TurnoAtrilService.claimCredential(CODIGO, IP_OTRO), ForbiddenError);
  });

  it("rechaza una solicitud que ya no es la vinculación vigente", async (t) => {
    t.mock.method(TurnoAtrilRequest, "findOne", async () =>
      solicitudVigente({ approvedAt: new Date(), headquarterId: 7, id: 99 })
    );
    t.mock.method(TurnoAtrilLink, "findOne", async () => vinculacionVigente({ requestId: 1 }));

    await assert.rejects(TurnoAtrilService.claimCredential(CODIGO, IP_ATRIL), ForbiddenError);
  });
});

describe("Estado y resolución de la vinculación", () => {
  it("informa UNLINKED, PENDING y LINKED según el estado del atril", async (t) => {
    t.mock.method(TurnoAtrilRequest, "findOne", async () => null);
    t.mock.method(TurnoAtrilLink, "findOne", async () => null);
    assert.deepEqual(await TurnoAtrilService.getStatus(undefined, IP_ATRIL), {
      status: "UNLINKED",
      headquarter: null,
    });

    t.mock.method(TurnoAtrilRequest, "findOne", async () => solicitudVigente());
    assert.deepEqual(await TurnoAtrilService.getStatus(undefined, IP_ATRIL), {
      status: "PENDING",
      headquarter: null,
    });

    const token = "b".repeat(64);
    t.mock.method(TurnoAtrilLink, "findOne", async () =>
      vinculacionVigente({ deviceTokenHash: TurnoAtrilService.hash(token) })
    );
    t.mock.method(TurnoSedeConfig, "findOne", async () =>
      Object.assign(new TurnoSedeConfig(), { headquarterId: 7, slug: "sede-norte" })
    );
    const estado = await TurnoAtrilService.getStatus(token, IP_ATRIL);
    assert.equal(estado.status, "LINKED");
    assert.deepEqual(estado.headquarter, { id: 7, name: "Sede Norte", slug: "sede-norte" });
  });

  it("no resuelve una credencial de otra IP ni una revocada", async (t) => {
    const token = "c".repeat(64);
    t.mock.method(TurnoAtrilLink, "findOne", async () =>
      vinculacionVigente({ deviceTokenHash: TurnoAtrilService.hash(token) })
    );
    assert.ok(await TurnoAtrilService.resolveByToken(token, IP_ATRIL));
    // La IP del atril cambió: se rechaza hasta que se vuelva a aprobar.
    assert.equal(await TurnoAtrilService.resolveByToken(token, IP_OTRO), null);
    // Sin IP no se puede contrastar: tampoco resuelve.
    assert.equal(await TurnoAtrilService.resolveByToken(token, ""), null);
  });

  it("revoca la credencial de inmediato al desvincular", async (t) => {
    const vinculacion = vinculacionVigente({ deviceTokenHash: TurnoAtrilService.hash("tok") });
    t.mock.method(TurnoAtrilLink, "findOne", async () => vinculacion);
    t.mock.method(TurnoAtrilLink.prototype, "save", async function (this: TurnoAtrilLink) {
      return this;
    });
    const eventos = capturarEventos(t);

    const resultado = await TurnoAtrilService.unlink(7, 3);

    assert.equal(resultado.headquarterId, 7);
    assert.ok(resultado.revokedAt);
    assert.equal(vinculacion.revokedAt?.getTime(), resultado.revokedAt.getTime());
    assert.equal(vinculacion.deviceTokenHash, null);
    assert.equal(eventos.length, 1);
    assert.equal(eventos[0].eventType, TurnoAtrilEventType.UNLINKED);
    assert.equal(eventos[0].userId, 3);
  });
});

describe("Permisos efectivos de las rutas de atril", () => {
  type CapaRuta = { route?: { path: string; stack: { handle: Function }[] } };

  function capasDeAtril(): CapaRuta[] {
    return (adminRouter as unknown as { stack: CapaRuta[] }).stack.filter(
      (capa) => capa.route?.path?.includes("atril")
    );
  }

  function guardarMiddleware(capa: CapaRuta) {
    const status = { codigo: 0 };
    const res = {
      status(codigo: number) {
        status.codigo = codigo;
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Response;
    let avanzado = false;
    const next: NextFunction = () => {
      avanzado = true;
    };
    capa.route!.stack[0].handle({ user: { rol: "2" } } as unknown as Request, res, next);
    return { status, avanzado };
  }

  it("protege las cuatro rutas administrativas con el rol Administrador", () => {
    const rutas = capasDeAtril().map((capa) => capa.route!.path);
    assert.deepEqual(rutas.sort(), [
      "/atril",
      "/atril/:headquarterId",
      "/atril/aprobar",
      "/atril/solicitudes",
    ]);
  });

  it("rechaza a un rol de Gestión, como el Gerente, antes de llegar al controlador", () => {
    for (const capa of capasDeAtril()) {
      const { status, avanzado } = guardarMiddleware(capa);
      assert.equal(status.codigo, 403, `La ruta ${capa.route!.path} no rechazó al Gerente`);
      assert.equal(avanzado, false, `La ruta ${capa.route!.path} dejó pasar al Gerente`);
    }
  });

  it("deja pasar al Administrador", () => {
    for (const capa of capasDeAtril()) {
      const res = {
        status() {
          return this;
        },
        json() {
          return this;
        },
      } as unknown as Response;
      let avanzado = false;
      const next: NextFunction = () => {
        avanzado = true;
      };
      capa.route!.stack[0].handle({ user: { rol: "1" } } as unknown as Request, res, next);
      assert.equal(avanzado, true, `La ruta ${capa.route!.path} no dejó pasar al Administrador`);
    }
  });
});

describe("Emisión desde el atril", () => {
  const sedeConfig = () =>
    Object.assign(new TurnoSedeConfig(), {
      headquarterId: 7,
      slug: "sede-norte",
      isEnabled: true,
      latitude: 4.7,
      longitude: -74.1,
      geoRadiusMeters: 150,
      headquarter: { id: 7, name: "Sede Norte" },
    });

  function montarController() {
    const estado: { codigo?: number; cuerpo?: unknown; cookies: Record<string, unknown> } = { cookies: {} };
    const res = {
      status(codigo: number) {
        estado.codigo = codigo;
        return this;
      },
      json(cuerpo: unknown) {
        estado.cuerpo = cuerpo;
        return this;
      },
      cookie(nombre: string, valor: string, opciones?: unknown) {
        estado.cookies[nombre] = { valor, opciones };
        return this;
      },
    } as unknown as Response;
    const errores: Error[] = [];
    const next: NextFunction = (error?: unknown) => {
      if (error) errores.push(error as Error);
    };
    return { estado, res, errores, next };
  }

  async function montarEmision(t: TestContext, opciones: { atril: boolean; slug?: string }) {
    const geoValidado: unknown[] = [];
    t.mock.method(TurnoGeoService, "validateRequest", (input: unknown) => {
      geoValidado.push(input);
    });
    const emisiones: unknown[] = [];
    t.mock.method(TurnoIssuanceService, "issue", async (input: unknown) => {
      emisiones.push(input);
      return {
        created: true,
        turno: Object.assign(new Turno(), {
          id: 9,
          ticketToken: "tok",
          ticketCode: "G001",
          priority: TurnoPriority.GENERAL,
          dailyNumber: 1,
          status: TurnoStatus.PENDIENTE,
          createdAt: new Date(),
          classification: { code: "ASIGNACION_CITAS" },
          floor: null,
        }),
        service: { id: 2, name: "Consulta externa" },
      };
    });
    t.mock.method(TurnoSedeConfig, "findOne", async () => sedeConfig());
    t.mock.method(TurnoServiceCoverageService, "getQueueServiceIds", async () => [2]);
    t.mock.method(Turno, "find", async () => []);
    t.mock.method(SesionAtencion, "count", async () => 0);
    t.mock.method(TurnoSocketService, "notificarAvanceCola", async () => undefined);
    t.mock.method(TurnoQueueService, "getNextDailyNumber", async () => 1);

    const req = {
      body: {
        slug: opciones.slug ?? "sede-norte",
        classification: "ASIGNACION_CITAS",
        serviceId: 2,
        documentNumber: "123456",
        documentTypeId: 1,
        name: "Paciente",
        phoneNumber: "3000000000",
      },
      cookies: opciones.atril ? { turno_atril_token: "token-valido" } : {},
      ip: IP_ATRIL,
    } as unknown as Request;

    return { req, geoValidado, emisiones };
  }

  it("emite sin coordenadas cuando la credencial del atril es válida", async (t) => {
    t.mock.method(TurnoAtrilService, "resolveByToken", async () => vinculacionVigente());
    const { req, geoValidado, emisiones } = await montarEmision(t, { atril: true });
    const { estado, res, errores, next } = montarController();

    await TurnosPublicController.emitirTicket(req, res, next);

    assert.equal(errores.length, 0);
    assert.equal(estado.codigo, 201);
    // La validación geográfica no se invoca para el atril.
    assert.equal(geoValidado.length, 0);
    assert.equal(emisiones.length, 1);
    const emision = emisiones[0] as Record<string, unknown>;
    assert.equal(emision.issueChannel, TurnoIssueChannel.ATRILE);
    assert.equal(emision.headquarterId, 7);
    // La respuesta es la misma que en la pasarela pública.
    assert.equal((estado.cuerpo as Record<string, unknown>).ticketCode, "G001");
  });

  it("exige coordenadas cuando no hay credencial de atril", async (t) => {
    t.mock.method(TurnoAtrilService, "resolveByToken", async () => assert.fail("No debe resolver credencial sin cookie"));
    const { req, geoValidado, emisiones } = await montarEmision(t, { atril: false });
    const { estado, res, errores, next } = montarController();

    await TurnosPublicController.emitirTicket(req, res, next);

    assert.equal(errores.length, 0);
    assert.equal(estado.codigo, 201);
    assert.equal(geoValidado.length, 1);
    assert.equal((emisiones[0] as Record<string, unknown>).issueChannel, TurnoIssueChannel.PUBLIC);
  });

  it("rechaza con 400 las coordenadas ausentes en la pasarela pública", async (t) => {
    // Validación geográfica real: exige coordenadas sin credencial de atril.
    t.mock.method(TurnoAtrilService, "resolveByToken", async () => assert.fail("No debe resolver credencial sin cookie"));
    t.mock.method(TurnoIssuanceService, "issue", async () => assert.fail("No debe emitir sin coordenadas"));
    t.mock.method(TurnoSedeConfig, "findOne", async () => sedeConfig());
    const req = {
      body: {
        slug: "sede-norte",
        classification: "ASIGNACION_CITAS",
        serviceId: 2,
        documentNumber: "123456",
        documentTypeId: 1,
        name: "Paciente",
        phoneNumber: "3000000000",
      },
      cookies: {},
      ip: IP_ATRIL,
    } as unknown as Request;
    const { res, errores, next } = montarController();

    await TurnosPublicController.emitirTicket(req, res, next);

    assert.equal(errores.length, 1);
    assert.ok(errores[0] instanceof BadRequestError);
    assert.match(errores[0].message, /coordenadas/i);
  });

  it("renueva la cookie de credencial en cada emisión para que no caduque", async (t) => {
    t.mock.method(TurnoAtrilService, "resolveByToken", async () => vinculacionVigente());
    const { req } = await montarEmision(t, { atril: true });
    const { estado, res, next } = montarController();

    await TurnosPublicController.emitirTicket(req, res, next);

    assert.equal(estado.codigo, 201);
    const cookie = estado.cookies.turno_atril_token as { valor: string; opciones: Record<string, unknown> };
    assert.equal(cookie.valor, "token-valido");
    // La cookie es persistente y HttpOnly: sobrevive al cierre del navegador.
    assert.equal(cookie.opciones.httpOnly, true);
    assert.ok((cookie.opciones.maxAge as number) > 0);
  });

  it("rechaza con 403 cuando la credencial está presente pero no resuelve", async (t) => {
    t.mock.method(TurnoAtrilService, "resolveByToken", async () => null);
    const { req, geoValidado } = await montarEmision(t, { atril: true });
    const { errores, res, next } = montarController();

    await TurnosPublicController.emitirTicket(req, res, next);

    assert.equal(errores.length, 1);
    assert.ok(errores[0] instanceof ForbiddenError);
    assert.equal(geoValidado.length, 0);
  });

  it("rechaza con 400 cuando el slug no corresponde a la sede vinculada", async (t) => {
    t.mock.method(TurnoAtrilService, "resolveByToken", async () => vinculacionVigente());
    const { req, geoValidado } = await montarEmision(t, { atril: true, slug: "otra-sede" });
    const { errores, res, next } = montarController();

    await TurnosPublicController.emitirTicket(req, res, next);

    assert.equal(errores.length, 1);
    assert.ok(errores[0] instanceof BadRequestError);
    assert.equal(geoValidado.length, 0);
  });

  it("rechaza con 404 cuando la sede del atril tiene deshabilitada la emisión", async (t) => {
    t.mock.method(TurnoAtrilService, "resolveByToken", async () => vinculacionVigente());
    t.mock.method(TurnoIssuanceService, "issue", async () => assert.fail("No debe emitir"));
    t.mock.method(TurnoSedeConfig, "findOne", async () => null);
    const req = {
      body: {
        slug: "sede-norte",
        classification: "ASIGNACION_CITAS",
        serviceId: 2,
        documentNumber: "123456",
        documentTypeId: 1,
        name: "Paciente",
        phoneNumber: "3000000000",
      },
      cookies: { turno_atril_token: "token-valido" },
      ip: IP_ATRIL,
    } as unknown as Request;
    const { res, errores, next } = montarController();

    await TurnosPublicController.emitirTicket(req, res, next);

    assert.equal(errores.length, 1);
    assert.ok(errores[0] instanceof NotFoundError);
  });

  it("devuelve el mismo 409 de turno activo por los dos canales", async (t) => {
    const turnoActivo = Object.assign(new Turno(), {
      id: 4,
      ticketToken: "tok-activo",
      ticketCode: "G004",
      priority: TurnoPriority.GENERAL,
      dailyNumber: 4,
      status: TurnoStatus.PENDIENTE,
      createdAt: new Date(),
      service: { id: 2, name: "Consulta externa" },
      headquarter: { id: 7, name: "Sede Norte" },
      floor: null,
    });
    t.mock.method(TurnoIssuanceService, "issue", async () => ({
      created: false,
      turno: turnoActivo,
      service: { id: 2, name: "Consulta externa" },
    }));
    t.mock.method(TurnoGeoService, "validateRequest", () => undefined);
    t.mock.method(TurnoSedeConfig, "findOne", async () => sedeConfig());
    t.mock.method(TurnoAtrilService, "resolveByToken", async () => vinculacionVigente());

    const cuerpo = (atril: boolean) => {
      const req = {
        body: {
          slug: "sede-norte",
          classification: "ASIGNACION_CITAS",
          serviceId: 2,
          documentNumber: "123456",
          documentTypeId: 1,
          name: "Paciente",
          phoneNumber: "3000000000",
        },
        cookies: atril ? { turno_atril_token: "token-valido" } : {},
        ip: IP_ATRIL,
      } as unknown as Request;
      const { estado, res, errores, next } = montarController();
      return TurnosPublicController.emitirTicket(req, res, next).then(() => ({ estado, errores }));
    };

    const porAtril = await cuerpo(true);
    const porPublico = await cuerpo(false);

    assert.deepEqual(porAtril.errores.map((error) => error.message), []);
    assert.deepEqual(porPublico.errores.map((error) => error.message), []);
    assert.equal(porAtril.estado.codigo, 409);
    assert.equal(porPublico.estado.codigo, 409);
    assert.deepEqual(porAtril.estado.cuerpo, porPublico.estado.cuerpo);
    assert.ok((porAtril.estado.cuerpo as Record<string, unknown>).activeTicket);
  });
});

describe("Canal de emisión registrado", () => {
  it("guarda issueChannel en el turno y en la nota de seguimiento", async (t) => {
    const guardados: object[] = [];
    const manager = {
      findOne: async (entity: unknown) => {
        if (entity === TurnoClassification) return { id: 8, code: "ASIGNACION_CITAS", isActive: true };
        if (entity === Pacientes) return { id: 7, documentNumber: "123456", documentTypeId: 1 };
        if (entity === TurnoSedeConfig) return { headquarterId: 7 };
        if (entity === Sedes) return { id: 7 };
        if (entity === ServicioAtencion) return { id: 2, status: true };
        if (entity === Turno) return null;
        assert.fail("Entidad inesperada");
      },
      find: async (entity: unknown) =>
        entity === TurnoSiteClassification
          ? [{ classificationId: 8, opensAt: null, closesAt: null }]
          : [{ serviceId: 2 }],
      create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
      save: async (entity: object) => {
        guardados.push(entity);
        return entity;
      },
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({
      manager: { transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager) },
    } as unknown as Repository<Turno>));
    t.mock.method(TurnoQueueService, "getNextDailyNumber", async () => 1);

    await TurnoIssuanceService.issue({
      headquarterId: 7,
      serviceId: 2,
      priority: TurnoPriority.GENERAL,
      classification: "ASIGNACION_CITAS",
      documentNumber: "123456",
      issueChannel: TurnoIssueChannel.ATRILE,
    });

    const turno = guardados.find((entity): entity is Turno => entity instanceof Turno);
    assert.ok(turno);
    assert.equal(turno.issueChannel, TurnoIssueChannel.ATRILE);
    const tracking = guardados.find((entity): entity is TurnoTracking => entity instanceof TurnoTracking);
    assert.ok(tracking);
    assert.equal(tracking.notes, "Turno creado desde atril");
  });
});

describe("Esquema de atril", () => {
  it("crea las tablas en inglés con la unicidad de sede y el canal de emisión", async (t) => {
    const source = new DataSource({
      type: "mysql", database: "test",
      entities: [__dirname + "/../../../**/entities/*{.ts,.js}"],
    });
    await source["buildMetadatas"]();

    const link = source.getMetadata(TurnoAtrilLink);
    assert.equal(link.tableName, "turno_atril_links");
    const unique = link.indices.find((index) => index.isUnique);
    assert.deepEqual((unique as { columns?: { databaseName: string }[] } | undefined)?.columns?.map((column) => column.databaseName), ["headquarter_id"]);
    assert.ok(link.columns.find((column) => column.databaseName === "device_token_hash"));
    assert.ok(link.columns.find((column) => column.databaseName === "ip_address"));

    const request = source.getMetadata(TurnoAtrilRequest);
    assert.equal(request.tableName, "turno_atril_requests");
    assert.ok(request.columns.find((column) => column.databaseName === "code_hash"));
    // El código nunca se persiste en claro.
    assert.equal(request.columns.find((column) => column.databaseName === "code"), undefined);

    const event = source.getMetadata(TurnoAtrilEvent);
    assert.equal(event.tableName, "turno_atril_events");

    const turno = source.getMetadata(Turno);
    const canal = turno.columns.find((column) => column.databaseName === "issue_channel");
    assert.ok(canal);
    assert.deepEqual(canal.enum, ["PUBLIC", "ATRILE"]);

    const statements: string[] = [];
    const runner = source.createQueryRunner();
    runner.enableSqlMemory();
    t.mock.method(runner, "query", async (sql: string) => {
      statements.push(sql);
    });
    await new AddTurnoAtril1796320877525().up(runner);
    const memory = runner.getMemorySql().upQueries;
    const tablas = memory.map((query) => query.query).join("\n");
    assert.match(tablas, /UNIQUE INDEX `uq_turno_atril_links_site` \(`headquarter_id`\)/);
    assert.match(tablas, /REFERENCES `headquarters` \(`id`\)/);
    assert.match(tablas, /REFERENCES `users` \(`id`\)/);
    assert.match(tablas, /CREATE TABLE `turno_atril_requests`/);
    assert.match(tablas, /CREATE TABLE `turno_atril_links`/);
    assert.match(tablas, /CREATE TABLE `turno_atril_events`/);
    assert.doesNotMatch(tablas, /`code` varchar/);
    assert.match(statements[0], /issue_channel/);
  });
});
