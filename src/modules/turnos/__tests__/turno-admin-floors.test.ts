import { describe, it, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Module } from "node:module";
import { NextFunction, Request, Response } from "express";
import { Between, EntityManager, FindOneOptions, In, Repository } from "typeorm";
import { ModuloAtencion } from "../entities/ModuloAtencion";
import { SesionAtencion } from "../entities/SesionAtencion";
import { Turno, TurnoStatus } from "../entities/Turno";
import { TurnoClassification } from "../entities/TurnoClassification";
import { TurnoFloor } from "../entities/TurnoFloor";
import { TurnoFloorService } from "../entities/TurnoFloorService";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { Sedes } from "../../catalog/entities/sedes";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@core/utils/custom-errors";
import { TurnoClassificationAdminService } from "../services/turno-classification-admin.service";
import { TurnoDayService } from "../services/turno-day.service";
import { TurnoFloorAdminService } from "../services/turno-floor-admin.service";

const appPath = require.resolve("../../../app");
const previousApp = require.cache[appPath];
const appStub = new Module(appPath);
appStub.exports = { io: null };
require.cache[appPath] = appStub;
const { TurnoSocketService } = require("../services/turno-socket.service") as typeof import("../services/turno-socket.service");
const { TurnosAdminController } = require("../controllers/turnos-admin.controller") as typeof import("../controllers/turnos-admin.controller");
if (previousApp) require.cache[appPath] = previousApp;
else delete require.cache[appPath];

function responseHarness() {
  let body: Record<string, unknown> = {};
  const errors: unknown[] = [];
  const response = {
    status: () => response,
    json: (value: Record<string, unknown>) => {
      body = value;
      return response;
    },
  } as unknown as Response;

  return {
    response,
    next: ((error: unknown) => errors.push(error)) as NextFunction,
    errors,
    get body() {
      return body;
    },
  };
}

function mockFloorTransaction(
  t: TestContext,
  manager: Partial<EntityManager>,
) {
  t.mock.method(TurnoFloor, "getRepository", () => ({
    manager: {
      transaction: async (
        _isolation: string,
        work: (transactionManager: EntityManager) => unknown,
      ) => work(manager as EntityManager),
    },
  } as unknown as Repository<TurnoFloor>));
}

describe("Catálogo administrativo de clasificaciones", () => {
  it("normaliza el código y rechaza códigos inválidos", async (t) => {
    t.mock.method(TurnoClassification, "findOne", async () => null);
    t.mock.method(TurnoClassification, "save", async (data: unknown) => data);

    const created = await TurnoClassificationAdminService.create({
      code: "  asignacion_citas  ",
      name: "  Asignación de citas  ",
    });

    assert.equal(created.code, "ASIGNACION_CITAS");
    assert.equal(created.name, "Asignación de citas");
    assert.equal(created.isActive, true);

    await assert.rejects(
      () => TurnoClassificationAdminService.create({ code: "a-b", name: "X" }),
      ValidationError,
    );
  });

  it("rechaza un estado inválido antes de consultar el catálogo", async () => {
    await assert.rejects(
      () => TurnoClassificationAdminService.create({ code: "CITAS", name: "Citas", isActive: "otro" }),
      { name: "ValidationError", message: "El estado de la clasificación no es válido" },
    );
  });

  it("rechaza códigos duplicados", async (t) => {
    t.mock.method(TurnoClassification, "findOne", async () => ({ id: 1 }));

    await assert.rejects(
      () =>
        TurnoClassificationAdminService.create({
          code: "ASIGNACION_CITAS",
          name: "Asignación",
        }),
      ConflictError,
    );
  });

  it("permite editar nombre y estado, pero no el código", async (t) => {
    const classification = Object.assign(new TurnoClassification(), {
      id: 3,
      code: "TRAMITES",
      name: "Trámites",
      isActive: true,
    });
    const manager = {
      findOne: async () => classification,
      save: async (item: TurnoClassification) => item,
    } as unknown as EntityManager;
    t.mock.method(TurnoClassification, "getRepository", () => ({
      manager: {
        transaction: async (
          _isolation: string,
          work: (transactionManager: EntityManager) => unknown,
        ) => work(manager),
      },
    } as unknown as Repository<TurnoClassification>));

    const updated = await TurnoClassificationAdminService.update(3, {
      name: "Trámites administrativos",
      isActive: false,
    });
    assert.equal(updated.name, "Trámites administrativos");
    assert.equal(updated.isActive, false);

    await assert.rejects(
      () =>
        TurnoClassificationAdminService.update(3, { code: "OTRO_CODIGO" }),
      BadRequestError,
    );
  });

  it("bloquea eliminar una clasificación usada por turnos", async (t) => {
    const classification = Object.assign(new TurnoClassification(), {
      id: 3,
      code: "TRAMITES",
      name: "Trámites",
      isActive: true,
    });
    const manager = {
      findOne: async (entity: unknown) =>
        entity === TurnoClassification ? classification : { id: 99 },
      remove: async () => undefined,
    } as unknown as EntityManager;
    t.mock.method(TurnoClassification, "getRepository", () => ({
      manager: {
        transaction: async (
          _isolation: string,
          work: (transactionManager: EntityManager) => unknown,
        ) => work(manager),
      },
    } as unknown as Repository<TurnoClassification>));

    await assert.rejects(
      () => TurnoClassificationAdminService.remove(3),
      ConflictError,
    );
  });
});

