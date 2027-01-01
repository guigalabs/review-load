/** `id` stays the same when someone renames their account. It's null for deleted accounts. */
export type Account = { id: string | null; login: string; isBot: boolean }

/** Times are epoch milliseconds. */
export type Review = { reviewer: Account; submittedAt: number }

export type PullRequest = {
  number: number
  author: Account
  openedAt: number
  /** Every time it was taken out of draft. */
  readyAt: number[]
  mergedAt: number
  linesChanged: number
  reviews: Review[]
}
