import { Pool, type PoolClient, type QueryResultRow } from 'pg'

const DATABASE_CONNECTION_TIMEOUT_MS = 5_000
const DATABASE_QUERY_TIMEOUT_MS = 15_000
const DATABASE_IDLE_TIMEOUT_MS = 1_000
const DATABASE_MAX_POOL_CONNECTIONS = 2

export type DatabaseQueryResult<Row = Record<string, unknown>> = Readonly<{
  rows: readonly Row[]
}>

export type DatabaseClient = Readonly<{
  query: <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => Promise<DatabaseQueryResult<Row>>
}>

export function createDatabasePool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    connectionTimeoutMillis: DATABASE_CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: DATABASE_IDLE_TIMEOUT_MS,
    max: DATABASE_MAX_POOL_CONNECTIONS,
    query_timeout: DATABASE_QUERY_TIMEOUT_MS,
    statement_timeout: DATABASE_QUERY_TIMEOUT_MS,
  })
}

export async function withDatabaseClient<T>(pool: Pool, callback: (client: DatabaseClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()

  try {
    return await callback(createDatabaseClient(client))
  } finally {
    client.release()
  }
}

function createDatabaseClient(client: PoolClient): DatabaseClient {
  return Object.freeze({
    query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
      const result = await client.query<Row & QueryResultRow>(text, values ? [...values] : undefined)
      return Object.freeze({ rows: result.rows })
    },
  })
}
