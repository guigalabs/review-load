import type { Draft } from './draft.ts'
import type { Fact } from './facts.ts'

const NUMBER = /\d[\d,]*(?:\.\d+)?/g

/**
 * Lists what's wrong with a draft, or nothing if it can be shown. Every cited
 * fact must exist and every number in the text must come from the facts.
 */
export function findProblems(draft: Draft, facts: Fact[], repo: string, periodDays: number): string[] {
  const problems: string[] = []
  const ids = new Set(facts.map((fact) => fact.id))

  if (draft.confidence < 0 || draft.confidence > 1) problems.push('confidence must be between 0 and 1.')
  if (draft.evidence.length === 0) problems.push('evidence must cite at least one fact.')
  for (const { factId } of draft.evidence) {
    if (!ids.has(factId)) problems.push(`evidence cites "${factId}", which is not a fact id.`)
  }

  const known = [periodDays, draft.confidence, 100 * draft.confidence, ...facts.flatMap(numbersIn)]
  const texts = [draft.headline, draft.summary, draft.hypothesis ?? '', draft.confidenceReason, ...draft.evidence.map((e) => e.reading)]
  const logins = facts.filter((fact) => fact.id.endsWith('.reviewed')).map((fact) => fact.id.slice(0, -'.reviewed'.length))
  const names = [repo, ...repo.split('/'), ...logins]
  for (const text of texts) {
    for (const written of withoutNames(text, names).match(NUMBER) ?? []) {
      if (!known.some((value) => isRoundingOf(written, value))) problems.push(`the number ${written} is not in the facts.`)
    }
  }
  return [...new Set(problems)]
}

function numbersIn(fact: Fact): number[] {
  const written = `${fact.change ?? ''} ${fact.id.includes('.') ? '' : fact.label}`.match(NUMBER) ?? []
  return [fact.current, fact.previous, ...written.map(Number)].filter((value) => value !== null)
}

/** "35" stands for 35.4, and "35.4" only for itself. */
function isRoundingOf(written: string, value: number): boolean {
  const plain = written.replaceAll(',', '')
  const decimals = plain.split('.')[1]?.length ?? 0
  return Math.abs(Number(plain) - value) <= 0.5 * 10 ** -decimals + 1e-9
}

/**
 * Names can have digits in them. Only whole names are taken out, and a name
 * that is just digits only when it's written as @47, since it could be a figure.
 */
function withoutNames(text: string, names: string[]): string {
  return names
    .toSorted((a, b) => b.length - a.length)
    .reduce((rest, name) => {
      const prefix = /^\d+$/.test(name) ? '@' : '@?'
      return rest.replace(new RegExp(`(?<![\\w-])${prefix}${name.replaceAll('.', '\\.')}(?![\\w-])`, 'gi'), '')
    }, text)
}
