import { createHash } from 'node:crypto'
import { ServiceError } from '../errors.ts'
import type { Report } from '../report.ts'
import type { Store } from '../store.ts'
import { findProblems } from './check.ts'
import { SYSTEM_PROMPT, type NarrativeInput, type Rejection, type Writer } from './claude.ts'
import type { Draft } from './draft.ts'
import { buildFacts, type Fact } from './facts.ts'

const ATTEMPTS = 2

export type Narrative = {
  repo: string
  period: Report['period']
  previousPeriod: Report['previousPeriod']
  headline: string
  summary: string
  hypothesis: string | null
  confidence: { score: number; modelScore: number; limit: number; reason: string }
  evidence: (Fact & { reading: string })[]
  model: string
}

export function createNarrator(writer: Writer, store: Store) {
  const running = new Map<string, Promise<Narrative>>()

  async function write(report: Report, facts: Fact[], input: NarrativeInput, key: string): Promise<Narrative> {
    let rejection: Rejection | undefined
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const draft = await writer.write(input, rejection)
      const problems = findProblems(draft, facts, report.repo, report.period.days)
      if (problems.length === 0) {
        const narrative = toNarrative(report, facts, draft, writer.model)
        store.saveNarrative(key, JSON.stringify(narrative))
        return narrative
      }
      console.warn('Narrative draft rejected', { repo: report.repo, attempt, problems })
      rejection = { draft, problems }
    }
    throw new ServiceError(502, 'llm_ungrounded', "The model's text didn't match the numbers, so it isn't shown. The numbers are still available.")
  }

  return async function narrate(report: Report): Promise<Narrative> {
    if (report.current.pullRequests.merged === 0) {
      throw new ServiceError(422, 'not_enough_data', 'Nobody merged a pull request in this period, so there is nothing to explain.')
    }
    const facts = buildFacts(report)
    const input = {
      repo: report.repo,
      period: report.period,
      previousPeriod: report.previousPeriod,
      facts: facts.map(({ pointer: _, ...fact }) => fact),
    }
    // Same facts, prompt and model give the stored answer, so a repeat request costs nothing.
    const key = createHash('sha256').update(JSON.stringify([writer.model, SYSTEM_PROMPT, input])).digest('hex')
    const stored = store.narrative(key)
    if (stored) return JSON.parse(stored) as Narrative

    const already = running.get(key)
    if (already) return already
    const run = write(report, facts, input, key).finally(() => running.delete(key))
    running.set(key, run)
    return run
  }
}

export type Narrator = ReturnType<typeof createNarrator>

function toNarrative(report: Report, facts: Fact[], draft: Draft, model: string): Narrative {
  const byId = new Map(facts.map((fact) => [fact.id, fact]))
  const limit = confidenceLimit(report)
  return {
    repo: report.repo,
    period: report.period,
    previousPeriod: report.previousPeriod,
    headline: draft.headline,
    summary: draft.summary,
    hypothesis: draft.hypothesis,
    confidence: {
      score: Math.min(draft.confidence, limit),
      modelScore: draft.confidence,
      limit,
      reason: draft.confidenceReason,
    },
    evidence: draft.evidence.map(({ factId, reading }) => ({ ...byId.get(factId)!, reading })),
    model,
  }
}

/**
 * Models are often sure about thin data, so the sample size sets a ceiling.
 * It never reaches 1, because two periods can't prove a cause.
 */
export function confidenceLimit(report: Report): number {
  const smaller = Math.min(report.current.pullRequests.merged, report.previous.pullRequests.merged)
  if (smaller < 10) return 0.3
  if (smaller < 30) return 0.6
  return 0.9
}
