import "reflect-metadata";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import jwt from "jsonwebtoken";
import swaggerJsDoc from "swagger-jsdoc";
import { DataSource, Table, TableForeignKey } from "typeorm";
import { ROLE_IDS } from "@core/constants/roles";
import { CreateInfrastructureTicketsModule1776367728690 } from "../../migrations/1776367728690-create-infrastructure-tickets-module";
import { CreateSstTicketsModule1777320927390 } from "../../migrations/1777320927390-create-sst-tickets-module";
import { DropInfrastructureAndSstTicketsTables1797547106456 } from "../../migrations/1797547106456-drop-infrastructure-and-sst-tickets-tables";

// Se fijan antes de cargar la app: dotenv no las sobrescribe, así que la prueba
// nunca usa la base de datos ni el Redis configurados en .env.
Object.assign(process.env, {
  NODE_ENV: "test",
  DB_HOST: "127.0.0.1",
  DB_USERNAME: "test",
  DB_PASSWORD: "test",
  DB_DATABASE: "test",
  JWT_SECRET: "test_jwt_secret",
  VAPID_PUBLIC_KEY: "test_vapid_public",
  VAPID_PRIVATE_KEY: "test_vapid_private",
  MOODLE_URL: "http://localhost",
  MOODLE_API_TOKEN: "test_moodle_token",
  MOODLE_SSO_SECRET: "test_moodle_sso",
  REDIS_HOST: "127.0.0.1",
  REDIS_PORT: "1",
});

type Operation = [method: string, path: string];

function ticketModuleOperations(prefix: string, changeStatusPath: string): Operation[] {
  return [
    ["GET", `/${prefix}-tickets`],
    ["GET", `/${prefix}-tickets/table`],
    ["GET", `/${prefix}-tickets/user/1`],
    ["GET", `/${prefix}-tickets/1`],
    ["POST", `/${prefix}-tickets`],
    ["PUT", `/${prefix}-tickets/1`],
    ["DELETE", `/${prefix}-tickets/1`],
    ["GET", `/${prefix}-comments`],
    ["GET", `/${prefix}-comments/ticket/1`],
    ["GET", `/${prefix}-comments/1`],
    ["POST", `/${prefix}-comments`],
    ["POST", `/${prefix}-comments/${changeStatusPath}`],
    ["PUT", `/${prefix}-comments/1`],
    ["DELETE", `/${prefix}-comments/1`],
    ["GET", `/${prefix}-attachments/ticket/1`],
    ["GET", `/${prefix}-attachments/download/token`],
    ["GET", `/${prefix}-attachments/1`],
    ["POST", `/${prefix}-attachments/token/1/access-token`],
    ["POST", `/${prefix}-attachments/ticket/1`],
    ["DELETE", `/${prefix}-attachments/1`],
    ["GET", `/${prefix}-categories/1`],
    ["POST", `/${prefix}-categories`],
    ["PUT", `/${prefix}-categories/1`],
    ["DELETE", `/${prefix}-categories/1`],
  ];
}

// Los módulos registraban 50 rutas, pero SST repetía POST /sst-categories: son 49 distintas.
const REMOVED_OPERATIONS: Operation[] = [
  ...ticketModuleOperations("infrastructure", "change-status"),
  ["POST", "/infrastructure-categories/create"],
  ...ticketModuleOperations("sst", "status"),
];

const REMOVED_TABLES = ["infrastructure", "sst"].flatMap((prefix) =>
  ["attachments", "comments", "tickets", "categories"].map((name) => `${prefix}_${name}`),
);

