// Node 22+. Exercise the actual list loader with controlled responses, without a browser or network.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as nodeModule from 'node:module'
import { runInNewContext } from 'node:vm'
import { setImmediate as tick } from 'node:timers/promises'

// Node 22.9 supports --experimental-strip-types but lacks the programmatic API.
const view = readFileSync(new URL('../src/features/student/views/AssignmentsView.vue', import.meta.url), 'utf8')
const source = view.slice(view.indexOf('function mapToBackendStatus'), view.indexOf('function handlePageChange'))
const script = nodeModule.stripTypeScriptTypes
  ? nodeModule.stripTypeScriptTypes(source)
  : (await import('typescript')).default.transpile(source, { target: 'ES2022' })
const page = (first, length) => Array.from({ length }, (_, i) => ({ id: first + i, status: 'published' }))

function fixture(check) {
  const calls = [], pages = []
  let unmount
  const state = {
    submissionStore: { fetchSubmissionForAssignment(id) { calls.push(id); return check(id) } },
    studentApi: { getAssignments: () => pages.shift() },
    filters: { value: { status: 'ALL' } }, list: {}, errorMessage: {}, loading: {},
    currentPage: { value: 1 }, pageSize: { value: 50 }, onlyPending: {}, total: {}, totalPages: {},
    watch() {}, onMounted() {}, searchText: {}, onBeforeUnmount(fn) { unmount = fn }, clearTimeout
  }
  const loadList = runInNewContext(script + '\nloadList', state)
  return { state, calls, unmount, load(items) { pages.push({ items }); return loadList() } }
}

test('50 rows use at most six slots, including retries, and release them after exceptions', async () => {
  let peak = 0, active = 0
  const attempts = new Map()
  const f = fixture(async id => {
    attempts.set(id, (attempts.get(id) || 0) + 1)
    peak = Math.max(peak, ++active)
    await tick()
    active--
    if (Number(id) % 3 === 0) throw Error('offline')
    return Number(id) % 3 === 1
  })
  await f.load(page(1, 50))
  assert.equal(peak, 6)
  assert.equal(active, 0)
  assert.equal(attempts.size, 50)
  for (const [id, n] of attempts) assert.equal(n, Number(id) % 3 === 1 ? 1 : 2)
  assert.equal(f.state.total.value, 50)
  assert.equal(f.state.loading.value, false)
})

test('only visible, valid, distinct IDs are checked; a new refresh reads them again', async () => {
  const f = fixture(id => {
    if (id === '5') throw Error('synchronous failure')
    return true
  })
  const rows = [{ id: 1, status: 'scheduled', publishAt: '2999-01-01' },
    { id: 2, status: 'scheduled' }, { id: 3, status: 'scheduled', publish_at: '2001-01-01' },
    { id: '3' }, { id: 4, status: 'draft' }, { id: 5 }, {}, { id: null }, { id: ' ' }]
  await f.load(rows)
  assert.deepEqual(f.calls, ['3', '4', '5', '5'])
  assert.deepEqual(Array.from(f.state.list.value, x => x.id).slice(0, 4), [3, '3', 4, 5])
  await f.load([{ id: 3 }])
  assert.equal(f.calls.at(-1), '3')
  assert.equal(f.calls.length, 5)
})

test('rapid page switches discard obsolete queued checks, never overlap the same ID and keep the latest page', async () => {
  const gate = Promise.withResolvers()
  const f = fixture(() => gate.promise)
  const a = f.load(page(1, 50))
  await tick()
  const b = f.load(page(51, 50))
  await tick()
  const c = f.load(page(1, 2))
  await tick()
  assert.deepEqual(f.calls, ['1', '2', '3', '4', '5', '6'])
  gate.resolve(true)
  await Promise.all([a, b, c])
  assert.deepEqual(f.calls.slice(6).sort(), ['1', '2'])
  assert.equal(f.state.total.value, 2)
  assert.equal(f.state.loading.value, false)
})

test('a repeated ID waits for its previous response but unrelated work can start', async () => {
  const gate = Promise.withResolvers()
  const f = fixture(id => id === '1' ? gate.promise : true)
  const a = f.load(page(1, 1))
  await tick()
  const b = f.load(page(1, 2))
  await tick()
  assert.deepEqual(f.calls, ['1', '2'])
  gate.resolve(false)
  await Promise.all([a, b])
  assert.deepEqual(f.calls, ['1', '2', '1', '1'])
})

test('unmount stops queued work and prevents late failures from scheduling retries', async () => {
  const gate = Promise.withResolvers()
  const f = fixture(() => gate.promise)
  const load = f.load(page(1, 50))
  await tick()
  f.unmount()
  gate.resolve(false)
  await load
  assert.equal(f.calls.length, 6)
  assert.equal(f.state.list.value, undefined)
})
