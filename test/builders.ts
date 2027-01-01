import { computeMetrics } from '../src/metrics.ts'
import { previousPeriod, type Period } from '../src/period.ts'
import type { Report } from '../src/report.ts'
import type { PullRequest } from '../src/types.ts'

export const HOUR = 3_600_000
export const person = (login: string) => ({ id: login, login, isBot: false })
export const bot = (login: string) => ({ id: login, login, isBot: true })
export const at = (time: string) => Date.parse(time)

let nextNumber = 1

export function pullRequest(overrides: Partial<PullRequest> = {}): PullRequest {
  const openedAt = overrides.openedAt ?? at('2026-12-01T00:00:00Z')
  return {
    number: nextNumber++,
    author: person('ana'),
    openedAt,
    readyAt: [],
    mergedAt: openedAt + 100 * HOUR,
    linesChanged: 10,
    reviews: [],
    ...overrides,
  }
}

/** A pull request by ana that `reviewer` answered after `waitHours`. */
export function reviewedBy(reviewer: string, waitHours: number, overrides: Partial<PullRequest> = {}): PullRequest {
  const pull = pullRequest(overrides)
  return { ...pull, reviews: [{ reviewer: person(reviewer), submittedAt: pull.openedAt + waitHours * HOUR }] }
}

const PERIOD: Period = { from: '2026-12-01', to: '2026-12-28', days: 28 }

export function reportOf(current: PullRequest[], previous: PullRequest[]): Report {
  return { repo: 'acme/app', period: PERIOD, previousPeriod: previousPeriod(PERIOD), current: computeMetrics(current), previous: computeMetrics(previous) }
}

export const times = <T>(count: number, make: () => T): T[] => Array.from({ length: count }, make)
