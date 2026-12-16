import { describe, it, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Module } from "node:module";
import { NextFunction, Request, Response } from "express";
import { DataSource, EntityManager, QueryRunner, Repository } from "typeorm";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@core/utils/custom-errors";
import { Sedes } from "../../catalog/entities/sedes";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { TipoDocumento } from "../../catalog/entities/tipo-documento";
import { Pacientes } from "../../patients/entities/pacientes";
import { Turno, TurnoIssueChannel, TurnoPriority } from "../entities/Turno";
import { TurnoClassification } from "../entities/TurnoClassification";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { TurnoSiteClassification } from "../entities/TurnoSiteClassification";
import { TurnoClassificationAdminService } from "../services/turno-classification-admin.service";
import { TurnoIssuanceService } from "../services/turno-issuance.service";
import { TurnoQueueService } from "../services/turno-queue.service";
import { TurnoSiteClassificationService } from "../services/turno-site-classification.service";
import { AddTurnoSiteClassifications1797366900000 } from "../../../migrations/1797369689640-add-turno-site-classifications";

const appPath = require.resolve("../../../app");
const previousApp = require.cache[appPath];
const appStub = new Module(appPath);
appStub.exports = { io: null };
require.cache[appPath] = appStub;
const { TurnosAdminController } = require("../controllers/turnos-admin.controller") as typeof import("../controllers/turnos-admin.controller");
const { TurnosPublicController } = require("../controllers/turnos-public.controller") as typeof import("../controllers/turnos-public.controller");
const { default: adminRouter } = require("../routes/turnos-admin.routes") as typeof import("../routes/turnos-admin.routes");
if (previousApp) require.cache[appPath] = previousApp;
else delete require.cache[appPath];

function responseHarness() {
  let statusCode = 200;
  let body: Record<string, unknown> = {};
  const errors: unknown[] = [];
  const response = {
    status: (code: number) => {
      statusCode = code;
      return response;
    },
    json: (value: Record<string, unknown>) => {
      body = value;
      return response;
    },
  } as unknown as Response;

  return {
    response,
    next: ((error: unknown) => {
      if (error) errors.push(error);
    }) as NextFunction,
    errors,
    get statusCode() {
      return statusCode;
    },
    get body() {
      return body;
    },
  };
}

function mockSiteClassificationTransaction(
  t: TestContext,
  options: {
    headquarter?: { id: number } | null;
    activeClassifications?: Array<{ id: number; code: string; name: string }>;
  } = {},
) {
  let deletedCriteria: unknown = null;
  let inserted: unknown[] = [];
  let lock: unknown = null;
  const manager = {
    findOne: async (entity: unknown, findOptions: { lock?: unknown }) => {
      assert.equal(entity, Sedes);
      lock = findOptions.lock;
      return options.headquarter === undefined ? { id: 1 } : options.headquarter;
    },
    find: async (entity: unknown) => {
      assert.equal(entity, TurnoClassification);
      return options.activeClassifications ?? [];
    },
    delete: async (entity: unknown, criteria: unknown) => {
      assert.equal(entity, TurnoSiteClassification);
      deletedCriteria = criteria;
    },
    insert: async (entity: unknown, rows: unknown[]) => {
      assert.equal(entity, TurnoSiteClassification);
      inserted = rows;
    },
  } as unknown as EntityManager;

  t.mock.method(TurnoSiteClassification, "getRepository", () => ({
    manager: {
      transaction: async (
        isolation: string,
        work: (em: EntityManager) => unknown,
      ) => {
        assert.equal(isolation, "READ COMMITTED");
        return work(manager);
      },
    },
  } as unknown as Repository<TurnoSiteClassification>));

  return {
    get deletedCriteria() {
      return deletedCriteria;
    },
    get inserted() {
      return inserted;
    },
    get lock() {
      return lock;
    },
  };
}

