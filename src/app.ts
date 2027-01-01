import { serveStatic } from '@hono/node-server/serve-static'
import { Hono, type Context } from 'hono'
import { etag } from 'hono/etag'
import { logger } from 'hono/logger'
import { secureHeaders } from 'hono/secure-headers'
import { z } from 'zod'
import { ServiceError } from './errors.ts'
import type { Narrator } from './narrative/service.ts'
import { resolvePeriod } from './period.ts'
import type { Reporter } from './report.ts'

/**
 * These names go into a GitHub search query, so they're held to what GitHub
 * allows. That leaves no spaces or colons to add search terms with.
 */
const Params = z.object({
  owner: z.string().regex(/^[a-z\d][a-z\d-]{0,38}$/i, 'is not a GitHub owner'),
  repo: z.string().regex(/^[\w.-]{1,100}$/, 'is not a GitHub repository name'),
})
const Query = z.strictObject({ from: z.iso.date().optional(), to: z.iso.date().optional() })

export type AppDeps = {
  report: Reporter
  /** Left out when no model key is set. The numbers work without it. */
  narrate?: Narrator
  /** Names this service may be reached by. */
  allowedHosts: string[]
  now?: () => number
}

export function createApp({ report, narrate, allowedHosts, now = Date.now }: AppDeps) {
  const app = new Hono()

  app.use(logger())
  app.use(secureHeaders({ contentSecurityPolicy: { defaultSrc: ["'self'"], frameAncestors: ["'none'"] } }))
  // Listening on localhost doesn't stop other websites open in the same browser
  // from calling this, and every call can spend money.
  app.use('/api/*', async (c, next) => {
    const isKnownHost = allowedHosts.includes(new URL(c.req.url).hostname)
    if (!isKnownHost || c.req.header('sec-fetch-site') === 'cross-site') {
      throw new ServiceError(403, 'forbidden', "Requests from other sites or host names aren't allowed.")
    }
    await next()
  })
  app.use('/api/*', etag())

  const reportFor = (c: Context) => {
    const { owner, repo } = parse(Params, c.req.param())
    return report({ owner, name: repo }, resolvePeriod(parse(Query, c.req.query()), now()))
  }

  app.get('/healthz', (c) => c.json({ status: 'ok' }))

  app.get('/api/repos/:owner/:repo/review-load', async (c) => c.json(await reportFor(c)))

  app.get('/api/repos/:owner/:repo/review-load/narrative', async (c) => {
    if (!narrate) throw new ServiceError(503, 'llm_not_configured', 'Set ANTHROPIC_API_KEY to get narratives.')
    return c.json(await narrate(await reportFor(c)))
  })

  app.use(serveStatic({ root: './public' }))

  app.notFound((c) => problem(c, 404, 'not_found', 'There is nothing at this address.'))
  app.onError((error, c) => {
    if (error instanceof ServiceError) {
      if (error.retryAfterSeconds) c.header('Retry-After', String(error.retryAfterSeconds))
      return problem(c, error.status, error.code, error.message)
    }
    console.error(error)
    return problem(c, 500, 'internal', 'Something went wrong on our side.')
  })

  return app
}

function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const parsed = schema.safeParse(input)
  if (parsed.success) return parsed.data
  const details = parsed.error.issues.map((issue) => [issue.path.join('.'), issue.message].filter(Boolean).join(': '))
  throw new ServiceError(400, 'invalid_request', details.join('; '))
}

/** RFC 9457 problem details. */
function problem(c: Context, status: ServiceError['status'] | 500, code: string, detail: string) {
  return c.json({ title: code, status, detail }, status, { 'content-type': 'application/problem+json' })
}
