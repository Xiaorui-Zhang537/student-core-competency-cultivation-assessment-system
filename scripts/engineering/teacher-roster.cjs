// Shared synthetic data + isolated Vue row derivation. Only run the pinned, trusted trees.
// NODE_ENV=production node teacher-roster.cjs before/frontend after/frontend
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

function fixture(n) {
  const assignment = { id: 71, title: 'Fixture', courseId: 51, courseName: 'Class 51', dueDate: '2099-01-01T16:00:00' }
  const roster = [], submissions = [], grades = [], expected = []
  // Cases 1..10: submitted, absent, published, returned, expired, resubmitted,
  // published without submission, returned without submission (open/expired), late.
  const statuses = ['submitted', 'unsubmitted', 'graded', 'returned', 'unsubmitted',
    'submitted', 'graded', 'returned', 'unsubmitted', 'submitted']
  for (let i = 1; i <= n; i++) {
    const k = (i - 1) % 10 + 1
    const studentId = 1000 + i
    const name = 'Learner ' + String(i).padStart(4, '0')
    roster.push({ id: studentId, name })
    expected.push([name, statuses[k - 1], k === 10])
    if ([1, 3, 4, 5, 6, 10].includes(k)) {
      submissions.push({
        id: 2000 + i, studentId, studentName: 'Alias ' + i, assignmentId: 71, status: 'submitted',
        isLate: k === 10, submittedAt: k === 6 ? '2026-11-03T11:00:00' : '2026-11-01T12:00:00'
      })
    }
    if ([3, 4, 5, 6, 7, 8, 9].includes(k)) {
      grades.push({
        id: 3000 + i, studentId, status: [3, 7].includes(k) ? 'published' : 'returned',
        updatedAt: '2026-11-02T12:00:00', resubmitUntil: [5, 6, 9].includes(k) ? '2000-01-01T00:00:00' : '2099-02-01T00:00:00'
      })
    }
  }
  // The API summary is distinct from the teacher's derived filters.
  const stats = { totalEnrolled: n, submittedCount: submissions.length, unsubmittedCount: n - submissions.length }
  return { assignment, roster: { items: roster }, submissions: { items: submissions.reverse() },
    grades: { items: grades.reverse() }, stats, expected }
}
module.exports = fixture

// Run just the pinned snapshot declarations, derived rows, pagination and page clamp.
// No HTTP, JSON decoding, DTO normalisation, UI rendering or browser timing.
function load(front, blob) {
  const local = createRequire(path.resolve(front, 'package.json'))
  const vue = local('vue')
  const ts = local('typescript')
  const src = readFileSync(path.resolve(front, 'src/features/teacher/views/AssignmentSubmissionsView.vue'), 'utf8')
  const hash = createHash('sha1').update('blob ' + Buffer.byteLength(src) + '\0' + src).digest('hex')
  assert.equal(hash, blob)
  const slice = (from, to) => {
    const start = src.indexOf(from), end = src.indexOf(to, start)
    assert.ok(start >= 0 && end > start)
    return src.slice(start, end)
  }
  const code = slice('const submissions =', 'const statusOptions =')
    + slice('function parseDateLoose', 'function formatDate')
    + slice('const allRows =', 'const syncDebouncedSearch =')
    + 'return { submissions, students, gradesByStudent, displayRows, allRows, totalRows }'
  const js = ts.transpile(code, { target: ts.ScriptTarget.ES2022 })
  const state = Function('ref', 'shallowRef', 'computed', 'watch', js)(vue.ref, vue.shallowRef, vue.computed, vue.watch)
  return { state, vue }
}
async function bench() {
  assert.equal(process.env.NODE_ENV, 'production')
  const pair = [load(process.argv[2], '62d4e2e23d830ffabaa697d9db2333082ab77122'),
    load(process.argv[3], 'cf05499f3d42af41d5b8a577d890e1c70a17825c')]
  for (const n of [10, 200, 501]) {
    const { submissions, roster, grades, expected } = fixture(n)
    const input = JSON.stringify([submissions.items, roster.items.map(u => ({ id: String(u.id), name: u.name, avatar: '' })),
      Object.fromEntries(grades.items.map(g => [g.studentId, g]))])
    const samples = [[], []]
    const counts = []
    for (let round = 0; round < 60; round++) {
      for (const i of round % 2 ? [1, 0] : [0, 1]) {
        const { state: s, vue } = pair[i]
        const [rows, students, byId] = JSON.parse(input)
        // Distinguish successive replacements even when sizes match.
        students[0].name += ' #' + round
        const start = performance.now()
        s.submissions.value = rows
        s.students.value = students
        s.gradesByStudent.value = byId
        await vue.nextTick()
        const visible = s.displayRows.value
        const elapsed = performance.now() - start
        if (round >= 12) samples[i].push(elapsed)
        assert.equal(s.totalRows.value, n)
        assert.equal(visible[0].displayName, students[0].name)
        if (round === 0) {
          assert.deepEqual(s.allRows.value.map(r => [r.displayName, r.status, r.isLate]),
            expected.map(([name, ...tail], j) => [j ? name : students[0].name, ...tail]))
          const entries = [...s.submissions.value, ...s.students.value, ...Object.values(s.gradesByStudent.value)]
          counts.push(entries.filter(vue.isProxy).length)
          assert.equal(counts[i], i ? 0 : entries.length)
        }
      }
    }
    const median = xs => { xs.sort((a, b) => a - b); return ((xs[23] + xs[24]) / 2).toFixed(3) }
    console.log('PASS', n, 'proxied entries', ...counts, 'median ms', ...samples.map(median))
  }
}
if (require.main === module) bench().catch(error => { console.error(error); process.exitCode = 1 })