describe("Clasificaciones y horarios por sede — Administración", () => {
  it("devuelve el catálogo activo con asignaciones y franjas en HH:mm o jornada completa", async (t) => {
    t.mock.method(Sedes, "findOne", async () => ({ id: 7, name: "Sede Norte" }));
    t.mock.method(TurnoClassification, "find", async () => [
      { id: 1, code: "ASIGNACION_CITAS", name: "Asignación de citas", isActive: true },
      { id: 2, code: "CONFIRMACION_CITAS", name: "Confirmación de citas", isActive: true },
      { id: 3, code: "AUTORIZACIONES", name: "Autorizaciones", isActive: true },
    ]);
    t.mock.method(TurnoSiteClassification, "find", async () => [
      { headquarterId: 7, classificationId: 1, opensAt: "07:00:00", closesAt: "12:30:00" },
      { headquarterId: 7, classificationId: 2, opensAt: null, closesAt: null },
    ]);

    const result = await TurnoSiteClassificationService.getAssignment(7);

    assert.equal(result.headquarterId, 7);
    assert.deepEqual(result.assignedClassificationIds, [1, 2]);
    assert.deepEqual(result.classifications, [
      {
        id: 1,
        code: "ASIGNACION_CITAS",
        name: "Asignación de citas",
        isAssigned: true,
        opensAt: "07:00",
        closesAt: "12:30",
      },
      {
        id: 2,
        code: "CONFIRMACION_CITAS",
        name: "Confirmación de citas",
        isAssigned: true,
        opensAt: null,
        closesAt: null,
      },
      {
        id: 3,
        code: "AUTORIZACIONES",
        name: "Autorizaciones",
        isAssigned: false,
        opensAt: null,
        closesAt: null,
      },
    ]);
  });

  it("rechaza consultar una sede inexistente", async (t) => {
    t.mock.method(Sedes, "findOne", async () => null);
    t.mock.method(TurnoClassification, "find", async () => []);
    t.mock.method(TurnoSiteClassification, "find", async () => []);

    await assert.rejects(
      TurnoSiteClassificationService.getAssignment(999),
      NotFoundError,
    );
  });

  it("reemplaza asignaciones y franjas de forma atómica con bloqueo pesimista", async (t) => {
    const harness = mockSiteClassificationTransaction(t, {
      headquarter: { id: 7 },
      activeClassifications: [
        { id: 1, code: "ASIGNACION_CITAS", name: "Asignación de citas" },
        { id: 2, code: "AUTORIZACIONES", name: "Autorizaciones" },
      ],
    });

    const result = await TurnoSiteClassificationService.replaceAssignment(7, [
      { classificationId: 1, opensAt: "07:00", closesAt: "12:00" },
      { classificationId: 2 },
    ]);

    assert.deepEqual(harness.lock, { mode: "pessimistic_write" });
    assert.deepEqual(harness.deletedCriteria, { headquarterId: 7 });
    assert.deepEqual(harness.inserted, [
      { headquarterId: 7, classificationId: 1, opensAt: "07:00:00", closesAt: "12:00:00" },
      { headquarterId: 7, classificationId: 2, opensAt: null, closesAt: null },
    ]);
    assert.deepEqual(result, {
      headquarterId: 7,
      classifications: [
        {
          classificationId: 1,
          code: "ASIGNACION_CITAS",
          name: "Asignación de citas",
          opensAt: "07:00",
          closesAt: "12:00",
        },
        {
          classificationId: 2,
          code: "AUTORIZACIONES",
          name: "Autorizaciones",
          opensAt: null,
          closesAt: null,
        },
      ],
    });
  });

  it("permite vaciar las clasificaciones de una sede sin insertar filas", async (t) => {
    const harness = mockSiteClassificationTransaction(t, { headquarter: { id: 7 } });

    const result = await TurnoSiteClassificationService.replaceAssignment(7, []);

    assert.deepEqual(harness.deletedCriteria, { headquarterId: 7 });
    assert.deepEqual(harness.inserted, []);
    assert.deepEqual(result, { headquarterId: 7, classifications: [] });
  });

  it("rechaza arreglos inválidos, duplicados y franjas inválidas antes de abrir transacción", async (t) => {
    const repoSpy = t.mock.method(TurnoSiteClassification, "getRepository", () =>
      assert.fail("No debe abrir transacción ante datos inválidos"),
    );

    await assert.rejects(
      TurnoSiteClassificationService.replaceAssignment(7, "no-arreglo"),
      BadRequestError,
    );
    await assert.rejects(
      TurnoSiteClassificationService.replaceAssignment(7, [null]),
      BadRequestError,
    );
    await assert.rejects(
      TurnoSiteClassificationService.replaceAssignment(7, [
        { classificationId: 1 },
        { classificationId: 1 },
      ]),
      BadRequestError,
    );
    for (const invalidItem of [
      { classificationId: 0 },
      { classificationId: 1, opensAt: "08:00" },
      { classificationId: 1, closesAt: "12:00" },
      { classificationId: 1, opensAt: "18:00", closesAt: "08:00" },
      { classificationId: 1, opensAt: "08:00", closesAt: "08:00" },
      { classificationId: 1, opensAt: "25:00", closesAt: "26:00" },
    ]) {
      await assert.rejects(
        TurnoSiteClassificationService.replaceAssignment(7, [invalidItem]),
        ValidationError,
      );
    }

    assert.equal(repoSpy.mock.callCount(), 0);
  });

  it("rechaza sede inexistente o clasificaciones inactivas sin borrar asignaciones", async (t) => {
    const missingSite = mockSiteClassificationTransaction(t, { headquarter: null });
    await assert.rejects(
      TurnoSiteClassificationService.replaceAssignment(99, [{ classificationId: 1 }]),
      NotFoundError,
    );
    assert.equal(missingSite.deletedCriteria, null);

    const inactive = mockSiteClassificationTransaction(t, {
      headquarter: { id: 7 },
      activeClassifications: [],
    });
    await assert.rejects(
      TurnoSiteClassificationService.replaceAssignment(7, [{ classificationId: 5 }]),
      BadRequestError,
    );
    assert.equal(inactive.deletedCriteria, null);
  });
});

