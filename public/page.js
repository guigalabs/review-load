const BARS_SHOWN = 8
const DAY_MS = 86_400_000
const $ = (id) => document.getElementById(id)
const form = $('search')
const tooltip = $('tooltip')

/** Text always goes in as text nodes. Logins and model output are never treated as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

const number = (value) => (value === null ? 'n/a' : value.toLocaleString('en-US'))
const percent = (value) => (value === null ? 'n/a' : `${number(value)}%`)
const duration = (hours) => {
  if (hours === null) return 'n/a'
  return hours < 48 ? `${number(hours)} hours` : `${number(Math.round(hours / 2.4) / 10)} days`
}
const date = (day) => new Date(day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const dates = (period) => `${date(period.from)} to ${date(period.to)}`
const daysAgo = (days) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10)

async function getJson(url, signal) {
  const response = await fetch(url, { signal })
  const body = await response.json()
  if (!response.ok) throw new Error(body.detail)
  return body
}

function showTiles({ current, previous }) {
  const tile = (label, read, format) =>
    el('div', { className: 'tile' }, el('span', {}, label), el('strong', {}, format(read(current))), el('span', {}, `was ${format(read(previous))}`))
  $('tiles').replaceChildren(
    tile('Typical wait for a first review', (m) => m.firstReviewWait.medianHours, duration),
    tile("Busiest reviewer's share", (m) => m.reviewLoad.topReviewerPercent, percent),
    tile('Merged with no review', (m) => m.pullRequests.withoutReviewPercent, percent),
    tile('Pull requests merged', (m) => m.pullRequests.merged, number),
  )
}

/** Everyone from either period, so a person who stopped reviewing still shows up. */
function everyone({ current, previous }) {
  const before = new Map(previous.reviewers.map((r) => [r.login, r]))
  const now = new Set(current.reviewers.map((r) => r.login))
  const gone = previous.reviewers
    .filter((r) => !now.has(r.login))
    .map((r) => ({ login: r.login, reviewed: 0, percent: 0, medianWaitHours: null, previous: r.reviewed }))
  return [...current.reviewers.map((r) => ({ ...r, previous: before.get(r.login)?.reviewed ?? 0 })), ...gone]
}

function showReviewers(people) {
  const shown = people.toSorted((a, b) => Math.max(b.reviewed, b.previous) - Math.max(a.reviewed, a.previous)).slice(0, BARS_SHOWN)
  const max = Math.max(1, ...shown.flatMap((p) => [p.reviewed, p.previous]))
  const bar = (kind, value) => {
    const node = el('div', { className: `bar ${kind}` })
    node.style.width = `${(100 * value) / max}%`
    node.dataset.value = number(value)
    return node
  }
  const rows = shown.map((p) => {
    const row = el('div', { className: 'row', tabIndex: 0 }, el('span', {}, p.login), el('div', { className: 'bars' }, bar('current', p.reviewed), bar('previous', p.previous)))
    const lines = [`${number(p.reviewed)} reviewed, was ${number(p.previous)}`, `${percent(p.percent)} of all reviewing`, `Typical wait when first to answer: ${duration(p.medianWaitHours)}`]
    row.ariaLabel = `${p.login}: ${lines.join('. ')}`
    row.onpointermove = (event) => showTooltip(lines, event.clientX, event.clientY)
    row.onfocus = () => {
      const box = row.getBoundingClientRect()
      showTooltip(lines, box.left + 120, box.bottom)
    }
    row.onpointerleave = row.onblur = () => (tooltip.hidden = true)
    return row
  })
  $('chart').replaceChildren(...(rows.length > 0 ? rows : [el('p', { className: 'muted' }, 'Nobody reviewed a pull request in either period.')]))
  fillTable('reviewers', ['Person', 'Reviewed', 'Before', 'Share', 'Typical wait when first to answer'],
    people.map((p) => [p.login, number(p.reviewed), number(p.previous), percent(p.percent), duration(p.medianWaitHours)]))
}

