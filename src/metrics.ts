import type { Account, PullRequest, Review } from './types.ts'

const HOUR_MS = 3_600_000
const SLOWEST_SHOWN = 5

export type PeriodMetrics = {
  pullRequests: {
    /** Merged pull requests written by people. Every other number is about these. */
    merged: number
    mergedByBots: number
    authors: number
    medianLinesChanged: number | null
    withoutReview: number
    withoutReviewPercent: number | null
  }
  reviewLoad: {
    reviewers: number
    /** How many people it would take to do this much if they all did the same amount. */
    effectiveReviewers: number | null
    topReviewer: string | null
    topReviewerPercent: number | null
  }
  firstReviewWait: {
    medianHours: number | null
    p90Hours: number | null
  }
}

export type ReviewerMetrics = {
  login: string
  /** Pull requests they reviewed. Five reviews on one pull request count once. */
  reviewed: number
  /** Their part of all the reviewing done, where one person on one pull request is one unit. */
  percent: number
  /** Pull requests where they were first to answer, and how long those had waited. */
  answeredFirst: number
  medianWaitHours: number | null
}

export type SlowPullRequest = { number: number; author: string; firstReviewer: string; waitHours: number }

export type Metrics = PeriodMetrics & { reviewers: ReviewerMetrics[]; slowestFirstReviews: SlowPullRequest[] }

export function computeMetrics(all: PullRequest[]): Metrics {
  const pulls = all.filter((pull) => !pull.author.isBot).map((pull) => ({ pull, reviews: countedReviews(pull) }))
  const reviewed = pulls.flatMap(({ pull, reviews }) => {
    const first = reviews[0]
    return first ? [{ pull, first, waitHours: hoursWaited(pull, first) }] : []
  })
  const reviewers = perReviewer(pulls, reviewed)
  const waits = reviewed.map((r) => r.waitHours)
  const withoutReview = pulls.length - reviewed.length
  const top = reviewers[0]

  return {
    pullRequests: {
      merged: pulls.length,
      mergedByBots: all.length - pulls.length,
      authors: new Set(pulls.map(({ pull }) => pull.author.login)).size,
      medianLinesChanged: roundOrNull(quantile(pulls.map(({ pull }) => pull.linesChanged), 0.5)),
      withoutReview,
      withoutReviewPercent: pulls.length > 0 ? round((100 * withoutReview) / pulls.length) : null,
    },
    reviewLoad: {
      reviewers: reviewers.length,
      effectiveReviewers: effectiveCount(reviewers.map((r) => r.reviewed)),
      topReviewer: top?.login ?? null,
      topReviewerPercent: top?.percent ?? null,
    },
    firstReviewWait: {
      medianHours: roundOrNull(quantile(waits, 0.5)),
      p90Hours: roundOrNull(quantile(waits, 0.9)),
    },
    reviewers,
    slowestFirstReviews: reviewed
      .toSorted((a, b) => b.waitHours - a.waitHours)
      .slice(0, SLOWEST_SHOWN)
      .map(({ pull, first, waitHours }) => ({
        number: pull.number,
        author: pull.author.login,
        firstReviewer: first.reviewer.login,
        waitHours: round(waitHours),
      })),
  }
}

/** Reviews by another person, up to the merge, oldest first. Later ones didn't help it land. */
function countedReviews(pull: PullRequest): Review[] {
  return pull.reviews
    .filter((r) => !r.reviewer.isBot && !isSamePerson(r.reviewer, pull.author) && r.submittedAt <= pull.mergedAt)
    .toSorted((a, b) => a.submittedAt - b.submittedAt)
}

/** Deleted accounts can't be told apart, so they never match. */
function isSamePerson(a: Account, b: Account): boolean {
  return a.id !== null && a.id === b.id
}

/** Time spent as a draft doesn't count, unless the first review came while it still was one. */
function hoursWaited(pull: PullRequest, first: Review): number {
  const readyBeforeReview = pull.readyAt.filter((at) => at <= first.submittedAt)
  return (first.submittedAt - Math.max(pull.openedAt, ...readyBeforeReview)) / HOUR_MS
}

function perReviewer(pulls: { reviews: Review[] }[], firsts: { first: Review; waitHours: number }[]): ReviewerMetrics[] {
  const reviewed = new Map<string, number>()
  for (const { reviews } of pulls) {
    for (const login of new Set(reviews.map((r) => r.reviewer.login))) reviewed.set(login, (reviewed.get(login) ?? 0) + 1)
  }
  const waits = Map.groupBy(firsts, (f) => f.first.reviewer.login)
  const total = sum([...reviewed.values()])

  return [...reviewed]
    .map(([login, count]) => {
      const answered = waits.get(login) ?? []
      return {
        login,
        reviewed: count,
        percent: round((100 * count) / total),
        answeredFirst: answered.length,
        medianWaitHours: roundOrNull(quantile(answered.map((a) => a.waitHours), 0.5)),
      }
    })
    .toSorted((a, b) => b.reviewed - a.reviewed || a.login.localeCompare(b.login))
}

/** Inverse Simpson index: 1 when one person does everything, n when n people share it evenly. */
function effectiveCount(counts: number[]): number | null {
  const total = sum(counts)
  return total > 0 ? round(1 / sum(counts.map((count) => (count / total) ** 2))) : null
}

export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  const position = (sorted.length - 1) * q
  const below = sorted[Math.floor(position)]!
  const above = sorted[Math.ceil(position)]!
  return below + (above - below) * (position - Math.floor(position))
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
export const round = (value: number) => Math.round(value * 10) / 10
const roundOrNull = (value: number | null) => (value === null ? null : round(value))
