import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DataSource, EntityManager, QueryRunner, Repository, TableColumn, TableIndex } from "typeorm";
import { TurnoIssuanceService } from "../services/turno-issuance.service";
import { TurnoDayService } from "../services/turno-day.service";
import { TurnoGeoService } from "../services/turno-geo.service";
import { TurnoQueueService } from "../services/turno-queue.service";
import { TurnoFloorRoutingService } from "../services/turno-floor-routing.service";
import { Turno, TurnoPriority, TurnoStatus } from "../entities/Turno";
import { TurnoClassification } from "../entities/TurnoClassification";
import { TurnoSiteClassification } from "../entities/TurnoSiteClassification";
import { TurnoFloorService } from "../entities/TurnoFloorService";
import { TurnoFloor } from "../entities/TurnoFloor";
import { ModuloAtencion } from "../entities/ModuloAtencion";
import { SesionAtencion } from "../entities/SesionAtencion";
import { AddTurnoClassificationCatalog1796069013938 } from "../../../migrations/1796069013938-add-turno-classification-catalog";
import { AddTurnoFloors1796069068354 } from "../../../migrations/1796069068354-add-turno-floors";
import { AddAttentionServiceMetadata1796154977708 } from "../../../migrations/1796154977708-add-attention-service-metadata";
import { TurnoSedeConfig } from "../entities/TurnoSedeConfig";
import { TurnoTracking } from "../entities/TurnoTracking";
import { Pacientes } from "../../patients/entities/pacientes";
import { TipoDocumento } from "../../catalog/entities/tipo-documento";
import { Sedes } from "../../catalog/entities/sedes";
import { ServicioAtencion } from "../../catalog/entities/servicio-atencion";
import { TurnoSedeServicio } from "../entities/TurnoSedeServicio";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@core/utils/custom-errors";

const input = {
  headquarterId: 1, serviceId: 2, priority: TurnoPriority.GENERAL,
  classification: "ASIGNACION_CITAS",
  documentNumber: "123456", documentTypeId: 1, name: "Nombre recibido", phoneNumber: "3000000000",
};
const activeClassification = { id: 8, code: input.classification, isActive: true };

function floorOffer(floorId: number, opensAt: string | null = null, closesAt: string | null = null) {
  return { floorId, opensAt, closesAt, floor: { id: floorId, code: String(floorId), name: `Piso ${floorId}` } };
}

describe("Ingreso a colas por piso", () => {
  const beforeClosing = new Date("2026-11-30T14:29:59Z");
  const closing = new Date("2026-11-30T14:30:00Z");

  it("acepta la apertura, excluye la hora de cierre y prefiere el piso actual en transferencias", async () => {
    const offer = floorOffer(1, "06:00:00", "09:30:00");
    assert.equal(TurnoFloorRoutingService.isOpen(offer, "05:59:59"), false);
    assert.equal(TurnoFloorRoutingService.isOpen(offer, "06:00:00"), true);

    const assignment = Object.assign(new TurnoSedeServicio(), { headquarterId: 1, serviceId: 2 });
    let offers = [offer, floorOffer(2, "09:30:00", "16:00:00")];
    const manager = { find: async () => offers } as unknown as EntityManager;
    assert.equal((await TurnoFloorRoutingService.assignFloor(manager, assignment, beforeClosing)).id, 1);
    assert.equal((await TurnoFloorRoutingService.assignFloor(manager, assignment, closing, 1)).id, 2);
    offers = [offer];
    await assert.rejects(TurnoFloorRoutingService.assignFloor(manager, assignment, closing), BadRequestError);
    offers = [offer, floorOffer(2)];
    assert.equal((await TurnoFloorRoutingService.assignFloor(manager, assignment, beforeClosing, 1)).id, 1);
  });

  it("usa carga por módulo activo único en vez de elegir solo por número de pendientes", async () => {
    const assignment = Object.assign(new TurnoSedeServicio(), { headquarterId: 1, serviceId: 2 });
    const sessions = [10, 10, 11, 12, 20].map((moduloId) => ({ moduloId, modulo: { floorId: moduloId === 20 ? 2 : 1 } }));
    const builder = {
      select: () => builder, addSelect: () => builder, where: () => builder,
      andWhere: () => builder, groupBy: () => builder,
      getRawMany: async () => [{ floorId: 1, pending: "6" }, { floorId: 2, pending: "3" }],
    };
    const manager = {
      find: async (entity: unknown) => entity === TurnoFloorService ? [floorOffer(1), floorOffer(2), floorOffer(3)] : sessions,
      createQueryBuilder: () => builder,
      update: async (_entity: unknown, _where: unknown, values: unknown) => assert.deepEqual(values, { floorRoutingCursor: 1 }),
    } as unknown as EntityManager;
    assert.equal((await TurnoFloorRoutingService.assignFloor(manager, assignment, beforeClosing)).id, 1);
  });

  it("emite sin módulos activos y alterna empates en solicitudes serializadas de la misma sede", async (t) => {
    const assignment = Object.assign(new TurnoSedeServicio(), { headquarterId: 1, serviceId: 2 });
    const entered: Turno[] = [];
    const builder = {
      select: () => builder, addSelect: () => builder, where: () => builder,
      andWhere: () => builder, groupBy: () => builder,
      getRawMany: async () => [1, 2].map((floorId) => ({
        floorId, pending: String(entered.filter((turn) => turn.floorId === floorId).length),
      })),
    };
    let siteLocked = false;
    const manager = {
      findOne: async (entity: unknown, { lock }: { lock?: { mode: string } }) => {
        if (entity === Pacientes) return { id: entered.length + 1 };
        if (entity === TurnoClassification) return activeClassification;
        if (entity === TurnoSedeConfig) return { isFloorRoutingEnabled: true };
        if (entity === Sedes) {
          assert.equal(lock?.mode, "pessimistic_write");
          siteLocked = true;
          return { id: 1 };
        }
        if (entity === ServicioAtencion) return { id: 2 };
        if (entity === Turno) return null;
        assert.fail("Entidad inesperada");
      },
      find: async (entity: unknown) => {
        assert.ok(siteLocked);
        if (entity === TurnoSiteClassification) {
          return [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }];
        }
        if (entity === TurnoSedeServicio) return [assignment];
        if (entity === TurnoFloorService) return [floorOffer(1), floorOffer(2)];
        assert.equal(entity, SesionAtencion);
        return [];
      },
      createQueryBuilder: () => builder,
      update: async (_entity: unknown, _where: unknown, { floorRoutingCursor }: { floorRoutingCursor: number }) => {
        assert.ok(siteLocked);
        assignment.floorRoutingCursor = floorRoutingCursor;
      },
      create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
      save: async (entity: object) => {
        if (entity instanceof Turno) {
          entity.id = entered.length + 1;
          entered.push(entity);
        }
        return entity;
      },
    };
    let gate = Promise.resolve();
    t.mock.method(Turno, "getRepository", () => ({ manager: {
      transaction: (_level: string, work: (em: typeof manager) => Promise<unknown>) => {
        const task = gate.then(async () => {
          try { return await work(manager); } finally { siteLocked = false; }
        });
        gate = task.then(() => undefined);
        return task;
      },
    } }));
    t.mock.method(TurnoQueueService, "getNextDailyNumber", async () => entered.length + 1);
    const results = await Promise.all([1, 2, 3, 4].map((number) =>
      TurnoIssuanceService.issue({ ...input, documentNumber: `12345${number}` }),
    ));
    assert.deepEqual(results.map(({ turno }) => turno.floorId), [1, 2, 1, 2]);
    assert.ok(results.every(({ created, turno }) => created && turno.queueEnteredAt instanceof Date));
  });
});

