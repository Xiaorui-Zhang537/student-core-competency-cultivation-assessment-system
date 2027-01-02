import type { StudentDashboardData } from '@/types/student'
import type { Submission } from '@/types/submission'

type Assignments = StudentDashboardData['upcomingAssignments']

function hasSubmitted(submission: Submission | null): boolean {
  if (!submission) return false
  const status = String(submission.status || '').toUpperCase()
  return ['SUBMITTED', 'LATE', 'GRADED'].includes(status) ||
    !!String(submission.content || '').trim() ||
    (Array.isArray(submission.fileIds) && submission.fileIds.length > 0) || !!submission.submittedAt
}

/** Check only this aggregate's IDs. Never interpret a failed lookup as a missing submission. */
export async function confirmUpcomingAssignments(
  rows: Assignments,
  read: (id: string) => Promise<Submission | null>,
): Promise<Assignments> {
  const ids = [...new Set(rows.map(row => String(row.id ?? '').trim()).filter(Boolean))]
  const submitted = new Set<string>()
  await Promise.all(ids.map(async id => {
    if (hasSubmitted(await read(id))) submitted.add(id)
  }))
  return rows.filter(row => !submitted.has(String(row.id ?? '').trim()))
}
