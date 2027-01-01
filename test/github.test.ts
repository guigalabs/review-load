import { describe, expect, it, vi } from 'vitest'
import { createGraphql, type Graphql } from '../src/github/client.ts'
import { createGitHub, type PullRequestNode } from '../src/github/pull-requests.ts'

const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init)
const clientWith = (...responses: Response[]) => {
  const fetchMock = vi.fn<typeof fetch>()
  for (const response of responses) fetchMock.mockResolvedValueOnce(response)
  return { graphql: createGraphql('secret', fetchMock, [0, 0]), fetchMock }
}

describe('createGraphql', () => {
  it('tries again after a server error', async () => {
    const { graphql, fetchMock } = clientWith(new Response('', { status: 502 }), json({ data: { ok: true } }))
    await expect(graphql('query', {})).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('says when to come back after a rate limit', async () => {
    const { graphql } = clientWith(json({ errors: [{ type: 'RATE_LIMITED', message: 'slow down' }] }, { headers: { 'retry-after': '30' } }))
    await expect(graphql('query', {})).rejects.toMatchObject({ status: 503, code: 'github_rate_limited', retryAfterSeconds: 30 })
  })

  it('tells a token without access from a rate limit', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const noAccess = clientWith(json({ message: 'Resource not accessible by personal access token' }, { status: 403 }))
    await expect(noAccess.graphql('query', {})).rejects.toMatchObject({ code: 'github_auth' })
    const limited = clientWith(json({ message: 'You have exceeded a secondary rate limit' }, { status: 403 }))
    await expect(limited.graphql('query', {})).rejects.toMatchObject({ code: 'github_rate_limited' })
    log.mockRestore()
  })

  it('turns a missing repository into a 404', async () => {
    const { graphql } = clientWith(json({ data: { repository: null }, errors: [{ type: 'NOT_FOUND', message: 'no' }] }))
    await expect(graphql('query', {})).rejects.toMatchObject({ status: 404 })
  })

  it("doesn't pass a rejected token off as the caller's mistake", async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { graphql } = clientWith(json({ message: 'Bad credentials' }, { status: 401 }))
    await expect(graphql('query', {})).rejects.toMatchObject({ status: 502, code: 'github_auth' })
    log.mockRestore()
  })
})

const review = (login: string, submittedAt: string | null) => ({ submittedAt, author: { id: login, login, __typename: 'User' } })

const node = (number: number, overrides: Partial<PullRequestNode> = {}): PullRequestNode => ({
  id: `id-${number}`,
  number,
  createdAt: '2026-12-01T00:00:00Z',
  mergedAt: '2026-12-02T00:00:00Z',
  additions: 3,
  deletions: 4,
  author: { id: 'ana', login: 'ana', __typename: 'User' },
  readyEvents: { nodes: [] },
  reviews: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
  ...overrides,
})

describe('mergedPullRequests', () => {
  const week = { from: '2026-12-01', to: '2026-12-07', days: 7 }

  it('follows every page of pull requests and reviews', async () => {
    const long = node(1, { reviews: { pageInfo: { hasNextPage: true, endCursor: 'r1' }, nodes: [review('ben', '2026-12-01T01:00:00Z')] } })
    const graphql = vi.fn(async (query: string, variables: Record<string, unknown>) => {
      if (query.includes('MoreReviews')) {
        return { node: { reviews: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [review('cara', '2026-12-01T02:00:00Z'), review('dee', null)] } } }
      }
      return variables.after
        ? { search: { issueCount: 2, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node(2, { author: null })] } }
        : { search: { issueCount: 2, pageInfo: { hasNextPage: true, endCursor: 'p1' }, nodes: [long] } }
    })
    const pulls = await createGitHub(graphql as Graphql).mergedPullRequests('acme/app', week)
    expect(pulls.map((p) => p.number)).toEqual([1, 2])
    expect(pulls[0]!.reviews.map((r) => r.reviewer.login)).toEqual(['ben', 'cara'])
    expect(pulls[0]!.linesChanged).toBe(7)
    expect(pulls[1]!.author.login).toBe('ghost')
  })

  it('splits a period that has more results than search can return', async () => {
    const searches: string[] = []
    const graphql = vi.fn(async (_: string, { search }: Record<string, unknown>) => {
      searches.push(String(search).split('merged:')[1]!)
      const issueCount = searches.length === 1 ? 1_001 : 1
      return { search: { issueCount, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [node(searches.length)] } }
    })
    const pulls = await createGitHub(graphql as Graphql).mergedPullRequests('acme/app', week)
    expect(pulls).toHaveLength(2)
    expect(searches.slice(1)).toEqual([
      '2026-12-01T00:00:00.000Z..2026-12-03T23:59:59.000Z',
      '2026-12-04T00:00:00.000Z..2026-12-07T23:59:59.000Z',
    ])
  })
})
