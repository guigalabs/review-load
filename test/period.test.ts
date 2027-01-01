import { describe, expect, it } from 'vitest'
import { groupDays, previousPeriod, resolvePeriod } from '../src/period.ts'

const now = Date.parse('2026-12-31T15:00:00Z')

describe('resolvePeriod', () => {
  it('defaults to the last four whole weeks', () => {
    expect(resolvePeriod({}, now)).toEqual({ from: '2026-12-03', to: '2026-12-30', days: 28 })
  })

  it.each([
    ['today, which is not over', { to: '2026-12-31' }],
    ['a start after the end', { from: '2026-12-10', to: '2026-12-09' }],
    ['more than 90 days', { from: '2026-09-01', to: '2026-11-30' }],
  ])('rejects %s', (_, input) => {
    expect(() => resolvePeriod(input, now)).toThrow(expect.objectContaining({ status: 400, code: 'invalid_period' }))
  })
})

it('compares with the same number of days just before', () => {
  expect(previousPeriod({ from: '2026-03-01', to: '2026-03-07', days: 7 })).toEqual({ from: '2026-02-22', to: '2026-02-28', days: 7 })
})

it('groups days that touch, up to a limit', () => {
  const groups = groupDays(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-09'], 2)
  expect(groups.map((g) => [g.from, g.to])).toEqual([['2026-12-01', '2026-12-02'], ['2026-12-03', '2026-12-03'], ['2026-12-09', '2026-12-09']])
})
