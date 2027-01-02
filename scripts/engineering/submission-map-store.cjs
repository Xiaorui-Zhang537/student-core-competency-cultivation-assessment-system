// NODE_ENV=production node --conditions=production submission-map-store.cjs before/frontend after/frontend
// Read exact source + handler. Replace HTTP, toasts and translations; no DOM or I/O timing.
const { createRequire, registerHooks } = require('node:module')
const { pathToFileURL } = require('node:url')
const assert = require('node:assert/strict')
const path = require('node:path')
const fronts = process.argv.slice(2).map(p => path.resolve(p))
assert.equal(fronts.length, 2)
const file = p => pathToFileURL(p).href
global.window = {}
let response = id => ({ assignmentId: id, status: 'submitted' })
global.fixtureApi = {
  getSubmissionForAssignment: id => response(id),
  submitAssignment: id => response(id)
}
const stub = {
  '@/api/submission.api': 'export const submissionApi = globalThis.fixtureApi',
  './ui': 'export const useUIStore = () => ({ loading: false, setLoading(v){this.loading=v}, showNotification(){} })',
  '@/i18n': 'export const i18n = {global:{t: k => k}}'
}
registerHooks({ resolve(key, context, next) {
  if (Object.hasOwn(stub, key)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stub[key]) }
  if (key === '@/utils/api-handler') return { shortCircuit: true, url: new URL('../utils/api-handler.ts', context.parentURL).href }
  return next(key, context)
}})
async function load(front) {
  const requireFront = createRequire(path.join(front, 'package.json'))
  const { createPinia } = requireFront('pinia')
  const { computed, watch } = requireFront('vue')
  const { useSubmissionStore } = await import(file(path.join(front, 'src/stores/submission.ts')))
  const fresh = () => useSubmissionStore(createPinia())
  const store = fresh()
  const keyed = store.getSubmissionByAssignmentId('1')
  let expired = false, replacements = 0
  watch(() => store.submissions, () => { replacements++ }, { flush: 'sync' })
  const due = computed(() => !store.submissions.get('3') && !expired)
  assert.equal(due.value, true)
  const normal = response
  await store.fetchSubmissionForAssignment('1')
  assert.equal(keyed.value.status, 'submitted')
  response = () => null
  assert.equal(await store.fetchSubmissionForAssignment('1'), true)
  response = () => { throw Error('fixture') }
  assert.equal(await store.fetchSubmissionForAssignment('1'), false)
  assert.equal(await store.submitAssignment('1', {}), null)
  assert.equal(keyed.value.status, 'submitted')
  response = id => ({ assignmentId: id, status: 'graded' })
  await store.submitAssignment('1', {})
  assert.equal(keyed.value.status, 'graded')
  assert.equal(due.value, true)
  expired = true
  assert.equal(due.value, true)
  await store.fetchSubmissionForAssignment('2')
  assert.equal(due.value, false)
  response = normal
  console.log('PASS keyed, null, error, submit, unrelated invalidation; identity changes', replacements)
  return fresh
}
async function batch(store, count) {
  let swaps = 0
  for (let i = 0; i < 20; i++) {
    const prev = count && store.submissions
    await store.fetchSubmissionForAssignment(String(i % 10))
    if (count && prev !== store.submissions) swaps++
  }
  return swaps
}
async function main() {
  const factories = [await load(fronts[0]), await load(fronts[1])]
  for (const n of [10, 200, 500]) {
    const pair = factories.map(f => f())
    for (const store of pair) for (let i = 0; i < n; i++) store.submissions.set(String(i), response(String(i)))
    const swaps = [await batch(pair[0], true), await batch(pair[1], true)]
    assert.deepEqual(swaps, [20, 0])
    const samples = [[], []]
    for (let r = 0; r < 36; r++) {
      for (const j of r % 2 ? [1, 0] : [0, 1]) {
        const start = performance.now()
        await batch(pair[j], false)
        if (r >= 12) samples[j].push(performance.now() - start)
        assert.equal(pair[j].submissions.size, n)
      }
    }
    const median = xs => { xs.sort((a,b) => a-b); return ((xs[11] + xs[12])/2).toFixed(3) }
    console.log('resident', n, 'replaced', ...swaps, 'median ms/20 successes', ...samples.map(median))
  }
}
main().catch(err => { console.error(err); process.exitCode = 1 })