function showTooltip([first, ...rest], x, y) {
  tooltip.replaceChildren(el('strong', {}, first), ...rest.map((line) => el('span', {}, line)))
  tooltip.hidden = false
  tooltip.style.left = `${Math.min(x + 14, innerWidth - tooltip.offsetWidth - 8)}px`
  tooltip.style.top = `${Math.min(y + 14, innerHeight - tooltip.offsetHeight - 8)}px`
}

function fillTable(id, headings, rows) {
  $(id).replaceChildren(
    el('thead', {}, el('tr', {}, ...headings.map((text) => el('th', { scope: 'col' }, text)))),
    el('tbody', {}, ...rows.map((cells) => el('tr', {}, ...cells.map((cell) => el('td', {}, cell))))),
  )
}

function showSlowest({ repo, current }) {
  fillTable('slowest', ['Pull request', 'Written by', 'First reviewed by', 'Waited'],
    current.slowestFirstReviews.map((p) => [
      el('a', { href: `https://github.com/${repo}/pull/${p.number}`, target: '_blank', rel: 'noopener' }, `#${p.number}`),
      p.author,
      p.firstReviewer,
      duration(p.waitHours),
    ]))
}

function showExplanation(narrative) {
  const { confidence } = narrative
  const capped = confidence.score < confidence.modelScore
    ? ` The model said ${Math.round(100 * confidence.modelScore)}%, but this many pull requests can't support more than ${Math.round(100 * confidence.limit)}%.`
    : ''
  $('explanation').replaceChildren(
    el('h2', {}, narrative.headline),
    el('p', {}, narrative.summary),
    el('h3', {}, 'Likely cause'),
    el('p', {}, narrative.hypothesis ?? 'The numbers don\'t point to one.'),
    el('h3', {}, `Confidence: ${Math.round(100 * confidence.score)}%`),
    el('p', {}, confidence.reason + capped),
    el('h3', {}, 'Based on'),
    el('ol', {}, ...narrative.evidence.map((step) => el('li', {}, step.reading, el('div', { className: 'muted' }, describe(step))))),
  )
}

/** Waits stay in hours here, to match the sentence above them. */
function describe({ label, unit, current, previous }) {
  const format = { hours: (value) => (value === null ? 'n/a' : `${number(value)} hours`), percent, count: number, lines: number }[unit]
  return `${label[0].toUpperCase()}${label.slice(1)}: ${format(current)}, was ${format(previous)}`
}

let request

async function load() {
  request?.abort()
  request = new AbortController()
  const { signal } = request
  const { repo, from, to } = Object.fromEntries(new FormData(form))
  const [owner, name] = repo.trim().split('/')
  const url = `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/review-load`
  const query = new URLSearchParams({ from, to })
  history.replaceState(null, '', `?${new URLSearchParams({ repo: repo.trim(), from, to })}`)

  $('results').classList.add('loading')
  $('status').textContent = 'Reading pull requests from GitHub. A busy repo can take half a minute the first time.'
  try {
    const report = await getJson(`${url}?${query}`, signal)
    $('current-dates').textContent = dates(report.period)
    $('previous-dates').textContent = dates(report.previousPeriod)
    showTiles(report)
    showReviewers(everyone(report))
    showSlowest(report)
    $('results').hidden = false
    $('results').classList.remove('loading')
    $('status').textContent = ''
  } catch (error) {
    if (signal.aborted) return
    $('results').hidden = true
    $('status').textContent = error.message
    return
  }

  $('explanation').replaceChildren(el('p', { className: 'muted' }, 'Writing the explanation…'))
  try {
    showExplanation(await getJson(`${url}/narrative?${query}`, signal))
  } catch (error) {
    if (!signal.aborted) $('explanation').replaceChildren(el('p', { className: 'muted' }, `No explanation: ${error.message}`))
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault()
  load()
})

const asked = new URLSearchParams(location.search)
form.elements.repo.value = asked.get('repo') ?? ''
form.elements.from.value = asked.get('from') ?? daysAgo(28)
form.elements.to.value = asked.get('to') ?? daysAgo(1)
if (asked.has('repo')) load()
