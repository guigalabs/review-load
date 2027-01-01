import { describe, expect, it, vi } from 'vitest'
import { findProblems } from '../src/narrative/check.ts'
import type { Writer } from '../src/narrative/claude.ts'
import type { Draft } from '../src/narrative/draft.ts'
import { buildFacts } from '../src/narrative/facts.ts'
import { createNarrator } from '../src/narrative/service.ts'
import { openStore } from '../src/store.ts'
import { reportOf, reviewedBy, times } from './builders.ts'

const report = reportOf(
  [...times(30, () => reviewedBy('ben', 20)), ...times(10, () => reviewedBy('cara2', 2))],
  [...times(20, () => reviewedBy('ben', 10)), ...times(20, () => reviewedBy('dee', 10))],
)
const facts = buildFacts(report)

const draft = (overrides: Partial<Draft> = {}): Draft => ({
  headline: 'First reviews took twice as long.',
  summary: 'The median wait rose from 10 to 20 hours, up 100%.',
  hypothesis: 'dee stopped reviewing and ben took on the work.',
  confidence: 0.7,
  confidenceReason: 'The timing fits.',
  evidence: [{ factId: 'dee.reviewed', reading: 'dee went from 20 to 0.' }],
  ...overrides,
})

describe('buildFacts', () => {
  it('points every fact at the same number in the report', () => {
    for (const fact of facts) {
      const value = fact.pointer.split('/').slice(1).reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], report)
      expect(value, fact.id).toBe(fact.pointer.startsWith('/current') ? fact.current : fact.previous)
    }
  })

  it('includes someone who stopped reviewing', () => {
    expect(facts.find((f) => f.id === 'dee.reviewed')).toMatchObject({ current: 0, previous: 20, change: '-100%' })
  })
})

describe('findProblems', () => {
  const problemsWith = (overrides: Partial<Draft>) => findProblems(draft(overrides), facts, 'acme/log4j2', 28)

  it('accepts numbers from the facts, rounded numbers, and digits in logins', () => {
    expect(problemsWith({})).toEqual([])
    expect(problemsWith({ summary: 'Over 28 days cara2 answered in 2 hours.' })).toEqual([])
  })

  it('accepts digits in the repo name, capitalised logins and its own confidence', () => {
    expect(problemsWith({ headline: 'Reviews in log4j2 slowed down.', summary: 'Cara2 reviewed 10.', confidenceReason: 'I put this at 0.7, or 70%.' })).toEqual([])
  })

  it("doesn't let a login made of digits hide a figure", () => {
    const withDigits = buildFacts(reportOf([reviewedBy('47', 1)], []))
    const check = (summary: string) => findProblems(draft({ headline: 'Slow.', summary, evidence: [{ factId: 'merged', reading: 'One.' }] }), withDigits, 'acme/app', 28)
    expect(check('The wait hit 47 hours.')).toEqual(['the number 47 is not in the facts.'])
    expect(check('@47 did it.')).toEqual([])
  })

  it('rejects a number that is not in the facts', () => {
    expect(problemsWith({ summary: 'The wait rose to 47 hours.' })).toEqual(['the number 47 is not in the facts.'])
  })

  it('rejects evidence it cannot trace', () => {
    expect(problemsWith({ evidence: [{ factId: 'morale', reading: 'Morale fell.' }] })).toEqual(['evidence cites "morale", which is not a fact id.'])
    expect(problemsWith({ evidence: [] })).toHaveLength(1)
  })
})

describe('createNarrator', () => {
  const setup = (...drafts: Draft[]) => {
    const write = vi.fn<Writer['write']>()
    for (const d of drafts) write.mockResolvedValueOnce(d)
    return { write, narrate: createNarrator({ model: 'test', write }, openStore(':memory:')) }
  }

  it('adds the numbers behind the evidence itself, and answers a repeat from storage', async () => {
    const { write, narrate } = setup(draft())
    const narrative = await narrate(report)
    expect(narrative.evidence).toMatchObject([{ id: 'dee.reviewed', current: 0, previous: 20, reading: 'dee went from 20 to 0.' }])
    await expect(narrate(report)).resolves.toEqual(narrative)
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('asks for one correction, saying what was wrong', async () => {
    const wrong = draft({ headline: 'Waits hit 99 hours.' })
    const { write, narrate } = setup(wrong, draft())
    await expect(narrate(report)).resolves.toMatchObject({ headline: draft().headline })
    expect(write.mock.calls[1]![1]).toEqual({ draft: wrong, problems: ['the number 99 is not in the facts.'] })
  })

  it('shows nothing when the correction is wrong too', async () => {
    const wrong = draft({ headline: 'Waits hit 99 hours.' })
    await expect(setup(wrong, wrong).narrate(report)).rejects.toMatchObject({ status: 502, code: 'llm_ungrounded' })
  })

  it('limits confidence when there is little data', async () => {
    const small = reportOf(times(5, () => reviewedBy('ben', 20)), times(5, () => reviewedBy('ben', 10)))
    const sure = draft({ summary: 'Waits rose.', evidence: [{ factId: 'wait_median', reading: 'It went up.' }], confidence: 0.95 })
    await expect(setup(sure).narrate(small)).resolves.toMatchObject({ confidence: { score: 0.3, modelScore: 0.95, limit: 0.3 } })
  })

  it("doesn't call the model when nothing merged", async () => {
    const { write, narrate } = setup()
    await expect(narrate(reportOf([], []))).rejects.toMatchObject({ status: 422 })
    expect(write).not.toHaveBeenCalled()
  })
})
