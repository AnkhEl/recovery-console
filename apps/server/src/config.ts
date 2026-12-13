// Server configuration from the environment, with local development defaults.
export const config = {
  databaseUrl:
    process.env.DATABASE_URL ??
    "postgres://recovery:recovery-dev-only@127.0.0.1:5433/recovery",
  host: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 4000),
  /** Send session cookies only over HTTPS. On outside local development. */
  secureCookies:
    process.env.COOKIE_SECURE === "1" || process.env.NODE_ENV === "production",
};