describe("Administración de pisos", () => {
  it("rechaza campos inválidos antes de abrir una transacción", async () => {
    for (const input of [
      { headquarterId: 0, code: "P1", name: "Piso 1" },
      { headquarterId: 1, code: "P".repeat(21), name: "Piso 1" },
      { headquarterId: 1, code: "P1", name: "  " },
    ]) {
      await assert.rejects(() => TurnoFloorAdminService.createFloor(input), ValidationError);
    }
  });

  it("crea un piso normalizando código y nombre", async (t) => {
    const manager = {
      findOne: async (entity: unknown) => (entity === Sedes ? { id: 1 } : null),
      save: async (floor: TurnoFloor) => Object.assign(floor, { id: 10 }),
    } as unknown as EntityManager;
    mockFloorTransaction(t, manager);

    const floor = await TurnoFloorAdminService.createFloor({
      headquarterId: 1,
      code: "  p1  ",
      name: "  Piso 1  ",
    });

    assert.equal(floor.id, 10);
    assert.equal(floor.code, "P1");
    assert.equal(floor.name, "Piso 1");
  });

  it("rechaza un código duplicado en la misma sede", async (t) => {
    const manager = {
      findOne: async (entity: unknown) =>
        entity === Sedes ? { id: 1 } : { id: 4 },
    } as unknown as EntityManager;
    mockFloorTransaction(t, manager);

    await assert.rejects(
      () =>
        TurnoFloorAdminService.createFloor({
          headquarterId: 1,
          code: "P1",
          name: "Piso 1",
        }),
      ConflictError,
    );
  });

  it("rechaza cambiar la sede de un piso", async (t) => {
    const floor = Object.assign(new TurnoFloor(), {
      id: 4,
      headquarterId: 1,
      code: "P1",
      name: "Piso 1",
    });
    const manager = {
      findOne: async () => floor,
    } as unknown as EntityManager;
    mockFloorTransaction(t, manager);

    await assert.rejects(
      () => TurnoFloorAdminService.updateFloor(4, { headquarterId: 2 }),
      BadRequestError,
    );
  });

  it("bloquea eliminar un piso con módulos asignados", async (t) => {
    const floor = Object.assign(new TurnoFloor(), {
      id: 4,
      headquarterId: 1,
      code: "P1",
      name: "Piso 1",
    });
    const manager = {
      findOne: async () => floor,
      count: async (entity: unknown) =>
        entity === ModuloAtencion ? 1 : 0,
    } as unknown as EntityManager;
    mockFloorTransaction(t, manager);

    await assert.rejects(
      () => TurnoFloorAdminService.deleteFloor(4),
      ConflictError,
    );
  });
});

