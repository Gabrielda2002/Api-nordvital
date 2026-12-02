import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "@core/config/environment.config";
import Logger from "@core/utils/logger-wrapper";
import { TurnoAudioStatus } from "../constants/turno-announcement-audio";
import { ModuloAtencion } from "../entities/ModuloAtencion";

export type TurnoAudioRunner = (options: {
  bin: string;
  args: string[];
  input: string;
  timeoutMs: number;
  outputPath: string;
}) => Promise<void>;

/**
 * Petición HTTP mínima para deducir el host público del audio.
 */
export interface AudioRequest {
  protocol: string;
  get(name: string): string | undefined;
}

const runPiper: TurnoAudioRunner = ({ bin, args, input, timeoutMs }) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`Piper excedió el tiempo límite de ${timeoutMs} ms`));
    }, timeoutMs);

    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.on("error", (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });

    child.on("close", (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }
      const detail = stderr.trim();
      reject(
        new Error(
          `Piper terminó con código ${code ?? "desconocente"}${detail ? `: ${detail}` : ""}`,
        ),
      );
    });

    child.stdin?.end(input);
  });

export class TurnoAnnouncementAudioService {
  /** Cola serial: el servidor ejecuta una generación a la vez. */
  private static queue: Promise<unknown> = Promise.resolve();

  /**
   * El audio solo se publica si hay binario, modelo, destino y URL pública.
   */
  static isEnabled(): boolean {
    const audio = config.turnoAudio;
    return Boolean(
      audio.enabled &&
      audio.piperBin &&
      audio.voiceModel &&
      audio.outputDir &&
      audio.baseUrl,
    );
  }

