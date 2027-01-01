import { computeMetrics, type Metrics } from './metrics.ts'
import { previousPeriod, type Period } from './period.ts'
import type { Store } from './store.ts'
import { repoKey, type Repo, type Sync } from './sync.ts'
import type { Account, PullRequest } from './types.ts'

export type Report = {
  repo: string
  period: Period
  previousPeriod: Period
  current: Metrics
  previous: Metrics
}

export function createReporter(sync: Sync, store: Store) {
  return async function report(repo: Repo, period: Period): Promise<Report> {
    const before = previousPeriod(period)
    await sync(repo, { from: before.from, to: period.to, days: before.days + period.days })
    const key = repoKey(repo)
    const nowPulls = store.pullRequests(key, period)
    const beforePulls = store.pullRequests(key, before)
    useLatestLogins([...beforePulls, ...nowPulls])
    return {
      repo: key,
      period,
      previousPeriod: before,
      current: computeMetrics(nowPulls),
      previous: computeMetrics(beforePulls),
    }
  }
}

/**
 * Stored days keep the login someone had back then. Without this, a person who
 * renamed their account would look like one who left and another who joined.
 * Expects the oldest pull requests first.
 */
export function useLatestLogins(pulls: PullRequest[]): void {
  const accounts = pulls.flatMap((pull): Account[] => [pull.author, ...pull.reviews.map((r) => r.reviewer)])
  const latest = new Map(accounts.map((account) => [account.id, account.login]))
  for (const account of accounts) account.login = latest.get(account.id)!
}

export type Reporter = ReturnType<typeof createReporter>
