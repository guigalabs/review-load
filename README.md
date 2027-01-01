# Review load

Shows who does the code review in a GitHub repo, how long pull requests wait for a first review, and what changed since the period before. A second endpoint has Claude explain the numbers, with a likely cause, a confidence score and the evidence behind it.

![The page for vitejs/vite](docs/screenshot.png)

## Quickstart

You need:

- Node 22.13 or later
- a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) with read-only access to public repositories
- an [Anthropic API key](https://platform.claude.com/settings/keys) for the explanation (the numbers work without one)

```sh
git clone https://github.com/guigalabs/review-load && cd review-load
cp .env.example .env
npm install
```

Fill in `GITHUB_TOKEN` and `ANTHROPIC_API_KEY` in `.env`, then run `npm start`.

Open <http://localhost:3000/?repo=vitejs/vite>. The first request for a busy repo can take around half a minute while it reads from GitHub. After that the numbers come from SQLite.

With Docker, fill in `.env` the same way and run `docker compose up --build`.

## API

| Endpoint | Returns |
|---|---|
| `GET /api/repos/{owner}/{repo}/review-load` | The numbers for the period and the one before it |
| `GET /api/repos/{owner}/{repo}/review-load/narrative` | The explanation |
| `GET /healthz` | `{"status":"ok"}` |

The first two take `from` and `to` as `YYYY-MM-DD`, in UTC with both days included. The default is the last 28 finished days. A period can be 90 days at most and has to end yesterday or earlier.

### The numbers

```sh
curl 'localhost:3000/api/repos/vitejs/vite/review-load?from=2026-12-04&to=2026-12-31'
```

Shortened here. `previous` has the same fields as `current`.

```json
{
  "repo": "vitejs/vite",
  "period": { "from": "2026-12-04", "to": "2026-12-31", "days": 28 },
  "previousPeriod": { "from": "2026-11-06", "to": "2026-12-03", "days": 28 },
  "current": {
    "pullRequests": { "merged": 108, "mergedByBots": 22, "authors": 27, "medianLinesChanged": 54, "withoutReview": 23, "withoutReviewPercent": 21.3 },
    "reviewLoad": { "reviewers": 5, "effectiveReviewers": 1.9, "topReviewer": "sapphi-red", "topReviewerPercent": 66.7 },
    "firstReviewWait": { "medianHours": 23.5, "p90Hours": 307.7 },
    "reviewers": [{ "login": "sapphi-red", "reviewed": 62, "percent": 66.7, "answeredFirst": 56, "medianWaitHours": 17.6 }],
    "slowestFirstReviews": [{ "number": 22981, "author": "RajX-dev", "firstReviewer": "sapphi-red", "waitHours": 3796.1 }]
  },
  "previous": {}
}
```

### The explanation

```sh
curl 'localhost:3000/api/repos/vitejs/vite/review-load/narrative?from=2026-12-04&to=2026-12-31'
```

Each piece of evidence has a `pointer` to the number it came from in the response above. `score` is the model's own confidence (`modelScore`), held down to `limit` when there are few pull requests.

```json
{
  "headline": "The slowest first reviews took far longer, while the busiest reviewer got faster.",
  "summary": "The wait that 90% of pull requests stayed under rose from 162.5 to 307.7 hours...",
  "hypothesis": "Reviewers may have worked through a backlog of older pull requests this period...",
  "confidence": { "score": 0.4, "modelScore": 0.4, "limit": 0.9, "reason": "Several long waits fit a backlog being cleared, but holidays fit as well..." },
  "evidence": [
    {
      "id": "wait_p90",
      "label": "wait for a first review that 90% of pull requests stayed under",
      "unit": "hours",
      "current": 307.7,
      "previous": 162.5,
      "change": "+89%",
      "pointer": "/current/firstReviewWait/p90Hours",
      "reading": "The slow end grew by 89%, much more than the 30% rise in the median, so the longest waits changed most."
    }
  ]
}
```

### Errors

Errors use `application/problem+json`.

| Status | When |
|---|---|
| 400 | The repo name or the dates aren't valid |
| 403 | The call came from another website or host name |
| 404 | The token can't see the repo |
| 422 | There's nothing to explain, or the repo is too busy to read from GitHub's search |
| 502 | GitHub or the model failed |
| 503 | GitHub or the model is rate limiting (with `Retry-After`), or there's no Anthropic key |

## What the numbers mean

I picked review load because it's a bottleneck teams often miss. One person becomes the reviewer for everything, and it only shows up later as slow delivery.

| Number | Meaning |
|---|---|
| Reviewed | Pull requests a person reviewed. Five reviews on one pull request count once. |
| Busiest reviewer's share | Their part of all the reviewing. |
| Effective reviewers | How many people it would take if everyone did the same amount. Ten reviewers where one does nearly everything comes out close to 1. It's the inverse Simpson index. |
| Wait for a first review | From when the pull request opened, or was last taken out of draft, until another person reviewed it. Nights and weekends count. The typical wait is the median. |
| Merged with no review | No other person submitted a review before the merge. |

Everything is about merged pull requests written by people. Bots are left out as authors and as reviewers.

## Approach

The service reads merged pull requests and their reviews from GitHub, stores them by day in SQLite, and works out every number in code. Claude only gets those finished numbers, each with an id. It writes the explanation and cites the ids, and the service refuses any text with a number that isn't in the data. [NOTES.md](NOTES.md) has the architecture and the trade-offs.

## Assumptions

- A review is any submitted review by someone other than the author: an approval, a change request or a comment. All of them count the same.
- Reviews after the merge don't count.
- A pull request belongs to the day it was merged, even if most of its review happened earlier.
- The period before is the fair comparison. Holidays and seasons aren't adjusted for.
- It runs on one machine for one team, so it has no sign-in.

## Where things are

| Path | What it does |
|---|---|
| `src/app.ts` | Routes, input checks and errors |
| `src/sync.ts`, `src/github/` | Reads the missing days from GitHub |
| `src/store.ts` | SQLite |
| `src/metrics.ts` | Turns pull requests into numbers |
| `src/narrative/` | The facts, the prompt, the Claude call and the check on what it wrote |
| `public/` | The page, with no build step |
| `evals/` | Cases with a known answer, run against the real model |

## Checks

- `npm run check` runs the types and tests, with no network calls.
- `npm run eval` runs the real model on the cases in `evals/`, so it needs the Anthropic key.

What I'd do with another day is in [NOTES.md](NOTES.md#with-another-day).
