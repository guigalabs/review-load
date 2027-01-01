import { serve } from '@hono/node-server'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { createGraphql } from './github/client.ts'
import { createGitHub } from './github/pull-requests.ts'
import { createClaudeWriter } from './narrative/claude.ts'
import { createNarrator } from './narrative/service.ts'
import { createReporter } from './report.ts'
import { openStore } from './store.ts'
import { createSync } from './sync.ts'

const config = loadConfig(process.env)
const store = openStore(config.DATABASE_PATH)
const github = createGitHub(createGraphql(config.GITHUB_TOKEN))
const key = config.ANTHROPIC_API_KEY

const app = createApp({
  allowedHosts: config.ALLOWED_HOSTS,
  report: createReporter(createSync(github, store), store),
  ...(key && { narrate: createNarrator(createClaudeWriter(key, config.ANTHROPIC_MODEL), store) }),
})

const server = serve({ fetch: app.fetch, hostname: config.HOST, port: config.PORT }, (address) => {
  console.log(`Listening on http://${config.HOST}:${address.port}`)
  if (!key) console.log('No ANTHROPIC_API_KEY, so narratives are off.')
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => store.close()))
}
