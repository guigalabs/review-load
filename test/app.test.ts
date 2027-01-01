import { expect, it, vi } from 'vitest'
import { createApp } from '../src/app.ts'
import { ServiceError } from '../src/errors.ts'
import type { Reporter } from '../src/report.ts'
import { reportOf } from './builders.ts'

const setup = () => {
  const report = vi.fn<Reporter>().mockResolvedValue(reportOf([], []))
  return { report, app: createApp({ report, allowedHosts: ['localhost'], now: () => Date.parse('2026-12-31T12:00:00Z') }) }
}

it('answers for the asked period', async () => {
  const { app, report } = setup()
  const response = await app.request('/api/repos/acme/app/review-load?from=2026-12-01&to=2026-12-07')
  expect(response.status).toBe(200)
  expect(report).toHaveBeenCalledWith({ owner: 'acme', name: 'app' }, { from: '2026-12-01', to: '2026-12-07', days: 7 })
})

it.each([
  ['search terms in the repo name', '/api/repos/acme/app%20is:open/review-load'],
  ['a date that does not exist', '/api/repos/acme/app/review-load?from=2026-02-30'],
  ['a misspelled parameter', '/api/repos/acme/app/review-load?form=2026-12-01'],
])('rejects %s', async (_, path) => {
  const { app, report } = setup()
  const response = await app.request(path)
  expect(response.status).toBe(400)
  expect(response.headers.get('content-type')).toBe('application/problem+json')
  expect(report).not.toHaveBeenCalled()
})

it.each([
  ['another website', 'http://localhost/api/repos/acme/app/review-load', { 'sec-fetch-site': 'cross-site' }],
  ['a host name it does not know', 'http://evil.test/api/repos/acme/app/review-load', {}],
])('refuses calls from %s', async (_, url, headers) => {
  const { app, report } = setup()
  expect((await app.request(url, { headers: new Headers(headers) })).status).toBe(403)
  expect(report).not.toHaveBeenCalled()
})

it('passes on when to retry', async () => {
  const { app, report } = setup()
  report.mockRejectedValue(new ServiceError(503, 'github_rate_limited', 'Later.', 30))
  const response = await app.request('/api/repos/acme/app/review-load')
  expect([response.status, response.headers.get('retry-after')]).toEqual([503, '30'])
})

it('keeps the details of an unexpected error to itself', async () => {
  const { app, report } = setup()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  report.mockRejectedValue(new Error('token ghp_secret'))
  const response = await app.request('/api/repos/acme/app/review-load')
  expect(response.status).toBe(500)
  expect(await response.text()).not.toContain('ghp_secret')
  log.mockRestore()
})

it('says how to turn narratives on', async () => {
  const response = await setup().app.request('/api/repos/acme/app/review-load/narrative')
  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({ title: 'llm_not_configured' })
})
