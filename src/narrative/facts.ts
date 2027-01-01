import { round, type Metrics, type ReviewerMetrics } from '../metrics.ts'
import type { Report } from '../report.ts'

type Unit = 'count' | 'percent' | 'hours' | 'lines'

/** One number the model may use. `pointer` is a JSON Pointer to it in the review-load response. */
export type Fact = {
  id: string
  label: string
  unit: Unit
  current: number | null
  previous: number | null
  change: string | null
  pointer: string
}

const BUSIEST_SHOWN = 5
const BIGGEST_DROPS_SHOWN = 3

export function buildFacts({ current, previous }: Report): Fact[] {
  const overall = (id: string, label: string, unit: Unit, path: string, read: (m: Metrics) => number | null) =>
    fact(id, label, unit, `/current/${path}`, read(current), read(previous))

  return [
    overall('merged', 'pull requests merged', 'count', 'pullRequests/merged', (m) => m.pullRequests.merged),
    overall('authors', 'people who wrote them', 'count', 'pullRequests/authors', (m) => m.pullRequests.authors),
    overall('size', 'median lines changed per pull request', 'lines', 'pullRequests/medianLinesChanged', (m) => m.pullRequests.medianLinesChanged),
    overall('unreviewed', 'merged with no review from another person', 'percent', 'pullRequests/withoutReviewPercent', (m) => m.pullRequests.withoutReviewPercent),
    overall('reviewers', 'people who reviewed', 'count', 'reviewLoad/reviewers', (m) => m.reviewLoad.reviewers),
    overall('effective_reviewers', 'effective reviewers (how many people it would take if all did the same amount)', 'count', 'reviewLoad/effectiveReviewers', (m) => m.reviewLoad.effectiveReviewers),
    overall('top_share', "the busiest reviewer's part of all reviewing", 'percent', 'reviewLoad/topReviewerPercent', (m) => m.reviewLoad.topReviewerPercent),
    overall('wait_median', 'median wait for a first review', 'hours', 'firstReviewWait/medianHours', (m) => m.firstReviewWait.medianHours),
    overall('wait_p90', 'wait for a first review that 90% of pull requests stayed under', 'hours', 'firstReviewWait/p90Hours', (m) => m.firstReviewWait.p90Hours),
    ...reviewerFacts(current.reviewers, previous.reviewers),
  ]
}

/** The busiest people now, plus whoever stepped back the most, since a missing reviewer is a likely cause. */
function reviewerFacts(current: ReviewerMetrics[], previous: ReviewerMetrics[]): Fact[] {
  const now = new Map(current.map((r, index) => [r.login, { ...r, index }]))
  const before = new Map(previous.map((r, index) => [r.login, { ...r, index }]))
  const busiest = current.slice(0, BUSIEST_SHOWN).map((r) => r.login)
  const drops = previous
    .map((r) => ({ login: r.login, drop: r.reviewed - (now.get(r.login)?.reviewed ?? 0) }))
    .filter((r) => r.drop > 0 && !busiest.includes(r.login))
    .toSorted((a, b) => b.drop - a.drop)
    .slice(0, BIGGEST_DROPS_SHOWN)
    .map((r) => r.login)

  return [...busiest, ...drops].flatMap((login) => {
    const is = now.get(login)
    const was = before.get(login)
    // Someone who did nothing this time is only listed under the previous period.
    const at = is ? `/current/reviewers/${is.index}` : `/previous/reviewers/${was!.index}`
    return [
      fact(`${login}.reviewed`, `pull requests ${login} reviewed`, 'count', `${at}/reviewed`, is?.reviewed ?? 0, was?.reviewed ?? 0),
      fact(`${login}.wait`, `median wait where ${login} answered first`, 'hours', `${at}/medianWaitHours`, is?.medianWaitHours ?? null, was?.medianWaitHours ?? null),
    ]
  })
}

function fact(id: string, label: string, unit: Unit, pointer: string, current: number | null, previous: number | null): Fact {
  return { id, label, unit, current, previous, change: describeChange(unit, current, previous), pointer }
}

/** Worked out here so the model never has to do arithmetic. */
function describeChange(unit: Unit, current: number | null, previous: number | null): string | null {
  if (current === null || previous === null) return null
  const signed = (value: number) => `${value > 0 ? '+' : ''}${value}`
  if (unit === 'percent') return `${signed(round(current - previous))} points`
  if (previous === 0) return null
  return `${signed(Math.round((100 * (current - previous)) / previous))}%`
}