describe("Configuración de catálogo y pisos", () => {
  it("agrega un código estable e inserta el servicio de confirmación sin fijar su ID", async (t) => {
    const statements: Array<{ sql: string; parameters?: unknown[] }> = [];
    const addedColumns: TableColumn[] = [];
    let createdIndex: TableIndex | undefined;
    const runner = {
      addColumn: async (table: string, column: TableColumn) => {
        assert.equal(table, "attention_services");
        addedColumns.push(column);
      },
      createIndex: async (table: string, index: TableIndex) => {
        assert.equal(table, "attention_services");
        createdIndex = index;
      },
      query: async (sql: string, parameters?: unknown[]) => {
        statements.push({ sql, parameters });
        return [];
      },
    } as unknown as QueryRunner;

    await new AddAttentionServiceMetadata1796154977708().up(runner);

    assert.equal(addedColumns[0]?.name, "code");
    assert.equal(addedColumns[0]?.length, "64");
    assert.equal(addedColumns[0]?.isNullable, true);
    assert.equal(addedColumns[1]?.name, "ticket_prefix");
    assert.equal(addedColumns[1]?.length, "3");
    assert.equal(addedColumns[1]?.isNullable, true);
    assert.equal(createdIndex?.name, "uq_attention_services_code");
    assert.equal(createdIndex?.isUnique, true);
    assert.deepEqual(createdIndex?.columnNames, ["code"]);
    assert.match(statements[0].sql, /UPDATE attention_services/);
    assert.deepEqual(statements[0].parameters, [
      "CONFIRMACION_CITAS",
      "CONFIRMACIÓN DE CITAS",
    ]);
    assert.match(statements[1].sql, /WHERE NOT EXISTS/);
    assert.deepEqual(statements[1].parameters, [
      "CONFIRMACION_CITAS",
      "CONFIRMACIÓN DE CITAS",
      "CONFIRMACION_CITAS",
    ]);
  });

  it("bloquea retirar el código si el servicio de confirmación está en uso", async () => {
    const runner = {
      query: async () => [{ id: 8 }],
      dropIndex: async () => assert.fail("No debe retirar el índice"),
      dropColumn: async () => assert.fail("No debe retirar la columna"),
    } as unknown as QueryRunner;

    await assert.rejects(
      new AddAttentionServiceMetadata1796154977708().down(runner),
      /está en uso/,
    );
  });

  it("elimina el enum solo después de verificar el traslado de los códigos históricos", async (t) => {
    const statements: Array<{ sql: string; parameters?: unknown[] }> = [];
    const runner = new DataSource({ type: "mysql", database: "test" }).createQueryRunner();
    runner.enableSqlMemory();
    t.mock.method(runner, "query", async (sql: string, parameters?: unknown[]) => {
      statements.push({ sql, parameters });
      return [];
    });
    const dropColumn = t.mock.method(runner, "dropColumn", async (table: string, column: string) => {
      assert.match(statements[statements.length - 1].sql, /classification IS NOT NULL AND classification_id IS NULL/);
      assert.equal(table, "turnos");
      assert.equal(column, "classification");
    });
    await new AddTurnoClassificationCatalog1796069013938().up(runner);
    const [table] = runner.getMemorySql().upQueries;
    assert.match(table.query, /CREATE TABLE `turno_classifications`/);
    assert.match(table.query, /UNIQUE INDEX `uq_turno_classification_code` \(`code`\)/);
    assert.match(table.query, /CHARACTER SET "?ascii"? COLLATE "?ascii_bin"?/i);
    assert.deepEqual(statements[1].parameters, [
      "ASIGNACION_CITAS", "Asignación de citas", "CONFIRMACION_CITAS", "Confirmación de citas",
      "TRAMITES_ADMINISTRATIVOS", "Trámites administrativos", "AUTORIZACIONES", "Autorizaciones",
      "CITA_NO_PROGRAMADA", "Cita no programada",
    ]);
    assert.match(statements[3].sql, /SET t\.classification_id = c\.id WHERE t\.classification IS NOT NULL/);
    assert.match(statements[4].sql, /classification IS NOT NULL AND classification_id IS NULL/);
    assert.equal(dropColumn.mock.callCount(), 1);
  });

  it("conserva el enum si quedan clasificaciones históricas sin trasladar", async (t) => {
    const runner = new DataSource({ type: "mysql", database: "test" }).createQueryRunner();
    runner.enableSqlMemory();
    t.mock.method(runner, "query", async (sql: string) =>
      sql.includes("classification_id IS NULL") ? [{ id: 1 }] : [],
    );
    const dropColumn = t.mock.method(runner, "dropColumn", async () => {});
    await assert.rejects(new AddTurnoClassificationCatalog1796069013938().up(runner), /No se completó/);
    assert.equal(dropColumn.mock.callCount(), 0);
  });

  it("recrea y rellena el enum antes de retirar la llave foránea al revertir", async () => {
    const calls: string[] = [];
    const runner = {
      query: async (sql: string) => { calls.push(sql); return []; },
      addColumn: async (table: string, column: TableColumn) => {
        assert.equal(table, "turnos");
        assert.equal(column.name, "classification");
        assert.equal(column.type, "enum");
        assert.equal(column.isNullable, true);
        assert.deepEqual(column.enum, ["ASIGNACION_CITAS", "CONFIRMACION_CITAS", "TRAMITES_ADMINISTRATIVOS"]);
        calls.push("addColumn");
      },
      dropTable: async (table: string) => { calls.push(table); },
    } as unknown as QueryRunner;
    await new AddTurnoClassificationCatalog1796069013938().down(runner);
    assert.equal(calls[1], "addColumn");
    assert.match(calls[2], /SET t\.classification = c\.code/);
    assert.match(calls[3], /DROP COLUMN classification_id/);
    assert.equal(calls[4], "turno_classifications");
  });

  it("bloquea la reversión si hay pisos configurados o clasificaciones no representables", async () => {
    for (const migration of [new AddTurnoClassificationCatalog1796069013938(), new AddTurnoFloors1796069068354()]) {
      const statements: string[] = [];
      const runner = { query: async (sql: string) => {
        statements.push(sql);
        return [{ id: 1 }];
      } } as unknown as QueryRunner;
      await assert.rejects(migration.down(runner), /No se puede/);
      assert.equal(statements.length, 1);
      assert.match(statements[0], /^SELECT/);
    }
  });

  it("vincula pisos, turnos, módulos y ofertas sin permitir relaciones entre sedes", async (t) => {
    const source = new DataSource({
      type: "mysql", database: "test",
      entities: [__dirname + "/../../../**/entities/*{.ts,.js}"],
    });
    await source["buildMetadatas"]();
    const turnMetadata = source.getMetadata(Turno);
    const classificationColumns = turnMetadata.columns.filter(({ databaseName }) => databaseName.startsWith("classification"));
    assert.deepEqual(classificationColumns.map(({ databaseName }) => databaseName), ["classification_id"]);
    assert.equal(turnMetadata.findRelationWithPropertyPath("classification")?.joinColumns[0], classificationColumns[0]);
    for (const target of [Turno, ModuloAtencion, TurnoFloorService]) {
      const foreignKeys = source.getMetadata(target).foreignKeys;
      const floorKey = foreignKeys.find((key) => key.referencedEntityMetadata.target === TurnoFloor);
      assert.deepEqual(floorKey?.columnNames, ["floor_id", "headquarter_id"]);
      assert.deepEqual(floorKey?.referencedColumnNames, ["id", "headquarter_id"]);
    }
    const offerKey = source.getMetadata(TurnoFloorService).foreignKeys.find(
      (key) => key.referencedEntityMetadata.target === TurnoSedeServicio,
    );
    assert.deepEqual(offerKey?.columnNames, ["headquarter_id", "service_id"]);

    const statements: string[] = [];
    const runner = source.createQueryRunner();
    runner.enableSqlMemory();
    t.mock.method(runner, "query", async (sql: string) => { statements.push(sql); });
    await new AddTurnoFloors1796069068354().up(runner);
    const [floors, offers] = runner.getMemorySql().upQueries;
    assert.match(floors.query, /UNIQUE INDEX `uq_turno_floors_id_site` \(`id`, `headquarter_id`\)/);
    assert.match(offers.query, /REFERENCES `site_services` \(`headquarter_id`, `service_id`\)/);
    assert.match(offers.query, /REFERENCES `turno_floors` \(`id`, `headquarter_id`\)/);
    assert.match(statements[0], /opens_at IS NULL AND closes_at IS NULL/);
    assert.match(statements[0], /opens_at < closes_at/);
    assert.match(statements[1], /floor_id INT NULL/);
    assert.match(statements[2], /floor_id INT NULL/);
  });

  it("genera el SQL MySQL de llamado con piso y antigüedad de la cola", async (t) => {
    const source = new DataSource({
      type: "mysql", database: "test",
      entities: [__dirname + "/../../../**/entities/*{.ts,.js}"],
    });
    await source["buildMetadatas"]();
    const runner = source.createQueryRunner();
    Object.defineProperty(runner, "isTransactionActive", { value: true });
    const statements: Array<{ sql: string; parameters: unknown[] }> = [];
    t.mock.method(runner, "query", async (sql: string, parameters: unknown[]) => {
      assert.match(sql, /`turno`\.`floor_id` = \?/);
      assert.match(sql, /COALESCE\(`turno`\.`queue_entered_at`, `turno`\.`created_at`\) BETWEEN \? AND \?/);
      assert.match(sql, /`turno`\.`headquarter_id` = \?.+`turno`\.`service_id` IN \(\?\).+`turno`\.`status` = \?/);
      assert.match(sql, /FOR UPDATE$/);
      statements.push({ sql, parameters });
      return { records: [] };
    });
    assert.equal(await TurnoQueueService.getNextInQueue(runner.manager, 7, [2], 22), null);
    assert.equal(await TurnoQueueService.getNextInQueue(runner.manager, 7, [2], 22, 71), null);
    assert.equal(statements.length, 2);
    assert.match(statements[0].sql, /ORDER BY .+COALESCE\(`turno`\.`queue_entered_at`, `turno`\.`created_at`\) ASC/);
    assert.equal(statements[0].parameters[statements[0].parameters.length - 1], 22);
    assert.match(statements[1].sql, /AND `turno`\.`id` = \?/);
    assert.doesNotMatch(statements[1].sql, /ORDER BY/);
    assert.deepEqual(statements[1].parameters.slice(-2), [22, 71]);
  });
});