describe("Retiro de tickets de infraestructura y SST: API", () => {
  let server: http.Server;
  let baseUrl: string;
  let closeConnections: () => Promise<void>;

  function request(method: string, path: string, role?: string, body?: object) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (role) {
      headers.Authorization = `Bearer ${jwt.sign({ id: 1, rol: role }, "test_jwt_secret")}`;
    }
    return fetch(`${baseUrl}${path}`, { method, headers, body: body && JSON.stringify(body) });
  }

  before(async () => {
    const app = require("../../app") as typeof import("../../app");
    const { config } = require("@core/config/environment.config") as typeof import("@core/config/environment.config");
    const redis = (
      require("../../modules/auth/services/redis.service") as typeof import("../../modules/auth/services/redis.service")
    ).default;

    server = app.default;
    closeConnections = async () => {
      redis.getClient().disconnect();
      // Cierra también el servidor HTTP asociado.
      await app.io.close();
    };

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("No se pudo obtener el puerto temporal de prueba");
    }
    baseUrl = `http://127.0.0.1:${address.port}${config.server.apiPrefix}`;
  });

  after(() => closeConnections());

  it("responde 404 en todas las operaciones retiradas, incluso para Administrador", async () => {
    assert.equal(REMOVED_OPERATIONS.length, 49);
    for (const [method, path] of REMOVED_OPERATIONS) {
      const response = await request(method, path, ROLE_IDS.ADMINISTRADOR);
      assert.equal(response.status, 404, `${method} ${path}`);
    }
  });

  it("no publica las operaciones retiradas en Swagger", () => {
    const { options } = require("../../swagger-options") as typeof import("../../swagger-options");
    const { paths } = swaggerJsDoc(options) as { paths: Record<string, unknown> };
    const published = Object.keys(paths);

    assert.ok(published.includes("/tickets"), "Swagger debe seguir documentando los tickets de Sistemas");
    assert.deepEqual(
      published.filter((path) => /^\/(infrastructure|sst)-/.test(path)),
      [],
    );
  });

  it("mantiene publicados y protegidos los tickets de Sistemas", async () => {
    assert.equal((await request("GET", "/tickets")).status, 401);
  });

  it("permite crear eventos a los roles SST y lo niega a Coordinador Infraestructura", async (t) => {
    const { Eventos } =
      require("../../modules/events/entities/eventos") as typeof import("../../modules/events/entities/eventos");
    const save = t.mock.method(Eventos.prototype, "save", async function (this: unknown) {
      return this;
    });
    const event = {
      title: "Simulacro",
      dateStart: "2026-12-18",
      dateEnd: "2026-12-18",
      color: "#ffffff",
      description: "Simulacro de evacuación",
      timeStart: "08:00",
      timeEnd: "09:00",
      place: "Sede principal",
    };

    for (const role of [ROLE_IDS.COORDINADOR_SST, ROLE_IDS.AUXILIAR_SST]) {
      assert.equal((await request("POST", "/events", role, event)).status, 201, `rol ${role}`);
    }
    assert.equal((await request("POST", "/events", ROLE_IDS.COORDINADOR_INFRAESTRUCTURA, event)).status, 403);
    assert.equal(save.mock.callCount(), 2);
  });

  it("permite editar eventos a los roles SST y lo niega a Coordinador Infraestructura", async () => {
    // El identificador inválido se rechaza después de autorizar: 400 indica que el rol pasó.
    for (const role of [ROLE_IDS.COORDINADOR_SST, ROLE_IDS.AUXILIAR_SST]) {
      assert.equal((await request("PUT", "/events/abc", role, {})).status, 400, `rol ${role}`);
    }
    assert.equal((await request("PUT", "/events/abc", ROLE_IDS.COORDINADOR_INFRAESTRUCTURA, {})).status, 403);
  });
});

describe("Retiro de tickets de infraestructura y SST: roles", () => {
  it("conserva los cuatro roles", () => {
    assert.deepEqual(
      [
        ROLE_IDS.COORDINADOR_INFRAESTRUCTURA,
        ROLE_IDS.AUXILIAR_INFRAESTRUCTURA,
        ROLE_IDS.COORDINADOR_SST,
        ROLE_IDS.AUXILIAR_SST,
      ],
      ["22", "23", "24", "25"],
    );
  });
});

describe("Retiro de tickets de infraestructura y SST: migración", () => {
  const migration = new DropInfrastructureAndSstTicketsTables1797547106456();

  // Ejecutor real de TypeORM para MySQL; solo se sustituye el acceso a la base de datos.
  function createRunner(tablesExist: boolean) {
    const runner = new DataSource({ type: "mysql", database: "test" }).createQueryRunner();
    const queries: string[] = [];
    Object.assign(runner, {
      hasTable: async () => tablesExist,
      getCachedTable: async (name: string) =>
        new Table({
          name,
          columns: [{ name: "id", type: "int", isPrimary: true }],
          foreignKeys: [
            new TableForeignKey({
              name: `fk_${name}`,
              columnNames: ["id"],
              referencedTableName: "otra",
              referencedColumnNames: ["id"],
            }),
          ],
        }),
      query: async (sql: string) => {
        queries.push(sql);
      },
    });
    return { runner, queries };
  }

  it("elimina exactamente las 8 tablas, hijas antes que padres", async () => {
    const { runner, queries } = createRunner(true);
    await migration.up(runner);

    const dropped = queries.flatMap((sql) => /^DROP TABLE .*?`(\w+)`$/.exec(sql)?.[1] ?? []);
    assert.deepEqual([...dropped].sort(), [...REMOVED_TABLES].sort());

    for (const prefix of ["infrastructure", "sst"]) {
      const position = (name: string) => dropped.indexOf(`${prefix}_${name}`);
      assert.ok(position("attachments") < position("tickets"));
      assert.ok(position("comments") < position("tickets"));
      assert.ok(position("tickets") < position("categories"));
    }

    for (const sql of queries) {
      const target = /^(?:DROP|ALTER) TABLE .*?`(\w+)`/.exec(sql)?.[1];
      assert.ok(target && REMOVED_TABLES.includes(target), `Sentencia inesperada: ${sql}`);
    }
  });

  it("termina sin ejecutar nada cuando las tablas no existen", async () => {
    const { runner, queries } = createRunner(false);
    await migration.up(runner);
    assert.deepEqual(queries, []);
  });

  it("se ordena después de las migraciones que crean las tablas", () => {
    // TypeORM ordena por los últimos 13 caracteres del nombre.
    const timestamp = (name: string) => Number(name.slice(-13));
    const dropTimestamp = timestamp(migration.name);
    assert.ok(dropTimestamp > timestamp(CreateInfrastructureTicketsModule1776367728690.name));
    assert.ok(dropTimestamp > timestamp(CreateSstTicketsModule1777320927390.name));
  });

  it("rechaza la reversión e indica que se restaure el respaldo", async () => {
    await assert.rejects(migration.down(), /irreversible: restaurar las tablas desde un respaldo/);
  });
});
