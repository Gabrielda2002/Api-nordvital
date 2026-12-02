/**
 * Genera el audio de destino de los módulos activos que aún no lo tienen.
 *
 * Uso: pnpm turnos:audio
 *
 * Genera uno a uno para no saturar el servidor y registra el resultado de
 * cada módulo. Es idempotente: los módulos con audio listo se omiten.
 */
import "reflect-metadata";
import { AppDataSource } from "@core/db/conexion";
import Logger from "@core/utils/logger-wrapper";
import { TurnoAudioStatus } from "../constants/turno-announcement-audio";
import { ModuloAtencion } from "../entities/ModuloAtencion";
import { TurnoAnnouncementAudioService } from "../services/turno-announcement-audio.service";

const main = async () => {
  await AppDataSource.initialize();

  if (!TurnoAnnouncementAudioService.isEnabled()) {
    Logger.error(
      "La locución de destinos está deshabilitada. Revisa TURNO_AUDIO_ENABLED, PIPER_BIN, PIPER_VOICE_MODEL, TURNO_AUDIO_DIR y TURNO_AUDIO_BASE_URL.",
    );
    await AppDataSource.destroy();
    process.exit(1);
  }

  const modulos = await ModuloAtencion.find({ where: { isActive: true } });
  let generados = 0;
  let omitidos = 0;
  let fallidos = 0;

  for (const modulo of modulos) {
    const status = await TurnoAnnouncementAudioService.enqueue(modulo.id, modulo.name);
    if (status === TurnoAudioStatus.READY) {
      generados += 1;
      Logger.info("Audio listo", { moduloId: modulo.id, name: modulo.name });
    } else if (status === TurnoAudioStatus.PENDING) {
      omitidos += 1;
      Logger.info("Audio pendiente porque el nombre cambió", { moduloId: modulo.id });
    } else {
      fallidos += 1;
      Logger.error("No se pudo generar el audio", undefined, {
        moduloId: modulo.id,
        name: modulo.name,
        status,
      });
    }
  }

  Logger.info("Carga de audios de destino finalizada", {
    total: modulos.length,
    generados,
    omitidos,
    fallidos,
  });

  await AppDataSource.destroy();
  process.exit(fallidos > 0 ? 1 : 0);
};

main().catch(async (error) => {
  Logger.error("Error en la carga de audios de destino", error);
  await AppDataSource.destroy();
  process.exit(1);
});
