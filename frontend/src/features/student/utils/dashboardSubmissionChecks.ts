/** Within one dashboard mount, share pending lookups and retry failures on the next refresh. */
export function createDashboardSubmissionChecks(check: (assignmentId: string) => Promise<boolean>) {
  const completed = new Set<string>()
  const inFlight = new Map<string, Promise<void>>()

  return async (assignments: readonly { id?: string | number | null }[] | null | undefined) => {
    const ids = new Set((Array.isArray(assignments) ? assignments : [])
      .map(row => String(row?.id ?? '').trim())
      .filter(Boolean))
    const checks: Promise<void>[] = []
    for (const id of ids) {
      if (completed.has(id)) continue
      let pending = inFlight.get(id)
      if (!pending) {
        pending = Promise.resolve()
          .then(() => check(id))
          .then(ok => { if (ok) completed.add(id) }, () => { /* retry on a future refresh */ })
          .finally(() => { inFlight.delete(id) })
        inFlight.set(id, pending)
      }
      checks.push(pending)
    }
    await Promise.all(checks)
  }
}
