import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TurnoAudioRunner } from "../services/turno-announcement-audio.service";

// La configuración se lee al importar el módulo, así que las variables
// se fijan antes de requerirlo.
process.env.TURNO_AUDIO_ENABLED = "true";
process.env.PIPER_BIN = "piper-de-prueba";
process.env.PIPER_VOICE_MODEL = path.join(os.tmpdir(), "voz-de-prueba.onnx");
process.env.TURNO_AUDIO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "turno-audio-"));
process.env.TURNO_AUDIO_BASE_URL = "http://localhost:3600/audio/turnos";

const { ModuloAtencion } = require("../entities/ModuloAtencion") as typeof import("../entities/ModuloAtencion");
const {
  TurnoAnnouncementAudioService,
} = require("../services/turno-announcement-audio.service") as typeof import("../services/turno-announcement-audio.service");

const audioDir = process.env.TURNO_AUDIO_DIR as string;

const successfulRunner: TurnoAudioRunner = async ({ outputPath }) => {
  fs.writeFileSync(outputPath, "RIFF-falso");
};

const failingRunner: TurnoAudioRunner = async () => {
  throw new Error("Piper no está disponible");
};

function mockModulo(t: { mock: { method: Function } }, name: string, id = 7) {
  const modulo = Object.assign(new ModuloAtencion(), {
    id,
    headquarterId: 1,
    code: "M1",
    name,
    isActive: true,
  });
  const updates: Record<string, unknown>[] = [];
  t.mock.method(ModuloAtencion, "findOne", async () => modulo);
  t.mock.method(ModuloAtencion, "update", async (_criteria: unknown, partial: Record<string, unknown>) => {
    Object.assign(modulo, partial);
    updates.push(partial);
    return { affected: 1, raw: [], generatedMaps: [] };
  });
  return { modulo, updates };
}

describe("Texto y nombre de archivo del audio de destino", () => {
  it("normaliza espacios y quita los ceros a la izquierda del número final", () => {
    assert.equal(
      TurnoAnnouncementAudioService.buildText("  Módulo   01 "),
      "Pasar a Módulo 1.",
    );
    assert.equal(
      TurnoAnnouncementAudioService.buildText("Recepción principal"),
      "Pasar a Recepción principal.",
    );
  });

  it("genera un nombre de archivo estable que cambia con el texto", () => {
    const primero = TurnoAnnouncementAudioService.buildFileKey("Pasar a Módulo 1.");
    const repetido = TurnoAnnouncementAudioService.buildFileKey("Pasar a Módulo 1.");
    const otro = TurnoAnnouncementAudioService.buildFileKey("Pasar a Módulo 2.");

    assert.equal(primero, repetido);
    assert.notEqual(primero, otro);
    assert.match(primero, /^voz-de-prueba-[a-f0-9]{16}\.wav$/);
  });

  it("no publica una URL si no hay audio disponible", () => {
    assert.equal(TurnoAnnouncementAudioService.getPublicUrl(null), null);
    assert.equal(
      TurnoAnnouncementAudioService.getPublicUrl("voz-de-prueba-abc.wav"),
      "http://localhost:3600/audio/turnos/voz-de-prueba-abc.wav",
    );
  });

  it("deriva la URL pública del host por el que llegó la petición", () => {
    const request = {
      protocol: "https",
      get: (name: string) =>
        name === "host" ? "api.nordvitalips.com" : undefined,
    };
    assert.equal(
      TurnoAnnouncementAudioService.getPublicUrl("voz-de-prueba-abc.wav", request),
      "https://api.nordvitalips.com/audio/turnos/voz-de-prueba-abc.wav",
    );
  });
});

