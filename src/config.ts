import { z } from 'zod'

const emptyAsUnset = (value: unknown) => (value === '' ? undefined : value)

const Env = z.object({
  GITHUB_TOKEN: z.preprocess(emptyAsUnset, z.string({ error: 'is required, see .env.example' })),
  ANTHROPIC_API_KEY: z.preprocess(emptyAsUnset, z.string().optional()),
  ANTHROPIC_MODEL: z.preprocess(emptyAsUnset, z.string().default('claude-opus-5-6')),
  HOST: z.preprocess(emptyAsUnset, z.string().default('127.0.0.1')),
  ALLOWED_HOSTS: z.preprocess(emptyAsUnset, z.string().default('localhost,127.0.0.1')).transform((hosts) => hosts.split(',').map((host) => host.trim())),
  PORT: z.preprocess(emptyAsUnset, z.coerce.number().int().min(1).max(65535).default(3000)),
  DATABASE_PATH: z.preprocess(emptyAsUnset, z.string().default('data/review-load.db')),
})

export type Config = z.infer<typeof Env>

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = Env.safeParse(env)
  if (parsed.success) return parsed.data
  // Names only. A bad value could be a mistyped secret, and this ends up in logs.
  const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`)
  throw new Error(`Bad configuration: ${problems.join('; ')}`)
}