describe("Clasificaciones y horarios por sede — Horarios y consulta pública", () => {
  it("evalúa apertura inclusiva, cierre exclusivo y jornada completa en America/Bogota", () => {
    const morning = { opensAt: "07:00:00", closesAt: "12:00:00" };
    assert.equal(TurnoSiteClassificationService.isOpen(morning, "06:59:59"), false);
    assert.equal(TurnoSiteClassificationService.isOpen(morning, "07:00:00"), true);
    assert.equal(TurnoSiteClassificationService.isOpen(morning, "11:59:59"), true);
    assert.equal(TurnoSiteClassificationService.isOpen(morning, "12:00:00"), false);
    assert.equal(
      TurnoSiteClassificationService.isOpen({ opensAt: null, closesAt: null }, "23:59:59"),
      true,
    );
    // 12:00:00 UTC equivale a 07:00:00 en America/Bogota (UTC-5).
    assert.equal(
      TurnoSiteClassificationService.getLocalTime(new Date("2026-12-15T12:00:00Z")),
      "07:00:00",
    );
  });

  it("oculta clasificaciones fuera de horario o inactivas y respeta Confirmación de Citas en getSedeConfig", async (t) => {
    // 17:00:00 UTC = 12:00:00 en America/Bogota (cierre exacto de la franja 07:00-12:00).
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-15T17:00:00Z") });
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({
      headquarterId: 7,
      slug: "sede-norte",
      latitude: 7.9,
      longitude: -72.5,
      geoRadiusMeters: 150,
      averageServiceMinutes: 10,
      isFloorRoutingEnabled: false,
      headquarter: { name: "Sede Norte", address: "Calle 1" },
    }));
    t.mock.method(TurnoSedeServicio, "find", async () => [{ serviceId: 2 }]);
    t.mock.method(ServicioAtencion, "find", async () => [
      { id: 2, name: "Medicina", code: null },
    ]);
    t.mock.method(TipoDocumento, "find", async () => [{ id: 1, name: "CC" }]);
    t.mock.method(TurnoSiteClassification, "find", async () => [
      { headquarterId: 7, classificationId: 1, opensAt: "07:00:00", closesAt: "12:00:00" },
      { headquarterId: 7, classificationId: 2, opensAt: "12:00:00", closesAt: "17:00:00" },
      { headquarterId: 7, classificationId: 3, opensAt: null, closesAt: null },
    ]);
    let queriedIds: unknown;
    t.mock.method(TurnoClassification, "find", async (options: { where: { id: { value: number[] } } }) => {
      queriedIds = options.where.id.value;
      return [
        { code: "TRAMITES_ADMINISTRATIVOS", name: "Trámites administrativos" },
        { code: "CONFIRMACION_CITAS", name: "Confirmación de citas" },
      ];
    });

    const harness = responseHarness();
    await TurnosPublicController.getSedeConfig(
      { params: { slug: "sede-norte" } } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.deepEqual(harness.errors, []);
    // ID 1 cerró exactamente a las 12:00; solo pasan 2 y 3.
    assert.deepEqual(queriedIds, [2, 3]);
    // CONFIRMACION_CITAS se filtra porque su servicio reservado no está asignado a la sede.
    assert.deepEqual(harness.body.classifications, [
      {
        code: "TRAMITES_ADMINISTRATIVOS",
        name: "Trámites administrativos",
        requiresServiceSelection: true,
      },
    ]);
  });

  it("devuelve lista vacía cuando la sede no tiene clasificaciones asignadas", async (t) => {
    t.mock.method(TurnoSiteClassification, "find", async () => []);
    const catalogSpy = t.mock.method(TurnoClassification, "find", async () =>
      assert.fail("No debe consultar el catálogo sin asignaciones"),
    );

    const available = await TurnoSiteClassificationService.getAvailableForSite(7);

    assert.deepEqual(available, []);
    assert.equal(catalogSpy.mock.callCount(), 0);
  });
});

