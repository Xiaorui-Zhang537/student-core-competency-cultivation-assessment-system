// Bind the review to what the teacher loaded. Never refresh only the count on retry.
export function reviewVersion(id: unknown, count: unknown) {
  if ((id == null || id === '') && count == null) return {}
  const validId = typeof id === 'string' ? /^[1-9][0-9]*$/.test(id)
    : typeof id === 'number' && Number.isSafeInteger(id) && id > 0
  if (!validId || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1 || count > 2147483647) {
    throw new Error('Invalid submission revision')
  }
  return { submissionId: String(id), submissionCount: count }
}