describe("Generación del audio de destino", () => {
  it("genera el archivo y deja el módulo listo", async (t) => {
    const { modulo, updates } = mockModulo(t, "Módulo 01");

    const status = await TurnoAnnouncementAudioService.enqueue(
      modulo.id,
      modulo.name,
      false,
      successfulRunner,
    );

    assert.equal(status, "READY");
    assert.equal(modulo.announcementAudioStatus, "READY");
    const key = modulo.announcementAudioKey as string;
    assert.match(key, /\.wav$/);
    assert.ok(fs.existsSync(path.join(audioDir, key)));
    assert.equal(updates[0].announcementAudioStatus, "PENDING");
  });

  it("deja el módulo en FAILED cuando Piper falla y no publica archivo", async (t) => {
    const { modulo } = mockModulo(t, "Recepción principal");

    const status = await TurnoAnnouncementAudioService.enqueue(
      modulo.id,
      modulo.name,
      false,
      failingRunner,
    );

    assert.equal(status, "FAILED");
    assert.equal(modulo.announcementAudioStatus, "FAILED");
    assert.equal(modulo.announcementAudioKey, null);
    const key = TurnoAnnouncementAudioService.buildFileKey(
      TurnoAnnouncementAudioService.buildText("Recepción principal"),
    );
    assert.equal(fs.existsSync(path.join(audioDir, key)), false);
    assert.equal(fs.existsSync(path.join(audioDir, `${key}.tmp.wav`)), false);
  });

  it("regenera el audio aunque el nombre no haya cambiado", async (t) => {
    const { modulo } = mockModulo(t, "Módulo 01");

    const status = await TurnoAnnouncementAudioService.enqueue(
      modulo.id,
      modulo.name,
      true,
      successfulRunner,
    );

    assert.equal(status, "READY");
    assert.ok(modulo.announcementAudioKey);
  });

  it("elimina el audio anterior cuando ya no lo referencia ningún módulo", async (t) => {
    const { modulo } = mockModulo(t, "Módulo 01");
    modulo.announcementAudioKey = "voz-clave-anterior.wav";
    fs.writeFileSync(path.join(audioDir, "voz-clave-anterior.wav"), "RIFF-antiguo");
    t.mock.method(ModuloAtencion, "count", async () => 0);

    const status = await TurnoAnnouncementAudioService.enqueue(
      modulo.id,
      modulo.name,
      false,
      successfulRunner,
    );

    assert.equal(status, "READY");
    assert.equal(fs.existsSync(path.join(audioDir, "voz-clave-anterior.wav")), false);
  });

  it("conserva el audio cuando otro módulo lo referencia", async (t) => {
    const { modulo } = mockModulo(t, "Módulo 01");
    modulo.announcementAudioKey = "voz-clave-compartida.wav";
    fs.writeFileSync(path.join(audioDir, "voz-clave-compartida.wav"), "RIFF-compartido");
    t.mock.method(ModuloAtencion, "count", async () => 1);

    const status = await TurnoAnnouncementAudioService.enqueue(
      modulo.id,
      modulo.name,
      false,
      successfulRunner,
    );

    assert.equal(status, "READY");
    assert.equal(fs.existsSync(path.join(audioDir, "voz-clave-compartida.wav")), true);
  });

  it("procesa las solicitudes de una en una", async (t) => {
    const { modulo } = mockModulo(t, "Módulo 02");
    const orden: string[] = [];
    const primerRunner: TurnoAudioRunner = async ({ outputPath }) => {
      orden.push("inicio");
      await new Promise((resolve) => setTimeout(resolve, 30));
      fs.writeFileSync(outputPath, "RIFF-falso");
      orden.push("fin");
    };
    const segundoRunner: TurnoAudioRunner = async ({ outputPath }) => {
      orden.push("segundo");
      fs.writeFileSync(outputPath, "RIFF-falso");
    };

    const primero = TurnoAnnouncementAudioService.enqueue(
      modulo.id,
      "Módulo 02",
      true,
      primerRunner,
    );
    const segundo = TurnoAnnouncementAudioService.enqueue(
      modulo.id,
      "Módulo 02",
      true,
      segundoRunner,
    );

    await Promise.all([primero, segundo]);

    assert.deepEqual(orden, ["inicio", "fin", "segundo"]);
  });
});
