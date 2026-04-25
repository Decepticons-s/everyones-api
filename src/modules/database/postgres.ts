import { Pool, type PoolClient, type QueryResultRow } from 'pg'

export type DatabaseQueryResult<Row = Record<string, unknown>> = Readonly<{
  rows: readonly Row[]
}>

export type DatabaseClient = Readonly<{
  query: <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => Promise<DatabaseQueryResult<Row>>
}>

export function createDatabasePool(connectionString: string): Pool {
  return new Pool({ connectionString })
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
