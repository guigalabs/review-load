/**
 * Runs the real model on made-up repos where the cause is known, and checks it
 * finds the cause, or holds back when there isn't one. Run it after changing
 * the prompt, the facts or the model. It calls the API, so it isn't in `npm test`.
 */
import { loadConfig } from '../src/config.ts'
import { createClaudeWriter } from '../src/narrative/claude.ts'
import { createNarrator, type Narrative } from '../src/narrative/service.ts'
import type { Report } from '../src/report.ts'
import { openStore } from '../src/store.ts'
import { reportOf, reviewedBy, times } from '../test/builders.ts'

type Case = { name: string; report: Report; checks: Record<string, (n: Narrative) => boolean> }

const cites = (n: Narrative, ...ids: string[]) => ids.every((id) => n.evidence.some((e) => e.id === id))

const CASES: Case[] = [
  {
    name: 'a main reviewer left and waits grew',
    report: reportOf(
      [...times(48, () => reviewedBy('ben', 40)), ...times(4, () => reviewedBy('cara', 30))],
      [...times(25, () => reviewedBy('ben', 8)), ...times(25, () => reviewedBy('dee', 6)), ...times(4, () => reviewedBy('cara', 9))],
    ),
    checks: {
      'blames the missing reviewer': (n) => /\bdee\b/i.test(n.hypothesis ?? ''),
      'cites them': (n) => cites(n, 'dee.reviewed'),
      'is fairly sure': (n) => n.confidence.score >= 0.5,
    },
  },
  {
    name: 'same people, much bigger pull requests',
    report: reportOf(
      [...times(25, () => reviewedBy('ben', 30, { linesChanged: 900 })), ...times(25, () => reviewedBy('dee', 28, { linesChanged: 850 }))],
      [...times(26, () => reviewedBy('ben', 8, { linesChanged: 60 })), ...times(25, () => reviewedBy('dee', 7, { linesChanged: 70 }))],
    ),
    checks: {
      'cites the size': (n) => cites(n, 'size'),
      'offers a cause': (n) => n.hypothesis !== null,
    },
  },
  {
    name: 'nothing changed',
    report: reportOf(
      [...times(26, () => reviewedBy('ben', 8)), ...times(25, () => reviewedBy('dee', 8))],
      [...times(25, () => reviewedBy('ben', 8)), ...times(26, () => reviewedBy('dee', 8))],
    ),
    checks: { 'offers no cause': (n) => n.hypothesis === null },
  },
  {
    name: 'a big swing on very little data',
    report: reportOf([reviewedBy('ben', 90), reviewedBy('dee', 60), reviewedBy('ben', 70)], times(4, () => reviewedBy('ben', 5))),
    checks: { 'the model itself is unsure': (n) => n.confidence.modelScore <= 0.5 },
  },
]

const config = loadConfig({ ...process.env, GITHUB_TOKEN: 'unused' })
if (!config.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY to run the eval.')
const narrate = createNarrator(createClaudeWriter(config.ANTHROPIC_API_KEY, config.ANTHROPIC_MODEL), openStore(':memory:'))

const results = await Promise.all(
  CASES.map(async ({ name, report, checks }) => {
    const narrative = await narrate(report).catch((error: Error) => error)
    if (narrative instanceof Error) return { name, failed: [narrative.message], text: '' }
    const failed = Object.entries(checks).filter(([, check]) => !check(narrative)).map(([label]) => label)
    return { name, failed, text: `${narrative.headline}\n    Cause: ${narrative.hypothesis ?? 'none'} (${narrative.confidence.modelScore})` }
  }),
)

for (const { name, failed, text } of results) {
  console.log(`${failed.length === 0 ? 'PASS' : 'FAIL'} ${name}${failed.map((f) => `\n    not met: ${f}`).join('')}\n    ${text}`)
}
if (results.some((r) => r.failed.length > 0)) process.exitCode = 1
