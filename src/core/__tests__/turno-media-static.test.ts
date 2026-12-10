import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import helmet from "helmet";
import { errorHandler } from "@core/middlewares/error-handler.middleware";

const REQUIRED_ENV_DEFAULTS: Record<string, string> = {
  DB_HOST: "localhost",
  DB_USERNAME: "test_user",
  DB_PASSWORD: "test_password",
  DB_DATABASE: "test_db",
  JWT_SECRET: "test_jwt_secret",
  VAPID_PUBLIC_KEY: "test_vapid_public",
  VAPID_PRIVATE_KEY: "test_vapid_private",
  MOODLE_URL: "http://localhost:8080",
  MOODLE_API_TOKEN: "test_moodle_token",
  MOODLE_SSO_SECRET: "test_moodle_sso",
  REDIS_HOST: "localhost",
};

function loadConfigWithEnv(overrides: Record<string, string>) {
  const configPath = require.resolve("@core/config/environment.config");
  const prevCache = require.cache[configPath];
  const keys = [...Object.keys(REQUIRED_ENV_DEFAULTS), ...Object.keys(overrides)];
  const prevEnv = new Map<string, string | undefined>();

  for (const key of keys) {
    prevEnv.set(key, process.env[key]);
  }
  for (const [key, value] of Object.entries(REQUIRED_ENV_DEFAULTS)) {
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
  for (const [key, value] of Object.entries(overrides)) {
    process.env[key] = value;
  }

  delete require.cache[configPath];
  try {
    const loaded = require("@core/config/environment.config") as typeof import("@core/config/environment.config");
    return loaded.config;
  } finally {
    if (prevCache) {
      require.cache[configPath] = prevCache;
    } else {
      delete require.cache[configPath];
    }
    for (const [key, value] of prevEnv.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

async function startStaticMediaServer(enabled: boolean, outputDir: string) {
  const app = express();
  app.use(
    helmet({
      crossOriginResourcePolicy: false,
    }),
  );

  if (enabled && outputDir) {
    app.use(
      "/media/turnos",
      express.static(outputDir, {
        immutable: true,
        maxAge: "1y",
        fallthrough: false,
        index: false,
      }),
    );
  }

  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("No se pudo obtener el puerto temporal de prueba");
  }
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

describe("Configuración turnoMedia en EnvironmentConfig", () => {
  it("habilita turnoMedia cuando TURNO_MEDIA_ENABLED es 'true' y tiene directorio", () => {
    const cfg = loadConfigWithEnv({
      TURNO_MEDIA_ENABLED: "true",
      TURNO_MEDIA_DIR: "./storage/turnos-media",
    });

    assert.equal(cfg.turnoMedia.enabled, true);
    assert.equal(cfg.turnoMedia.outputDir, "./storage/turnos-media");
  });

  it("deshabilita turnoMedia cuando TURNO_MEDIA_ENABLED es 'false' o falta el directorio", () => {
    const cfg = loadConfigWithEnv({
      TURNO_MEDIA_ENABLED: "false",
      TURNO_MEDIA_DIR: "",
    });

    assert.equal(cfg.turnoMedia.enabled, false);
    assert.equal(cfg.turnoMedia.outputDir, "");
  });
});

describe("Publicación estática de videos en /media/turnos", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "turno-media-"));
  const videoBytes = Buffer.alloc(2048);
  for (let i = 0; i < videoBytes.length; i += 1) {
    videoBytes[i] = i % 256;
  }
  fs.writeFileSync(path.join(tempDir, "navidad-nordvital.mp4"), videoBytes);

  const servers: http.Server[] = [];

  after(async () => {
    for (const srv of servers) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("sirve MP4 con 200, tipo video/mp4, Accept-Ranges, Cache-Control immutable y sin bloqueo CORP", async () => {
    const { server, baseUrl } = await startStaticMediaServer(true, tempDir);
    servers.push(server);

    const res = await fetch(`${baseUrl}/media/turnos/navidad-nordvital.mp4`);
    const body = Buffer.from(await res.arrayBuffer());

    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") || "", /^video\/mp4\b/);
    assert.equal(res.headers.get("accept-ranges"), "bytes");
    assert.equal(
      res.headers.get("cache-control"),
      "public, max-age=31536000, immutable",
    );
    assert.equal(res.headers.get("cross-origin-resource-policy"), null);
    assert.equal(body.length, 2048);
    assert.equal(Buffer.compare(body, videoBytes), 0);
  });

  it("responde 206 Partial Content cuando se solicita un Range de bytes", async () => {
    const { server, baseUrl } = await startStaticMediaServer(true, tempDir);
    servers.push(server);

    const res = await fetch(`${baseUrl}/media/turnos/navidad-nordvital.mp4`, {
      headers: { Range: "bytes=0-1023" },
    });
    const body = Buffer.from(await res.arrayBuffer());

    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), "bytes 0-1023/2048");
    assert.equal(body.length, 1024);
    assert.equal(Buffer.compare(body, videoBytes.subarray(0, 1024)), 0);
  });

  it("responde 404 para archivos inexistentes y para la raíz sin listar el directorio", async () => {
    const { server, baseUrl } = await startStaticMediaServer(true, tempDir);
    servers.push(server);

    const missing = await fetch(`${baseUrl}/media/turnos/inexistente.mp4`);
    const rootNoSlash = await fetch(`${baseUrl}/media/turnos`);
    const rootWithSlash = await fetch(`${baseUrl}/media/turnos/`);

    assert.equal(missing.status, 404);
    assert.equal(rootNoSlash.status, 404);
    assert.equal(rootWithSlash.status, 404);
  });

  it("responde 404 cuando la característica está deshabilitada o sin directorio", async () => {
    const disabled = await startStaticMediaServer(false, tempDir);
    servers.push(disabled.server);
    const missingDir = await startStaticMediaServer(true, "");
    servers.push(missingDir.server);

    const resDisabled = await fetch(`${disabled.baseUrl}/media/turnos/navidad-nordvital.mp4`);
    const resMissingDir = await fetch(`${missingDir.baseUrl}/media/turnos/navidad-nordvital.mp4`);

    assert.equal(resDisabled.status, 404);
    assert.equal(resMissingDir.status, 404);
  });
});
