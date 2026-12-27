import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema/index.ts";

export type OryvenDatabase = PostgresJsDatabase<typeof schema>;

export interface DatabaseConnection {
  db: OryvenDatabase;
  sql: postgres.Sql;
  checkConnection(): Promise<{ ok: boolean; latencyMs: number; error?: string }>;
  close(): Promise<void>;
}

/**
 * Creates a pooled PostgreSQL + Drizzle ORM connection for API and worker processes.
 */
export function createDatabase(
  databaseUrl: string,
  options?: { maxConnections?: number; idleTimeoutSeconds?: number },
): DatabaseConnection {
  const sql = postgres(databaseUrl, {
    max: options?.maxConnections ?? 10,
    idle_timeout: options?.idleTimeoutSeconds ?? 20,
    connect_timeout: 5,
    onnotice: () => {},
  });

  const db = drizzle(sql, { schema });

  async function checkConnection(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    const start = performance.now();
    const HEALTH_TIMEOUT_MS = 2_500;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        sql`SELECT 1`,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Database health check timed out")),
            HEALTH_TIMEOUT_MS,
          );
        }),
      ]);
      return { ok: true, latencyMs: Math.round(performance.now() - start) };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: err instanceof Error ? err.message : "Database connection failed",
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function close(): Promise<void> {
    await sql.end({ timeout: 5 });
  }

  return { db, sql, checkConnection, close };
}