describe("Clasificaciones y horarios por sede — Emisión e integridad global", () => {
  const baseInput = {
    headquarterId: 7,
    serviceId: 2,
    priority: TurnoPriority.GENERAL,
    classification: "ASIGNACION_CITAS",
    documentNumber: "123456",
    documentTypeId: 1,
    name: "Paciente",
    phoneNumber: "3000000000",
  };

  function mockIssuance(
    t: TestContext,
    siteClassifications: Array<{
      classificationId: number;
      opensAt: string | null;
      closesAt: string | null;
    }>,
  ) {
    const saved: object[] = [];
    const manager = {
      findOne: async (entity: unknown) => {
        if (entity === TurnoClassification) {
          return { id: 8, code: "ASIGNACION_CITAS", isActive: true };
        }
        if (entity === Pacientes) return { id: 5, documentNumber: "123456", documentTypeId: 1 };
        if (entity === TurnoSedeConfig) return { headquarterId: 7, isFloorRoutingEnabled: false };
        if (entity === Sedes) return { id: 7 };
        if (entity === ServicioAtencion) return { id: 2, status: true, code: null };
        if (entity === Turno) return null;
        assert.fail("Entidad inesperada");
      },
      find: async (entity: unknown) => {
        if (entity === TurnoSiteClassification) return siteClassifications;
        if (entity === TurnoSedeServicio) return [{ serviceId: 2 }];
        assert.fail("Consulta inesperada");
      },
      create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
      save: async (entity: object) => {
        saved.push(entity);
        if (entity instanceof Turno) entity.id = 99;
        return entity;
      },
    } as unknown as EntityManager;

    t.mock.method(Turno, "getRepository", () => ({
      manager: {
        transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager),
      },
    } as unknown as Repository<Turno>));
    t.mock.method(TurnoQueueService, "getNextDailyNumber", async () => 1);
    return saved;
  }

  it("rechaza la emisión cuando la sede no tiene clasificaciones configuradas", async (t) => {
    const saved = mockIssuance(t, []);

    await assert.rejects(
      TurnoIssuanceService.issue(baseInput),
      (error: unknown) =>
        error instanceof BadRequestError &&
        error.message === "La sede no tiene clasificaciones de trámite configuradas",
    );
    assert.equal(saved.length, 0);
  });

  it("rechaza la emisión cuando la clasificación no está asignada a la sede", async (t) => {
    const saved = mockIssuance(t, [{ classificationId: 99, opensAt: null, closesAt: null }]);

    await assert.rejects(
      TurnoIssuanceService.issue(baseInput),
      (error: unknown) =>
        error instanceof BadRequestError &&
        error.message === "La clasificación seleccionada no está habilitada para esta sede",
    );
    assert.equal(saved.length, 0);
  });

  for (const channel of [TurnoIssueChannel.PUBLIC, TurnoIssueChannel.ATRILE]) {
    it(`rechaza emitir fuera de horario y permite dentro de horario por canal ${channel}`, async (t) => {
      // 17:00:00 UTC = 12:00:00 America/Bogota (cierre exacto).
      t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-15T17:00:00Z") });
      const closedSaved = mockIssuance(t, [
        { classificationId: 8, opensAt: "07:00:00", closesAt: "12:00:00" },
      ]);

      await assert.rejects(
        TurnoIssuanceService.issue({ ...baseInput, issueChannel: channel }),
        (error: unknown) =>
          error instanceof BadRequestError &&
          error.message === "La clasificación seleccionada no está disponible en este horario",
      );
      assert.equal(closedSaved.length, 0);

      // 12:00:00 UTC = 07:00:00 America/Bogota (apertura exacta).
      t.mock.timers.setTime(new Date("2026-12-15T12:00:00Z").getTime());
      const openSaved = mockIssuance(t, [
        { classificationId: 8, opensAt: "07:00:00", closesAt: "12:00:00" },
      ]);
      const result = await TurnoIssuanceService.issue({
        ...baseInput,
        issueChannel: channel,
      });

      assert.equal(result.created, true);
      assert.equal(result.turno.issueChannel, channel);
      assert.ok(openSaved.some((entity) => entity instanceof Turno));
    });
  }

  it("impide eliminar una clasificación del catálogo si sigue asignada a una sede", async (t) => {
    const classification = Object.assign(new TurnoClassification(), {
      id: 8,
      code: "ASIGNACION_CITAS",
      name: "Asignación de citas",
      isActive: true,
    });
    let removed = false;
    const manager = {
      findOne: async (entity: unknown) => {
        if (entity === TurnoClassification) return classification;
        if (entity === Turno) return null;
        if (entity === TurnoSiteClassification) return { headquarterId: 7 };
        assert.fail("Entidad inesperada");
      },
      remove: async () => {
        removed = true;
      },
    } as unknown as EntityManager;

    t.mock.method(TurnoClassification, "getRepository", () => ({
      manager: {
        transaction: async (_isolation: string, work: (em: EntityManager) => unknown) =>
          work(manager),
      },
    } as unknown as Repository<TurnoClassification>));

    await assert.rejects(
      TurnoClassificationAdminService.remove(8),
      (error: unknown) =>
        error instanceof ConflictError &&
        error.message ===
          "No se puede eliminar una clasificación asignada a una o más sedes",
    );
    assert.equal(removed, false);
  });

  it("permite eliminar una clasificación sin turnos ni sedes asignadas", async (t) => {
    const classification = Object.assign(new TurnoClassification(), {
      id: 8,
      code: "TEMPORAL",
      name: "Temporal",
      isActive: true,
    });
    let removed = false;
    const manager = {
      findOne: async (entity: unknown) =>
        entity === TurnoClassification ? classification : null,
      remove: async () => {
        removed = true;
      },
    } as unknown as EntityManager;

    t.mock.method(TurnoClassification, "getRepository", () => ({
      manager: {
        transaction: async (_isolation: string, work: (em: EntityManager) => unknown) =>
          work(manager),
      },
    } as unknown as Repository<TurnoClassification>));

    await TurnoClassificationAdminService.remove(8);
    assert.equal(removed, true);
  });
});

