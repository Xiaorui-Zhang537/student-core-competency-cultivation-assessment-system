import { ref } from 'vue'
import { fileApi } from '@/api/file.api'

export type LibraryState = 'loading' | 'ready' | 'error'

// Keep each library's confirmation and retry independent of the rest of the course page.
export function useCourseLibrary(purpose: 'course_material' | 'course_video', activeId: () => string | number | undefined) {
  const files = ref<any[]>([])
  const state = ref<LibraryState>('loading')
  let version = 0

  async function refresh() {
    const id = activeId()
    if (!id) return false
    const request = ++version
    state.value = 'loading'
    try {
      const result: unknown = await fileApi.getRelatedFiles(purpose, id)
      const rows = result && typeof result === 'object' && 'data' in result ? result.data : result
      if (!Array.isArray(rows) || !rows.every(row => row && ((typeof row.id === 'string' || typeof row.id === 'number') && Number.isSafeInteger(Number(row.id)) && Number(row.id) > 0))) throw new Error('Invalid course file list')
      if (activeId() !== id || version !== request) return false
      files.value = rows
      state.value = 'ready'
      return true
    } catch (error) {
      if (activeId() === id && version === request) state.value = 'error'
      throw error
    }
  }

  // Display-only callers recover in this section. Mutation follow-up must observe a failed refresh.
  async function load() {
    try { await refresh() } catch { /* section shows its retry action */ }
  }

  return { files, state, refresh, load, retry: () => state.value === 'error' && load() }
}