describe("Servicios y franjas por piso", () => {
  it("rechaza franjas incompletas o invertidas", async () => {
    await assert.rejects(
      () =>
        TurnoFloorAdminService.replaceFloorServices(4, [
          { serviceId: 1, opensAt: "08:00" },
        ]),
      ValidationError,
    );

    await assert.rejects(
      () =>
        TurnoFloorAdminService.replaceFloorServices(4, [
          { serviceId: 1, opensAt: "18:00", closesAt: "08:00" },
        ]),
      ValidationError,
    );
  });

  it("rechaza horas fuera de rango e IDs de servicio inválidos", async () => {
    for (const offer of [
      { serviceId: 1, opensAt: "07:00", closesAt: "24:00" },
      { serviceId: 0 },
    ]) {
      await assert.rejects(
        () => TurnoFloorAdminService.replaceFloorServices(4, [offer]),
        ValidationError,
      );
    }
  });

  it("rechaza servicios duplicados en el reemplazo", async () => {
    await assert.rejects(
      () =>
        TurnoFloorAdminService.replaceFloorServices(4, [
          { serviceId: 1 },
          { serviceId: 1 },
        ]),
      BadRequestError,
    );
  });

  it("rechaza servicios no asignados a la sede", async (t) => {
    const floor = Object.assign(new TurnoFloor(), {
      id: 4,
      headquarterId: 1,
      code: "P1",
      name: "Piso 1",
    });
    const manager = {
      findOne: async () => floor,
      find: async (entity: unknown) =>
        entity === TurnoSedeServicio ? [] : [{ id: 1, name: "Medicina" }],
    } as unknown as EntityManager;
    mockFloorTransaction(t, manager);

    await assert.rejects(
      () =>
        TurnoFloorAdminService.replaceFloorServices(4, [{ serviceId: 1 }]),
      BadRequestError,
    );
  });

  for (const [date, blocks] of [
    ["2026-11-30T05:00:00Z", true],
    ["2026-11-30T04:59:59Z", false],
  ] as const) it(`${blocks ? "bloquea" : "permite"} retirar una oferta con un turno sin resolver ${blocks ? "de hoy" : "de ayer"}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-30T05:01:00Z") });
    const floor = Object.assign(new TurnoFloor(), {
      id: 4,
      headquarterId: 1,
      code: "P1",
      name: "Piso 1",
    });
    let deleted = false;
    const manager = {
      findOne: async (entity: unknown, { where }: FindOneOptions<Turno>) => {
        if (entity === TurnoFloor) return floor;
        if (entity === Turno) {
          const { start, end } = TurnoDayService.getRange();
          assert.deepEqual(where, {
            headquarterId: 1,
            floorId: 4,
            serviceId: In([1]),
            status: In([TurnoStatus.PENDIENTE, TurnoStatus.LLAMADO, TurnoStatus.EN_ATENCION]),
            createdAt: Between(start, end),
          });
          const createdAt = new Date(date);
          return createdAt >= start && createdAt <= end ? { id: 99 } : null;
        }
        return null;
      },
      find: async (entity: unknown) => entity === TurnoFloorService ? [{ serviceId: 1 }] : [],
      delete: async () => { deleted = true; },
    } as unknown as EntityManager;
    mockFloorTransaction(t, manager);

    const result = TurnoFloorAdminService.replaceFloorServices(4, []);
    if (blocks) await assert.rejects(result, ConflictError);
    else assert.deepEqual((await result).services, []);
    assert.equal(deleted, !blocks);
  });

  it("reemplaza el conjunto y devuelve las horas en HH:mm", async (t) => {
    const floor = Object.assign(new TurnoFloor(), {
      id: 4,
      headquarterId: 1,
      code: "P1",
      name: "Piso 1",
    });
    const manager = {
      findOne: async () => floor,
      find: async (entity: unknown) => {
        if (entity === TurnoSedeServicio) return [{ serviceId: 1 }];
        if (entity === ServicioAtencion) return [{ id: 1, name: "Medicina" }];
        return [];
      },
      delete: async () => undefined,
      insert: async () => undefined,
    } as unknown as EntityManager;
    mockFloorTransaction(t, manager);

    const result = await TurnoFloorAdminService.replaceFloorServices(4, [
      { serviceId: 1, opensAt: "08:00", closesAt: "17:00" },
    ]);

    assert.deepEqual(result.services, [
      {
        serviceId: 1,
        serviceName: "Medicina",
        opensAt: "08:00",
        closesAt: "17:00",
      },
    ]);
  });
});

describe("Activación del enrutamiento por piso", () => {
  function routingManager(options: {
    unresolvedTurnCreatedAt?: Date;
    modulesWithoutFloor?: { code: string }[];
    offer?: { floorId: number } | null;
    currentValue?: boolean;
  }) {
    return {
      findOne: async (entity: unknown, query: FindOneOptions<Turno>) => {
        if (entity === Sedes) return { id: 1 };
        if (entity === TurnoSedeConfig) {
          return { isFloorRoutingEnabled: options.currentValue ?? false };
        }
        if (entity === Turno) {
          const { start, end } = TurnoDayService.getRange();
          assert.deepEqual(query.where, {
            headquarterId: 1,
            status: In([TurnoStatus.PENDIENTE, TurnoStatus.LLAMADO, TurnoStatus.EN_ATENCION]),
            createdAt: Between(start, end),
          });
          const createdAt = options.unresolvedTurnCreatedAt;
          return createdAt && createdAt >= start && createdAt <= end
            ? { id: 1 }
            : null;
        }
        if (entity === TurnoFloorService) return options.offer ?? null;
        return null;
      },
      find: async (entity: unknown) =>
        entity === ModuloAtencion ? options.modulesWithoutFloor ?? [] : [],
    } as unknown as EntityManager;
  }

  it("rechaza habilitar con turnos sin resolver del día operativo", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-30T05:01:00Z") });
    mockFloorTransaction(
      t,
      routingManager({ unresolvedTurnCreatedAt: new Date("2026-11-30T05:00:00Z") }),
    );

    await assert.rejects(
      () => TurnoFloorAdminService.assertCanChangeRoutingMode(1, true),
      ConflictError,
    );
  });

  it("permite habilitar con un turno sin resolver del día anterior en Bogotá", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-30T05:01:00Z") });
    mockFloorTransaction(
      t,
      routingManager({
        unresolvedTurnCreatedAt: new Date("2026-11-30T04:59:59Z"),
        offer: { floorId: 4 },
      }),
    );

    await TurnoFloorAdminService.assertCanChangeRoutingMode(1, true);
  });

  it("rechaza habilitar con módulos activos sin piso", async (t) => {
    mockFloorTransaction(
      t,
      routingManager({ modulesWithoutFloor: [{ code: "M1" }] }),
    );

    await assert.rejects(
      () => TurnoFloorAdminService.assertCanChangeRoutingMode(1, true),
      ConflictError,
    );
  });

  it("rechaza habilitar sin ofertas en ningún piso", async (t) => {
    mockFloorTransaction(t, routingManager({ offer: null }));

    await assert.rejects(
      () => TurnoFloorAdminService.assertCanChangeRoutingMode(1, true),
      ConflictError,
    );
  });

  it("permite habilitar con módulos asignados y ofertas", async (t) => {
    mockFloorTransaction(t, routingManager({ offer: { floorId: 4 } }));

    await TurnoFloorAdminService.assertCanChangeRoutingMode(1, true);
  });

  it("permite deshabilitar sin borrar configuración", async (t) => {
    mockFloorTransaction(t, routingManager({ currentValue: true }));

    await TurnoFloorAdminService.assertCanChangeRoutingMode(1, false);
  });
});

describe("Validación del piso de un módulo", () => {
  it("rechaza un piso de otra sede", async (t) => {
    t.mock.method(TurnoFloor, "findOne", async () => ({
      id: 5,
      headquarterId: 2,
    }));

    await assert.rejects(
      () => TurnoFloorAdminService.assertModuleFloor(1, 5),
      NotFoundError,
    );
  });

  it("rechaza cambiar de piso un módulo con sesión activa", async (t) => {
    t.mock.method(TurnoFloor, "findOne", async () => ({
      id: 5,
      headquarterId: 1,
    }));
    t.mock.method(SesionAtencion, "findOne", async () => ({ id: 9 }));

    await assert.rejects(
      () =>
        TurnoFloorAdminService.assertModuleFloor(1, 5, {
          moduloId: 4,
          currentFloorId: 3,
        }),
      ConflictError,
    );
  });

  it("rechaza un piso sin ofertas cuando la sede ya enruta por piso", async (t) => {
    t.mock.method(TurnoFloor, "findOne", async () => ({
      id: 5,
      headquarterId: 1,
    }));
    t.mock.method(TurnoSedeConfig, "findOne", async () => ({
      isFloorRoutingEnabled: true,
    }));
    t.mock.method(TurnoFloorService, "findOne", async () => null);

    await assert.rejects(
      () => TurnoFloorAdminService.assertModuleFloor(1, 5),
      ConflictError,
    );
  });

  it("permite quitar el piso si no hay sesión activa", async (t) => {
    t.mock.method(SesionAtencion, "findOne", async () => null);

    const result = await TurnoFloorAdminService.assertModuleFloor(1, null, {
      moduloId: 4,
      currentFloorId: 3,
    });

    assert.equal(result, null);
  });
});

describe("Controladores administrativos de pisos y clasificaciones", () => {
  it("incluye floorId en el listado de módulos", async (t) => {
    t.mock.method(ModuloAtencion, "find", async () => [
      {
        id: 1,
        headquarterId: 2,
        headquarter: { name: "Sede" },
        code: "M1",
        name: "Módulo 1",
        floorId: 3,
        isActive: true,
      },
    ]);

    const harness = responseHarness();
    await TurnosAdminController.getModulos(
      { query: { headquarterId: "2" } } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.deepEqual(harness.errors, []);
    assert.equal((harness.body as unknown as { floorId: number }[])[0].floorId, 3);
  });

  it("guarda el piso al crear un módulo", async (t) => {
    t.mock.method(TurnoFloorAdminService, "assertModuleFloor", async () => ({
      id: 3,
    }));
    t.mock.method(ModuloAtencion.prototype, "save", async function (this: ModuloAtencion) {
      return this;
    });
    t.mock.method(TurnoSocketService, "notificarCambioSesiones", async () => undefined);

    const harness = responseHarness();
    await TurnosAdminController.createModulo(
      {
        body: {
          headquarterId: 2,
          floorId: 3,
          code: "M1",
          name: "Módulo 1",
        },
      } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.deepEqual(harness.errors, []);
    assert.equal(
      (harness.body.modulo as ModuloAtencion).floorId,
      3,
    );
  });

  it("notifica a la sede al guardar servicios de un piso", async (t) => {
    t.mock.method(TurnoFloorAdminService, "replaceFloorServices", async () => ({
      floorId: 4,
      headquarterId: 2,
      services: [],
    }));
    const notified: number[] = [];
    t.mock.method(
      TurnoSocketService,
      "notificarCambioSesiones",
      async (headquarterId: number) => {
        notified.push(headquarterId);
      },
    );

    const harness = responseHarness();
    await TurnosAdminController.savePisoServicios(
      { params: { id: "4" }, body: { services: [] } } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.deepEqual(harness.errors, []);
    assert.deepEqual(notified, [2]);
  });

  it("conserva el modo de enrutamiento si el campo se omite", async (t) => {
    const config = Object.assign(new TurnoSedeConfig(), {
      id: 1,
      headquarterId: 2,
      slug: "sede",
      latitude: 1,
      longitude: 1,
      geoRadiusMeters: 150,
      isEnabled: true,
      isFloorRoutingEnabled: true,
      averageServiceMinutes: 10,
    });
    t.mock.method(TurnoSedeConfig, "findOne", async () => config);
    t.mock.method(TurnoSedeConfig.prototype, "save", async function (this: TurnoSedeConfig) {
      return this;
    });
    const calls: boolean[] = [];
    t.mock.method(
      TurnoFloorAdminService,
      "assertCanChangeRoutingMode",
      async (_headquarterId: unknown, next: boolean) => {
        calls.push(next);
      },
    );
    t.mock.method(TurnoSocketService, "notificarCambioSesiones", async () => undefined);

    const harness = responseHarness();
    await TurnosAdminController.saveSedeConfig(
      {
        body: {
          headquarterId: 2,
          slug: "sede",
          latitude: 1,
          longitude: 1,
        },
      } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.deepEqual(harness.errors, []);
    assert.deepEqual(calls, [true]);
    assert.equal(
      (harness.body.config as TurnoSedeConfig).isFloorRoutingEnabled,
      true,
    );
  });

  it("valida el modo de enrutamiento al guardar la sede", async (t) => {
    const config = Object.assign(new TurnoSedeConfig(), {
      id: 1,
      headquarterId: 2,
      slug: "sede",
      latitude: 1,
      longitude: 1,
      geoRadiusMeters: 150,
      isEnabled: true,
      isFloorRoutingEnabled: false,
      averageServiceMinutes: 10,
    });
    t.mock.method(TurnoSedeConfig, "findOne", async () => config);
    t.mock.method(TurnoSedeConfig.prototype, "save", async function (this: TurnoSedeConfig) {
      return this;
    });
    const calls: boolean[] = [];
    t.mock.method(
      TurnoFloorAdminService,
      "assertCanChangeRoutingMode",
      async (_headquarterId: unknown, next: boolean) => {
        calls.push(next);
      },
    );
    t.mock.method(TurnoSocketService, "notificarCambioSesiones", async () => undefined);

    const harness = responseHarness();
    await TurnosAdminController.saveSedeConfig(
      {
        body: {
          headquarterId: 2,
          slug: "Sede",
          latitude: 1,
          longitude: 1,
          isFloorRoutingEnabled: true,
        },
      } as unknown as Request,
      harness.response,
      harness.next,
    );

    assert.deepEqual(harness.errors, []);
    assert.deepEqual(calls, [true]);
    assert.equal(
      (harness.body.config as TurnoSedeConfig).isFloorRoutingEnabled,
      true,
    );
  });

});
