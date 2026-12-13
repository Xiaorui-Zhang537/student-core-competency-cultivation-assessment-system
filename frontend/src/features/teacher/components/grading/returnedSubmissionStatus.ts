// A confirmed submission status is authoritative. Legacy responses without it
// still use the existing timestamp and deadline fallback.
export function returnedSubmissionStatus(
  fetchedStatus: unknown, submittedAt: unknown, returnedAt: unknown, deadline: unknown, now = Date.now()
): 'submitted' | 'unsubmitted' | 'returned' {
  const status = String(fetchedStatus ?? '').toLowerCase()
  if (status === 'submitted' || status === 'late') return 'submitted'

  const toMs = (value: unknown): number => {
    if (!value) return NaN
    if (typeof value === 'number') return value
    const s = String(value)
    return new Date(s.includes(' ') && !s.includes('T') ? s.replace(' ', 'T') : s).getTime()
  }

  const submittedMs = toMs(submittedAt)
  const returnedMs = toMs(returnedAt)
  if (Number.isFinite(submittedMs) && Number.isFinite(returnedMs) && submittedMs > returnedMs) {
    return 'submitted'
  }

  const deadlineMs = toMs(deadline)
  return Number.isFinite(deadlineMs) && now > deadlineMs ? 'unsubmitted' : 'returned'
}
