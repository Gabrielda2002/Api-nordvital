import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Between, EntityManager, FindOneOptions, FindOperator, Repository } from "typeorm";
import { Sedes } from "../../catalog/entities/sedes";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { Turno } from "../entities/Turno";
import { SesionAtencion } from "../entities/SesionAtencion";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { TurnoSiteServiceService } from "../services/turno-site-service.service";
import { TurnoDayService } from "../services/turno-day.service";
import { ConflictError, BadRequestError } from "@core/utils/custom-errors";

const floorOffers = [
  { headquarterId: 1, floorId: 10, serviceId: 2, opensAt: "08:00:00", closesAt: "12:30:00" },
  { headquarterId: 1, floorId: 10, serviceId: 4, opensAt: "13:00:00", closesAt: "17:00:00" },
  { headquarterId: 2, floorId: 20, serviceId: 4, opensAt: null, closesAt: null },
];

function managerHarness(options?: {
  assignments?: Array<{ serviceId: number }>;
  activeSessions?: Array<{ serviciosAsignados: Array<{ serviceId: number }> }>;
  unresolvedTurnCreatedAt?: Date;
  activeServices?: Array<{ id: number }>;
}) {
  let deleted = false;
  let inserted: Array<{ headquarterId: number; serviceId: number }> = [];
  let offers = [...floorOffers];
  let lock: unknown;
  const manager = {
    findOne: async (entity: unknown, findOptions: FindOneOptions<Turno>) => {
      if (entity === Sedes) {
        lock = findOptions.lock;
        return { id: 1 };
      }
      assert.equal(entity, Turno);
      const { start, end } = TurnoDayService.getRange();
      const where = findOptions.where as { createdAt?: unknown };
      assert.deepEqual(where.createdAt, Between(start, end));
      const createdAt = options?.unresolvedTurnCreatedAt;
      return createdAt && createdAt >= start && createdAt <= end ? { id: 8 } : null;
    },
    find: async (entity: unknown) => {
      if (entity === TurnoSedeServicio) return options?.assignments ?? [];
      if (entity === ServicioAtencion) return options?.activeServices ?? [];
      assert.equal(entity, SesionAtencion);
      return options?.activeSessions ?? [];
    },
    delete: async (entity: unknown, criteria: { headquarterId: number; serviceId?: FindOperator<number[]> }) => {
      assert.equal(entity, TurnoSedeServicio);
      deleted = true;
      const removedIds = criteria.serviceId?.value;
      // Simulate the foreign key cascade for the rows matched by the delete.
      offers = offers.filter(({ headquarterId, serviceId }) =>
        headquarterId !== criteria.headquarterId || (removedIds != null && !removedIds.includes(serviceId)),
      );
    },
    insert: async (entity: unknown, records: Array<{ headquarterId: number; serviceId: number }>) => {
      assert.equal(entity, TurnoSedeServicio);
      inserted = records;
    },
  } as unknown as EntityManager;
  const transaction = async (_isolation: string, work: (transactionManager: EntityManager) => unknown) => work(manager);
  return {
    manager,
    transaction,
    get deleted() { return deleted; },
    get inserted() { return inserted; },
    get offers() { return offers; },
    get lock() { return lock; },
  };
}

