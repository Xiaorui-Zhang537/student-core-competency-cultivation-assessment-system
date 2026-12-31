import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewVersion } from '../src/features/teacher/components/grading/reviewVersion.ts'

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
