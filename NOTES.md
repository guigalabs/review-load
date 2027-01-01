# Notes

## Running it

You need Node 22.13 or later, a GitHub token and, for the explanation, an Anthropic API key. The [README](README.md#quickstart) has links for both and the Docker version.

```sh
cp .env.example .env
npm install
```

Fill in `GITHUB_TOKEN` and `ANTHROPIC_API_KEY` in `.env`, run `npm start` and open <http://localhost:3000/?repo=vitejs/vite>.

## How it fits together

A request goes through `sync`, `metrics` and, for the explanation, `narrative`. `sync` works out which days are missing, reads them from GitHub's GraphQL API in parallel one-week pieces, and stores each piece in SQLite as it arrives. `metrics` is a pure function from pull requests to numbers. Only finished days are allowed, and only reviews from before the merge count, so a stored day never needs refreshing. Overlapping periods reuse the same days.

The model gets a short list of facts, each with an id, and never sees raw GitHub data. All the arithmetic is done before that, including the changes between periods. It returns structured output that cites facts by id, and the service fills in the numbers and a JSON Pointer to where each one sits in the `review-load` response. Every number in the model's text also has to match a fact. If one doesn't, the model gets one chance to correct it, and after that the request fails. The model gives its own confidence, but the sample size sets a ceiling on it. Explanations are stored by their facts, prompt and model, so asking again is free.

The numbers for vitejs/vite were checked against a separate count from GitHub's REST API.

## Trade-offs

- **The first request is slow.** It waits for GitHub, because a job queue felt like too much for this. With more repos I'd sync in the background and return 202.
- **SQLite and one process.** I used the SQLite built into Node, so there's nothing to compile. The locks that stop duplicate fetches live in memory. Several instances would need Postgres and a lock there.
- **The number check has limits.** It catches invented numbers. It doesn't catch a real number used for the wrong thing, or one written as a word.
- **The confidence ceilings are my judgment.** 0.3 under 10 pull requests, 0.6 under 30 and 0.9 above that. They aren't calibrated against outcomes.
- **Only merged pull requests count.** One that's still waiting isn't in the numbers, so a growing backlog shows up late.
- **Bots that use a normal user account count as people.** GitHub doesn't mark them.
- **There's no sign-in.** It listens on this machine only, and anyone who can reach it can read whatever the GitHub token can. Use a token limited to public repos.
- **No pull request titles go to the model.** They'd help it guess causes, but anyone can write one, so they're a way in for prompt injection.

## With another day

1. Add open pull requests, so the current backlog counts too.
2. Break the period into weeks, so the model can see when something changed.
3. Save the explanations people mark right or wrong, and use them to calibrate confidence and grow the eval.
4. Run the model through Bedrock. Only `src/narrative/claude.ts` would change.

## AI use

I used Claude Code for the design, the code and the tests.
