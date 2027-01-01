import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { ServiceError } from '../errors.ts'
import type { Period } from '../period.ts'
import { Draft } from './draft.ts'
import type { Fact } from './facts.ts'

export type NarrativeInput = { repo: string; period: Period; previousPeriod: Period; facts: Omit<Fact, 'pointer'>[] }
export type Rejection = { draft: Draft; problems: string[] }

/** Writes a draft, or a corrected one when the last was rejected. */
export type Writer = {
  model: string
  write(input: NarrativeInput, rejection?: Rejection): Promise<Draft>
}

export const SYSTEM_PROMPT = `You explain code review numbers to an engineering lead who hasn't seen them.

You get facts about one repository for a period and for the period of the same length just before it. Say what is interesting or unusual, and offer a root cause when several facts point the same way.

The facts:
- "change" is current against previous. It's a relative change for counts, hours and lines, and a difference in points for percentages.
- A null value means there was nothing to measure.
- Waits count nights and weekends.

Judging them:
- Small counts move a lot by chance. A median over a handful of pull requests is weak evidence.
- These numbers show what moved together, not what caused it. Word the hypothesis as a guess and lower the confidence when another cause fits as well.
- If nothing changed much, say so and leave the hypothesis null. An ordinary period is a fine answer.
- Reviewers are people whose holidays, roles and other work you can't see. Describe where the work went, never how well anyone performs.

Writing:
- Use numbers exactly as given, in the same units, or rounded to a whole number. Don't calculate new ones.
- Plain sentences without jargon, fact ids or dates.`

const TIMEOUT_MS = 90_000

export function createClaudeWriter(apiKey: string, model: string): Writer {
  const client = new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: 1 })

  return {
    model,
    async write(input, rejection) {
      try {
        const message = await client.messages.parse({
          model,
          max_tokens: 16_000,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: userMessage(input, rejection) }],
          output_config: { effort: 'medium', format: zodOutputFormat(Draft) },
        })
        if (message.stop_reason === 'end_turn' && message.parsed_output) return message.parsed_output
        console.error('Claude gave no usable narrative', message.stop_reason)
      } catch (error) {
        if (error instanceof Anthropic.AuthenticationError) {
          throw new ServiceError(502, 'llm_auth', "The model provider rejected this service's key.")
        }
        if (error instanceof Anthropic.RateLimitError) {
          throw new ServiceError(503, 'llm_rate_limited', 'The model provider is rate limiting this service. Try again later.', 60)
        }
        console.error('Claude request failed', error instanceof Error ? error.message : 'unknown error')
      }
      throw new ServiceError(502, 'llm_failed', "The model didn't return a usable narrative. The numbers are still available.")
    },
  }
}

function userMessage(input: NarrativeInput, rejection?: Rejection): string {
  const facts = JSON.stringify(input, null, 1)
  if (!rejection) return facts
  return `${facts}

Your last draft was rejected:
${JSON.stringify(rejection.draft)}

Fix these problems and keep the rest:
${rejection.problems.map((problem) => `- ${problem}`).join('\n')}`
}
