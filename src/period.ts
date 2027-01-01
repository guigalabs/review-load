import { ServiceError } from './errors.ts'

const DAY_MS = 86_400_000
export const MAX_PERIOD_DAYS = 90
const DEFAULT_PERIOD_DAYS = 28

/** Whole UTC days, both ends included, as YYYY-MM-DD. */
export type Period = { from: string; to: string; days: number }

export const dayStart = (day: string) => Date.parse(`${day}T00:00:00Z`)
export const dayEnd = (day: string) => dayStart(day) + DAY_MS
export const addDays = (day: string, count: number) => toDay(dayStart(day) + count * DAY_MS)

function toDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

function makePeriod(from: string, to: string): Period {
  return { from, to, days: (dayStart(to) - dayStart(from)) / DAY_MS + 1 }
}

/**
 * Only finished days are allowed. Half of today against a whole earlier day
 * would look like a slowdown, and finished days can be stored for good.
 */
export function resolvePeriod(input: { from?: string; to?: string }, now: number): Period {
  const yesterday = addDays(toDay(now), -1)
  const to = input.to ?? yesterday
  const from = input.from ?? addDays(to, 1 - DEFAULT_PERIOD_DAYS)
  if (to > yesterday) {
    throw new ServiceError(400, 'invalid_period', `"to" must be ${yesterday} or earlier, because only finished UTC days are counted.`)
  }
  if (from > to) throw new ServiceError(400, 'invalid_period', '"from" must not be after "to".')
  const period = makePeriod(from, to)
  if (period.days > MAX_PERIOD_DAYS) {
    throw new ServiceError(400, 'invalid_period', `A period can be ${MAX_PERIOD_DAYS} days at most.`)
  }
  return period
}

/** The period of the same length that ends the day before this one starts. */
export function previousPeriod(period: Period): Period {
  return makePeriod(addDays(period.from, -period.days), addDays(period.from, -1))
}

export function daysIn(period: Period): string[] {
  return Array.from({ length: period.days }, (_, i) => addDays(period.from, i))
}

/** Joins days that touch into periods of at most `maxDays`. Expects sorted days. */
export function groupDays(days: string[], maxDays: number): Period[] {
  const groups: Period[] = []
  for (const day of days) {
    const last = groups.at(-1)
    if (last && last.days < maxDays && addDays(last.to, 1) === day) groups[groups.length - 1] = makePeriod(last.from, day)
    else groups.push(makePeriod(day, day))
  }
  return groups
}
