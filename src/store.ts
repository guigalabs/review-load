import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dayEnd, daysIn, dayStart, type Period } from './period.ts'
import type { PullRequest } from './types.ts'

/**
 * A pull request is kept as one JSON document: it's always written and read
 * whole, and the metrics are computed in code where they're easy to test.
 */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS pull_requests (
    repo TEXT NOT NULL,
    number INTEGER NOT NULL,
    merged_at INTEGER NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (repo, number)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS pull_requests_by_merge ON pull_requests (repo, merged_at);
  CREATE TABLE IF NOT EXISTS synced_days (
    repo TEXT NOT NULL,
    day TEXT NOT NULL,
    synced_at INTEGER NOT NULL,
    PRIMARY KEY (repo, day)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS narratives (
    key TEXT PRIMARY KEY,
    body TEXT NOT NULL
  ) STRICT;
`

export type Store = ReturnType<typeof openStore>

export function openStore(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(SCHEMA)

  const deleteMerged = db.prepare('DELETE FROM pull_requests WHERE repo = ? AND merged_at >= ? AND merged_at < ?')
  const insertPull = db.prepare('INSERT OR REPLACE INTO pull_requests (repo, number, merged_at, body) VALUES (?, ?, ?, ?)')
  const selectPulls = db.prepare(
    'SELECT body FROM pull_requests WHERE repo = ? AND merged_at >= ? AND merged_at < ? ORDER BY merged_at',
  )
  const insertDay = db.prepare('INSERT OR REPLACE INTO synced_days (repo, day, synced_at) VALUES (?, ?, ?)')
  const selectDays = db.prepare(
    'SELECT day, synced_at FROM synced_days WHERE repo = ? AND day BETWEEN ? AND ?',
  )
  const selectNarrative = db.prepare('SELECT body FROM narratives WHERE key = ?')
  const insertNarrative = db.prepare('INSERT OR REPLACE INTO narratives (key, body) VALUES (?, ?)')

  return {
    /** Replaces everything held for these days in one transaction, so a day is either all there or missing. */
    saveDays(repo: string, period: Period, pulls: PullRequest[], now: number): void {
      db.exec('BEGIN')
      try {
        deleteMerged.run(repo, dayStart(period.from), dayEnd(period.to))
        for (const pull of pulls) insertPull.run(repo, pull.number, pull.mergedAt, JSON.stringify(pull))
        for (const day of daysIn(period)) insertDay.run(repo, day, now)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    syncedDays(repo: string, period: Period): Map<string, number> {
      return new Map(selectDays.all(repo, period.from, period.to).map((row) => [String(row.day), Number(row.synced_at)]))
    },
    pullRequests(repo: string, period: Period): PullRequest[] {
      return selectPulls.all(repo, dayStart(period.from), dayEnd(period.to)).map((row) => JSON.parse(String(row.body)) as PullRequest)
    },
    narrative(key: string): string | undefined {
      return selectNarrative.get(key)?.body?.toString()
    },
    saveNarrative(key: string, body: string): void {
      insertNarrative.run(key, body)
    },
    close: () => db.close(),
  }
}
