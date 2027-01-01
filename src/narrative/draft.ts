import { z } from 'zod'

/** What the model writes. It cites facts by id and never supplies the numbers behind them. */
export const Draft = z.object({
  headline: z.string().describe('The most important thing, in one plain sentence of at most 15 words.'),
  summary: z.string().describe('Two to four sentences on what is interesting or unusual.'),
  hypothesis: z
    .string()
    .nullable()
    .describe('The most likely root cause, worded as a guess, or null when the facts do not point to one.'),
  confidence: z
    .number()
    .describe('From 0 to 1. How likely the hypothesis is to be right, or, with no hypothesis, how sure you are that there is nothing to explain.'),
  confidenceReason: z.string().describe('One sentence: what supports the score and what would change it.'),
  evidence: z
    .array(
      z.object({
        factId: z.string().describe('The id of a fact you were given.'),
        reading: z.string().describe('One short sentence on what this fact adds to the argument.'),
      }),
    )
    .describe('Two to six steps, in the order that leads to the conclusion.'),
})

export type Draft = z.infer<typeof Draft>
