import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TurnoQueueService } from "../services/turno-queue.service";
import { Turno, TurnoPriority, TurnoStatus } from "../entities/Turno";
import { ConflictError, ValidationError } from "@core/utils/custom-errors";
import { validateEntity } from "@core/utils/validation-helper";
import { EntityManager } from "typeorm";

describe("TurnoQueueService", () => {
  describe("hasCompleteServiceCoverage", () => {
    it("requiere que cada módulo activo atienda todos los servicios activos", () => {
      assert.equal(TurnoQueueService.hasCompleteServiceCoverage(
        [1, 2], [10, 11], [
          { moduloId: 10, serviceIds: [1, 2] },
          { moduloId: 11, serviceIds: [1, 2] },
        ]
      ), true);
      assert.equal(TurnoQueueService.hasCompleteServiceCoverage(
        [1, 2], [10, 11], [
          { moduloId: 10, serviceIds: [1, 2] },
          { moduloId: 11, serviceIds: [1] },
        ]
      ), false);
      assert.equal(TurnoQueueService.hasCompleteServiceCoverage([1, 2], [10], []), false);
      assert.equal(TurnoQueueService.hasCompleteServiceCoverage([], [10], [{ moduloId: 10, serviceIds: [] }]), false);
    });
  });

  describe("generateTicketCode", () => {
    it("debe anteponer 'G' y formatear a 3 dígitos para turnos generales", () => {
      assert.equal(TurnoQueueService.generateTicketCode(TurnoPriority.GENERAL, 1), "G-001");
      assert.equal(TurnoQueueService.generateTicketCode(TurnoPriority.GENERAL, 42), "G-042");
      assert.equal(TurnoQueueService.generateTicketCode(TurnoPriority.GENERAL, 125), "G-125");
    });

    it("debe anteponer 'P' y formatear a 3 dígitos para turnos prioritarios", () => {
      assert.equal(TurnoQueueService.generateTicketCode(TurnoPriority.PRIORITARIO, 1), "P-001");
      assert.equal(TurnoQueueService.generateTicketCode(TurnoPriority.PRIORITARIO, 7), "P-007");
    });

    it("usa el prefijo del servicio en generales y antepone 'P' al prefijo en prioritarios", () => {
      assert.equal(
        TurnoQueueService.generateTicketCode(
          TurnoPriority.GENERAL,
          9,
          "LAB",
        ),
        "LAB-009",
      );
      assert.equal(
        TurnoQueueService.generateTicketCode(
          TurnoPriority.PRIORITARIO,
          5,
          "LAB",
        ),
        "PLAB-005",
      );
      assert.equal(
        TurnoQueueService.generateTicketCode(
          TurnoPriority.PRIORITARIO,
          5,
          "PED",
        ),
        "PPED-005",
      );
      assert.equal(
        TurnoQueueService.generateTicketCode(
          TurnoPriority.PRIORITARIO,
          5,
          "P",
        ),
        "PP-005",
      );
      assert.equal(
        TurnoQueueService.generateTicketCode(
          TurnoPriority.PRIORITARIO,
          5,
          " lab ",
        ),
        "PLAB-005",
      );
      assert.equal(
        TurnoQueueService.generateTicketCode(
          TurnoPriority.PRIORITARIO,
          5,
          "",
        ),
        "P-005",
      );
      assert.equal(
        TurnoQueueService.generateTicketCode(
          TurnoPriority.PRIORITARIO,
          5,
          "   ",
        ),
        "P-005",
      );
      assert.equal(
        TurnoQueueService.generateTicketCode(
          TurnoPriority.PRIORITARIO,
          10,
          null,
        ),
        "P-010",
      );
    });

    it("valida el formato de ticketCode en la entidad Turno con class-validator", async () => {
      const buildTurno = (ticketCode: string) =>
        Object.assign(new Turno(), {
          headquarterId: 1,
          serviceId: 2,
          patientId: 3,
          ticketToken: "token-1",
          ticketCode,
          dailyNumber: 5,
          priority: TurnoPriority.PRIORITARIO,
          status: TurnoStatus.PENDIENTE,
        });

      for (const validCode of ["G-001", "P-005", "LAB-009", "PLAB-005", "PPED-010", "PLAB-1000"]) {
        await validateEntity(buildTurno(validCode));
      }

      await assert.rejects(
        validateEntity(buildTurno("PLARG-005")),
        ValidationError,
      );
    });
  });

  describe("resolveTicketPrefix", () => {
    it("resuelve el prefijo visible exacto según prioridad y prefijo del servicio", () => {
      assert.equal(TurnoQueueService.resolveTicketPrefix(TurnoPriority.GENERAL, null), "G");
      assert.equal(TurnoQueueService.resolveTicketPrefix(TurnoPriority.PRIORITARIO, null), "P");
      assert.equal(TurnoQueueService.resolveTicketPrefix(TurnoPriority.GENERAL, ""), "G");
      assert.equal(TurnoQueueService.resolveTicketPrefix(TurnoPriority.PRIORITARIO, "   "), "P");
      assert.equal(TurnoQueueService.resolveTicketPrefix(TurnoPriority.GENERAL, " lab "), "LAB");
      assert.equal(TurnoQueueService.resolveTicketPrefix(TurnoPriority.PRIORITARIO, " lab "), "PLAB");
      assert.equal(TurnoQueueService.resolveTicketPrefix(TurnoPriority.PRIORITARIO, "PED"), "PPED");
      assert.equal(TurnoQueueService.resolveTicketPrefix(TurnoPriority.PRIORITARIO, "P"), "PP");
    });
  });

  describe("getNextDailyNumber", () => {
    function createDailyNumberManager(rows: Array<{ headquarterId: number; ticketCode: string; dailyNumber: number }>) {
      const andWheres: Array<{ clause: string; params: Record<string, unknown> }> = [];
      let headquarterIdFilter: number | undefined;
      const qb = {
        where(_clause: string, params: { headquarterId: number }) {
          headquarterIdFilter = params.headquarterId;
          return qb;
        },
        andWhere(clause: string, params: Record<string, unknown>) {
          andWheres.push({ clause, params });
          return qb;
        },
        orderBy() {
          return qb;
        },
        async getOne() {
          const prefixEntry = andWheres.find((entry) => entry.clause.includes("ticket_code LIKE"));
          const prefixPattern = typeof prefixEntry?.params.prefixPattern === "string"
            ? prefixEntry.params.prefixPattern.replace(/%$/, "")
            : null;
          const matching = rows
            .filter((row) => row.headquarterId === headquarterIdFilter)
            .filter((row) => (prefixPattern ? row.ticketCode.startsWith(prefixPattern) : true))
            .sort((a, b) => b.dailyNumber - a.dailyNumber);
          return matching[0] ? Object.assign(new Turno(), matching[0]) : null;
        },
      };
      const manager = {
        createQueryBuilder: () => qb,
      } as unknown as EntityManager;
      return { manager, andWheres };
    }

    it("calcula el consecutivo independiente por prefijo visible exacto", async () => {
      const existing = [
        { headquarterId: 1, ticketCode: "LAB-001", dailyNumber: 1 },
        { headquarterId: 1, ticketCode: "LAB-002", dailyNumber: 2 },
        { headquarterId: 1, ticketCode: "PLAB-001", dailyNumber: 1 },
        { headquarterId: 1, ticketCode: "PP-001", dailyNumber: 1 },
        { headquarterId: 1, ticketCode: "G-001", dailyNumber: 1 },
        { headquarterId: 2, ticketCode: "LAB-009", dailyNumber: 9 },
      ];

      const lab = createDailyNumberManager(existing);
      assert.equal(await TurnoQueueService.getNextDailyNumber(1, new Date(), lab.manager, "LAB"), 3);
      assert.ok(lab.andWheres.some((w) => w.clause.includes("ticket_code LIKE") && w.params.prefixPattern === "LAB-%"));

      const plab = createDailyNumberManager(existing);
      assert.equal(await TurnoQueueService.getNextDailyNumber(1, new Date(), plab.manager, "PLAB"), 2);

      // 'P-%' no debe colisionar con 'PLAB-001' ni con 'PP-001'
      const pSinServicio = createDailyNumberManager(existing);
      assert.equal(await TurnoQueueService.getNextDailyNumber(1, new Date(), pSinServicio.manager, "P"), 1);
      assert.ok(pSinServicio.andWheres.some((w) => w.params.prefixPattern === "P-%"));

      const od = createDailyNumberManager(existing);
      assert.equal(await TurnoQueueService.getNextDailyNumber(1, new Date(), od.manager, "OD"), 1);
    });

    it("conserva la consulta por sede sin filtro de prefijo cuando no se especifica ticketPrefix", async () => {
      const existing = [
        { headquarterId: 1, ticketCode: "LAB-004", dailyNumber: 4 },
        { headquarterId: 1, ticketCode: "G-002", dailyNumber: 2 },
      ];
      const sinPrefijo = createDailyNumberManager(existing);
      assert.equal(await TurnoQueueService.getNextDailyNumber(1, new Date(), sinPrefijo.manager), 5);
      assert.equal(sinPrefijo.andWheres.some((w) => w.clause.includes("ticket_code LIKE")), false);
    });
  });

  describe("calculateAheadCount", () => {
    it("cuenta prioritarios primero y conserva FIFO con desempate por ID", () => {
      const t1General = { id: 1, priority: TurnoPriority.GENERAL, createdAt: new Date("2026-11-04T08:00:00Z") };
      const t2General = { id: 2, priority: TurnoPriority.GENERAL, createdAt: new Date("2026-11-04T08:05:00Z") };
      const t3Prioritario = { id: 3, priority: TurnoPriority.PRIORITARIO, createdAt: new Date("2026-11-04T07:00:00Z") };
      const t4GeneralSameTime = { id: 4, priority: TurnoPriority.GENERAL, createdAt: t2General.createdAt };

      const cola = [t1General, t2General, t3Prioritario, t4GeneralSameTime];

      assert.equal(TurnoQueueService.calculateAheadCount(t3Prioritario, cola), 0);
      assert.equal(TurnoQueueService.calculateAheadCount(t1General, cola), 1);
      assert.equal(TurnoQueueService.calculateAheadCount(t2General, cola), 2);
      assert.equal(TurnoQueueService.calculateAheadCount(t4GeneralSameTime, cola), 3);
    });

    it("un turno general no adelanta a un prioritario aunque haya llegado antes", () => {
      const general = { id: 1, priority: TurnoPriority.GENERAL, createdAt: new Date("2026-11-04T06:00:00Z") };
      const prioritario = { id: 2, priority: TurnoPriority.PRIORITARIO, createdAt: new Date("2026-11-04T09:00:00Z") };

      assert.equal(TurnoQueueService.calculateAheadCount(prioritario, [general, prioritario]), 0);
      assert.equal(TurnoQueueService.calculateAheadCount(general, [general, prioritario]), 1);
    });
  });

  describe("calculateEstimatedWaitMinutes", () => {
    it("debe retornar 0 si no hay nadie por delante", () => {
      assert.equal(TurnoQueueService.calculateEstimatedWaitMinutes(0, 10, 2), 0);
    });

    it("debe calcular tiempo proporcional con 1 asesor activo", () => {
      // 3 personas por delante * 10 min = 30 min
      assert.equal(TurnoQueueService.calculateEstimatedWaitMinutes(3, 10, 1), 30);
    });

    it("debe distribuir la carga si hay múltiples asesores activos", () => {
      // 4 personas por delante * 10 min / 2 asesores = 20 min
      assert.equal(TurnoQueueService.calculateEstimatedWaitMinutes(4, 10, 2), 20);
    });

    it("no presenta un estimado si no hay asesores compatibles activos", () => {
      assert.equal(TurnoQueueService.calculateEstimatedWaitMinutes(4, 10, 0), null);
      assert.equal(TurnoQueueService.calculateEstimatedWaitMinutes(0, 10, 0), null);
    });
  });

  describe("getNextInQueue", () => {
    it("consulta ambos turnos, prioriza PRIORITARIO, ordena FIFO y bloquea la fila", async () => {
      const filters: Array<{ condition: string; parameters?: Record<string, unknown> }> = [];
      const order: Array<[string, string]> = [];
      let lockMode = "";
      const selected = Object.assign(new Turno(), {
        id: 4,
        priority: TurnoPriority.PRIORITARIO,
        status: TurnoStatus.PENDIENTE,
      });
      const builder = {
        where: (condition: string, parameters?: Record<string, unknown>) => { filters.push({ condition, parameters }); return builder; },
        andWhere: (condition: string, parameters?: Record<string, unknown>) => { filters.push({ condition, parameters }); return builder; },
        orderBy: (column: string, direction: string) => { order.push([column, direction]); return builder; },
        addOrderBy: (column: string, direction: string) => { order.push([column, direction]); return builder; },
        setLock: (mode: string) => { lockMode = mode; return builder; },
        getOne: async () => selected,
      };
      const manager = { createQueryBuilder: () => builder } as unknown as EntityManager;

      const result = await TurnoQueueService.getNextInQueue(manager, 7, [2, 3], 12);

      assert.equal(result, selected);
      assert.ok(
        filters.some(
          ({ condition, parameters }) =>
            condition === "turno.service_id IN (:...serviceIds)" &&
            JSON.stringify(parameters?.serviceIds) === JSON.stringify([2, 3]),
        ),
      );
      assert.ok(!filters.some(({ condition }) => condition === "turno.priority = :priority"));
      assert.ok(filters.some(({ condition, parameters }) => condition === "turno.floorId = :floorId" && parameters?.floorId === 12));
      assert.deepEqual(order, [
        ["CASE WHEN turno.priority = 'PRIORITARIO' THEN 1 ELSE 2 END", "ASC"],
        ["COALESCE(turno.queueEnteredAt, turno.createdAt)", "ASC"],
        ["turno.id", "ASC"],
      ]);
      assert.equal(lockMode, "pessimistic_write");
    });

    it("ordena un turno transferido por su reingreso sin cambiar su fecha de emisión", () => {
      const createdAt = new Date("2026-11-30T13:00:00Z");
      const transferred = { id: 1, priority: TurnoPriority.GENERAL, createdAt, queueEnteredAt: new Date("2026-11-30T14:00:00Z") };
      const alreadyWaiting = { id: 2, priority: TurnoPriority.GENERAL, createdAt: new Date("2026-11-30T13:30:00Z") };
      assert.deepEqual([transferred, alreadyWaiting].sort(TurnoQueueService.compareQueueOrder).map(({ id }) => id), [2, 1]);
      assert.equal(TurnoQueueService.calculateAheadCount(transferred, [transferred, alreadyWaiting]), 1);
      assert.equal(transferred.createdAt, createdAt);
    });

    it("no consulta la base cuando la sesión no tiene servicios", async () => {
      const manager = {
        createQueryBuilder: () => assert.fail("No debe consultar una cola sin servicios"),
      } as unknown as EntityManager;

      assert.equal(
        await TurnoQueueService.getNextInQueue(manager, 7, []),
        null,
      );
    });
  });

  describe("validateTransition (Máquina de estados)", () => {
    it("permite transición PENDIENTE -> LLAMADO al ejecutar LLAMAR", () => {
      const next = TurnoQueueService.validateTransition(TurnoStatus.PENDIENTE, "LLAMAR");
      assert.equal(next, TurnoStatus.LLAMADO);
    });

    it("permite transición LLAMADO -> LLAMADO al ejecutar RELLAMAR", () => {
      const next = TurnoQueueService.validateTransition(TurnoStatus.LLAMADO, "RELLAMAR");
      assert.equal(next, TurnoStatus.LLAMADO);
    });

    it("permite transición LLAMADO -> EN_ATENCION al ejecutar INICIAR", () => {
      const next = TurnoQueueService.validateTransition(TurnoStatus.LLAMADO, "INICIAR");
      assert.equal(next, TurnoStatus.EN_ATENCION);
    });

    it("permite transición EN_ATENCION -> FINALIZADO al ejecutar FINALIZAR", () => {
      const next = TurnoQueueService.validateTransition(TurnoStatus.EN_ATENCION, "FINALIZAR");
      assert.equal(next, TurnoStatus.FINALIZADO);
    });

    it("permite transición LLAMADO -> NO_ASISTIO al ejecutar NO_ASISTIO", () => {
      const next = TurnoQueueService.validateTransition(TurnoStatus.LLAMADO, "NO_ASISTIO");
      assert.equal(next, TurnoStatus.NO_ASISTIO);
    });

    it("permite transición EN_ATENCION -> TRANSFERIDO al ejecutar TRANSFERIR", () => {
      const next = TurnoQueueService.validateTransition(TurnoStatus.EN_ATENCION, "TRANSFERIR");
      assert.equal(next, TurnoStatus.TRANSFERIDO);
    });

    it("solo permite cancelar turnos llamados o en atención", () => {
      assert.equal(TurnoQueueService.validateTransition(TurnoStatus.LLAMADO, "CANCELAR"), TurnoStatus.CANCELADO);
      assert.equal(TurnoQueueService.validateTransition(TurnoStatus.EN_ATENCION, "CANCELAR"), TurnoStatus.CANCELADO);
      assert.throws(() => TurnoQueueService.validateTransition(TurnoStatus.PENDIENTE, "CANCELAR"), ConflictError);
    });

    it("bloquea FINALIZAR sobre un turno en PENDIENTE lanzando ConflictError", () => {
      assert.throws(
        () => TurnoQueueService.validateTransition(TurnoStatus.PENDIENTE, "FINALIZAR"),
        ConflictError
      );
    });

    it("bloquea INICIAR sobre un turno en PENDIENTE sin antes haberlo llamado", () => {
      assert.throws(
        () => TurnoQueueService.validateTransition(TurnoStatus.PENDIENTE, "INICIAR"),
        ConflictError
      );
    });

    it("bloquea cualquier acción de atención sobre un turno ya FINALIZADO", () => {
      assert.throws(
        () => TurnoQueueService.validateTransition(TurnoStatus.FINALIZADO, "LLAMAR"),
        ConflictError
      );
    });
  });
});
