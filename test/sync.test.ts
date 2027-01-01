import { expect, it, vi } from 'vitest'
import type { GitHub } from '../src/github/pull-requests.ts'
import type { Period } from '../src/period.ts'
import { openStore } from '../src/store.ts'
import { createSync } from '../src/sync.ts'
import { at, pullRequest } from './builders.ts'

const repo = { owner: 'Acme', name: 'App' }
const week = { from: '2026-12-01', to: '2026-12-07', days: 7 }

function setup(now: string) {
  const mergedPullRequests = vi.fn(async (_: string, period: Period) => [pullRequest({ mergedAt: at(`${period.from}T12:00:00Z`) })])
  const github: GitHub = { canonicalName: async () => 'acme/app', mergedPullRequests }
  const store = openStore(':memory:')
  return { store, mergedPullRequests, sync: createSync(github, store, () => at(now)) }
}

it('fetches only the days it is missing', async () => {
  const { sync, store, mergedPullRequests } = setup('2026-12-20T00:00:00Z')
  await sync(repo, week)
  await sync(repo, { from: '2026-12-05', to: '2026-12-09', days: 5 })
  expect(mergedPullRequests.mock.calls.map(([, period]) => [period.from, period.to])).toEqual([['2026-12-01', '2026-12-07'], ['2026-12-08', '2026-12-09']])
  expect(store.pullRequests('acme/app', { from: '2026-12-01', to: '2026-12-09', days: 9 })).toHaveLength(2)
})

it('shares one fetch between requests that come in together', async () => {
  const { sync, mergedPullRequests } = setup('2026-12-20T00:00:00Z')
  await Promise.all([sync(repo, week), sync(repo, week)])
  expect(mergedPullRequests).toHaveBeenCalledTimes(1)
})

it('fetches a day again when it had only just ended', async () => {
  const { sync, mergedPullRequests } = setup('2026-12-08T00:10:00Z')
  await sync(repo, week)
  await sync(repo, week)
  expect(mergedPullRequests.mock.calls[1]![1]).toEqual({ from: '2026-12-07', to: '2026-12-07', days: 1 })
})

it('stops the other fetches before it reports a failure', async () => {
  const { sync, mergedPullRequests } = setup('2026-12-20T00:00:00Z')
  mergedPullRequests.mockRejectedValueOnce(new Error('down'))
  await expect(sync(repo, { from: '2026-09-01', to: '2026-11-30', days: 91 })).rejects.toThrow('down')
  const calls = mergedPullRequests.mock.calls.length
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(mergedPullRequests).toHaveBeenCalledTimes(calls)
  expect(calls).toBeLessThan(13)
})

it('recovers after a failed fetch', async () => {
  const { sync, mergedPullRequests } = setup('2026-12-20T00:00:00Z')
  mergedPullRequests.mockRejectedValueOnce(new Error('down'))
  await expect(sync(repo, week)).rejects.toThrow('down')
  await expect(sync(repo, week)).resolves.toBeUndefined()
})
