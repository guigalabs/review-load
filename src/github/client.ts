import { setTimeout as sleep } from 'node:timers/promises'
import { ServiceError } from '../errors.ts'

const ENDPOINT = 'https://api.github.com/graphql'
const TIMEOUT_MS = 30_000
const RETRY_DELAYS_MS = [500, 2_000]

type GraphqlError = { type?: string; message: string }
type GraphqlBody<T> = { data?: T; errors?: GraphqlError[]; message?: string }

export type Graphql = <T>(query: string, variables: Record<string, unknown>) => Promise<T>

export function createGraphql(token: string, fetchImpl: typeof fetch = fetch, delays = RETRY_DELAYS_MS): Graphql {
  const send = (body: string) =>
    fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'review-load' },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })

  /** GitHub answers heavy queries with an occasional 5xx, and the same query usually works a moment later. */
  async function sendWithRetry(body: string): Promise<Response> {
    for (const delay of delays) {
      const response = await send(body).catch(() => undefined)
      if (response && response.status < 500) return response
      await response?.body?.cancel()
      await sleep(delay)
    }
    return send(body).catch(() => {
      throw new ServiceError(502, 'github_unavailable', "GitHub didn't answer.")
    })
  }

  return async <T>(query: string, variables: Record<string, unknown>) => {
    const response = await sendWithRetry(JSON.stringify({ query, variables }))
    const body = (await response.json().catch(() => ({}))) as GraphqlBody<T>
    const errors = body.errors ?? []
    if (isRateLimited(response, body)) {
      throw new ServiceError(503, 'github_rate_limited', 'GitHub is rate limiting this service. Try again later.', retryAfter(response.headers))
    }
    if (response.status === 401 || response.status === 403) {
      console.error('GitHub refused the token', response.status, body.message)
      throw new ServiceError(502, 'github_auth', "GitHub rejected this service's token.")
    }
    if (errors.some((e) => e.type === 'NOT_FOUND')) {
      throw new ServiceError(404, 'repo_not_found', "GitHub has no such repository, or this service's token can't see it.")
    }
    if (!response.ok || errors.length > 0 || !body.data) {
      console.error('GitHub query failed', response.status, errors.map((e) => e.message))
      throw new ServiceError(502, 'github_error', "GitHub couldn't answer the query.")
    }
    return body.data
  }
}

/** The hourly limit comes back as a 200 with an error, and the short-term one as a 403 or 429. */
function isRateLimited(response: Response, body: GraphqlBody<unknown>): boolean {
  if (response.status === 429 || body.errors?.some((e) => e.type === 'RATE_LIMITED' || e.type === 'RATE_LIMIT')) return true
  const failed = !response.ok || (body.errors ?? []).length > 0
  const outOfQuota = response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')
  return failed && (outOfQuota || /rate limit/i.test(body.message ?? ''))
}

function retryAfter(headers: Headers): number {
  const seconds = Number(headers.get('retry-after'))
  if (seconds > 0) return seconds
  const resetAt = Number(headers.get('x-ratelimit-reset'))
  if (headers.get('x-ratelimit-remaining') === '0' && resetAt > 0) return Math.max(1, Math.ceil(resetAt - Date.now() / 1000))
  return 60
}
