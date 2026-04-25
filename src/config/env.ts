import { z } from 'zod'

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  AUTH_SESSION_SECRET: z.string().min(32),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
})

export type AppConfig = Readonly<{
  databaseUrl: string
  redisUrl: string
  authSessionSecret: string
  nodeEnv: 'development' | 'test' | 'production'
}>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env)

  if (!result.success) {
    throw new Error(`Invalid environment configuration: ${result.error.message}`)
  }

  return Object.freeze({
    databaseUrl: result.data.DATABASE_URL,
    redisUrl: result.data.REDIS_URL,
    authSessionSecret: result.data.AUTH_SESSION_SECRET,
    nodeEnv: result.data.NODE_ENV,
  })
}
