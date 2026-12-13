import assert from 'node:assert/strict'
import test from 'node:test'
import { returnedSubmissionStatus } from '../src/features/teacher/components/grading/returnedSubmissionStatus.ts'

test('confirmed resubmissions are reviewable despite inconsistent timestamp formats', () => {
  const earlier = Date.parse('2026-12-01T13:00:00Z')
  const later = Date.parse('2026-12-01T20:00:00Z')
  assert.equal(returnedSubmissionStatus('submitted', earlier, later, null, later), 'submitted')
  assert.equal(returnedSubmissionStatus('late', '', '', later - 1, later), 'submitted')
})

test('returned or legacy data retain the existing date and deadline fallbacks', () => {
  const now = Date.parse('2026-12-01T20:00:00Z')
  assert.equal(returnedSubmissionStatus('returned', now - 5, now - 1, now + 1, now), 'returned')
  assert.equal(returnedSubmissionStatus('returned', now - 5, now - 1, now - 1, now), 'unsubmitted')
  assert.equal(returnedSubmissionStatus(undefined, now - 1, now - 5, now + 1, now), 'submitted')
  assert.equal(returnedSubmissionStatus(undefined, null, null, null, now), 'returned')
})
