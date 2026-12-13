// Prisma client + pg pool, tuned to reduce cold-start and connection-queue latency.
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  transientLogFilterInstalled?: boolean
}

// Dev-only: the local `prisma dev` pooler (transaction pooling) rotates
// connections between prepare/execute, so the adapter's named prepared
// statements intermittently desync ("portal \"\" does not exist", "bind
// message supplies N parameters, but prepared statement ... requires M").
// Every occurrence is already retried successfully (withTransientDbRetry /
// retry-aware getSession), so logging it as an error only produces a
// misleading Next.js overlay entry. Downgrade exactly these recovered
// signatures to warn in development; production logging is untouched.
if (process.env.NODE_ENV === 'development' && !globalForPrisma.transientLogFilterInstalled) {
  globalForPrisma.transientLogFilterInstalled = true
  const originalError = console.error.bind(console)
  const originalWarn = console.warn.bind(console)
  const recoveredTransient =
    /INTERNAL_SERVER_ERROR.*(portal "" does not exist|prepared statement .* does not exist|bind message supplies)|portal "" does not exist|prepared statement ""? does not exist|bind message supplies \d+ parameters, but prepared statement .* requires \d+/i
  console.error = (...args: unknown[]) => {
    const text = args
      .map((arg) =>
        typeof arg === 'string'
          ? arg
          : arg instanceof Error
            ? `${arg.name}: ${arg.message}`
            : '',
      )
      .join(' ')
    if (recoveredTransient.test(text)) {
      originalWarn('[transient-db-recovered]', ...args)
      return
    }
    originalError(...args)
  }
}

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value >= 0 ? value : fallback
}

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  throw new Error('DATABASE_URL is not set')
}

const isProduction = process.env.NODE_ENV === 'production'

const pool = new Pool({
  connectionString,
  // Fewer connections per process on serverless; raise PGPOOL_MAX on a long-running server.
  max: Math.max(1, envInt('PGPOOL_MAX', isProduction ? 1 : 10)),
  // Fail fast instead of hanging on pool exhaustion.
  connectionTimeoutMillis: envInt('PG_CONNECT_TIMEOUT_MS', 10_000),
  // Reuse warm sockets; drop idle ones before a remote DB closes them.
  idleTimeoutMillis: envInt('PG_IDLE_TIMEOUT_MS', 30_000),
  keepAlive: true,
  keepAliveInitialDelayMillis: envInt('PG_KEEPALIVE_DELAY_MS', 5_000),
  // Failure boundaries, not speed-ups. Set 0 explicitly to disable via env when needed.
  query_timeout: envInt('PG_QUERY_TIMEOUT_MS', 30_000),
  statement_timeout: envInt('PG_STATEMENT_TIMEOUT_MS', 30_000),
})

function createPrisma(): PrismaClient {
  const adapter = new PrismaPg(pool)
  const client = new PrismaClient({
    adapter,
    // Query-event log is opt-in; params are never logged.
    log: [{ emit: 'event', level: 'query' }],
  })

  const logQueries = process.env.PRISMA_LOG_QUERIES === '1'
  const slowMs = envInt('PRISMA_SLOW_QUERY_MS', 250)
  client.$on('query', (event) => {
    if (!logQueries && event.duration < slowMs) return
    // No `event.params`, SQL values, or secrets in logs.
    console.info('[prisma-query]', {
      durationMs: event.duration,
      target: event.target,
      query: event.query.length > 1000 ? event.query.slice(0, 1000) + '…' : event.query,
    })
  })

  return client
}

// Reuse one client + pool everywhere (not just non-production), to avoid reconnects.
const prisma = globalForPrisma.prisma ?? createPrisma()
globalForPrisma.prisma = prisma

// Best-effort warmup; readiness still depends on DB availability.
void prisma.$connect().catch((error) => {
  console.error('Prisma initial $connect failed:', error instanceof Error ? error.message : error)
})

function transientDbErrorText(error: unknown): string {
  // Walk the cause chain (bounded, cycle-safe): Better Auth wraps DB
  // failures in an APIError ("Failed to get session") whose real cause
  // (portal desync etc.) sits one or more levels down, sometimes in `body`.
  const parts: string[] = []
  const seen = new Set<unknown>()
  const visit = (value: unknown, depth: number) => {
    if (value == null || depth > 4) return
    if (typeof value === 'string') {
      parts.push(value)
      return
    }
    if (typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    const e = value as {
      name?: unknown
      code?: unknown
      message?: unknown
      status?: unknown
      body?: unknown
      cause?: unknown
    }
    for (const key of ['name', 'code', 'message', 'status'] as const) {
      const v = e[key]
      if (typeof v === 'string' || typeof v === 'number') parts.push(String(v))
    }
    visit(e.body, depth + 1)
    visit(e.cause, depth + 1)
  }
  visit(error, 0)
  return parts.join(' ')
}

const TRANSIENT_DB_ERROR =
  /portal|P2023|DriverAdapterError|Missing data field|P1001|P1002|P1008|P1017|server has closed|can't reach database|timed out|ECONNRESET|ETIMEDOUT|Connection terminated|Failed to get session|\[transient-db\]/i

/** True for errors that are safe to retry: pooler portal desyncs, unreachable DB, reset connections, synthetic `[transient-db]` markers. */
export function isTransientDbError(error: unknown): boolean {
  return TRANSIENT_DB_ERROR.test(transientDbErrorText(error))
}

/**
 * Retry transient DB failures. The pooled Postgres behind `prisma dev`
 * intermittently desyncs prepared-statement portals under parallel load
 * ("portal "" does not exist" / P2023 "Missing data field"), which would
 * otherwise surface as random 500s on parallel server-component reads.
 * Only suitable for idempotent/read-mostly batches.
 */
export async function withTransientDbRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let attempt = 0
  for (;;) {
    try {
      return await fn()
    } catch (error) {
      attempt += 1
      const text = transientDbErrorText(error)
      if (!isTransientDbError(error) || attempt >= 3) throw error
      console.warn(`[prisma-retry] transient DB error in ${label}, retrying (attempt ${attempt})`, {
        error: text.slice(0, 300),
      })
      await new Promise((resolve) => setTimeout(resolve, 150 * attempt))
    }
  }
}

export { prisma }
export default prisma
