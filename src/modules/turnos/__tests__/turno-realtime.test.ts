import { describe, it, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Module } from "node:module";
import { Request, Response, NextFunction } from "express";
import { DataSource, EntityManager, FindManyOptions, FindOneOptions, FindOptionsWhere } from "typeorm";
import { Turno, TurnoPriority, TurnoStatus } from "../entities/Turno";
import { TurnoClassification } from "../entities/TurnoClassification";
import { TurnoSiteClassification } from "../entities/TurnoSiteClassification";
import { TurnoFloor } from "../entities/TurnoFloor";
import { TurnoFloorService } from "../entities/TurnoFloorService";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { SesionAtencion } from "../entities/SesionAtencion";
import { SesionAtencionServicio } from "../entities/SesionAtencionServicio";
import { ModuloAtencion } from "../entities/ModuloAtencion";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { Sedes } from "../../catalog/entities/sedes";
import { TipoDocumento } from "../../catalog/entities/tipo-documento";
import { Usuarios } from "../../auth/entities/usuarios";
import { TurnoTracking } from "../entities/TurnoTracking";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { TurnoIssuanceService } from "../services/turno-issuance.service";
import { TurnoQueueService } from "../services/turno-queue.service";
import { TurnoServiceCoverageService } from "../services/turno-service-coverage.service";
import { TurnoAttentionPanelService } from "../services/turno-attention-panel.service";
import { TurnoDayService } from "../services/turno-day.service";
import { TurnoTvService } from "../services/turno-tv.service";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@core/utils/custom-errors";

// Aislar el servidor HTTP: estas pruebas no abren puertos ni conectan a la base de datos.
const events: Array<{ room: string; event: string; payload: Record<string, unknown> }> = [];
const appPath = require.resolve("../../../app");
const previousApp = require.cache[appPath];
const appStub = new Module(appPath);
appStub.exports = { io: { to: (room: string) => ({
  emit: (event: string, payload: Record<string, unknown>) => events.push({ room, event, payload }),
}) } };
require.cache[appPath] = appStub;
const { TurnoSocketService } = require("../services/turno-socket.service") as typeof import("../services/turno-socket.service");
const { TurnosPublicController } = require("../controllers/turnos-public.controller") as typeof import("../controllers/turnos-public.controller");
const { TurnosAtencionController } = require("../controllers/turnos-atencion.controller") as typeof import("../controllers/turnos-atencion.controller");
if (previousApp) require.cache[appPath] = previousApp;
else delete require.cache[appPath];

function responseHarness() {
  let status = 200;
  let body: Record<string, unknown> = {};
  const errors: unknown[] = [];
  const response = {
    status: (value: number) => { status = value; return response; },
    json: (value: Record<string, unknown>) => { body = value; return response; },
  } as Response;
  return { response, next: ((error: unknown) => errors.push(error)) as NextFunction,
    errors, get status() { return status; }, get body() { return body; } };
}

async function runConcurrentTurnCalls(
  t: TestContext,
  sessions: SesionAtencion[],
  turns: Turno[],
  requestedUserIds: number[] = sessions.map(({ userId }) => userId),
  requestedTurnId?: number,
) {
  let transactionQueue = Promise.resolve();
  const manager = {
    findOne: async (entity: unknown, options: { where: Record<string, unknown> }) => {
      if (entity === Sedes) return { id: options.where.id };
      if (entity === SesionAtencion) return sessions.find(({ id }) => id === options.where.id) ?? null;
      if (entity === ModuloAtencion) {
        return sessions.find(({ moduloId }) => moduloId === options.where.id)?.modulo ?? null;
      }
      if (entity === Turno && options.where.currentUserId !== undefined) {
        return turns.find((turn) => turn.currentUserId === options.where.currentUserId &&
          [TurnoStatus.LLAMADO, TurnoStatus.EN_ATENCION].includes(turn.status)) ?? null;
      }
      if (entity === Turno && options.where.id !== undefined) {
        return turns.find(({ id }) => id === options.where.id) ?? null;
      }
      return null;
    },
    find: async (entity: unknown, options: { where: { sesionId: number } }) => entity === SesionAtencionServicio
      ? sessions.find(({ id }) => id === options.where.sesionId)?.serviciosAsignados ?? []
      : [],
    create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
    save: async (entity: object) => entity,
  };
  t.mock.method(SesionAtencion, "findOne", async (options: { where: { userId: number } }) =>
    sessions.find(({ userId }) => userId === options.where.userId) ?? null,
  );
  t.mock.method(Turno, "getRepository", () => ({ manager: {
    transaction: async (_isolation: string, work: (transactionManager: typeof manager) => unknown) => {
      const previous = transactionQueue;
      let release = () => {};
      transactionQueue = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try {
        return await work(manager);
      } finally {
        release();
      }
    },
  } }));
  t.mock.method(TurnoQueueService, "getNextInQueue", async (
    _manager: EntityManager,
    headquarterId: number,
    serviceIds: number[],
    floorId: number | null,
    turnoId?: number,
  ) => turns
    .filter((turn) => turn.headquarterId === headquarterId &&
      serviceIds.includes(turn.serviceId) &&
      (turn.floorId ?? null) === floorId &&
      (turnoId === undefined || turn.id === turnoId) &&
      turn.status === TurnoStatus.PENDIENTE)
    .sort(TurnoQueueService.compareQueueOrder)[0] ?? null,
  );
  t.mock.method(TurnoSocketService, "emitTurnoLlamado", () => undefined);
  t.mock.method(TurnoSocketService, "notificarAvanceCola", async () => undefined);

  return Promise.all(requestedUserIds.map(async (userId) => {
    const harness = responseHarness();
    await TurnosAtencionController.ejecutarAccion(
      { user: { id: userId }, body: { action: "LLAMAR", turnoId: requestedTurnId } } as unknown as Request,
      harness.response,
      harness.next,
    );
    return harness;
  }));
}

