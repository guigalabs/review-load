/** Smaller shares are joined into one piece of the bar. */
const NAMED_FROM_PERCENT = 5
const PEOPLE_SHOWN = 8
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

/** Everyone from either period, so a person who stopped reviewing still shows up. */
function everyone({ current, previous }) {
  const before = new Map(previous.reviewers.map((r) => [r.login, r]))
  const now = new Set(current.reviewers.map((r) => r.login))
  const gone = previous.reviewers.filter((r) => !now.has(r.login))
  const person = (login, is, was) => ({
    login,
    now: { reviewed: is?.reviewed ?? 0, percent: is?.percent ?? 0 },
    before: { reviewed: was?.reviewed ?? 0, percent: was?.percent ?? 0 },
    medianWaitHours: is?.medianWaitHours ?? null,
  })
  return [...current.reviewers.map((r) => person(r.login, r, before.get(r.login))), ...gone.map((r) => person(r.login, undefined, r))]
}

function showFinding({ repo, current }) {
  const { topReviewer, topReviewerPercent } = current.reviewLoad
  const nobody = current.pullRequests.merged === 0
    ? `No pull requests were merged in ${repo}`
    : `Nobody reviewed anyone else’s pull requests in ${repo}`
  $('finding').textContent = topReviewer ? `${topReviewer} did ${Math.round(topReviewerPercent)}% of the reviewing in ${repo}` : nobody
}

/** Two bars in the same order and colors, so a change in who does the work stands out. */
function showLoad({ period, previousPeriod, current }, people) {
  const { topReviewer } = current.reviewLoad
  const named = people.filter((p) => p.login === topReviewer || Math.max(p.now.percent, p.before.percent) >= NAMED_FROM_PERCENT)
  const others = people.filter((p) => !named.includes(p))

  const bar = (when, days) => {
    const person = (p, kind) => piece(kind, `${p.login} ${number(p[when].reviewed)}`, p[when].percent, [p.login, `${number(p[when].reviewed)} pull request${p[when].reviewed === 1 ? '' : 's'} reviewed`])
    const pieces = named.filter((p) => p[when].reviewed > 0).map((p) => person(p, p.login === topReviewer ? 'busiest' : ''))
    const active = others.filter((p) => p[when].reviewed > 0)
    if (active.length === 1) pieces.push(person(active[0], 'others'))
    // No count for a group: two of them may have reviewed the same pull request.
    if (active.length > 1) pieces.push(piece('others', `${active.length} others`, active.reduce((sum, p) => sum + p[when].percent, 0), [`${active.length} others`]))
    const row = pieces.length > 0 ? el('div', { className: `bar ${when}` }, ...pieces) : el('p', {}, 'No reviews')
    return [el('span', { className: 'period' }, dates(days)), row]
  }
  $('load').replaceChildren(...bar('now', period), ...bar('before', previousPeriod))
}

function piece(kind, label, share, details) {
  const lines = [...details, `${Math.round(share)}% of all reviewing`]
  const node = el('div', { className: `piece ${kind}`, tabIndex: 0, role: 'img', ariaLabel: lines.join(', ') }, el('span', {}, label))
  node.style.flex = `${share} 0 0`
  node.onpointermove = (event) => showTooltip(lines, event.clientX, event.clientY)
  node.onfocus = () => {
    const box = node.getBoundingClientRect()
    showTooltip(lines, box.left, box.bottom)
  }
  node.onpointerleave = node.onblur = () => (tooltip.hidden = true)
  return node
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

function showTotals({ current, previous }) {
  const row = (label, read, format) => [label, format(read(current)), format(read(previous))]
  fillTable('totals', ['All pull requests', 'This period', 'Before'], [
    row('Typical wait for a first review', (m) => m.firstReviewWait.medianHours, duration),
    row('Merged with no review', (m) => m.pullRequests.withoutReviewPercent, percent),
    row('Pull requests merged', (m) => m.pullRequests.merged, number),
  ])
}

function showPeople(people) {
  $('people-section').hidden = people.length === 0
  const show = (shown) => fillTable('people', ['Pull requests reviewed', 'This period', 'Before', 'Typical wait when first'],
    shown.map((p) => [p.login, number(p.now.reviewed), number(p.before.reviewed), duration(p.medianWaitHours)]))
  const button = $('show-all')
  const most = (p) => Math.max(p.now.reviewed, p.before.reviewed)
  const busiest = new Set(people.toSorted((a, b) => most(b) - most(a)).slice(0, PEOPLE_SHOWN))
  show(people.filter((p) => busiest.has(p)))
  button.hidden = people.length <= PEOPLE_SHOWN
  button.textContent = `Show all ${people.length} people`
  button.onclick = () => {
    show(people)
    button.hidden = true
  }
}

function showSlowest({ repo, current }) {
  $('slowest-section').hidden = current.slowestFirstReviews.length === 0
  fillTable('slowest', ['Pull request', 'Reviewed by', 'Waited'],
    current.slowestFirstReviews.map((p) => [
      el('a', { href: `https://github.com/${repo}/pull/${p.number}`, target: '_blank', rel: 'noopener' }, `#${p.number}`),
      p.firstReviewer,
      duration(p.waitHours),
    ]))
}

function showExplanation({ headline, summary, hypothesis, confidence, evidence }) {
  const asPercent = (score) => `${Math.round(100 * score)}%`
  const capped = confidence.score < confidence.modelScore
    ? ` The model said ${asPercent(confidence.modelScore)}, but this many pull requests can't support more than ${asPercent(confidence.limit)}.`
    : ''
  const part = (title, text) => el('div', {}, el('h3', {}, title), el('p', {}, text))
  $('explanation').replaceChildren(
    el('h2', {}, headline),
    el('p', {}, summary),
    part('Likely cause', hypothesis ?? "The numbers don't point to one."),
    part(`${asPercent(confidence.score)} confident`, confidence.reason + capped),
    el('div', { className: 'receipt' }, el('h3', {}, 'Evidence'), el('ol', { className: 'steps' }, ...evidence.map(evidenceStep))),
  )
}

/** Waits stay in hours here, to match the sentence beside them. */
function evidenceStep({ label, unit, current, previous, reading }) {
  const format = { hours: (value) => (value === null ? 'n/a' : `${number(value)} hours`), percent, count: number, lines: (value) => (value === null ? 'n/a' : `${number(value)} lines`) }[unit]
  return el('li', {}, el('p', { className: 'fact' }, label),
    el('p', { className: 'figure' }, el('strong', {}, format(current)), previous === null ? '' : el('span', {}, `was ${format(previous)}`)),
    el('p', { className: 'reading' }, reading))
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
    const people = everyone(report)
    showFinding(report)
    showLoad(report, people)
    showTotals(report)
    showPeople(people)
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

  $('explanation').replaceChildren(el('p', { className: 'waiting' }, 'Writing the explanation…'))
  try {
    showExplanation(await getJson(`${url}/narrative?${query}`, signal))
  } catch (error) {
    if (!signal.aborted) $('explanation').replaceChildren(el('p', { className: 'waiting' }, `No explanation: ${error.message}`))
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