describe("Asignación de servicios por sede", () => {
  it("reemplaza asignaciones válidas dentro de una transacción bloqueada", async (t) => {
    const harness = managerHarness({
      assignments: [{ serviceId: 2 }, { serviceId: 4 }],
      activeServices: [{ id: 2 }, { id: 3 }],
    });
    t.mock.method(TurnoSedeServicio, "getRepository", () => ({ manager: { transaction: harness.transaction } } as unknown as Repository<TurnoSedeServicio>));

    const result = await TurnoSiteServiceService.replaceAssignment(1, [3, 2]);

    assert.deepEqual(result, { headquarterId: 1, serviceIds: [3, 2] });
    assert.deepEqual(harness.inserted, [{ headquarterId: 1, serviceId: 3 }]);
    assert.equal(harness.deleted, true);
    assert.deepEqual(harness.offers, [floorOffers[0], floorOffers[2]]);
    assert.deepEqual(harness.lock, { mode: "pessimistic_write" });
  });

  for (const [label, requestedIds, addedIds] of [
    ["guardar los mismos servicios", [4, 2], []],
    ["agregar un servicio", [2, 4, 7], [7]],
  ] as const) {
    it(`conserva todas las ofertas y horarios al ${label}`, async (t) => {
      const harness = managerHarness({
        assignments: [{ serviceId: 2 }, { serviceId: 4 }],
        activeServices: requestedIds.map((id) => ({ id })),
      });
      t.mock.method(TurnoSedeServicio, "getRepository", () => ({ manager: { transaction: harness.transaction } } as unknown as Repository<TurnoSedeServicio>));

      const result = await TurnoSiteServiceService.replaceAssignment(1, requestedIds);

      assert.deepEqual(result, { headquarterId: 1, serviceIds: requestedIds });
      assert.equal(harness.deleted, false);
      assert.deepEqual(harness.inserted, addedIds.map((serviceId) => ({ headquarterId: 1, serviceId })));
      assert.deepEqual(harness.offers, floorOffers);
    });
  }

  it("rechaza IDs repetidos antes de abrir una transacción", async () => {
    await assert.rejects(TurnoSiteServiceService.replaceAssignment(1, [2, 2]), BadRequestError);
  });

  it("impide retirar un servicio utilizado por una sesión activa sin borrar asignaciones", async (t) => {
    const harness = managerHarness({
      assignments: [{ serviceId: 2 }, { serviceId: 4 }],
      activeSessions: [{ serviciosAsignados: [{ serviceId: 2 }] }],
      activeServices: [{ id: 4 }, { id: 7 }],
    });
    t.mock.method(TurnoSedeServicio, "getRepository", () => ({ manager: { transaction: harness.transaction } } as unknown as Repository<TurnoSedeServicio>));

    await assert.rejects(TurnoSiteServiceService.replaceAssignment(1, [4, 7]), ConflictError);
    assert.equal(harness.deleted, false);
    assert.deepEqual(harness.inserted, []);
    assert.deepEqual(harness.offers, floorOffers);
  });

  for (const [date, blocks] of [
    ["2026-11-30T05:00:00Z", true],
    ["2026-11-30T04:59:59Z", false],
  ] as const) it(`${blocks ? "impide" : "permite"} retirar un servicio con un turno sin resolver ${blocks ? "de hoy" : "de ayer"}`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-30T05:01:00Z") });
    const harness = managerHarness({
      assignments: [{ serviceId: 2 }, { serviceId: 4 }],
      unresolvedTurnCreatedAt: new Date(date),
      activeServices: [{ id: 4 }, { id: 7 }],
    });
    t.mock.method(TurnoSedeServicio, "getRepository", () => ({ manager: { transaction: harness.transaction } } as unknown as Repository<TurnoSedeServicio>));

    const result = TurnoSiteServiceService.replaceAssignment(1, [4, 7]);
    if (blocks) await assert.rejects(result, ConflictError);
    else assert.deepEqual(await result, { headquarterId: 1, serviceIds: [4, 7] });
    assert.equal(harness.deleted, !blocks);
    assert.deepEqual(harness.inserted, blocks ? [] : [{ headquarterId: 1, serviceId: 7 }]);
    assert.deepEqual(harness.offers, blocks ? floorOffers : floorOffers.slice(1));
  });

  it("no modifica asignaciones si un servicio solicitado no está activo", async (t) => {
    const harness = managerHarness({ activeServices: [] });
    t.mock.method(TurnoSedeServicio, "getRepository", () => ({ manager: { transaction: harness.transaction } } as unknown as Repository<TurnoSedeServicio>));

    await assert.rejects(TurnoSiteServiceService.replaceAssignment(1, [7]), BadRequestError);
    assert.equal(harness.deleted, false);
  });
});
