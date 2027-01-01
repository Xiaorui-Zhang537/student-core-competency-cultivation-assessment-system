import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewVersion, returnTarget } from '../src/features/teacher/components/grading/reviewVersion.ts'

test('reviews identify the exact displayed revision without rounding string IDs', () => {
  assert.deepEqual(reviewVersion(5, 1), { submissionId: '5', submissionCount: 1 })
  const id = '9007199254740993'
  assert.deepEqual(reviewVersion(id, 2), { submissionId: id, submissionCount: 2 })
})

test('only a genuinely absent submission omits both fields', () => {
  assert.deepEqual(reviewVersion('', undefined), {})
  assert.deepEqual(reviewVersion(null, null), {})
  for (const id of ['', null, 0, true, ' 1', [], 9007199254740992]) assert.throws(() => reviewVersion(id, 1))
  for (const count of [null, undefined, true, [1], 0, -1, '1', 1.5, NaN, 2147483648]) {
    assert.throws(() => reviewVersion('1', count))
  }
})

test('returns keep the displayed version when a grade ID survives resubmission', () => {
  const row = { student: '9007199254740993', assignment: 3, id: '17', count: 1 }
  const target = returnTarget(row.student, row.assignment, row.id, row.count)
  row.count++
  assert.deepEqual(target, { studentId: row.student, assignmentId: '3', submissionId: '17', submissionCount: 1 })
  assert.deepEqual(returnTarget(11, 3, '', null), { studentId: '11', assignmentId: '3' })
  assert.throws(() => returnTarget(11, 3, '17', undefined))
  assert.throws(() => returnTarget(undefined, 3, '17', 1))
  assert.throws(() => returnTarget(11, 0, '17', 1))
})
