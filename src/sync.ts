import type { GitHub } from './github/pull-requests.ts'
import { dayEnd, daysIn, groupDays, type Period } from './period.ts'
import type { Store } from './store.ts'

const DAYS_PER_FETCH = 7
const PARALLEL_FETCHES = 4
/** GitHub's search index runs a little behind, so a day fetched right after it ended is fetched again. */
const SETTLE_MS = 60 * 60 * 1_000

export type Repo = { owner: string; name: string }

/** GitHub names ignore case, so the stored key does too. */
export const repoKey = (repo: Repo) => `${repo.owner}/${repo.name}`.toLowerCase()

export function createSync(github: GitHub, store: Store, now: () => number = Date.now) {
  const running = new Map<string, Promise<void>>()

  async function fetchMissing(repo: Repo, period: Period): Promise<void> {
    const key = repoKey(repo)
    const synced = store.syncedDays(key, period)
    const missing = daysIn(period).filter((day) => (synced.get(day) ?? 0) < dayEnd(day) + SETTLE_MS)
    if (missing.length === 0) return

    const fullName = await github.canonicalName(repo.owner, repo.name)
    const queue = groupDays(missing, DAYS_PER_FETCH)
    const worker = async () => {
      for (let group = queue.shift(); group; group = queue.shift()) {
        const pulls = await github.mergedPullRequests(fullName, group)
        // Saved group by group, so a failure later on doesn't throw this work away.
        store.saveDays(key, group, pulls, now())
      }
    }
    const workers = Array.from({ length: PARALLEL_FETCHES }, () =>
      worker().catch((error) => {
        queue.length = 0
        throw error
      }),
    )
    // Waits for all of them, so a retry can't overlap with fetches still on their way.
    const failed = (await Promise.allSettled(workers)).find((result) => result.status === 'rejected')
    if (failed) throw failed.reason
  }

  /** Fetches the days we don't have. Requests for the same repo queue up, so they never fetch a day twice. */
  return function sync(repo: Repo, period: Period): Promise<void> {
    const key = repoKey(repo)
    const before = running.get(key) ?? Promise.resolve()
    const run = before.catch(() => {}).then(() => fetchMissing(repo, period))
    running.set(key, run)
    const forget = () => {
      if (running.get(key) === run) running.delete(key)
    }
    run.then(forget, forget)
    return run
  }
}

export type Sync = ReturnType<typeof createSync>
