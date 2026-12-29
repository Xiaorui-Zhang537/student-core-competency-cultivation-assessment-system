// Exercise the component's setup code with synthetic submissions and deferred HTTP responses.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as nodeModule from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const vue = readFileSync(new URL('../src/features/teacher/components/grading/LiteracyReview.vue', import.meta.url), 'utf8')
const setup = vue.slice(vue.indexOf('const props ='), vue.indexOf('</script>'))
const script = nodeModule.stripTypeScriptTypes
  ? nodeModule.stripTypeScriptTypes(setup)
  : (await import('typescript')).default.transpile(setup, { target: 'ES2022' })

function fixture() {
  const props = { submissionId: '11', source: 'sample', submissionCount: 1, model: 'mock-A', thinking: true }
  const requests = []
  const request = (path, body) => {
    const task = Promise.withResolvers()
    requests.push({ path, body, ...task })
    return task.promise
  }
  let changed, unmount
  const state = runInNewContext(script + '\n;({ load, preview, save, items, message, busy, loaded, dirty, cost })', {
    defineProps: () => props, useI18n: () => ({ locale: { value: 'en' } }),
    ref: value => ({ value }), computed: get => ({ get value() { return get() } }),
    watch: (read, notify) => {
      changed = patch => {
        const before = read()
        Object.assign(props, patch)
        if (read().some((v, i) => v !== before[i])) notify()
      }
    },
    onBeforeUnmount: fn => { unmount = fn },
    api: { get: request, post: request, put: request },
  })
  const record = () => ({ source: props.source, digest: 'sample-digest', revision: props.submissionCount,
    version: 0, items: [] })
  async function loadCurrent() {
    const pending = state.load()
    requests.at(-1).resolve(record())
    await pending
    assert.equal(state.loaded.value, true)
  }
  return { ...state, requests, record, loadCurrent, change: changed, unmount: () => unmount() }
}

test('a slow preview cannot block a same-text resubmission or clear its loading flag', async () => {
  const f = fixture()
  await f.loadCurrent()
  const old = f.preview()
  f.change({ submissionCount: 2 })
  assert.equal(f.busy.value, false)
  const current = f.load()
  assert.equal(f.requests.length, 3)
  f.requests[1].resolve({ items: [{ code: 'old' }] })
  await old
  assert.equal(f.busy.value, true)
  assert.equal(f.items.value.length, 0)
  f.requests[2].resolve(f.record())
  await current
  assert.equal(f.items.value.length, 5)
  assert.equal(f.dirty.value, false)
})

test('switching submissions and back with identical text cannot resurrect an old read or error', async () => {
  const f = fixture()
  const first = f.load()
  const old = f.record()
  f.change({ submissionId: '22' })
  const second = f.load()
  assert.equal(f.requests.at(-1).path, '/ability/teacher/literacy/22')
  f.change({ submissionId: '11' })
  await f.loadCurrent()
  const message = f.message.value
  f.requests[0].resolve({ ...old, items: [{ code: 'old' }] })
  f.requests[1].reject(new Error('obsolete'))
  await Promise.all([first, second])
  assert.equal(f.items.value.length, 5)
  assert.equal(f.message.value, message)
})

test('a model change keeps the draft attributed to its request and requires explicit confirmation', async () => {
  const f = fixture()
  await f.loadCurrent()
  const pending = f.preview()
  f.change({ model: 'mock-B', thinking: false })
  assert.equal(f.requests[1].body.model, 'mock-A')
  f.requests[1].resolve({ items: [{ code: 'A', score: 0 }], usage: {
    modelId: 'mock-A', thinkingRequested: true, complete: true, estimatedCny: 0.002 } })
  await pending
  assert.equal(f.requests.length, 2)
  assert.equal(f.items.value[0].score, 0)
  assert.equal(f.dirty.value, true)
  assert.match(f.cost.value, /mock-A.*Thinking.*0\.002000/)
  const save = f.save()
  assert.equal(f.requests[2].body.revision, 1)
  f.change({ source: 'revised' })
  await f.loadCurrent()
  f.requests[2].resolve({ ...f.record(), version: 1, items: [{ code: 'obsolete' }] })
  await save
  assert.equal(f.items.value.length, 5)
  assert.equal(f.cost.value, '')
  assert.equal(f.message.value, 'Not assessed')
})

test('a mismatched model response does not replace teacher evidence or enable saving', async () => {
  const f = fixture()
  await f.loadCurrent()
  const pending = f.preview()
  f.requests[1].resolve({ items: [], usage: { modelId: 'mock-B', thinkingRequested: true } })
  await pending
  assert.equal(f.dirty.value, false)
  assert.equal(f.items.value.length, 5)
  assert.match(f.message.value, /model/i)
})

test('a save conflict preserves edits and a late result after unmount is ignored', async () => {
  const f = fixture()
  await f.loadCurrent()
  f.dirty.value = true
  const pending = f.save()
  f.requests[1].reject(new Error('version conflict'))
  await pending
  assert.equal(f.message.value, 'version conflict')
  assert.equal(f.dirty.value, true)
  const retry = f.save()
  f.unmount()
  f.requests[2].resolve({ ...f.record(), version: 1, items: [] })
  await retry
  assert.equal(f.dirty.value, true)
})

test('double clicks, unsaved edits and obsolete controls never issue extra requests', async () => {
  const f = fixture()
  f.change({ thinking: false })
  await f.loadCurrent()
  const first = f.preview()
  await f.preview()
  f.requests[1].resolve({ items: [{ code: 'A' }], usage: {
    modelId: 'mock-A', thinkingRequested: false, complete: false } })
  await first
  assert.match(f.cost.value, /Standard.*Cost pending/)
  await f.preview()
  f.change({ submissionCount: 2 })
  await f.save()
  await f.preview()
  assert.equal(f.requests.length, 2)
})
