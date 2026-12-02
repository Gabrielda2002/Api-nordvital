/**
 * Estados del audio de destino de un módulo.
 *
 * - READY: hay un archivo publicado y la TV puede reproducirlo.
 * - PENDING: la generación está en curso.
 * - FAILED: Piper falló; la TV anuncia solo el código del turno.
 * - MISSING: nunca se generó el audio.
 */
export enum TurnoAudioStatus {
  READY = "READY",
  PENDING = "PENDING",
  FAILED = "FAILED",
  MISSING = "MISSING",
}

export const TURNO_AUDIO_STATUSES = [
  TurnoAudioStatus.READY,
  TurnoAudioStatus.PENDING,
  TurnoAudioStatus.FAILED,
  TurnoAudioStatus.MISSING,
];
