// One course-detail instance shares four read slots, including retries and overlapping refreshes.
interface MaterialRow {
  id: string | number
  _materialVisit: number
  _materialCourse: string
  _materialState: 'loading' | 'error' | 'ready'
  _materialFiles: { id: string | number }[]
  _materialFileIds: number[]
}

export function createLessonMaterialReader(
  getFiles: (id: string) => Promise<unknown>,
  isCurrent: (row: MaterialRow) => boolean,
) {
  let active = 0
  const waiting: Array<() => void> = []
  return async (row: MaterialRow) => {
    if (!isCurrent(row)) return
    row._materialState = 'loading'
    if (active < 4) ++active
    else await new Promise<void>(resolve => waiting.push(resolve))
    try {
      if (!isCurrent(row)) return
      const res = await getFiles(String(row.id))
      if (!isCurrent(row)) return
      const files = res && typeof res === 'object' && 'data' in res ? res.data : res
      if (!Array.isArray(files) || !files.every(f => f && (typeof f.id === 'number' || typeof f.id === 'string') && Number.isSafeInteger(Number(f.id)) && Number(f.id) > 0)) {
        throw new Error('Invalid lesson materials')
      }
      row._materialFiles = files
      row._materialFileIds = files.map(f => Number(f.id))
      row._materialState = 'ready'
    } catch {
      if (isCurrent(row)) row._materialState = 'error'
    } finally {
      const next = waiting.shift()
      if (next) next()
      else --active
    }
  }
}
