/**
 * Elimina los audios de destino que ya no referencia ningún módulo.
 *
 * Uso: pnpm turnos:audio:limpiar
 *
 * Los archivos se nombran con el hash del texto, así que dos módulos con el
 * mismo nombre comparten el mismo archivo. Solo se borran los que quedaron
 * huérfanos, además de los temporales de una generación interrumpida.
 */
import "reflect-metadata";
import fs from "node:fs";
import path from "node:path";
import { AppDataSource } from "@core/db/conexion";
import { config } from "@core/config/environment.config";
import Logger from "@core/utils/logger-wrapper";
import { ModuloAtencion } from "../entities/ModuloAtencion";

const main = async () => {
  await AppDataSource.initialize();

  const directory = config.turnoAudio.outputDir;
  if (!directory || !fs.existsSync(directory)) {
    Logger.error(
      "No existe el directorio de audios. Revisa TURNO_AUDIO_DIR y TURNO_AUDIO_ENABLED.",
    );
    await AppDataSource.destroy();
    process.exit(1);
  }

  const modulos = await ModuloAtencion.find({
    select: { id: true, announcementAudioKey: true },
  });
  const enUso = new Set(
    modulos
      .map(({ announcementAudioKey }) => announcementAudioKey)
      .filter((key): key is string => Boolean(key)),
  );

  let eliminados = 0;
  let conservados = 0;
  for (const archivo of fs.readdirSync(directory)) {
    if (!archivo.endsWith(".wav")) continue;
    if (enUso.has(archivo)) {
      conservados += 1;
      continue;
    }
    fs.rmSync(path.join(directory, archivo), { force: true });
    Logger.info("Audio huérfano eliminado", { archivo });
    eliminados += 1;
  }

  Logger.info("Limpieza de audios de destino finalizada", {
    enUso: enUso.size,
    conservados,
    eliminados,
  });

  await AppDataSource.destroy();
};

main().catch(async (error) => {
  Logger.error("Error en la limpieza de audios de destino", error);
  await AppDataSource.destroy();
  process.exit(1);
});
