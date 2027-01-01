import { ServiceError } from '../errors.ts'
import { addDays, dayEnd, dayStart, type Period } from '../period.ts'
import type { Account, PullRequest, Review } from '../types.ts'
import type { Graphql } from './client.ts'

/** GitHub search returns at most this many results, however many pages you ask for. */
const SEARCH_LIMIT = 1_000

const ACTOR_FIELDS = '__typename login ... on Node { id }'

const REVIEW_FIELDS = `
  pageInfo { hasNextPage endCursor }
  nodes { submittedAt author { ${ACTOR_FIELDS} } }`

const REPO_QUERY = `query Repo($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { nameWithOwner }
}`

const MERGED_QUERY = `query Merged($search: String!, $after: String) {
  search(query: $search, type: ISSUE, first: 40, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        id number createdAt mergedAt additions deletions
        author { ${ACTOR_FIELDS} }
        readyEvents: timelineItems(last: 20, itemTypes: [READY_FOR_REVIEW_EVENT]) {
          nodes { ... on ReadyForReviewEvent { createdAt } }
        }
        reviews(first: 50) { ${REVIEW_FIELDS} }
      }
    }
  }
}`

const MORE_REVIEWS_QUERY = `query MoreReviews($id: ID!, $after: String) {
  node(id: $id) { ... on PullRequest { reviews(first: 100, after: $after) { ${REVIEW_FIELDS} } } }
}`

type PageInfo = { hasNextPage: boolean; endCursor: string | null }
type Actor = { id: string; login: string; __typename: string } | null
type ReviewPage = { pageInfo: PageInfo; nodes: { submittedAt: string | null; author: Actor }[] }
export type PullRequestNode = {
  id: string
  number: number
  createdAt: string
  mergedAt: string
  additions: number
  deletions: number
  author: Actor
  readyEvents: { nodes: { createdAt: string }[] }
  reviews: ReviewPage
}
type SearchPage = { search: { issueCount: number; pageInfo: PageInfo; nodes: PullRequestNode[] } }

export type GitHub = {
  /** The repo's current full name. Search doesn't follow renames, so it has to use this one. */
  canonicalName(owner: string, name: string): Promise<string>
  mergedPullRequests(fullName: string, period: Period): Promise<PullRequest[]>
}

export function createGitHub(graphql: Graphql): GitHub {
  async function mergedPullRequests(fullName: string, period: Period): Promise<PullRequest[]> {
    const from = new Date(dayStart(period.from)).toISOString()
    const to = new Date(dayEnd(period.to) - 1_000).toISOString()
    const search = `repo:${fullName} is:pr is:merged merged:${from}..${to}`

    const nodes: PullRequestNode[] = []
    let after: string | null = null
    do {
      const page: SearchPage['search'] = (await graphql<SearchPage>(MERGED_QUERY, { search, after })).search
      if (page.issueCount > SEARCH_LIMIT) return splitInTwo(fullName, period)
      nodes.push(...page.nodes)
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
    } while (after)

    return Promise.all(nodes.map(async (node) => toPullRequest(node, await allReviews(node))))
  }

  async function splitInTwo(fullName: string, period: Period): Promise<PullRequest[]> {
    if (period.days === 1) {
      throw new ServiceError(422, 'repo_too_busy', `${fullName} merged more than ${SEARCH_LIMIT} pull requests on ${period.from}, which is more than GitHub search returns.`)
    }
    const days = Math.floor(period.days / 2)
    const middle = addDays(period.from, days)
    const first = await mergedPullRequests(fullName, { from: period.from, to: addDays(middle, -1), days })
    const second = await mergedPullRequests(fullName, { from: middle, to: period.to, days: period.days - days })
    return [...first, ...second]
  }

  async function allReviews(node: PullRequestNode): Promise<ReviewPage['nodes']> {
    const reviews = [...node.reviews.nodes]
    let { pageInfo } = node.reviews
    while (pageInfo.hasNextPage) {
      const page = await graphql<{ node: { reviews: ReviewPage } }>(MORE_REVIEWS_QUERY, { id: node.id, after: pageInfo.endCursor })
      reviews.push(...page.node.reviews.nodes)
      pageInfo = page.node.reviews.pageInfo
    }
    return reviews
  }

  return {
    mergedPullRequests,
    async canonicalName(owner, name) {
      const data = await graphql<{ repository: { nameWithOwner: string } }>(REPO_QUERY, { owner, name })
      return data.repository.nameWithOwner
    },
  }
}

export function toPullRequest(node: PullRequestNode, reviewNodes: ReviewPage['nodes']): PullRequest {
  return {
    number: node.number,
    author: toAccount(node.author),
    openedAt: Date.parse(node.createdAt),
    readyAt: node.readyEvents.nodes.map((event) => Date.parse(event.createdAt)),
    mergedAt: Date.parse(node.mergedAt),
    linesChanged: node.additions + node.deletions,
    // submittedAt is null while a review is still being written.
    reviews: reviewNodes.flatMap((r): Review[] =>
      r.submittedAt ? [{ reviewer: toAccount(r.author), submittedAt: Date.parse(r.submittedAt) }] : [],
    ),
  }
}

/** GitHub returns no author for deleted accounts and shows them as "ghost" on the site. */
function toAccount(actor: Actor): Account {
  return actor ? { id: actor.id, login: actor.login, isBot: actor.__typename === 'Bot' } : { id: null, login: 'ghost', isBot: false }
}
