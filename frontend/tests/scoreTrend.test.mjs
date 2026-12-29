import assert from 'node:assert/strict'
import test from 'node:test'
import { projectScoreTrend } from '../src/features/student/utils/scoreTrend.ts'

test('only visible grades with an assignment contribute; later equal times win', () => {
  const date = '2030-09-21T08:00:00Z'
  const list = [
    null, undefined,
    { assignmentId: 99, score: 95 },
    { assignmentId: 0, status: 'published' },
    { assignmentId: '1', gradedAt: date, score: 64 },
    { assignment: { id: 1 }, gradedAt: date, score: 0, percentage: 94 },
    { submissionId: 2, isPublished: true, updated_at: date, percentage: '70' },
    { assignmentId: 2, status: 'published', updatedAt: '2029-01-01', score: 77 },
  ]
  assert.deepEqual(projectScoreTrend(list), [{ x: '2030-09-21', y: 0 }, { x: '2030-09-21', y: 70 }])
})

test('createdAt only selects the winner; chart dates use epoch when absent', () => {
  const list = [
    { assignmentId: 5, status: 'published', updatedAt: '2030-01-01', score: 40 },
    { assignmentId: 6, gradedAt: '2029-01-01', score: 50 },
    { assignmentId: 5, isPublished: true, createdAt: '2031-01-01', percentage: '88' },
  ]
  assert.deepEqual(projectScoreTrend(list), [{ x: '', y: 88 }, { x: '2029-01-01', y: 50 }])
})

test('invalid timestamps retain the first row and stable comparator behavior', () => {
  const list = [
    { assignmentId: 4, gradedAt: 'invalid', score: 8 },
    { assignmentId: 4, gradedAt: '2030-01-01', score: 99 },
    { assignmentId: 5, isPublished: true, updated_at: 5000, score: 'not a number' },
    { assignmentId: 5, gradedAt: 'invalid', score: 89 },
  ]
  assert.deepEqual(projectScoreTrend(list), [{ x: 'invalid', y: 8 }, { x: '5000', y: 0 }])
  for (const empty of [[], null, undefined]) assert.deepEqual(projectScoreTrend(empty), [])
})
