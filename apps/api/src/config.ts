import "dotenv/config";
import { isIP } from "node:net";

export function readApiConfig(env: NodeJS.ProcessEnv = process.env) {
  const production = env.NODE_ENV === "production";
  const host = env.HOST ?? (production ? "0.0.0.0" : "127.0.0.1");
  const port = env.PORT ?? "4000";
  if (!isIP(host)) throw new Error("HOST must be an IP address, such as 127.0.0.1 or 0.0.0.0.");
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error("PORT must be an integer from 1 to 65535.");

  function serviceUrl(name: string, value: string | undefined, schemes: string[]) {
    let url: URL;
    try { url = new URL(value ?? ""); } catch { throw new Error(`${name} must be set to a valid service URL.`); }
    if (!schemes.includes(url.protocol) || !url.hostname || url.hash) throw new Error(`${name} uses an unsupported service URL.`);
    return url;
  }
  const databaseUrl = serviceUrl("DATABASE_URL", env.DATABASE_URL, ["postgres:", "postgresql:"]);
  if (databaseUrl.pathname.length < 2) throw new Error("DATABASE_URL must name a database.");
  const redisUrl = serviceUrl("REDIS_URL", env.REDIS_URL ?? (production ? undefined : "redis://127.0.0.1:6380"), ["redis:", "rediss:"]);
  if (production && decodeURIComponent(databaseUrl.password) === "fairgate_dev") throw new Error("Production requires its own database credentials, not the local demo password.");
  const authLimitNamespace = env.AUTH_LIMIT_NAMESPACE ?? "main";
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(authLimitNamespace)) throw new Error("AUTH_LIMIT_NAMESPACE must contain 1–80 letters, numbers, underscores, or hyphens.");
  // Optional. When set, GET /metrics requires "Authorization: Bearer <token>". Without it,
  // /metrics is open in local development and switched off in production.
  const metricsToken = env.METRICS_TOKEN || null;
  if (metricsToken !== null && !/^[\x21-\x7e]{24,200}$/.test(metricsToken)) throw new Error("METRICS_TOKEN must be 24–200 visible characters with no spaces.");
  // Local load tests only: lets more sign-ins through per minute than the production default.
  const authServiceLimit = env.AUTH_SERVICE_LIMIT_PER_MINUTE;
  if (authServiceLimit !== undefined) {
    if (production) throw new Error("AUTH_SERVICE_LIMIT_PER_MINUTE is for local load tests and is not allowed in production.");
    if (!/^\d{1,6}$/.test(authServiceLimit) || Number(authServiceLimit) < 1) throw new Error("AUTH_SERVICE_LIMIT_PER_MINUTE must be a positive integer.");
  }
  const poolSize = env.DATABASE_POOL_SIZE ?? "10";
  if (!/^\d{1,3}$/.test(poolSize) || Number(poolSize) < 1 || Number(poolSize) > 100) throw new Error("DATABASE_POOL_SIZE must be a whole number from 1 to 100.");
  return { host, databasePoolSize: Number(poolSize), port: Number(port), databaseUrl: databaseUrl.href, redisUrl: redisUrl.href, authLimitNamespace, production, metricsToken,
    authServiceLimit: authServiceLimit === undefined ? null : Number(authServiceLimit) };
}
