import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const view = readFileSync(new URL('../src/features/student/views/CourseDetailView.vue', import.meta.url), 'utf8')
const source = view.slice(view.indexOf('async function loadStudentProgress('), view.indexOf('async function fetchCourseProgress('))
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
const api = readFileSync(new URL('../src/api/lesson.api.ts', import.meta.url), 'utf8')
assert.match(api, /getMyCourseProgressSummary\(courseId: string\)[\s\S]+?return api\.get\(`\/lessons\/course\/\$\{courseId\}\/student-progress`, \{ params: \{ view: 'map' \} \}\)/)
assert.match(api, /getStudentCourseProgressList\(courseId: string, studentId\?: string\)[\s\S]+?return api\.get\(`\/lessons\/course\/\$\{courseId\}\/student-progress`, \{ params \}\)/)
const clone = v => JSON.parse(JSON.stringify(v))
function harness(request) {
  const calls = []
  const context = vm.createContext({
    courseLoadCurrent: true, progressMap: { value: { old: 12 } }, lessonProgressReady: { value: false },
    lessonApi: {
      getMyCourseProgressSummary: (...args) => { calls.push(args); return request() },
      getStudentCourseProgressList: () => { throw Error('Unexpected retry or full route') },
    }
  })
  vm.runInContext(compiled, context)
  return { context, calls, run: () => context.loadStudentProgress('7') }
}

test('compact and legacy full/old-backend values, rounding and nulls produce the same map', async () => {
  const compact = [{ lessonId: 3, progress: 99.5 }, { lessonId: 4, progress: null }, { lessonId: 5, progress: 49.49 }]
  for (const rows of [compact, { data: compact.map(r => ({ ...r, notes: 'unused fixture', studentId: 7 })) }]) {
    const { context, calls, run } = harness(async () => rows)
    await run()
    assert.deepEqual(calls, [['7']])
    assert.deepEqual(clone(context.progressMap.value), { 3: 100, 4: 0, 5: 49 })
    assert.equal(context.lessonProgressReady.value, true)
  }
})
test('empty success or any read failure settles once without retry', async () => {
  for (const response of [async () => [], ...[0, 404, 503].map(code=>async () => { throw { code } })]) {
    const { context, calls, run } = harness(response)
    await run()
    assert.deepEqual(calls, [['7']]); assert.deepEqual(clone(context.progressMap.value), {})
    assert.equal(context.lessonProgressReady.value, true)
  }
})
test('pending old course completion or failure cannot write map/readiness after leaving', async () => {
  for (const outcome of ['resolve','reject']) {
    let settle
    const { context, calls, run } = harness(() => new Promise((resolve,reject) => { settle=outcome==='resolve'?resolve:reject }))
    const pending=run()
    assert.deepEqual(calls,[['7']]); assert.equal(context.lessonProgressReady.value,false)
    context.courseLoadCurrent=false
    settle([{lessonId:1,progress:100}])
    await pending
    assert.deepEqual(clone(context.progressMap.value),{old:12}); assert.equal(context.lessonProgressReady.value,false)
  }
})
