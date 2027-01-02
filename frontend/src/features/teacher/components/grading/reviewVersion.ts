function validId(id: unknown) {
  return typeof id === 'string' ? /^[1-9][0-9]*$/.test(id)
    : typeof id === 'number' && Number.isSafeInteger(id) && id > 0
}

// Bind the review to what the teacher loaded. Never refresh only the count on retry.
export function reviewVersion(id: unknown, count: unknown) {
  if ((id == null || id === '') && count == null) return {}
  if (!validId(id) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > 2147483647) {
    throw new Error('Invalid submission revision')
  }
  return { submissionId: String(id), submissionCount: count }
}

// Capture all four fields before the first lookup, even when a draft must be created.
export function returnTarget(student: unknown, assignment: unknown, id: unknown, count: unknown) {
  if (!validId(student) || !validId(assignment)) throw new Error('Invalid grade target')
  return { studentId: String(student), assignmentId: String(assignment), ...reviewVersion(id, count) }
}