describe("Integración pública de turnos", () => {
  it("mantiene el mismo día operativo aunque el proceso esté en otra zona", () => {
    const before = TurnoDayService.getRange(new Date("2026-11-10T04:59:59Z"));
    const after = TurnoDayService.getRange(new Date("2026-11-10T05:00:00Z"));
    assert.equal(before.start.toISOString(), "2026-11-09T05:00:00.000Z");
    assert.equal(before.end.toISOString(), "2026-11-10T04:59:59.999Z");
    assert.equal(after.start.toISOString(), "2026-11-10T05:00:00.000Z");
  });

  it("valida IDs documentales enteros y positivos", () => {
    assert.equal(TurnoIssuanceService.resolveDocumentTypeId("2"), 2);
    for (const value of [undefined, null, "", "abc", 0, -1, 1.2, Infinity]) {
      assert.throws(() => TurnoIssuanceService.resolveDocumentTypeId(value), BadRequestError);
    }
  });

  it("rechaza un formato inválido antes de abrir la transacción", async (t) => {
    const repository = t.mock.method(Turno, "getRepository", () => assert.fail("No debe abrir la transacción"));
    for (const value of [undefined, null, "", "asignacion_citas", 3, ["ASIGNACION_CITAS"]]) {
      await assert.rejects(TurnoIssuanceService.issue({ ...input, classification: value }), BadRequestError);
    }
    assert.equal(repository.mock.callCount(), 0);
  });

  it("mantiene el servicio obligatorio para clasificaciones no automáticas", async (t) => {
    const repository = t.mock.method(
      Turno,
      "getRepository",
      () => assert.fail("No debe abrir la transacción"),
    );

    await assert.rejects(
      TurnoIssuanceService.issue({
        ...input,
        serviceId: undefined,
      }),
      { message: "El servicio de atención es requerido" },
    );
    assert.equal(repository.mock.callCount(), 0);
  });

  it("resuelve por código el servicio de confirmación sin recibir su ID", async (t) => {
    const saved: object[] = [];
    const confirmationService = Object.assign(new ServicioAtencion(), {
      id: 11,
      code: "CONFIRMACION_CITAS",
      name: "Confirmación de citas",
      status: true,
    });
    const manager = {
      findOne: async (entity: unknown, options: { where: Record<string, unknown> }) => {
        if (entity === TurnoClassification) {
          return { ...activeClassification, code: "CONFIRMACION_CITAS" };
        }
        if (entity === ServicioAtencion) {
          assert.deepEqual(options.where, {
            code: "CONFIRMACION_CITAS",
            status: true,
          });
          return confirmationService;
        }
        if (entity === Pacientes) return { id: 7 };
        if (entity === TurnoSedeConfig) return { isFloorRoutingEnabled: false };
        if (entity === Sedes) return { id: input.headquarterId };
        if (entity === Turno) return null;
        assert.fail("Entidad inesperada");
      },
      find: async (entity: unknown) => {
        if (entity === TurnoSiteClassification) {
          return [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }];
        }
        assert.equal(entity, TurnoSedeServicio);
        return [{ serviceId: confirmationService.id }];
      },
      create: (entity: new () => object, values: object) =>
        Object.assign(new entity(), values),
      save: async (entity: object) => {
        saved.push(entity);
        if (entity instanceof Turno) entity.id = 9;
        return entity;
      },
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({
      manager: {
        transaction: async (
          _level: string,
          work: (em: EntityManager) => unknown,
        ) => work(manager),
      },
    } as unknown as Repository<Turno>));
    t.mock.method(TurnoQueueService, "getNextDailyNumber", async () => 4);

    const result = await TurnoIssuanceService.issue({
      ...input,
      serviceId: undefined,
      classification: "CONFIRMACION_CITAS",
    });

    assert.equal(result.service, confirmationService);
    assert.equal(result.turno.serviceId, confirmationService.id);
    assert.equal(result.turno.service, confirmationService);
    assert.ok(saved.some((entity) => entity instanceof Turno));
  });

  it("impide usar manualmente el servicio reservado en otra clasificación", async (t) => {
    const manager = {
      findOne: async (entity: unknown) => {
        if (entity === TurnoClassification) return activeClassification;
        if (entity === Pacientes) return { id: 7 };
        if (entity === TurnoSedeConfig) return { isFloorRoutingEnabled: false };
        if (entity === Sedes) return { id: input.headquarterId };
        if (entity === ServicioAtencion) {
          return {
            id: input.serviceId,
            code: "CONFIRMACION_CITAS",
            status: true,
          };
        }
        assert.fail("Entidad inesperada");
      },
      find: async (entity: unknown) =>
        entity === TurnoSiteClassification
          ? [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }]
          : [{ serviceId: input.serviceId }],
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({
      manager: {
        transaction: async (
          _level: string,
          work: (em: EntityManager) => unknown,
        ) => work(manager),
      },
    } as unknown as Repository<Turno>));

    await assert.rejects(
      TurnoIssuanceService.issue(input),
      /está reservado para su clasificación/,
    );
  });

  for (const classification of ["ASIGNACION_CITAS", "AUTORIZACIONES", "CITA_NO_PROGRAMADA", "CODIGO_FUTURO"]) {
    it(`persiste la clasificación ${classification} en el turno emitido`, async (t) => {
      const saved: object[] = [];
      const patient = Object.assign(new Pacientes(), { id: 7, documentNumber: "123456", documentTypeId: 1 });
      const manager = {
        findOne: async (entity: unknown, options: { where: object }) => {
          if (entity === TurnoClassification) {
            assert.deepEqual(options.where, { code: classification, isActive: true });
            return { ...activeClassification, code: classification };
          }
          if (entity === Pacientes) return patient;
          if (entity === TurnoSedeConfig) return { headquarterId: input.headquarterId };
          if (entity === Sedes) return { id: input.headquarterId };
          if (entity === ServicioAtencion) return { id: input.serviceId, status: true };
          if (entity === Turno) return null;
          assert.fail("Entidad inesperada");
        },
        find: async (entity: unknown) =>
          entity === TurnoSiteClassification
            ? [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }]
            : [{ serviceId: input.serviceId }],
        create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
        save: async (entity: object) => {
          saved.push(entity);
          if (entity instanceof Turno) entity.id = 9;
          return entity;
        },
      } as unknown as EntityManager;
      t.mock.method(Turno, "getRepository", () => ({ manager: {
        transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager),
      } } as unknown as Repository<Turno>));
      t.mock.method(TurnoQueueService, "getNextDailyNumber", async () => 4);

      const result = await TurnoIssuanceService.issue({
        ...input,
        classification: `  ${classification} `,
      });

      assert.equal(result.turno.classification?.code, classification);
      const turno = saved.find((entity): entity is Turno => entity instanceof Turno);
      assert.ok(turno);
      assert.equal(turno.classificationId, activeClassification.id);
    });
  }

  it("rechaza una clasificación inexistente o inactiva antes de consultar o escribir pacientes", async (t) => {
    const manager = {
      findOne: async (entity: unknown, options: { where: object }) => {
        assert.equal(entity, TurnoClassification);
        assert.deepEqual(options.where, { code: "NO_DISPONIBLE", isActive: true });
        return null;
      },
      save: async () => assert.fail("No debe escribir"),
    };
    t.mock.method(Turno, "getRepository", () => ({ manager: {
      transaction: async (_level: string, work: (em: typeof manager) => unknown) => work(manager),
    } }));
    await assert.rejects(
      TurnoIssuanceService.issue({ ...input, classification: "NO_DISPONIBLE" }),
      { message: "La clasificación del trámite no existe o está inactiva" },
    );
  });

  const target = { latitude: 7.9, longitude: -72.5, geoRadiusMeters: 150 };
  it("permite omitir ubicación únicamente con flag explícito en desarrollo", () => {
    assert.doesNotThrow(() => TurnoGeoService.validateRequest({ skipGeolocation: true }, target, true));
    assert.throws(() => TurnoGeoService.validateRequest({}, target, true), BadRequestError);
    assert.throws(() => TurnoGeoService.validateRequest({ skipGeolocation: "true" }, target, true), BadRequestError);
  });

  it("rechaza la omisión fuera de desarrollo", () => {
    assert.throws(() => TurnoGeoService.validateRequest({ skipGeolocation: true }, target, false), ForbiddenError);
    assert.throws(() => TurnoGeoService.validateRequest({}, target, false), BadRequestError);
  });

  it("valida coordenadas y geocerca también en desarrollo sin omisión", () => {
    for (const development of [true, false]) {
      assert.doesNotThrow(() => TurnoGeoService.validateRequest({ userLatitude: 7.9, userLongitude: -72.5 }, target, development));
      assert.throws(() => TurnoGeoService.validateRequest({ userLatitude: 0, userLongitude: 0 }, target, development), ForbiddenError);
      assert.throws(() => TurnoGeoService.validateRequest({ userLatitude: NaN, userLongitude: -72.5 }, target, development), BadRequestError);
      assert.throws(() => TurnoGeoService.validateRequest({ userLatitude: "7.9", userLongitude: -72.5 }, target, development), BadRequestError);
    }
  });

  it("serializa emisiones simultáneas y conserva los datos del paciente", async (t) => {
    const patient = Object.assign(new Pacientes(), {
      id: 7, documentNumber: "123456", documentTypeId: 1, name: "Nombre original", phoneNumber: "3111111111",
      email: "original@example.com", address: "Dirección original", agreementId: 3, ipsPrimaryId: 4, status: true,
    });
    const turns: Turno[] = [];
    const saved: object[] = [];
    let gate = Promise.resolve();
    const transaction = async (_isolation: string, work: (manager: EntityManager) => Promise<unknown>) => {
      assert.equal(_isolation, "READ COMMITTED");
      let unlock = () => {};
      let acquired = false;
      const manager = {
        findOne: async (entity: unknown, options: { where: Record<string, unknown>; lock?: { mode: string } }) => {
          if (entity === TurnoClassification) return activeClassification;
          if (entity === Pacientes) {
            assert.deepEqual(options.where, { documentNumber: "123456" });
            assert.equal(options.lock?.mode, "pessimistic_write");
            const previous = gate;
            gate = new Promise<void>((resolve) => { unlock = resolve; });
            await previous;
            acquired = true;
            return patient;
          }
          if (entity === Turno) {
            assert.equal("serviceId" in options.where, false);
            assert.equal("headquarterId" in options.where, false);
            return turns[0] ?? null;
          }
          if (entity === Sedes) {
            assert.equal(options.lock?.mode, "pessimistic_write");
            return { id: input.headquarterId };
          }
          if (entity === ServicioAtencion) return { id: options.where.id, status: true };
          assert.equal(entity, TurnoSedeConfig);
          assert.equal(options.lock?.mode, "pessimistic_write");
          return { headquarterId: input.headquarterId };
        },
        find: async (entity: unknown, options: { where: { headquarterId: number } }) => {
          if (entity === TurnoSiteClassification) {
            return [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }];
          }
          assert.equal(entity, TurnoSedeServicio);
          return [{ serviceId: options.where.headquarterId === 1 ? 2 : 10 }];
        },
        create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
        save: async (entity: object) => {
          saved.push(entity);
          if (entity instanceof Turno) {
            entity.id = 9;
            entity.createdAt = new Date();
            turns.push(entity);
          }
          return entity;
        },
      } as unknown as EntityManager;
      try { return await work(manager); } finally { if (acquired) unlock(); }
    };
    t.mock.method(Turno, "getRepository", () => ({ manager: { transaction } } as unknown as Repository<Turno>));
    t.mock.method(TurnoQueueService, "getNextDailyNumber", async (_sede: number, _day: Date, manager: EntityManager) => {
      assert.ok(manager);
      return 1;
    });
    const result = await Promise.all([
      TurnoIssuanceService.issue(input),
      TurnoIssuanceService.issue({ ...input, headquarterId: 8, serviceId: 10 }),
    ]);
    assert.deepEqual(result.map((entry) => entry.created), [true, false]);
    assert.equal(result[0].turno.ticketToken, result[1].turno.ticketToken);
    assert.equal(turns.length, 1);
    assert.equal(patient.name, "Nombre original");
    assert.equal(patient.phoneNumber, "3111111111");
    assert.equal(patient.email, "original@example.com");
    assert.equal(patient.address, "Dirección original");
    assert.equal(patient.agreementId, 3);
    assert.equal(patient.ipsPrimaryId, 4);
    assert.equal(patient.status, true);
    assert.equal(saved.some((entry) => entry instanceof Pacientes), false);
    assert.equal(saved.filter((entry) => entry instanceof TurnoTracking).length, 1);
  });

  it("crea paciente y turno con datos mínimos sin inventar el perfil ni mezclar tipos documentales", async (t) => {
    const saved: object[] = [];
    let patientLookups = 0;
    const manager = {
      findOne: async (entity: unknown, options: { where: Record<string, unknown>; lock?: { mode: string } }) => {
        if (entity === TurnoClassification) return activeClassification;
        if (entity === Pacientes) {
          patientLookups++;
          assert.deepEqual(options.where, { documentNumber: input.documentNumber });
          assert.equal(options.lock?.mode, "pessimistic_write");
          return null;
        }
        if (entity === TipoDocumento) {
          assert.equal(options.lock?.mode, "pessimistic_write");
          return { id: 2 };
        }
        if (entity === TurnoSedeConfig) return { headquarterId: input.headquarterId };
        if (entity === Sedes) return { id: input.headquarterId };
        if (entity === ServicioAtencion) return { id: input.serviceId, status: true };
        if (entity === Turno) return null;
        assert.fail("Entidad inesperada");
      },
      find: async (entity: unknown) =>
        entity === TurnoSiteClassification
          ? [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }]
          : [{ serviceId: input.serviceId }],
      create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
      save: async (entity: object) => {
        saved.push(entity);
        if (entity instanceof Pacientes) entity.id = 7;
        if (entity instanceof Turno) entity.id = 9;
        return entity;
      },
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({ manager: { transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager) } } as unknown as Repository<Turno>));
    t.mock.method(TurnoQueueService, "getNextDailyNumber", async () => 1);

    const result = await TurnoIssuanceService.issue({ ...input, documentTypeId: 2 });

    assert.equal(patientLookups, 2);
    assert.equal(result.created, true);
    assert.equal(result.turno.patientId, 7);
    const patient = saved.find((entity): entity is Pacientes => entity instanceof Pacientes);
    assert.ok(patient);
    assert.equal(patient.name, input.name);
    assert.equal(patient.phoneNumber, input.phoneNumber);
    assert.equal(patient.status, true);
    assert.deepEqual(
      [patient.email, patient.address, patient.agreementId, patient.ipsPrimaryId],
      [null, null, null, null],
    );
    assert.equal(saved.filter((entity) => entity instanceof TurnoTracking).length, 1);
  });

  for (const invalid of [
    { documentNumber: "abc" }, { name: "" }, { phoneNumber: "" }, { phoneNumber: "12345678901" },
  ]) {
    it(`rechaza datos mínimos inválidos sin guardar: ${JSON.stringify(invalid)}`, async (t) => {
      const manager = {
        findOne: async (entity: unknown) =>
          entity === TurnoClassification ? activeClassification : entity === TipoDocumento ? { id: 1 } : null,
        create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
        save: async () => assert.fail("No debe guardar datos inválidos"),
      } as unknown as EntityManager;
      t.mock.method(Turno, "getRepository", () => ({ manager: {
        transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager),
      } } as unknown as Repository<Turno>));
      await assert.rejects(TurnoIssuanceService.issue({ ...input, ...invalid }));
    });
  }

  it("usa el paciente registrado sin exigir tipo, nombre ni celular", async (t) => {
    const patient = Object.assign(new Pacientes(), { id: 7, documentNumber: "123456", documentTypeId: 1, name: "Registrado", phoneNumber: "3111111111", status: true });
    const saved: object[] = [];
    const manager = {
      findOne: async (entity: unknown, options: { where: Record<string, unknown> }) => {
        if (entity === TurnoClassification) return activeClassification;
        if (entity === Pacientes) {
          assert.deepEqual(options.where, { documentNumber: "123456" });
          return patient;
        }
        if (entity === TipoDocumento) assert.fail("No debe validar tipo para un paciente registrado");
        if (entity === TurnoSedeConfig) return { headquarterId: input.headquarterId };
        if (entity === Sedes) return { id: input.headquarterId };
        if (entity === ServicioAtencion) return { id: input.serviceId, status: true };
        if (entity === Turno) return null;
        assert.fail("Entidad inesperada");
      },
      find: async (entity: unknown) =>
        entity === TurnoSiteClassification
          ? [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }]
          : [{ serviceId: input.serviceId }],
      create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
      save: async (entity: object) => {
        saved.push(entity);
        if (entity instanceof Turno) entity.id = 9;
        return entity;
      },
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({ manager: { transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager) } } as unknown as Repository<Turno>));
    t.mock.method(TurnoQueueService, "getNextDailyNumber", async () => 1);

    const result = await TurnoIssuanceService.issue({
      headquarterId: input.headquarterId,
      serviceId: input.serviceId,
      priority: input.priority,
      classification: input.classification,
      documentNumber: "123456",
    });

    assert.equal(result.turno.patientId, 7);
    assert.equal(saved.some((entity) => entity instanceof Pacientes), false);
  });

  it("exige tipo, nombre y celular cuando el paciente no está registrado", async (t) => {
    const manager = {
      findOne: async (entity: unknown) => (entity === TurnoClassification ? activeClassification : null),
      save: async () => assert.fail("No debe guardar sin datos de registro"),
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({ manager: {
      transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager),
    } } as unknown as Repository<Turno>));

    await assert.rejects(
      TurnoIssuanceService.issue({ ...input, documentNumber: "999999", documentTypeId: undefined }),
      BadRequestError,
    );
    await assert.rejects(
      TurnoIssuanceService.issue({ ...input, documentNumber: "999999", name: undefined }),
      { message: "El nombre del paciente es requerido" },
    );
    await assert.rejects(
      TurnoIssuanceService.issue({ ...input, documentNumber: "999999", phoneNumber: undefined }),
      { message: "El número celular es requerido" },
    );
  });

  it("rechaza un tipo documental inactivo antes de registrar un paciente", async (t) => {
    const manager = { findOne: async (entity: unknown) =>
      entity === TurnoClassification ? activeClassification : null,
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({ manager: {
      transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager),
    } } as unknown as Repository<Turno>));
    await assert.rejects(TurnoIssuanceService.issue(input), NotFoundError);
  });

  it("rechaza emitir cuando la sede aún no tiene servicios asignados", async (t) => {
    const patient = Object.assign(new Pacientes(), { id: 7, documentNumber: "123456", documentTypeId: 1 });
    const manager = {
      findOne: async (entity: unknown) => {
        if (entity === TurnoClassification) return activeClassification;
        if (entity === Pacientes) return patient;
        if (entity === TurnoSedeConfig) return { headquarterId: input.headquarterId };
        if (entity === Sedes) return { id: input.headquarterId };
        assert.fail("No debe consultar turnos ni servicios para una sede sin asignaciones");
      },
      find: async (entity: unknown) => {
        if (entity === TurnoSiteClassification) {
          return [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }];
        }
        assert.equal(entity, TurnoSedeServicio);
        return [];
      },
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({ manager: {
      transaction: async (_level: string, work: (transactionManager: EntityManager) => unknown) => work(manager),
    } } as unknown as Repository<Turno>));

    await assert.rejects(
      TurnoIssuanceService.issue(input),
      (error: unknown) => error instanceof BadRequestError && error.message === "La sede no tiene servicios de atención configurados",
    );
  });

  it("rechaza emitir un servicio activo que no está asignado a la sede", async (t) => {
    const patient = Object.assign(new Pacientes(), { id: 7, documentNumber: "123456", documentTypeId: 1 });
    const manager = {
      findOne: async (entity: unknown) => {
        if (entity === TurnoClassification) return activeClassification;
        if (entity === Pacientes) return patient;
        if (entity === TurnoSedeConfig) return { headquarterId: input.headquarterId };
        if (entity === Sedes) return { id: input.headquarterId };
        assert.fail("No debe continuar la emisión si el servicio no está asignado");
      },
      find: async (entity: unknown) => {
        if (entity === TurnoSiteClassification) {
          return [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }];
        }
        assert.equal(entity, TurnoSedeServicio);
        return [{ serviceId: 99 }];
      },
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({ manager: {
      transaction: async (_level: string, work: (transactionManager: EntityManager) => unknown) => work(manager),
    } } as unknown as Repository<Turno>));

    await assert.rejects(
      TurnoIssuanceService.issue(input),
      (error: unknown) => error instanceof BadRequestError && error.message === "El servicio seleccionado no está habilitado para esta sede",
    );
  });

  it("la consulta diaria no incluye turnos anteriores", async (t) => {
    let range: { _value: Date[] } | undefined;
      const manager = {
        findOne: async (entity: unknown, options: { where: { createdAt?: { _value: Date[] } } }) => {
          if (entity === TurnoClassification) return activeClassification;
          if (entity === Pacientes) return { id: 4 };
          if (entity === TurnoSedeConfig) return { headquarterId: input.headquarterId };
          if (entity === Sedes) return { id: input.headquarterId };
          if (entity === ServicioAtencion) return { id: input.serviceId, status: true };
          if (entity === Turno) { range = options.where.createdAt; return { id: 1 }; }
          throw new Error("Entidad inesperada en la emisión");
        },
        find: async (entity: unknown) => {
          if (entity === TurnoSiteClassification) {
            return [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }];
          }
          assert.equal(entity, TurnoSedeServicio);
          return [{ serviceId: input.serviceId }];
        },
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({ manager: { transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager) } } as unknown as Repository<Turno>));
    const result = await TurnoIssuanceService.issue(input);
    assert.equal(result.created, false);
    assert.deepEqual(range?._value, Object.values(TurnoDayService.getRange()));
  });

  it("pasa el prefijo visible resuelto a getNextDailyNumber al emitir un turno", async (t) => {
    const receivedPrefixes: Array<string | null | undefined> = [];
    let currentTicketPrefix: string | null = "LAB";
    const patient = Object.assign(new Pacientes(), { id: 7, documentNumber: "123456", documentTypeId: 1 });
    const manager = {
      findOne: async (entity: unknown) => {
        if (entity === TurnoClassification) return activeClassification;
        if (entity === Pacientes) return patient;
        if (entity === TurnoSedeConfig) return { headquarterId: input.headquarterId };
        if (entity === Sedes) return { id: input.headquarterId };
        if (entity === ServicioAtencion) return { id: input.serviceId, status: true, ticketPrefix: currentTicketPrefix };
        if (entity === Turno) return null;
        assert.fail("Entidad inesperada");
      },
      find: async (entity: unknown) =>
        entity === TurnoSiteClassification
          ? [{ classificationId: activeClassification.id, opensAt: null, closesAt: null }]
          : [{ serviceId: input.serviceId }],
      create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
      save: async (entity: object) => {
        if (entity instanceof Turno) entity.id = 9;
        return entity;
      },
    } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({ manager: { transaction: async (_level: string, work: (em: EntityManager) => unknown) => work(manager) } } as unknown as Repository<Turno>));
    t.mock.method(TurnoQueueService, "getNextDailyNumber", async (
      _headquarterId: number,
      _targetDate?: Date,
      _manager?: EntityManager,
      ticketPrefix?: string | null,
    ) => {
      receivedPrefixes.push(ticketPrefix);
      return 1;
    });

    const labGeneral = await TurnoIssuanceService.issue({ ...input, priority: TurnoPriority.GENERAL });
    const labPrioritario = await TurnoIssuanceService.issue({ ...input, priority: TurnoPriority.PRIORITARIO });
    currentTicketPrefix = null;
    const sinPrefijoPrioritario = await TurnoIssuanceService.issue({ ...input, priority: TurnoPriority.PRIORITARIO });

    assert.deepEqual(receivedPrefixes, ["LAB", "PLAB", "P"]);
    assert.equal(labGeneral.turno.ticketCode, "LAB-001");
    assert.equal(labPrioritario.turno.ticketCode, "PLAB-001");
    assert.equal(sinPrefijoPrioritario.turno.ticketCode, "P-001");
  });

  for (const status of Object.values(TurnoStatus)) {
    it(`cancelación pública desde ${status}`, async (t) => {
      const turno = Object.assign(new Turno(), { id: 3, status, ticketToken: "ticket" });
      const saved: object[] = [];
      const manager = {
        findOne: async (_entity: unknown, options: { lock: { mode: string } }) => {
          assert.equal(options.lock.mode, "pessimistic_write");
          return turno;
        },
        create: (entity: new () => object, values: object) => Object.assign(new entity(), values),
        save: async (entity: object) => { saved.push(entity); return entity; },
      } as unknown as EntityManager;
      t.mock.method(Turno, "getRepository", () => ({ manager: { transaction: async (work: (em: EntityManager) => unknown) => work(manager) } } as unknown as Repository<Turno>));
      if (status === TurnoStatus.PENDIENTE || status === TurnoStatus.LLAMADO) {
        await TurnoIssuanceService.cancel("ticket", "Ya no necesito atención");
        assert.equal(turno.status, TurnoStatus.CANCELADO);
        assert.equal(saved.length, 2);
      } else {
        await assert.rejects(TurnoIssuanceService.cancel("ticket"), ConflictError);
        assert.equal(saved.length, 0);
      }
    });
  }

  it("rechaza cancelar un ticket inexistente", async (t) => {
    const manager = { findOne: async () => null } as unknown as EntityManager;
    t.mock.method(Turno, "getRepository", () => ({ manager: { transaction: async (work: (em: EntityManager) => unknown) => work(manager) } } as unknown as Repository<Turno>));
    await assert.rejects(TurnoIssuanceService.cancel("inexistente"), NotFoundError);
  });
});
