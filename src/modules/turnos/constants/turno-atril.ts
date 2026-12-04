import { config } from "@core/config/environment.config";

/** Nombre de la cookie con la credencial del atril. */
export const ATRIL_TOKEN_COOKIE = "turno_atril_token";

/** Vigencia de la cookie del atril: un año. */
export const ATRIL_TOKEN_COOKIE_MAX_AGE = 365 * 24 * 60 * 60 * 1000;

/**
 * Opciones de la cookie del atril: HttpOnly, persistente y con `sameSite: none`
 * en producción porque el frontend se sirve desde otros subdominios.
 */
export const ATRIL_TOKEN_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: config.server.isProduction,
  sameSite: (config.server.isProduction ? "none" : "lax") as "none" | "lax",
  path: `${config.server.apiPrefix}/turnos`,
  maxAge: ATRIL_TOKEN_COOKIE_MAX_AGE,
};