describe("Controlador administrativo, rutas y migración", () => {
  it("valida headquarterId y delega consulta y guardado en TurnosAdminController", async (t) => {
    const badGet = responseHarness();
    await TurnosAdminController.getClasificacionesSede(
      { params: { headquarterId: "abc" } } as unknown as Request,
      badGet.response,
      badGet.next,
    );
    assert.ok(badGet.errors[0] instanceof BadRequestError);

    const badSave = responseHarness();
    await TurnosAdminController.saveClasificacionesSede(
      { params: { headquarterId: "0" }, body: { classifications: [] } } as unknown as Request,
      badSave.response,
      badSave.next,
    );
    assert.ok(badSave.errors[0] instanceof BadRequestError);

    t.mock.method(TurnoSiteClassificationService, "getAssignment", async (id: number) => ({
      headquarterId: id,
      assignedClassificationIds: [1],
      classifications: [],
    }));
    const okGet = responseHarness();
    await TurnosAdminController.getClasificacionesSede(
      { params: { headquarterId: "7" } } as unknown as Request,
      okGet.response,
      okGet.next,
    );
    assert.deepEqual(okGet.errors, []);
    assert.equal(okGet.body.headquarterId, 7);

    t.mock.method(
      TurnoSiteClassificationService,
      "replaceAssignment",
      async (id: number, classifications: unknown) => ({
        headquarterId: id,
        classifications,
      }),
    );
    const okSave = responseHarness();
    await TurnosAdminController.saveClasificacionesSede(
      {
        params: { headquarterId: "7" },
        body: { classifications: [{ classificationId: 1, opensAt: "08:00", closesAt: "12:00" }] },
      } as unknown as Request,
      okSave.response,
      okSave.next,
    );
    assert.deepEqual(okSave.errors, []);
    assert.equal(okSave.body.message, "Clasificaciones de sede actualizadas con éxito");
  });

  it("registra GET para gestión y PUT protegido para Administrador en turnos-admin.routes", () => {
    const stack = (
      adminRouter as unknown as {
        stack: Array<{
          route?: {
            path: string;
            methods: Record<string, boolean>;
            stack: Array<{ handle: unknown }>;
          };
        }>;
      }
    ).stack;

    const getRoute = stack.find(
      (layer) =>
        layer.route?.path === "/sedes/:headquarterId/clasificaciones" &&
        layer.route.methods.get,
    );
    const putRoute = stack.find(
      (layer) =>
        layer.route?.path === "/sedes/:headquarterId/clasificaciones" &&
        layer.route.methods.put,
    );

    assert.ok(getRoute);
    assert.ok(putRoute);
    assert.equal(getRoute.route?.stack.length, 1);
    // PUT incluye middleware de autorización de Administrador además del handler.
    assert.equal(putRoute.route?.stack.length, 2);
  });

  it("define el esquema de turno_site_classifications, check horario y precarga inicial", async (t) => {
    const source = new DataSource({
      type: "mysql",
      database: "test",
      entities: [__dirname + "/../../../**/entities/*{.ts,.js}"],
    });
    await source["buildMetadatas"]();

    const metadata = source.getMetadata(TurnoSiteClassification);
    assert.equal(metadata.tableName, "turno_site_classifications");
    assert.deepEqual(
      metadata.primaryColumns.map(({ databaseName }) => databaseName),
      ["headquarter_id", "classification_id"],
    );
    const siteFk = metadata.foreignKeys.find(
      (fk) => fk.referencedEntityMetadata.target === Sedes,
    );
    const classificationFk = metadata.foreignKeys.find(
      (fk) => fk.referencedEntityMetadata.target === TurnoClassification,
    );
    assert.equal(siteFk?.onDelete, "CASCADE");
    assert.equal(classificationFk?.onDelete, "RESTRICT");

    const statements: string[] = [];
    const runner = source.createQueryRunner();
    runner.enableSqlMemory();
    t.mock.method(runner, "query", async (sql: string) => {
      statements.push(sql);
      return [];
    });

    await new AddTurnoSiteClassifications1797366900000().up(runner);
    const [tableQuery] = runner.getMemorySql().upQueries;
    assert.match(tableQuery.query, /CREATE TABLE `turno_site_classifications`/);
    assert.match(tableQuery.query, /REFERENCES `headquarters` \(`id`\) ON DELETE CASCADE/);
    assert.match(tableQuery.query, /REFERENCES `turno_classifications` \(`id`\) ON DELETE RESTRICT/);
    assert.match(statements[0], /ck_turno_site_classifications_hours/);
    assert.match(statements[0], /opens_at < closes_at/);
    assert.match(statements[1], /INSERT IGNORE INTO turno_site_classifications/);
    assert.match(statements[1], /FROM turno_sedes_config/);
    assert.match(statements[1], /tc\.is_active = 1/);

    const dropped: string[] = [];
    const downRunner = {
      dropTable: async (table: string) => {
        dropped.push(table);
      },
    } as unknown as QueryRunner;
    await new AddTurnoSiteClassifications1797366900000().down(downRunner);
    assert.deepEqual(dropped, ["turno_site_classifications"]);
  });
});