describe("Eventos de integración pública", () => {
  it("la configuración pública solo incluye servicios asignados y activos", async (t) => {
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ headquarterId: 1, slug: "sede", headquarter: { name: "Sede" } }));
    t.mock.method(TurnoSedeServicio, "find", async () => [{ serviceId: 2 }, { serviceId: 8 }]);
    t.mock.method(ServicioAtencion, "find", async (options: { where: { id?: unknown; status: boolean } }) => {
      assert.ok(options.where.id);
      assert.equal(options.where.status, true);
      return [
        { id: 2, name: "Medicina", code: null },
        { id: 8, name: "Confirmación de citas", code: "CONFIRMACION_CITAS" },
      ];
    });
    t.mock.method(TipoDocumento, "find", async () => []);
    t.mock.method(TurnoSiteClassification, "find", async () => [
      { classificationId: 4, opensAt: null, closesAt: null },
      { classificationId: 5, opensAt: null, closesAt: null },
    ]);
    t.mock.method(TurnoClassification, "find", async (options: { where: { isActive: boolean } }) => {
      assert.equal(options.where.isActive, true);
      return [
        { id: 4, code: "AUTORIZACIONES", name: "Autorizaciones", isActive: true },
        { id: 5, code: "CONFIRMACION_CITAS", name: "Confirmación de citas", isActive: true },
      ];
    });
    const harness = responseHarness();

    await TurnosPublicController.getSedeConfig({ params: { slug: "sede" } } as unknown as Request, harness.response, harness.next);

    assert.deepEqual(harness.errors, []);
    assert.deepEqual(harness.body.services, [{ id: 2, name: "Medicina" }]);
    assert.deepEqual(harness.body.classifications, [
      {
        code: "AUTORIZACIONES",
        name: "Autorizaciones",
        requiresServiceSelection: true,
      },
      {
        code: "CONFIRMACION_CITAS",
        name: "Confirmación de citas",
        requiresServiceSelection: false,
      },
    ]);
  });

  it("devuelve una lista pública vacía cuando no hay asignaciones para la sede", async (t) => {
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ headquarterId: 1, slug: "sede", headquarter: { name: "Sede" } }));
    t.mock.method(TurnoSedeServicio, "find", async () => []);
    t.mock.method(ServicioAtencion, "find", async () => assert.fail("No debe consultar el catálogo global sin asignaciones"));
    t.mock.method(TipoDocumento, "find", async () => []);
    t.mock.method(TurnoSiteClassification, "find", async () => []);
    t.mock.method(TurnoClassification, "find", async () => []);
    const harness = responseHarness();

    await TurnosPublicController.getSedeConfig({ params: { slug: "sede" } } as unknown as Request, harness.response, harness.next);

    assert.deepEqual(harness.errors, []);
    assert.deepEqual(harness.body.services, []);
  });

  it("solo ofrece servicios con emisión abierta cuando la sede enruta por piso", async (t) => {
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ headquarterId: 7, slug: "torre", isFloorRoutingEnabled: true }));
    t.mock.method(TurnoSedeServicio, "find", async () => [{ serviceId: 2 }, { serviceId: 8 }]);
    t.mock.method(ServicioAtencion, "find", async () => [
      { id: 2, name: "Consultas", code: null },
      { id: 8, name: "Confirmación de citas", code: "CONFIRMACION_CITAS" },
    ]);
    t.mock.method(TurnoFloorService, "find", async (options: { where: { headquarterId: number } }) => {
      assert.equal(options.where.headquarterId, 7);
      return [{ serviceId: 2, opensAt: null, closesAt: null }];
    });
    t.mock.method(TipoDocumento, "find", async () => []);
    t.mock.method(TurnoSiteClassification, "find", async () => [
      { classificationId: 5, opensAt: null, closesAt: null },
    ]);
    t.mock.method(TurnoClassification, "find", async () => [{
      code: "CONFIRMACION_CITAS",
      name: "Confirmación de citas",
    }]);
    const harness = responseHarness();

    await TurnosPublicController.getSedeConfig({ params: { slug: "torre" } } as unknown as Request, harness.response, harness.next);

    assert.deepEqual(harness.errors, []);
    assert.deepEqual(harness.body.services, [{ id: 2, name: "Consultas" }]);
    assert.deepEqual(harness.body.classifications, []);
  });

  it("devuelve hasta cinco próximos por antigüedad sin atribuir orden global de despacho", async (t) => {
    const now = new Date();
    const pending = [
      Object.assign(new Turno(), { id: 1, ticketCode: "G-001", priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, serviceId: 2, createdAt: new Date(now.getTime() - 5000) }),
      Object.assign(new Turno(), { id: 2, ticketCode: "G-002", priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, serviceId: 2, createdAt: new Date(now.getTime() - 4000) }),
      Object.assign(new Turno(), { id: 3, ticketCode: "P-003", priority: TurnoPriority.PRIORITARIO, status: TurnoStatus.PENDIENTE, serviceId: 2, createdAt: new Date(now.getTime() - 3000) }),
      Object.assign(new Turno(), { id: 4, ticketCode: "G-004", priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, serviceId: 2, createdAt: new Date(now.getTime() - 2000) }),
      Object.assign(new Turno(), { id: 5, ticketCode: "G-005", priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, serviceId: 2, createdAt: new Date(now.getTime() - 1000) }),
      Object.assign(new Turno(), { id: 6, ticketCode: "G-006", priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, serviceId: 2, createdAt: now }),
    ];
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ headquarterId: 1, slug: "sede", headquarter: { name: "Sede" } }));
    t.mock.method(Turno, "find", async (options: FindManyOptions<Turno>) =>
      Array.isArray(options.where) ? pending : []
    );
    t.mock.method(TurnoTvService, "getRecentCalls", async () => []);
    const harness = responseHarness();
    await TurnosPublicController.getTvEstado({ params: { slug: "sede" } } as unknown as Request, harness.response, harness.next);
    assert.deepEqual(harness.errors, []);
    const upcoming = harness.body.upcomingTurns as Array<Record<string, unknown>>;
    assert.deepEqual(upcoming.map(({ ticketCode }) => ticketCode), ["G-001", "G-002", "P-003", "G-004", "G-005"]);
    assert.deepEqual(Object.keys(upcoming[0]).sort(), ["ticketCode", "turnoId"]);
    assert.equal(harness.body.floor, null);
    assert.equal(harness.body.tvRoom, "sede_1_tv");
    assert.deepEqual(harness.body.recentCalls, []);
  });

  it("expone los llamados históricos de la sede y conserva la fecha del último llamado", async (t) => {
    const range = TurnoDayService.getRange(new Date("2026-11-25T01:00:00.000Z"));
    const lastCall = new Date("2026-11-24T23:30:00.000Z");
    const earlierCall = new Date("2026-11-24T22:00:00.000Z");
    t.mock.method(TurnoDayService, "getRange", () => range);
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ headquarterId: 7, slug: "sede" }));
    // Construye y transforma la consulta real de TypeORM sin conectarse a MySQL.
    const source = new DataSource({
      type: "mysql",
      database: "test",
      entities: [__dirname + "/../../../**/entities/*{.ts,.js}"],
    });
    await source["buildMetadatas"]();
    t.mock.method(Turno, "find", async (options: FindManyOptions<Turno>) => {
      if (!options.relations) return [];
      const sql = source.createQueryBuilder(Turno, "active").setFindOptions(options).getSql();
      assert.match(sql, /`active__active_patient`\.`name`/);
      assert.doesNotMatch(sql, /document_number|phone_number|email/);
      return [{
        id: 1, ticketCode: "G-001", status: TurnoStatus.LLAMADO,
        patient: { name: "  María\tJosé  Pérez Gómez ", documentNumber: "123456" },
      }];
    });
    const runner = source.createQueryRunner();
    const queryMock = t.mock.method(runner, "query", async (sql: string, parameters: unknown[]) => {
      assert.match(sql, /`turno`\.`headquarter_id` = \?/);
      assert.match(sql, /`tracking`\.`status` = \? AND `tracking`\.`created_at` BETWEEN \? AND \?/);
      assert.match(sql, /`tracking`\.`id` = \(SELECT `recent`\.`id` AS `recent_id` FROM `turno_tracking` `recent`/);
      assert.match(sql, /WHERE `recent`\.`turno_id` = `tracking`\.`turno_id` AND `recent`\.`status` = \? AND `recent`\.`created_at` BETWEEN \? AND \?/);
      assert.match(sql, /ORDER BY `recent`\.`created_at` DESC, `recent_id` DESC LIMIT 1\)/);
      assert.match(sql, /LEFT JOIN `turnos_modulos` `modulo` ON `modulo`\.`id`=`tracking`\.`modulo_id`/);
      assert.match(sql, /`patient`\.`name` AS `patient_name`/);
      assert.doesNotMatch(sql, /document_number|phone_number|email/);
      assert.match(sql, /ORDER BY `tracking_created_at` DESC, `tracking_id` DESC LIMIT 5$/);
      assert.deepEqual(parameters, [7, TurnoStatus.LLAMADO, range.start, range.end, TurnoStatus.LLAMADO, range.start, range.end]);
      assert.equal(range.start.toISOString(), "2026-11-24T05:00:00.000Z");
      assert.equal(range.end.toISOString(), "2026-11-25T04:59:59.999Z");
      return { records: [
        { tracking_id: 9, tracking_created_at: lastCall, turno_id: 1, turno_ticket_code: "G-001", modulo_id: 2, modulo_code: "M02", modulo_name: "Módulo 2", patient_id: 6, patient_name: "María José Pérez Gómez" },
        { tracking_id: 4, tracking_created_at: earlierCall, turno_id: 2, turno_ticket_code: "P-002", modulo_id: null, modulo_code: null, modulo_name: null, patient_id: null, patient_name: null },
      ] };
    });
    t.mock.method(TurnoTracking, "createQueryBuilder", (alias: string) =>
      source.createQueryBuilder(TurnoTracking, alias, runner),
    );
    const harness = responseHarness();

    await TurnosPublicController.getTvEstado({ params: { slug: "sede" } } as unknown as Request, harness.response, harness.next);

    assert.deepEqual(harness.errors, []);
    assert.equal(queryMock.mock.callCount(), 1);
    const [activeTurn] = harness.body.activeTurns as Array<Record<string, unknown>>;
    assert.equal(activeTurn.patientDisplayName, "María Pérez");
    assert.ok(!("patient" in activeTurn));
    assert.deepEqual(JSON.parse(JSON.stringify(harness.body.recentCalls)), [
      { ticketCode: "G-001", patientDisplayName: "María Pérez", moduloCode: "M02", moduloName: "Módulo 2", announcementAudioUrl: null, calledAt: lastCall.toISOString() },
      { ticketCode: "P-002", patientDisplayName: "", moduloCode: "", moduloName: "", announcementAudioUrl: null, calledAt: earlierCall.toISOString() },
    ]);
  });

  it("aísla activos, próximos e historial por el piso de la pantalla", async (t) => {
    const range = TurnoDayService.getRange(new Date("2026-11-30T15:00:00.000Z"));
    const floor = { id: 22, code: "2", name: "Piso 2" };
    const active = Object.assign(new Turno(), {
      id: 9, ticketCode: "G-009", priority: TurnoPriority.GENERAL, status: TurnoStatus.LLAMADO,
      calledAt: new Date("2026-11-30T14:00:00Z"), floorId: floor.id,
      patient: { name: "Ana María López" },
      currentModulo: { code: "M2", name: "Módulo 2" },
      currentUser: { name: "Asesor" },
      service: { name: "Medicina" },
    });
    const pending = [
      Object.assign(new Turno(), { id: 1, ticketCode: "G-001", priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, floorId: floor.id, createdAt: new Date("2026-11-30T13:00:00Z") }),
      Object.assign(new Turno(), { id: 2, ticketCode: "G-002", priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, floorId: floor.id, createdAt: new Date("2026-11-30T12:00:00Z"), queueEnteredAt: new Date("2026-11-30T14:30:00Z") }),
    ];
    t.mock.method(TurnoDayService, "getRange", () => range);
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({
      headquarterId: 7, slug: "torre", isFloorRoutingEnabled: true, headquarter: { name: "Torre" },
    }));
    t.mock.method(TurnoFloor, "findOne", async (options: { where: { id: number; headquarterId: number } }) => {
      assert.deepEqual(options.where, { id: floor.id, headquarterId: 7 });
      return floor;
    });
    t.mock.method(Turno, "find", async (options: FindManyOptions<Turno>) => {
      if (Array.isArray(options.where)) {
        assert.ok(options.where.every((where) => where.floorId === floor.id));
        assert.ok(options.where.every((where) => where.status === TurnoStatus.PENDIENTE));
        return pending;
      }
      assert.equal((options.where as Record<string, unknown>).floorId, floor.id);
      return [active];
    });
    const recentCalls = t.mock.method(TurnoTvService, "getRecentCalls",
      async (headquarterId: number, _range: unknown, floorId: number) => {
        assert.deepEqual([headquarterId, floorId], [7, floor.id]);
        return [];
      });
    const harness = responseHarness();

    await TurnosPublicController.getTvEstado(
      { params: { slug: "torre" }, query: { floorId: String(floor.id) } } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.deepEqual(harness.errors, []);
    assert.deepEqual(harness.body.floor, floor);
    assert.equal(harness.body.tvRoom, "sede_7_floor_22_tv");
    assert.equal((harness.body.activeTurns as Array<Record<string, unknown>>)[0].patientDisplayName, "Ana López");
    // La antigüedad del turno transferido cuenta desde su ingreso a la cola del piso.
    assert.deepEqual(
      (harness.body.upcomingTurns as Array<Record<string, unknown>>).map(({ ticketCode }) => ticketCode),
      ["G-001", "G-002"],
    );
    assert.equal(recentCalls.mock.callCount(), 1);
  });

  it("exige el piso de la pantalla cuando la sede opera por pisos", async (t) => {
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({
      headquarterId: 7, slug: "torre", isFloorRoutingEnabled: true,
    }));
    const find = t.mock.method(Turno, "find", async () => assert.fail("No debe consultar turnos sin piso"));
    const harness = responseHarness();

    await TurnosPublicController.getTvEstado(
      { params: { slug: "torre" }, query: {} } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.ok(harness.errors[0] instanceof BadRequestError);
    assert.match((harness.errors[0] as Error).message, /floorId/);
    assert.equal(find.mock.callCount(), 0);
  });

  it("rechaza un piso que no pertenece a la sede de la pantalla", async (t) => {
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({
      headquarterId: 7, slug: "torre", isFloorRoutingEnabled: true,
    }));
    t.mock.method(TurnoFloor, "findOne", async () => null);
    const find = t.mock.method(Turno, "find", async () => assert.fail("No debe consultar turnos de otro piso"));
    const harness = responseHarness();

    await TurnosPublicController.getTvEstado(
      { params: { slug: "torre" }, query: { floorId: "99" } } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.ok(harness.errors[0] instanceof NotFoundError);
    assert.equal(find.mock.callCount(), 0);
  });

  it("filtra el historial de TV por el piso donde ocurrió cada llamado", async (t) => {
    const range = TurnoDayService.getRange(new Date("2026-11-30T15:00:00.000Z"));
    const source = new DataSource({
      type: "mysql",
      database: "test",
      entities: [__dirname + "/../../../**/entities/*{.ts,.js}"],
    });
    await source["buildMetadatas"]();
    const runner = source.createQueryRunner();
    t.mock.method(TurnoTracking, "createQueryBuilder", (alias: string) =>
      source.createQueryBuilder(TurnoTracking, alias, runner),
    );
    const query = t.mock.method(runner, "query", async (sql: string, parameters: unknown[]) => {
      assert.match(sql, /`tracking`\.`floor_id` = \?/);
      assert.match(sql, /`recent`\.`floor_id` = \?/);
      assert.deepEqual(parameters, [7, TurnoStatus.LLAMADO, range.start, range.end, 22,
        TurnoStatus.LLAMADO, range.start, range.end, 22]);
      return { records: [] };
    });

    assert.deepEqual(await TurnoTvService.getRecentCalls(7, range, 22), []);
    assert.equal(query.mock.callCount(), 1);
  });

  it("abrevia por primera y tercera palabra y conserva los nombres cortos", () => {
    assert.equal(TurnoTvService.getPatientDisplayName("María José Pérez"), "María Pérez");
    assert.equal(TurnoTvService.getPatientDisplayName("Ana Pérez Gómez"), "Ana Gómez");
    assert.equal(TurnoTvService.getPatientDisplayName("Ana Pérez"), "Ana Pérez");
    assert.equal(TurnoTvService.getPatientDisplayName("Ana"), "Ana");
    assert.equal(TurnoTvService.getPatientDisplayName(" \t "), "");
  });

  it("no consulta los llamados si la sede de TV no existe o está deshabilitada", async (t) => {
    t.mock.method(TurnoSedeConfig, "findOne", async () => null);
    const recentCalls = t.mock.method(TurnoTvService, "getRecentCalls", async () => []);
    const harness = responseHarness();

    await TurnosPublicController.getTvEstado({ params: { slug: "sede" } } as unknown as Request, harness.response, harness.next);

    assert.equal(harness.errors.length, 1);
    assert.ok(harness.errors[0] instanceof NotFoundError);
    assert.equal(recentCalls.mock.callCount(), 0);
  });

  it("calcula cobertura con servicios asignados a sede y módulos activos", async (t) => {
    t.mock.method(TurnoSedeServicio, "find", async () => [
      { serviceId: 1, service: { status: true } },
      { serviceId: 2, service: { status: true } },
      { serviceId: 99, service: { status: false } },
    ]);
    t.mock.method(ModuloAtencion, "find", async () => [{ id: 10 }, { id: 11 }]);
    t.mock.method(SesionAtencion, "find", async () => [
      { moduloId: 10, modulo: { isActive: true }, serviciosAsignados: [{ serviceId: 1 }, { serviceId: 2 }] },
      { moduloId: 11, modulo: { isActive: true }, serviciosAsignados: [{ serviceId: 1 }, { serviceId: 2 }] },
    ]);

    assert.equal(await TurnoServiceCoverageService.hasCompleteCoverage(4), true);
  });

  it("no considera cobertura completa si un módulo no atiende todos los servicios", async (t) => {
    t.mock.method(TurnoSedeServicio, "find", async () => [
      { serviceId: 1, service: { status: true } },
      { serviceId: 2, service: { status: true } },
    ]);
    t.mock.method(ModuloAtencion, "find", async () => [{ id: 10 }]);
    t.mock.method(SesionAtencion, "find", async () => [
      { moduloId: 10, serviciosAsignados: [{ serviceId: 1 }] },
    ]);

    assert.equal(await TurnoServiceCoverageService.hasCompleteCoverage(4), false);
  });

  it("consulta posición de otros servicios cuando hay cobertura completa", async (t) => {
    const now = new Date();
    const ticket = Object.assign(new Turno(), {
      id: 2, ticketToken: "ticket", ticketCode: "G-002", priority: TurnoPriority.GENERAL,
      classification: { code: "ASIGNACION_CITAS" },
      status: TurnoStatus.PENDIENTE, headquarterId: 1, serviceId: 2, createdAt: now,
      callCount: 0, headquarter: { name: "Sede" }, service: { name: "Servicio B" },
      patient: { name: "Paciente", documentNumber: "123456" }, currentModulo: null,
      currentUser: null, encuesta: null,
    });
    const priorityAhead = Object.assign(new Turno(), {
      id: 1, priority: TurnoPriority.PRIORITARIO, status: TurnoStatus.PENDIENTE,
      serviceId: 1, createdAt: new Date(now.getTime() + 1000),
    });
    t.mock.method(Turno, "findOne", async () => ticket);
    t.mock.method(TurnoServiceCoverageService, "getQueueServiceIds", async (_headquarterId: number, _serviceId: number) => {
      return [1, 2];
    });
    t.mock.method(Turno, "find", async (options: { where: FindOptionsWhere<Turno>[] }) => {
      assert.ok(options.where.every((where) => where.serviceId && where.priority === undefined));
      return [priorityAhead, ticket];
    });
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ averageServiceMinutes: 10 }));
    t.mock.method(SesionAtencion, "count", async () => 1);
    const harness = responseHarness();

    await TurnosPublicController.getTicketEstado({ params: { token: "ticket" } } as unknown as Request, harness.response, harness.next);

    assert.deepEqual(harness.errors, []);
    assert.equal(harness.body.aheadCount, 1);
    assert.equal(harness.body.estimatedWaitMinutes, 10);
    assert.equal(harness.body.classification, "ASIGNACION_CITAS");
  });

  it("acota posición y capacidad al piso asignado y no estima sin asesor en ese piso", async (t) => {
    const floor = { id: 22, code: "2", name: "Piso 2" };
    const ticket = Object.assign(new Turno(), {
      id: 2, ticketToken: "ticket", ticketCode: "P-002", priority: TurnoPriority.PRIORITARIO,
      status: TurnoStatus.PENDIENTE, headquarterId: 1, serviceId: 2, createdAt: new Date(),
      floorId: floor.id, floor,
      callCount: 0, headquarter: { name: "Sede" }, service: { name: "Servicio" },
      patient: { name: "Paciente", documentNumber: "123456" }, currentModulo: null,
      currentUser: null, encuesta: null,
    });
    t.mock.method(Turno, "findOne", async () => ticket);
    t.mock.method(TurnoServiceCoverageService, "getQueueServiceIds", async (_sede: number, _service: number, floorId: number) => {
      assert.equal(floorId, floor.id);
      return [2];
    });
    t.mock.method(Turno, "find", async (options: { where: FindOptionsWhere<Turno>[] }) => {
      assert.ok(options.where.every((where) => where.floorId === floor.id && where.priority === undefined));
      return [ticket];
    });
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ averageServiceMinutes: 10 }));
    t.mock.method(SesionAtencion, "count", async (options: { where: { modulo: { floorId: number } } }) => {
      assert.equal(options.where.modulo.floorId, floor.id);
      return 0;
    });
    const harness = responseHarness();

    await TurnosPublicController.getTicketEstado({ params: { token: "ticket" } } as unknown as Request, harness.response, harness.next);

    assert.deepEqual(harness.errors, []);
    assert.equal(harness.body.aheadCount, 0);
    assert.equal(harness.body.estimatedWaitMinutes, null);
    assert.deepEqual(harness.body.floor, floor);
  });

  it("recalcula el avance de toda la cola con prioritarios primero y conserva métricas agregadas de sede", async (t) => {
    events.length = 0;
    const earlierGeneral = Object.assign(new Turno(), { id: 1, priority: TurnoPriority.GENERAL, createdAt: new Date(), ticketToken: "general", ticketCode: "G-001", status: TurnoStatus.PENDIENTE });
    const priority = Object.assign(new Turno(), { id: 2, priority: TurnoPriority.PRIORITARIO, createdAt: new Date(), ticketToken: "priority", ticketCode: "P-002", status: TurnoStatus.PENDIENTE });
    t.mock.method(TurnoServiceCoverageService, "getQueueServiceIds", async (_headquarterId: number, serviceId: number) => [serviceId]);
    t.mock.method(Turno, "find", async (options: { where: FindOptionsWhere<Turno>[] }) => {
      assert.ok(options.where.some((where) => where.createdAt));
      assert.ok(options.where.every((where) => where.priority === undefined));
      return [earlierGeneral, priority];
    });
    t.mock.method(Turno, "count", async () => 2);
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ averageServiceMinutes: 10 }));
    t.mock.method(SesionAtencion, "count", async () => 1);
    await TurnoSocketService.notificarAvanceCola(1, 2);
    assert.ok(events.some((entry) => entry.room === "sede_1" && entry.event === "cola:actualizada"));
    assert.ok(events.some((entry) => entry.room === "sede_1_tv" && entry.event === "cola:actualizada"));
    const preferential = events.find((entry) => entry.room === "ticket_priority");
    const general = events.find((entry) => entry.room === "ticket_general");
    assert.equal(preferential?.payload.aheadCount, 0);
    assert.equal(general?.payload.aheadCount, 1);
  });

  it("publica la cola vacía sin inventar actualizaciones de tickets", async (t) => {
    events.length = 0;
    t.mock.method(TurnoServiceCoverageService, "getQueueServiceIds", async (_headquarterId: number, serviceId: number) => [serviceId]);
    t.mock.method(Turno, "count", async () => 0);
    t.mock.method(Turno, "find", async () => []);
    await TurnoSocketService.notificarAvanceCola(1, 2);
    assert.equal(events.length, 2);
    assert.ok(events.every((entry) => entry.payload.pendingCount === 0));
  });

  it("limita el llamado y el rellamado a la sala de TV del piso", () => {
    events.length = 0;
    const payload = {
      turnoId: 1,
      ticketCode: "G-001",
      ticketToken: "ticket",
      priority: TurnoPriority.GENERAL,
      moduloCode: "M2",
      moduloName: "Módulo 2",
      userName: "Asesor",
      serviceName: "Medicina",
      callCount: 1,
      calledAt: new Date(),
      floorId: 22,
    };

    TurnoSocketService.emitTurnoLlamado(4, payload);
    TurnoSocketService.emitTurnoRellamado(4, { ...payload, callCount: 2 });

    assert.ok(events.some((entry) => entry.room === "sede_4" && entry.event === "turno:llamado"));
    assert.ok(events.some((entry) => entry.room === "ticket_ticket" && entry.event === "ticket:llamado"));
    assert.ok(events.some((entry) => entry.room === "sede_4_floor_22_tv" && entry.event === "turno:llamado"));
    assert.ok(events.some((entry) => entry.room === "sede_4_floor_22_tv" && entry.event === "turno:rellamado"));
    assert.ok(events.every((entry) => entry.room !== "sede_4_tv"));
  });

  it("publica las métricas de cola solo en la TV del piso", async (t) => {
    events.length = 0;
    t.mock.method(TurnoServiceCoverageService, "getQueueServiceIds", async () => []);
    const count = t.mock.method(Turno, "count", async (options: { where: FindOptionsWhere<Turno>[] }) => {
      assert.ok(options.where.every((where) => where.floorId === 22));
      return 1;
    });

    await TurnoSocketService.notificarAvanceCola(4, 2, 22);

    assert.equal(count.mock.callCount(), 2);
    assert.ok(events.some((entry) =>
      entry.room === "sede_4_floor_22_tv" &&
      entry.event === "cola:actualizada" &&
      entry.payload.floorId === 22 &&
      entry.payload.pendingCount === 1));
    assert.ok(events.every((entry) => entry.room !== "sede_4_tv"));
  });

  it("recalcula juntos los servicios con cobertura total y conserva la espera por servicio", async (t) => {
    events.length = 0;
    const now = new Date();
    const turns = [
      Object.assign(new Turno(), { id: 1, ticketToken: "service-a", ticketCode: "G-001", serviceId: 1, priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, createdAt: new Date(now.getTime() - 1000) }),
      Object.assign(new Turno(), { id: 2, ticketToken: "service-b", ticketCode: "G-002", serviceId: 2, priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, createdAt: now }),
    ];
    t.mock.method(Turno, "count", async () => 2);
    t.mock.method(TurnoServiceCoverageService, "getQueueServiceIds", async () => [1, 2]);
    t.mock.method(Turno, "find", async (options: { where: FindOptionsWhere<Turno>[] }) => {
      assert.ok(options.where.every((where) => where.serviceId), "la cola debe incluir todos los servicios activos");
      return turns;
    });
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ averageServiceMinutes: 10 }));
    t.mock.method(SesionAtencion, "count", async () => 1);

    await TurnoSocketService.notificarAvanceCola(1, 1);

    assert.equal(events.find((entry) => entry.room === "ticket_service-a")?.payload.aheadCount, 0);
    assert.equal(events.find((entry) => entry.room === "ticket_service-b")?.payload.aheadCount, 1);
    assert.equal(events.find((entry) => entry.room === "ticket_service-b")?.payload.estimatedWaitMinutes, 10);
  });

  it("recalcula todas las colas si una sesión cambia la cobertura entre servicios", async (t) => {
    const refreshed: Array<[number, number]> = [];
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ isFloorRoutingEnabled: false }));
    t.mock.method(TurnoServiceCoverageService, "getActiveAssignedServiceIds", async () => [1, 2, 3]);
    t.mock.method(TurnoServiceCoverageService, "hasCompleteCoverage", async () => false);
    t.mock.method(TurnoSocketService, "notificarAvanceCola", async (headquarterId: number, serviceId: number) => {
      refreshed.push([headquarterId, serviceId]);
    });

    await TurnoSocketService.notificarCambioSesiones(7);

    assert.equal(refreshed.length, 3);
    assert.deepEqual([...new Set(refreshed.map(([, serviceId]) => serviceId))].sort(), [1, 2, 3]);
  });

  it("la emisión dispara el recálculo después de persistir", async (t) => {
    const calls: string[] = [];
    const turno = Object.assign(new Turno(), { id: 3, priority: TurnoPriority.GENERAL, status: TurnoStatus.PENDIENTE, ticketToken: "new-ticket", createdAt: new Date(), classification: { code: "ASIGNACION_CITAS" } });
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ headquarterId: 1, latitude: 7.9, longitude: -72.5, geoRadiusMeters: 150, averageServiceMinutes: 10 }));
    t.mock.method(TurnoServiceCoverageService, "getQueueServiceIds", async (_headquarterId: number, serviceId: number) => [serviceId]);
    t.mock.method(ServicioAtencion, "findOne", async () => ({ id: 2, name: "Servicio" }));
    const service = Object.assign(new ServicioAtencion(), { id: 2, name: "Servicio" });
    t.mock.method(TurnoIssuanceService, "issue", async (input: { classification: string }) => {
      assert.equal(input.classification, " ASIGNACION_CITAS ");
      calls.push("commit");
      return { created: true, turno, service };
    });
    t.mock.method(Turno, "find", async () => [turno]);
    t.mock.method(SesionAtencion, "count", async () => 1);
    t.mock.method(TurnoSocketService, "notificarAvanceCola", async () => { calls.push("notify"); });
    const harness = responseHarness();
    await TurnosPublicController.emitirTicket({ body: {
      slug: "sede", serviceId: 2, classification: " ASIGNACION_CITAS ",
      documentNumber: "123456", documentTypeId: 1,
      name: "Paciente", phoneNumber: "3000000000", userLatitude: 7.9, userLongitude: -72.5,
    } } as Request, harness.response, harness.next);
    assert.deepEqual(harness.errors, []);
    assert.equal(harness.status, 201);
    assert.equal(harness.body.token, "new-ticket");
    assert.equal(harness.body.classification, "ASIGNACION_CITAS");
    assert.deepEqual(calls, ["commit", "notify"]);
  });

  it("emite confirmación de citas sin exigir una selección de servicio", async (t) => {
    const turno = Object.assign(new Turno(), {
      id: 3,
      serviceId: 8,
      priority: TurnoPriority.GENERAL,
      status: TurnoStatus.PENDIENTE,
      ticketToken: "confirmation-ticket",
      createdAt: new Date(),
      classification: { code: "CONFIRMACION_CITAS" },
    });
    const service = Object.assign(new ServicioAtencion(), {
      id: 8,
      code: "CONFIRMACION_CITAS",
      name: "Confirmación de citas",
    });
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({
      headquarterId: 1,
      latitude: 7.9,
      longitude: -72.5,
      geoRadiusMeters: 150,
      averageServiceMinutes: 10,
    }));
    t.mock.method(
      TurnoIssuanceService,
      "issue",
      async (issueInput: { serviceId?: unknown; classification: string }) => {
        assert.equal(issueInput.serviceId, undefined);
        assert.equal(issueInput.classification, "CONFIRMACION_CITAS");
        return { created: true, turno, service };
      },
    );
    t.mock.method(TurnoServiceCoverageService, "getQueueServiceIds", async () => [8]);
    t.mock.method(Turno, "find", async () => [turno]);
    t.mock.method(SesionAtencion, "count", async () => 1);
    t.mock.method(TurnoSocketService, "notificarAvanceCola", async () => undefined);
    const harness = responseHarness();

    await TurnosPublicController.emitirTicket({
      body: {
        slug: "sede",
        classification: "CONFIRMACION_CITAS",
        documentNumber: "123456",
        documentTypeId: 1,
        name: "Paciente",
        phoneNumber: "3000000000",
        userLatitude: 7.9,
        userLongitude: -72.5,
      },
    } as Request, harness.response, harness.next);

    assert.deepEqual(harness.errors, []);
    assert.equal(harness.status, 201);
    assert.deepEqual(harness.body.service, {
      id: 8,
      name: "Confirmación de citas",
    });
  });

  for (const classification of [undefined, null, "", "mal-formado"]) {
    it(`rechaza emisión pública sin clasificación válida (${String(classification)}) antes de guardar`, async (t) => {
      const repository = t.mock.method(Turno, "getRepository", () => assert.fail("No debe abrir la transacción"));
      t.mock.method(TurnoSedeConfig, "findOne", async () => ({ headquarterId: 1, latitude: 7.9, longitude: -72.5, geoRadiusMeters: 150 }));
      t.mock.method(ServicioAtencion, "findOne", async () => ({ id: 2, name: "Servicio" }));
      const harness = responseHarness();

      await TurnosPublicController.emitirTicket({ body: {
        slug: "sede", serviceId: 2, classification, documentNumber: "123456",
        documentTypeId: 1, name: "Paciente", phoneNumber: "3000000000", userLatitude: 7.9, userLongitude: -72.5,
      } } as Request, harness.response, harness.next);

      assert.ok(harness.errors[0] instanceof BadRequestError);
      assert.equal((harness.errors[0] as Error).message, "La clasificación del trámite es requerida y debe ser válida");
      assert.equal(repository.mock.callCount(), 0);
    });
  }

  for (const affected of [1, 0]) {
    it(`inicio de atención entrega contacto solo en la respuesta si gana la transición (affected=${affected})`, async (t) => {
      events.length = 0;
      t.mock.method(SesionAtencion, "findOne", async () => ({ headquarterId: 1, moduloId: 2, modulo: { code: "M2", name: "Módulo 2" }, serviciosAsignados: [{ serviceId: 3 }] }));
      const patient = { name: "Paciente", documentNumber: "123456", phoneNumber: "3000000000" };
      t.mock.method(Turno, "findOne", async () => Object.assign(new Turno(), { id: 3, headquarterId: 1, serviceId: 3, status: TurnoStatus.LLAMADO, ticketCode: "G-003", ticketToken: "ticket", patient }));
      t.mock.method(Turno, "update", async (criteria: unknown) => {
        assert.deepEqual(criteria, { id: 3, status: TurnoStatus.LLAMADO, currentUserId: 1, currentModuloId: 2, headquarterId: 1 });
        return { affected };
      });
      t.mock.method(TurnoQueueService, "recordTracking", async () => new TurnoTracking());
      const harness = responseHarness();
      await TurnosAtencionController.ejecutarAccion({ user: { id: 1 }, body: { action: "INICIAR", turnoId: 3 } } as unknown as Request, harness.response, harness.next);
      if (affected) {
        assert.deepEqual(harness.errors, []);
        assert.deepEqual((harness.body.turno as { patient: unknown }).patient, patient);
        assert.ok(events.some((entry) => entry.room === "sede_1_tv" && entry.event === "turno:actualizado" && entry.payload.status === TurnoStatus.EN_ATENCION));
        assert.doesNotMatch(JSON.stringify(events), /documentNumber|phoneNumber|123456|3000000000/);
      } else {
        assert.ok(harness.errors[0] instanceof ConflictError);
        assert.equal(events.length, 0);
        assert.equal(harness.body.turno, undefined);
      }
    });
  }

  it("reemplazar sesión recalcula los servicios anteriores y nuevos", async (t) => {
    const headquarters: number[] = [];
    t.mock.method(ModuloAtencion, "findOne", async () => ({ id: 2, headquarterId: 1, code: "M2", name: "Módulo 2" }));
    const transactionManager = {
      findOne: async (entity: unknown) => entity === Sedes
        ? { id: 1 }
        : entity === ModuloAtencion
          ? { id: 2, headquarterId: 1, code: "M2", name: "Módulo 2", isActive: true }
          : entity === ServicioAtencion ? { id: 3, name: "Medicina" } : null,
      find: async (entity: unknown) => entity === TurnoSedeServicio
          ? [{ serviceId: 3 }]
          : [{ headquarterId: 8, serviciosAsignados: [{ serviceId: 9 }] }],
      update: async () => ({ affected: 1 }),
      create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
      save: async (entity: object | (new () => object), values?: unknown) => {
        if (typeof entity === "function") return values;
        if (entity instanceof SesionAtencion) { entity.id = 4; return entity; }
        return values;
      },
    };
    t.mock.method(SesionAtencion, "getRepository", () => ({ manager: {
      transaction: async (_isolation: string, work: (manager: typeof transactionManager) => unknown) => work(transactionManager),
    } }));
    t.mock.method(TurnoSocketService, "notificarCambioSesiones", async (headquarterId: number) => { headquarters.push(headquarterId); });
    const harness = responseHarness();
    await TurnosAtencionController.iniciarSesion({ user: { id: 1 }, body: { moduloId: 2, serviceIds: [3] } } as unknown as Request, harness.response, harness.next);
    assert.deepEqual(harness.errors, []);
    assert.deepEqual(headquarters.sort(), [1, 8]);
  });

  it("rechaza iniciar sesión con un servicio activo que no está asignado a la sede del módulo", async (t) => {
    const module = { id: 2, headquarterId: 1, isActive: true };
    const manager = {
      findOne: async (entity: unknown) => entity === Sedes ? { id: 1 } : entity === ModuloAtencion ? module : entity === ServicioAtencion ? { id: 3 } : null,
      find: async () => [],
    } as unknown as EntityManager;
    t.mock.method(ModuloAtencion, "findOne", async () => module);
    t.mock.method(SesionAtencion, "getRepository", () => ({ manager: {
      transaction: async (_isolation: string, work: (transactionManager: EntityManager) => unknown) => work(manager),
    } }));
    const harness = responseHarness();

    await TurnosAtencionController.iniciarSesion(
      { user: { id: 1 }, body: { moduloId: 2, serviceIds: [3] } } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.equal((harness.errors[0] as Error).message, "Uno o varios servicios no están habilitados para la sede del módulo");
  });

  it("cerrar sesión recalcula las estimaciones de sus servicios", async (t) => {
    const headquarters: number[] = [];
    const session = Object.assign(new SesionAtencion(), { headquarterId: 1, isActive: true, serviciosAsignados: [{ serviceId: 2 }] });
    t.mock.method(SesionAtencion, "findOne", async () => session);
    t.mock.method(Turno, "findOne", async () => null);
    t.mock.method(session, "save", async () => session);
    t.mock.method(TurnoSocketService, "notificarCambioSesiones", async (headquarterId: number) => { assert.equal(session.isActive, false); headquarters.push(headquarterId); });
    const harness = responseHarness();
    await TurnosAtencionController.cerrarSesion({ user: { id: 1 } } as unknown as Request, harness.response, harness.next);
    assert.deepEqual(harness.errors, []);
    assert.deepEqual(headquarters, [1]);
  });

  it("devuelve la cola del piso ordenada y cuenta clasificaciones sin datos sensibles", async (t) => {
    const now = new Date();
    const classification = { id: 5, code: "AUTORIZACIONES", name: "Autorizaciones" };
    const session = Object.assign(new SesionAtencion(), {
      headquarterId: 4,
      moduloId: 8,
      modulo: {
        id: 8,
        code: "M8",
        name: "Módulo 8",
        floorId: 22,
        floor: { id: 22, code: "P2", name: "Piso 2" },
      },
      serviciosAsignados: [{ serviceId: 2, service: { name: "Medicina" } }],
    });
    const turns = [
      Object.assign(new Turno(), { id: 2, ticketToken: "private-2", ticketCode: "G-002", headquarterId: 4, serviceId: 2, status: TurnoStatus.PENDIENTE, priority: TurnoPriority.GENERAL, createdAt: new Date(now.getTime() - 120000), patient: { name: "Paciente general", documentNumber: "secret" }, service: { name: "Medicina" }, classification }),
      Object.assign(new Turno(), { id: 1, ticketToken: "private-1", ticketCode: "P-001", headquarterId: 4, serviceId: 2, status: TurnoStatus.PENDIENTE, priority: TurnoPriority.PRIORITARIO, createdAt: new Date(now.getTime() - 60000), patient: { name: "Paciente prioritario", documentNumber: "secret" }, service: { name: "Medicina" }, classification }),
      Object.assign(new Turno(), { id: 3, ticketToken: "private-3", ticketCode: "G-003", headquarterId: 4, serviceId: 2, status: TurnoStatus.PENDIENTE, priority: TurnoPriority.GENERAL, createdAt: new Date(now.getTime() - 30000), patient: { name: "Paciente general dos", documentNumber: "secret" }, service: { name: "Medicina" } }),
    ];
    const expectedCodes = ["P-001", "G-002", "G-003"];
    t.mock.method(SesionAtencion, "findOne", async (options: FindOneOptions<SesionAtencion>) => {
      assert.ok(
        Array.isArray(options.relations) &&
          options.relations.includes("modulo.floor"),
      );
      return session;
    });
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({ isFloorRoutingEnabled: true }));
    const callHistory = [{ turnoId: 17, ticketCode: "G-017", callCount: 3, lastCalledAt: now }];
    t.mock.method(TurnoAttentionPanelService, "getCallHistory", async (headquarterId: number, moduloId: number) => {
      assert.deepEqual([headquarterId, moduloId], [4, 8]);
      return callHistory;
    });
    t.mock.method(Turno, "findOne", async () => null);
    t.mock.method(Turno, "find", async (options: { where: FindOptionsWhere<Turno>[] }) => {
      assert.ok(options.where.every((where) => where.headquarterId === 4 && where.floorId === 22 && where.serviceId && where.priority === undefined));
      return turns;
    });
    const harness = responseHarness();

    await TurnosAtencionController.getEstadoActual({ user: { id: 12 } } as unknown as Request, harness.response, harness.next);

    assert.deepEqual(harness.errors, []);
    const queue = harness.body.pendingQueue as Array<Record<string, unknown>>;
    assert.deepEqual(queue.map((item) => item.ticketCode), expectedCodes);
    assert.equal(harness.body.pendingQueueCount, expectedCodes.length);
    assert.deepEqual(Object.keys(queue[0]).sort(), ["classification", "patientName", "priority", "serviceId", "serviceName", "ticketCode", "turnoId", "waitingMinutes"]);
    assert.equal(queue[0].serviceName, "Medicina");
    assert.deepEqual(harness.body.pendingQueueByClassification, [
      { classification: { code: "AUTORIZACIONES", name: "Autorizaciones" }, pendingCount: 2 },
      { classification: null, pendingCount: 1 },
    ]);
    assert.deepEqual(
      (harness.body.session as { modulo: { floor: unknown } }).modulo.floor,
      { id: 22, code: "P2", name: "Piso 2" },
    );
    assert.deepEqual(harness.body.callHistory, callHistory);
  });

  for (const status of [TurnoStatus.LLAMADO, TurnoStatus.EN_ATENCION]) it(`estado protege contacto según estado ${status}`, async (t) => {
    const patient = { name: "Paciente", documentNumber: "123456", phoneNumber: "3000000000" };
    t.mock.method(SesionAtencion, "findOne", async () => ({ headquarterId: 4, moduloId: 8, serviciosAsignados: [] }));
    t.mock.method(TurnoAttentionPanelService, "getCallHistory", async () => []);
    t.mock.method(Turno, "findOne", async (options: { where: FindOptionsWhere<Turno> }) => {
      assert.equal(options.where.currentUserId, 12);
      assert.equal(options.where.currentModuloId, 8);
      assert.equal(options.where.headquarterId, 4);
      return { status, patient };
    });
    const harness = responseHarness();
    await TurnosAtencionController.getEstadoActual({ user: { id: 12 } } as unknown as Request, harness.response, harness.next);
    assert.deepEqual(harness.errors, []);
    assert.deepEqual((harness.body.activeTurn as { patient: unknown }).patient,
      status === TurnoStatus.EN_ATENCION ? patient : { name: patient.name });
  });

  it("agrupa llamados del día por turno y módulo, sin filtrar por colaborador", async (t) => {
    const source = new DataSource({
      type: "mysql", database: "test",
      entities: [__dirname + "/../../../**/entities/*{.ts,.js}"],
    });
    await source["buildMetadatas"]();
    const runner = source.createQueryRunner();
    const lastCalledAt = new Date("2026-11-30T14:30:00Z");
    t.mock.method(TurnoTracking, "createQueryBuilder", (alias: string) =>
      source.createQueryBuilder(TurnoTracking, alias, runner),
    );
    const query = t.mock.method(runner, "query", async (sql: string, parameters: unknown[]) => {
      assert.match(sql, /COUNT\(\*\) AS `callCount`/);
      assert.match(sql, /MAX\(`tracking`\.`created_at`\) AS `lastCalledAt`/);
      assert.match(sql, /GROUP BY `tracking`\.`turno_id`, `turno`\.`ticket_code`/);
      assert.match(sql, /`tracking`\.`modulo_id` = \?/);
      assert.doesNotMatch(sql, /user_id|patient_id|document_number|phone_number/);
      assert.deepEqual(parameters, [4, 8, TurnoStatus.LLAMADO,
        new Date("2026-11-30T05:00:00Z"), new Date("2026-12-01T04:59:59.999Z")]);
      return { records: [{ turnoId: 17, ticketCode: "G-017", callCount: "3", lastCalledAt }] };
    });
    assert.deepEqual(await TurnoAttentionPanelService.getCallHistory(4, 8, lastCalledAt),
      [{ turnoId: 17, ticketCode: "G-017", callCount: 3, lastCalledAt }]);
    assert.equal(query.mock.callCount(), 1);
  });

  it("rechaza un identificador manual inválido sin abrir una transacción", async (t) => {
    t.mock.method(SesionAtencion, "findOne", async () => ({ serviciosAsignados: [{ serviceId: 2 }] }));
    const repository = t.mock.method(Turno, "getRepository", () => assert.fail("No debe abrir la transacción"));
    const harness = responseHarness();
    await TurnosAtencionController.ejecutarAccion(
      { user: { id: 12 }, body: { action: "LLAMAR", turnoId: 0 } } as unknown as Request,
      harness.response, harness.next,
    );
    assert.ok(harness.errors[0] instanceof BadRequestError);
    assert.equal(repository.mock.callCount(), 0);
  });

  it("expone módulos disponibles de todas las sedes ordenados por sede, servicios por sede y slug público como opciones", async (t) => {
    t.mock.method(Usuarios, "findOne", async () => ({ headquarters: 4 }));
    t.mock.method(ModuloAtencion, "find", async (options: FindManyOptions<ModuloAtencion>) => {
      assert.deepEqual(options.where, { isActive: true });
      assert.deepEqual(options.relations, ["headquarter", "floor"]);
      assert.deepEqual(options.order, { headquarter: { name: "ASC" }, code: "ASC" });
      return [
        {
          id: 1,
          headquarterId: 4,
          code: "M1",
          name: "Módulo 1",
          floorId: 22,
          floor: { id: 22, code: "P2", name: "Piso 2" },
          isActive: true,
          headquarter: { name: "Sede Norte" },
        },
        {
          id: 2,
          headquarterId: 5,
          code: "M1",
          name: "Módulo 1 Sur",
          floorId: null,
          floor: null,
          isActive: true,
          headquarter: { name: "Sede Sur" },
        },
      ];
    });
    t.mock.method(ServicioAtencion, "find", async () => [
      { id: 8, name: "Medicina", status: true },
      { id: 9, name: "Laboratorio", status: true },
    ]);
    t.mock.method(SesionAtencion, "find", async (options: FindManyOptions<SesionAtencion>) => {
      assert.deepEqual(options.where, { isActive: true });
      return [{ userId: 9, moduloId: 1, isActive: true }];
    });
    t.mock.method(TurnoSedeServicio, "find", async (options: FindManyOptions<TurnoSedeServicio>) => {
      assert.equal(options.where, undefined);
      return [
        { headquarterId: 4, serviceId: 8 },
        { headquarterId: 5, serviceId: 9 },
      ];
    });
    t.mock.method(TurnoSedeConfig, "find", async (options: FindManyOptions<TurnoSedeConfig>) => {
      assert.deepEqual(options.where, { isEnabled: true });
      return [
        { headquarterId: 4, slug: "sede-norte" },
        { headquarterId: 5, slug: "sede-sur" },
      ];
    });
    const harness = responseHarness();

    await TurnosAtencionController.getOpcionesSesion({ user: { id: 3 } } as unknown as Request, harness.response, harness.next);

    assert.deepEqual(harness.errors, []);
    const modules = harness.body.modules as Array<Record<string, unknown>>;
    assert.equal(modules.length, 2);
    assert.equal(modules[0].headquarterSlug, "sede-norte");
    assert.equal(modules[0].isAvailable, false);
    assert.equal(modules[0].floorId, 22);
    assert.deepEqual(modules[0].floor, { id: 22, code: "P2", name: "Piso 2" });
    assert.equal("isPriority" in modules[0], false);
    assert.equal(modules[1].headquarterSlug, "sede-sur");
    assert.equal(modules[1].isAvailable, true);
    assert.equal(modules[1].floorId, null);
    assert.equal(modules[1].floor, null);
    assert.deepEqual(harness.body.services, [
      { id: 8, name: "Medicina" },
      { id: 9, name: "Laboratorio" },
    ]);
    assert.deepEqual(harness.body.servicesByHeadquarter, [
      { headquarterId: 4, services: [{ id: 8, name: "Medicina" }] },
      { headquarterId: 5, services: [{ id: 9, name: "Laboratorio" }] },
    ]);
  });

  it("rechaza opciones de sesión si el usuario ya no existe o está inactivo", async (t) => {
    t.mock.method(Usuarios, "findOne", async () => null);
    const modules = t.mock.method(
      ModuloAtencion,
      "find",
      async () => assert.fail("No debe consultar módulos"),
    );
    const harness = responseHarness();

    await TurnosAtencionController.getOpcionesSesion(
      { user: { id: 3 } } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.ok(harness.errors[0] instanceof UnauthorizedError);
    assert.equal(modules.mock.callCount(), 0);
  });

  for (const priority of [TurnoPriority.GENERAL, TurnoPriority.PRIORITARIO]) {
    it(`reclama transaccionalmente el siguiente turno ${priority} compatible`, async (t) => {
      const session = Object.assign(new SesionAtencion(), {
        id: 9, userId: 12, moduloId: 8, headquarterId: 4, isActive: true,
        modulo: { id: 8, code: "M8", name: "Módulo 8" },
        serviciosAsignados: [{ serviceId: 2 }],
        user: { name: "Asesor" },
      });
      const turn = Object.assign(new Turno(), {
        id: 31, headquarterId: 4, serviceId: 2, status: TurnoStatus.PENDIENTE,
        priority, ticketCode: priority === TurnoPriority.PRIORITARIO ? "P-031" : "G-031", ticketToken: "ticket-31",
        patient: { name: "Paciente" }, service: { name: "Medicina" },
      });
      let committed = false;
      const transactionManager = {
        findOne: async (entity: unknown, options: { where: Record<string, unknown>; lock?: { mode: string } }) => {
          if (entity === Sedes) {
            assert.equal(options.lock?.mode, "pessimistic_write");
            return { id: 4 };
          }
          if (entity === SesionAtencion) {
            assert.equal(options.lock?.mode, "pessimistic_write");
            return session;
          }
          if (entity === ModuloAtencion) return { id: 8 };
          if (entity === Turno && options.where.id === undefined) return null;
          if (entity === Turno) return turn;
          return null;
        },
        find: async (entity: unknown) => entity === SesionAtencionServicio ? [{ serviceId: 2 }] : [],
        create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
        save: async (entity: object) => entity,
      };
      t.mock.method(SesionAtencion, "findOne", async () => session);
      t.mock.method(Turno, "getRepository", () => ({ manager: {
        transaction: async (_isolation: string, work: (manager: typeof transactionManager) => unknown) => {
          const result = await work(transactionManager);
          committed = true;
          return result;
        },
      } }));
      t.mock.method(TurnoQueueService, "getNextInQueue", async (_manager: EntityManager, headquarterId: number, serviceIds: number[]) => {
        assert.equal(headquarterId, 4);
        assert.deepEqual(serviceIds, [2]);
        return turn;
      });
      t.mock.method(TurnoSocketService, "emitTurnoLlamado", () => {
        assert.equal(committed, true, "el evento debe emitirse después del commit");
      });
      t.mock.method(TurnoSocketService, "notificarAvanceCola", async () => {
        assert.equal(committed, true, "el recálculo debe ejecutarse después del commit");
      });
      const harness = responseHarness();

      await TurnosAtencionController.ejecutarAccion(
        { user: { id: 12 }, body: { action: "LLAMAR" } } as unknown as Request,
        harness.response,
        harness.next,
      );

      assert.deepEqual(harness.errors, []);
      assert.equal(turn.status, TurnoStatus.LLAMADO);
      assert.equal(turn.currentUserId, 12);
      assert.equal(turn.currentModuloId, 8);
      assert.equal((harness.body.turno as Record<string, unknown>).priority, priority);
    });
  }

  it("no anuncia ni asigna turnos cuando la cola compatible está vacía", async (t) => {
    const session = Object.assign(new SesionAtencion(), {
      id: 9, userId: 12, moduloId: 8, headquarterId: 4, isActive: true,
      modulo: { id: 8, code: "M8", name: "Módulo 8" },
      serviciosAsignados: [{ serviceId: 2 }],
    });
    const transactionManager = {
      findOne: async (entity: unknown, options: { where: Record<string, unknown> }) => {
        if (entity === Sedes) return { id: 4 };
        if (entity === SesionAtencion) return session;
        if (entity === ModuloAtencion) return { id: 8 };
        if (entity === Turno) return null;
        return null;
      },
      find: async (entity: unknown) => entity === SesionAtencionServicio ? [{ serviceId: 2 }] : [],
    };
    t.mock.method(SesionAtencion, "findOne", async () => session);
    t.mock.method(Turno, "getRepository", () => ({ manager: {
      transaction: async (_isolation: string, work: (manager: typeof transactionManager) => unknown) => work(transactionManager),
    } }));
    t.mock.method(TurnoQueueService, "getNextInQueue", async () => null);
    const emit = t.mock.method(TurnoSocketService, "emitTurnoLlamado", () => undefined);
    const notify = t.mock.method(TurnoSocketService, "notificarAvanceCola", async () => undefined);
    const harness = responseHarness();

    await TurnosAtencionController.ejecutarAccion(
      { user: { id: 12 }, body: { action: "LLAMAR" } } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.deepEqual(harness.errors, []);
    assert.equal(harness.body.turno, null);
    assert.match(String(harness.body.message), /servicios de tu sesión/);
    assert.equal(emit.mock.callCount(), 0);
    assert.equal(notify.mock.callCount(), 0);
  });

  it("serializa dos llamados simultáneos de una sesión para no dejar dos turnos llamados", async (t) => {
    const session = Object.assign(new SesionAtencion(), {
      id: 9, userId: 12, moduloId: 8, headquarterId: 4, isActive: true,
      modulo: { id: 8, code: "M8", name: "Módulo 8" },
      serviciosAsignados: [{ serviceId: 2 }],
    });
    const turns = [
      Object.assign(new Turno(), { id: 31, headquarterId: 4, serviceId: 2, status: TurnoStatus.PENDIENTE, priority: TurnoPriority.GENERAL, createdAt: new Date("2026-11-13T10:00:00Z"), ticketCode: "G-031", ticketToken: "ticket-31" }),
      Object.assign(new Turno(), { id: 32, headquarterId: 4, serviceId: 2, status: TurnoStatus.PENDIENTE, priority: TurnoPriority.GENERAL, createdAt: new Date("2026-11-13T10:01:00Z"), ticketCode: "G-032", ticketToken: "ticket-32" }),
    ];

    const results = await runConcurrentTurnCalls(t, [session], turns, [12, 12]);

    assert.equal(results.filter(({ errors }) => errors.length === 0).length, 1);
    assert.equal(results.filter(({ errors }) => errors[0] instanceof ConflictError).length, 1);
    assert.equal(turns.filter(({ status }) => status === TurnoStatus.LLAMADO).length, 1);
    assert.equal(turns.filter(({ status }) => status === TurnoStatus.PENDIENTE).length, 1);
  });

  for (const manual of [false, true]) it(`serializa llamados de módulos distintos (manual=${manual})`, async (t) => {
    const sessions = [
      Object.assign(new SesionAtencion(), {
        id: 9, userId: 12, moduloId: 8, headquarterId: 4, isActive: true,
        modulo: { id: 8, code: "M8", name: "Módulo 8" },
        serviciosAsignados: [{ serviceId: 2 }],
      }),
      Object.assign(new SesionAtencion(), {
        id: 10, userId: 13, moduloId: 9, headquarterId: 4, isActive: true,
        modulo: { id: 9, code: "M9", name: "Módulo 9" },
        serviciosAsignados: [{ serviceId: 2 }],
      }),
    ];
    const turns = [
      Object.assign(new Turno(), { id: 41, headquarterId: 4, serviceId: 2, status: TurnoStatus.PENDIENTE, priority: TurnoPriority.PRIORITARIO, createdAt: new Date("2026-11-13T10:00:00Z"), ticketCode: "P-041", ticketToken: "ticket-41" }),
      Object.assign(new Turno(), { id: 42, headquarterId: 4, serviceId: 2, status: TurnoStatus.PENDIENTE, priority: TurnoPriority.GENERAL, createdAt: new Date("2026-11-13T10:01:00Z"), ticketCode: "G-042", ticketToken: "ticket-42" }),
    ];

    const results = await runConcurrentTurnCalls(t, sessions, turns, [12, 13], manual ? 42 : undefined);

    if (manual) {
      assert.deepEqual(results[0].errors, []);
      assert.ok(results[1].errors[0] instanceof ConflictError);
      assert.equal(turns[0].status, TurnoStatus.PENDIENTE);
      assert.equal(turns[1].currentUserId, 12);
      return;
    }
    assert.ok(results.every(({ errors }) => errors.length === 0));
    const claimedTurnIds = turns
      .filter(({ status }) => status === TurnoStatus.LLAMADO)
      .map(({ id }) => id);
    assert.equal(claimedTurnIds.length, 2);
    assert.equal(new Set(claimedTurnIds).size, 2);
    assert.deepEqual(turns.map(({ currentUserId }) => currentUserId), [12, 13]);
  });

  it("impide cerrar la sesión si el turno sigue llamado", async (t) => {
    const session = Object.assign(new SesionAtencion(), { headquarterId: 1, isActive: true });
    t.mock.method(SesionAtencion, "findOne", async () => session);
    t.mock.method(Turno, "findOne", async () => Object.assign(new Turno(), { ticketCode: "G-010", status: TurnoStatus.LLAMADO }));
    const harness = responseHarness();

    await TurnosAtencionController.cerrarSesion({ user: { id: 1 } } as unknown as Request, harness.response, harness.next);

    assert.ok(harness.errors[0] instanceof ConflictError);
    assert.equal(session.isActive, true);
  });

  it("no permite operar un turno que pertenece a otro usuario", async (t) => {
    t.mock.method(SesionAtencion, "findOne", async () => Object.assign(new SesionAtencion(), {
      headquarterId: 1,
      moduloId: 2,
      serviciosAsignados: [{ serviceId: 3 }],
      modulo: { code: "M2", name: "Módulo 2" },
    }));
    t.mock.method(Turno, "findOne", async (_options: { where: { id: number; currentUserId: number } }) => null);
    const harness = responseHarness();

    await TurnosAtencionController.ejecutarAccion({ user: { id: 7 }, body: { action: "RELLAMAR", turnoId: 99 } } as unknown as Request, harness.response, harness.next);

    assert.equal((harness.errors[0] as Error).message, "No se encontró el turno especificado o no tienes un turno activo en atención");
  });

  it("rechaza cancelar desde atención si falta el motivo", async (t) => {
    t.mock.method(SesionAtencion, "findOne", async () => Object.assign(new SesionAtencion(), {
      headquarterId: 1,
      moduloId: 2,
      serviciosAsignados: [{ serviceId: 3 }],
      modulo: { code: "M2", name: "Módulo 2" },
    }));
    const turn = Object.assign(new Turno(), {
      id: 6, currentUserId: 7, headquarterId: 1, serviceId: 3,
      status: TurnoStatus.EN_ATENCION, ticketCode: "G-006",
    });
    t.mock.method(Turno, "findOne", async () => turn);
    const save = t.mock.method(turn, "save", async () => turn);
    const harness = responseHarness();

    await TurnosAtencionController.ejecutarAccion({ user: { id: 7 }, body: { action: "CANCELAR" } } as unknown as Request, harness.response, harness.next);

    assert.equal((harness.errors[0] as Error).message, "Debes indicar el motivo de cancelación");
    assert.equal(save.mock.callCount(), 0);
    assert.equal(turn.status, TurnoStatus.EN_ATENCION);
  });

  it("registra la observación al finalizar y usa el texto por defecto si se omite o está vacía", async (t) => {
    const mockSession = Object.assign(new SesionAtencion(), {
      headquarterId: 1,
      moduloId: 2,
      serviciosAsignados: [{ serviceId: 3 }],
      modulo: { code: "M2", name: "Módulo 2" },
    });
    const recordedNotes: Array<string | null | undefined> = [];
    t.mock.method(SesionAtencion, "findOne", async () => mockSession);
    t.mock.method(TurnoQueueService, "recordTracking", async (
      _turnoId: number,
      _status: string,
      _moduloId?: number | null,
      _userId?: number | null,
      notes?: string | null,
    ) => {
      recordedNotes.push(notes);
      return new TurnoTracking();
    });
    t.mock.method(TurnoSocketService, "emitTicketEstado", () => undefined);
    t.mock.method(TurnoSocketService, "emitTurnoRetirado", () => undefined);

    for (const notesInput of ["Paciente solicitó copia de orden", undefined, ""]) {
      const turn = Object.assign(new Turno(), {
        id: 6,
        currentUserId: 7,
        headquarterId: 1,
        serviceId: 3,
        ticketToken: "token-6",
        ticketCode: "G-006",
        status: TurnoStatus.EN_ATENCION,
      });
      t.mock.method(Turno, "findOne", async () => turn);
      t.mock.method(turn, "save", async () => turn);
      const harness = responseHarness();

      await TurnosAtencionController.ejecutarAccion({
        user: { id: 7 },
        body: notesInput === undefined ? { action: "FINALIZAR" } : { action: "FINALIZAR", notes: notesInput },
      } as unknown as Request, harness.response, harness.next);

      assert.deepEqual(harness.errors, []);
      assert.equal(harness.body.action, "FINALIZAR");
      assert.equal(turn.status, TurnoStatus.FINALIZADO);
    }

    assert.deepEqual(recordedNotes, [
      "Paciente solicitó copia de orden",
      "Atención finalizada con éxito",
      "Atención finalizada con éxito",
    ]);
  });

  it("valida TurnoTracking con class-validator en recordTracking y rechaza notes no string", async (t) => {
    const save = t.mock.method(TurnoTracking.prototype, "save", async function (this: TurnoTracking) {
      return this;
    });

    await assert.rejects(
      TurnoQueueService.recordTracking(
        6,
        TurnoStatus.FINALIZADO,
        2,
        7,
        123 as unknown as string,
      ),
      ValidationError,
    );

    assert.equal(save.mock.callCount(), 0);
  });

  it("rechaza transferir a un servicio inactivo sin modificar el turno", async (t) => {
    t.mock.method(SesionAtencion, "findOne", async () => Object.assign(new SesionAtencion(), {
      headquarterId: 1,
      moduloId: 2,
      serviciosAsignados: [{ serviceId: 3 }],
      modulo: { code: "M2", name: "Módulo 2" },
    }));
    const turn = Object.assign(new Turno(), {
      id: 6, currentUserId: 7, headquarterId: 1, serviceId: 3,
      status: TurnoStatus.EN_ATENCION, ticketCode: "G-006",
    });
    t.mock.method(Turno, "findOne", async () => turn);
    t.mock.method(Turno, "getRepository", () => ({ manager: { transaction: async (_isolation: string, work: (manager: object) => unknown) => work({
      findOne: async (entity: unknown) => entity === Sedes || entity === TurnoSedeServicio ? { id: 1 } : null,
    }) } }));
    const save = t.mock.method(turn, "save", async () => turn);
    const harness = responseHarness();

    await TurnosAtencionController.ejecutarAccion({ user: { id: 7 }, body: { action: "TRANSFERIR", newServiceId: 8 } } as unknown as Request, harness.response, harness.next);

    assert.equal((harness.errors[0] as Error).message, "El servicio de destino no existe o está inactivo");
    assert.equal(save.mock.callCount(), 0);
    assert.equal(turn.serviceId, 3);
  });

  it("rechaza transferir a un servicio que no está asignado a la sede", async (t) => {
    t.mock.method(SesionAtencion, "findOne", async () => Object.assign(new SesionAtencion(), {
      headquarterId: 1,
      moduloId: 2,
      serviciosAsignados: [{ serviceId: 3 }],
      modulo: { code: "M2", name: "Módulo 2" },
    }));
    const turn = Object.assign(new Turno(), {
      id: 6, currentUserId: 7, headquarterId: 1, serviceId: 3,
      status: TurnoStatus.EN_ATENCION, ticketCode: "G-006",
    });
    t.mock.method(Turno, "findOne", async () => turn);
    t.mock.method(Turno, "getRepository", () => ({ manager: { transaction: async (_isolation: string, work: (manager: object) => unknown) => work({
      findOne: async (entity: unknown) => entity === Sedes ? { id: 1 } : null,
    }) } }));
    const save = t.mock.method(turn, "save", async () => turn);
    const harness = responseHarness();

    await TurnosAtencionController.ejecutarAccion(
      { user: { id: 7 }, body: { action: "TRANSFERIR", newServiceId: 8 } } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.equal((harness.errors[0] as Error).message, "El servicio de destino no está habilitado para la sede del turno");
    assert.equal(save.mock.callCount(), 0);
    assert.equal(turn.serviceId, 3);
    assert.equal(turn.status, TurnoStatus.EN_ATENCION);
  });

  for (const open of [true, false]) it(`transfiere solo si hay una oferta de destino abierta (open=${open})`, async (t) => {
    events.length = 0;
    t.mock.method(SesionAtencion, "findOne", async () => Object.assign(new SesionAtencion(), {
      headquarterId: 1,
      moduloId: 2,
      serviciosAsignados: [{ serviceId: 3 }],
      modulo: { code: "M2", name: "Módulo 2" },
    }));
    const sourceService = { id: 3, name: "Medicina" };
    const destinationService = { id: 8, name: "Odontología", status: true };
    const floor = { id: 5, code: "2", name: "Piso 2" };
    const createdAt = new Date("2026-11-30T13:00:00Z");
    const turn = Object.assign(new Turno(), {
      id: 6,
      currentUserId: 7,
      headquarterId: 1,
      serviceId: sourceService.id,
      service: sourceService,
      floorId: 4,
      createdAt,
      status: TurnoStatus.EN_ATENCION,
      ticketCode: "G-006",
      ticketToken: "token-6",
      priority: TurnoPriority.GENERAL,
    });
    const writes: object[] = [];
    t.mock.method(Turno, "findOne", async () => turn);
    t.mock.method(Turno, "getRepository", () => ({ manager: { transaction: async (_isolation: string, work: (manager: object) => unknown) => work({
      findOne: async (entity: unknown) => entity === Sedes
        ? { id: 1 }
        : entity === TurnoSedeServicio
          ? { headquarterId: 1, serviceId: destinationService.id }
          : entity === ServicioAtencion
            ? destinationService
            : entity === TurnoSedeConfig ? { isFloorRoutingEnabled: true } : turn,
       find: async (entity: unknown) => {
         assert.equal(entity, TurnoFloorService);
         return open ? [{ ...floor, floorId: floor.id, floor, opensAt: null, closesAt: null }] : [];
       },
       create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
       save: async (entity: object) => { writes.push(entity); return entity; },
    }) } }));
    t.mock.method(TurnoQueueService, "recordTracking", async () => new TurnoTracking());
    const refreshedQueues: Array<[number, number]> = [];
    t.mock.method(TurnoSocketService, "notificarAvanceCola", async (_headquarterId: number, serviceId: number, floorId: number) => {
      refreshedQueues.push([serviceId, floorId]);
    });
    t.mock.method(turn, "save", async () => turn);
    const harness = responseHarness();

    await TurnosAtencionController.ejecutarAccion({
      user: { id: 7 },
      body: { action: "TRANSFERIR", newServiceId: destinationService.id },
    } as unknown as Request, harness.response, harness.next);

    if (!open) {
      assert.match((harness.errors[0] as Error).message, /no admite ingresos/);
      assert.equal(turn.serviceId, sourceService.id);
      assert.equal(turn.floorId, 4);
      assert.equal(turn.status, TurnoStatus.EN_ATENCION);
      assert.deepEqual(writes, []);
      assert.deepEqual(refreshedQueues, []);
      assert.deepEqual(events, []);
      return;
    }
    assert.deepEqual(harness.errors, []);
    assert.equal(turn.serviceId, destinationService.id);
    assert.equal(turn.service, destinationService);
    assert.equal(turn.status, TurnoStatus.PENDIENTE);
    assert.equal(turn.floorId, floor.id);
    assert.equal(turn.ticketCode, "G-006");
    assert.equal(turn.createdAt, createdAt);
    assert.ok(turn.queueEnteredAt instanceof Date);
    assert.deepEqual(writes.filter((entry): entry is TurnoTracking => entry instanceof TurnoTracking).map(({ floorId }) => floorId), [4, 5]);
    assert.equal((harness.body.turno as Record<string, unknown>).newServiceId, destinationService.id);
    assert.deepEqual(events.find(({ room }) => room === "ticket_token-6")?.payload.floor, floor);
    assert.ok(events.some(({ room, event, payload }) =>
      room === "sede_1_floor_4_tv" && event === "turno:retirado" && payload.floorId === 4));
    assert.ok(events.some(({ room, event, payload }) =>
      room === "sede_1_floor_5_tv" && event === "turno:actualizado" && payload.floorId === 5));
    assert.deepEqual(refreshedQueues, [[sourceService.id, 4], [destinationService.id, 5]]);
  });

  it("cancelar informa retiro a TV y recalcula la cola", async (t) => {
    events.length = 0;
    const queues: string[] = [];
    t.mock.method(TurnoIssuanceService, "cancel", async () => Object.assign(new Turno(), { id: 3, headquarterId: 1, serviceId: 2, ticketToken: "ticket", ticketCode: "G-003", status: TurnoStatus.CANCELADO, floorId: 4 }));
    t.mock.method(TurnoSocketService, "notificarAvanceCola", async (sede: number, service: number) => { queues.push(`${sede}:${service}`); });
    const harness = responseHarness();
    await TurnosPublicController.cancelarTicket({ params: { token: "ticket" }, body: {} } as unknown as Request, harness.response, harness.next);
    assert.deepEqual(harness.errors, []);
    assert.ok(events.some((entry) => entry.event === "turno:retirado" && entry.room === "sede_1_floor_4_tv"));
    assert.ok(events.some((entry) => entry.event === "ticket:actualizado" && entry.room === "ticket_ticket"));
    assert.deepEqual(queues, ["1:2"]);
  });
});
