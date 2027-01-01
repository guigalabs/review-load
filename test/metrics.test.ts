import { describe, expect, it } from 'vitest'
import { computeMetrics, quantile } from '../src/metrics.ts'
import { useLatestLogins } from '../src/report.ts'
import { HOUR, at, bot, person, pullRequest, reviewedBy, times } from './builders.ts'

const opened = at('2026-12-01T00:00:00Z')

describe('computeMetrics', () => {
  it('has no averages to give when nothing merged', () => {
    const metrics = computeMetrics([])
    expect(metrics.pullRequests).toMatchObject({ merged: 0, medianLinesChanged: null, withoutReviewPercent: null })
    expect(metrics.reviewLoad).toEqual({ reviewers: 0, effectiveReviewers: null, topReviewer: null, topReviewerPercent: null })
    expect(metrics.firstReviewWait).toEqual({ medianHours: null, p90Hours: null })
  })

  it('leaves bots out, both as authors and as reviewers', () => {
    const metrics = computeMetrics([
      pullRequest({ author: bot('renovate') }),
      pullRequest({ reviews: [{ reviewer: bot('copilot'), submittedAt: opened + HOUR }] }),
    ])
    expect(metrics.pullRequests).toMatchObject({ merged: 1, mergedByBots: 1, withoutReview: 1, withoutReviewPercent: 100 })
    expect(metrics.reviewers).toEqual([])
  })

  it("doesn't count reviewing your own work, or a review after the merge", () => {
    const pull = pullRequest({
      mergedAt: opened + 5 * HOUR,
      reviews: [
        { reviewer: person('ana'), submittedAt: opened + HOUR },
        { reviewer: person('ben'), submittedAt: opened + 6 * HOUR },
      ],
    })
    expect(computeMetrics([pull]).pullRequests.withoutReview).toBe(1)
  })

  it("doesn't mistake two deleted accounts for one person", () => {
    const ghost = { id: null, login: 'ghost', isBot: false }
    const pull = pullRequest({ author: ghost, reviews: [{ reviewer: ghost, submittedAt: opened + HOUR }] })
    expect(computeMetrics([pull]).pullRequests.withoutReview).toBe(0)
  })

  it('counts a person once per pull request', () => {
    const review = (login: string, hours: number) => ({ reviewer: person(login), submittedAt: opened + hours * HOUR })
    const metrics = computeMetrics([
      pullRequest({ reviews: [review('ben', 3), review('ben', 2), review('cara', 4)] }),
      reviewedBy('ben', 6),
    ])
    expect(metrics.reviewers).toEqual([
      { login: 'ben', reviewed: 2, percent: 66.7, answeredFirst: 2, medianWaitHours: 4 },
      { login: 'cara', reviewed: 1, percent: 33.3, answeredFirst: 0, medianWaitHours: null },
    ])
  })

  it('measures how evenly the work is shared', () => {
    const shared = [...times(5, () => reviewedBy('ben', 1)), ...times(5, () => reviewedBy('cara', 1))]
    const lopsided = [...times(9, () => reviewedBy('ben', 1)), reviewedBy('cara', 1)]
    expect(computeMetrics(shared).reviewLoad.effectiveReviewers).toBe(2)
    expect(computeMetrics(lopsided).reviewLoad).toMatchObject({ effectiveReviewers: 1.2, topReviewer: 'ben', topReviewerPercent: 90 })
  })

  it('starts the wait when a draft was last made ready before the first review', () => {
    const pull = reviewedBy('ben', 30, { readyAt: [opened + 10 * HOUR, opened + 20 * HOUR, opened + 40 * HOUR] })
    expect(computeMetrics([pull]).firstReviewWait.medianHours).toBe(10)
  })

  it('lists the longest waits first', () => {
    const waits = [1, 50, 3, 20, 9, 7].map((hours) => reviewedBy('ben', hours))
    expect(computeMetrics(waits).slowestFirstReviews.map((p) => p.waitHours)).toEqual([50, 20, 9, 7, 3])
  })
})

it('follows someone who renamed their account', () => {
  const before = reviewedBy('dee', 1)
  const after = reviewedBy('dee-k', 1)
  after.reviews[0]!.reviewer.id = 'dee'
  useLatestLogins([before, after])
  expect(computeMetrics([before, after]).reviewers).toMatchObject([{ login: 'dee-k', reviewed: 2 }])
})

describe('quantile', () => {
  it('interpolates between neighbours', () => {
    expect(quantile([4, 1, 3, 2], 0.5)).toBe(2.5)
    expect(quantile([10, 20], 0.9)).toBeCloseTo(19)
  })
})