  /**
   * Normaliza el nombre del módulo al texto que se locuta.
   * Quita espacios sobrantes y los ceros a la izquierda del número final,
   * para que "Módulo 01" se lea como "Módulo 1".
   */
  static buildText(name: string): string {
    const clean = String(name ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .replace(/(\d+)\s*$/, (_match, digits: string) => String(Number(digits)));
    return `Pasar a ${clean}.`;
  }

  /**
   * Nombre del archivo: voz + hash del texto. Textos distintos nunca
   * comparten archivo y el nombre es inmutable, así que se puede cachear.
   */
  static buildFileKey(text: string): string {
    const voice = path
      .basename(config.turnoAudio.voiceModel || "voz")
      .replace(/\.onnx(\.json)?$/i, "")
      .replace(/[^a-zA-Z0-9_-]/g, "-");
    const hash = createHash("sha256")
      .update(text, "utf8")
      .digest("hex")
      .slice(0, 16);
    return `${voice}-${hash}.wav`;
  }

  /**
   * Base pública del audio. Si viene la petición, se usa el host por el que
   * el cliente llegó a la API: así la URL nunca depende de una variable mal
   * configurada. Sin petición se usa el valor deTURNO_AUDIO_BASE_URL.
   */
  private static resolveBaseUrl(request?: AudioRequest): string {
    const configured = config.turnoAudio.baseUrl.replace(/\/+$/, "");
    if (!request) return configured;
    const host = request.get("host");
    if (!host) return configured;
    const protocol = request.protocol === "https" ? "https" : "http";
    return `${protocol}://${host}/audio/turnos`;
  }

  /**
   * URL pública del audio, o null si no hay audio disponible.
   */
  static getPublicUrl(key?: string | null, request?: AudioRequest): string | null {
    if (!key || !this.isEnabled()) return null;
    return `${this.resolveBaseUrl(request)}/${key}`;
  }

  /**
   * Invoca Piper y escribe el WAV en la ruta indicada.
   */
  static async synthesize(
    text: string,
    outputPath: string,
    runner: TurnoAudioRunner = runPiper,
  ): Promise<void> {
    const audio = config.turnoAudio;
    const args = [
      "-m",
      audio.voiceModel,
      "--length_scale",
      audio.lengthScale,
      "--noise_scale",
      audio.noiseScale,
      "--noise_w",
      audio.noiseW,
      "--sentence_silence",
      audio.sentenceSilence,
      "-f",
      outputPath,
    ];
    await runner({
      bin: audio.piperBin,
      args,
      input: text,
      timeoutMs: audio.timeoutMs,
      outputPath,
    });
  }

  /**
   * Elimina un archivo de audio que ya no referencia ningún módulo.
   * Los módulos con el mismo nombre comparten archivo, así que el archivo solo
   * se borra cuando ningún módulo lo usa.
   */
  static async removeUnreferencedFile(
    key?: string | null,
  ): Promise<boolean> {
    if (!key || !config.turnoAudio.outputDir) return false;

    const references = await ModuloAtencion.count({
      where: { announcementAudioKey: key },
    });
    if (references > 0) return false;

    const filePath = path.join(config.turnoAudio.outputDir, key);
    try {
      fs.rmSync(filePath, { force: true });
      Logger.info("Audio de destino huérfano eliminado", { key });
      return true;
    } catch (error) {
      Logger.error("No se pudo eliminar el audio de destino huérfano", error, { key });
      return false;
    }
  }

  /**
   * Genera el audio de un módulo y actualiza su estado.
   * Nunca lanza: el fallo se registra y el módulo queda en FAILED.
   */
  private static async generateForModule(
    moduloId: number,
    name: string,
    force: boolean,
    runner?: TurnoAudioRunner,
  ): Promise<TurnoAudioStatus> {
    if (!this.isEnabled()) return TurnoAudioStatus.MISSING;

    const modulo = await ModuloAtencion.findOne({ where: { id: moduloId } });
    if (!modulo) return TurnoAudioStatus.MISSING;

    const previousKey = modulo.announcementAudioKey ?? null;

    const text = this.buildText(name);
    if (!force && this.buildText(modulo.name) !== text) {
      // El nombre cambió mientras esperaba en la cola: hay otro trabajo queued.
      return TurnoAudioStatus.PENDING;
    }

    const key = this.buildFileKey(text);
    const directory = config.turnoAudio.outputDir;
    const finalPath = path.join(directory, key);
    const temporaryPath = path.join(directory, `${key}.tmp.wav`);

    await ModuloAtencion.update(
      { id: moduloId },
      { announcementAudioStatus: TurnoAudioStatus.PENDING },
    );

    const startedAt = Date.now();
    try {
      fs.mkdirSync(directory, { recursive: true });
      await this.synthesize(text, temporaryPath, runner);
      fs.renameSync(temporaryPath, finalPath);

      const current = await ModuloAtencion.findOne({ where: { id: moduloId } });
      if (!current || this.buildText(current.name) !== text) {
        // El módulo cambió mientras se generaba: el audio ya no corresponde.
        fs.rmSync(finalPath, { force: true });
        return TurnoAudioStatus.PENDING;
      }

      await ModuloAtencion.update(
        { id: moduloId },
        {
          announcementAudioKey: key,
          announcementAudioStatus: TurnoAudioStatus.READY,
        },
      );
      // El módulo ya no apunta al audio anterior: se puede borrar si nadie más lo usa.
      if (previousKey && previousKey !== key) {
        await this.removeUnreferencedFile(previousKey);
      }
      Logger.info("Audio de destino generado", {
        moduloId,
        key,
        duracionMs: Date.now() - startedAt,
      });
      return TurnoAudioStatus.READY;
    } catch (error) {
      fs.rmSync(temporaryPath, { force: true });
      await ModuloAtencion.update(
        { id: moduloId },
        {
          announcementAudioKey: null,
          announcementAudioStatus: TurnoAudioStatus.FAILED,
        },
      );
      if (previousKey) {
        await this.removeUnreferencedFile(previousKey);
      }
      Logger.error("No se pudo generar el audio de destino", error, {
        moduloId,
        key,
      });
      return TurnoAudioStatus.FAILED;
    }
  }

  /**
   * Encola la generación. Las llamadas se atienden de una en una.
   * `force` regenera aunque el nombre no haya cambiado.
   */
  static enqueue(
    moduloId: number,
    name: string,
    force = false,
    runner?: TurnoAudioRunner,
  ): Promise<TurnoAudioStatus> {
    if (!this.isEnabled()) return Promise.resolve(TurnoAudioStatus.MISSING);

    const job = this.queue.then(() =>
      this.generateForModule(moduloId, name, force, runner),
    );
    this.queue = job.catch(() => TurnoAudioStatus.FAILED);
    return job;
  }

  /**
   * Estado actual del audio de un módulo, sin generar nada.
   */
  static getStatus(modulo: ModuloAtencion): TurnoAudioStatus {
    return modulo.announcementAudioStatus ?? TurnoAudioStatus.MISSING;
  }
}
