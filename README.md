# Review load

Shows who carries the code review in a GitHub repo, how long pull requests wait for a first review, and what changed since the period before. A second endpoint has Claude explain the numbers, with a likely cause, a confidence score and the evidence behind it.

![The page for vitejs/vite](docs/screenshot.png)

## Quickstart

You need Node 22.13 or later and a [fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new) with read-only access to public repositories. The explanation also needs an [Anthropic API key](https://platform.claude.com/settings/keys). Without one, you still get the numbers.

```sh
cp .env.example .env   # then fill in GITHUB_TOKEN and ANTHROPIC_API_KEY
npm install
npm start
```

Open <http://localhost:3000/?repo=vitejs/vite>, or use the API:

```sh
curl 'localhost:3000/api/repos/vitejs/vite/review-load'
curl 'localhost:3000/api/repos/vitejs/vite/review-load/narrative'
```

The first request for a busy repo can take around half a minute while it reads from GitHub. After that the answer comes from SQLite.

With Docker: `docker compose up --build`.

## API

| Endpoint | Returns |
|---|---|
| `GET /api/repos/{owner}/{repo}/review-load` | The numbers for the period and the one before it |
| `GET /api/repos/{owner}/{repo}/review-load/narrative` | The explanation |
| `GET /healthz` | `{"status":"ok"}` |

Both take `from` and `to` as `YYYY-MM-DD`, in UTC with both days included. The default is the last 28 finished days. A period can be 90 days at most and has to end yesterday or earlier.

Errors use `application/problem+json`. The status is 400 for a bad request, 403 for a call from another website or host name, 404 for a repo the token can't see, 422 when there's nothing to explain, 502 when GitHub or the model fails, and 503 with `Retry-After` when either is rate limiting.

## What the numbers mean

I picked review load because it's a bottleneck teams often miss. One person becomes the reviewer for everything, and it only shows up later as slow delivery.

- **Reviewed:** pull requests a person reviewed. Five reviews on one pull request count once.
- **Busiest reviewer's share:** their part of all the reviewing.
- **Effective reviewers:** how many people it would take if everyone did the same amount. Ten reviewers where one does nearly everything comes out close to 1. It's the inverse Simpson index.
- **Wait for a first review:** from when the pull request opened, or was last taken out of draft, until another person reviewed it. Nights and weekends count. The typical wait is the median.
- **Merged with no review:** no other person submitted a review before the merge.

Everything is about merged pull requests written by people. Bots are left out as authors and as reviewers.

## Checks

```sh
npm run check   # types and tests, no network
npm run eval    # runs the real model on four cases with a known answer
```

Design notes are in [NOTES.md](NOTES.md).
