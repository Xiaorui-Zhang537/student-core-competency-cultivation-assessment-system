/** 教师对比模式：只展示当前课程的作业，复用同一课程的请求和已加载选项。 */
import { computed, shallowRef, watch, type Ref } from 'vue'
import { assignmentApi } from '@/api/assignment.api'

export interface AssignmentOptionItem {
  id: string
  title: string
}

export function useCourseAssignmentsOptions(selectedCourseId: Ref<string | null>, enabled: Ref<boolean>) {
  const resolved = shallowRef<{ courseId: string; options: AssignmentOptionItem[] }>()
  const cache = new Map<string, AssignmentOptionItem[]>()
  const pending = new Map<string, Promise<AssignmentOptionItem[]>>()

  function load(courseId: string) {
    const cached = cache.get(courseId)
    if (cached) return Promise.resolve(cached)
    const previous = pending.get(courseId)
    if (previous) return previous

    const request = assignmentApi.getAssignmentsByCourse(courseId, { page: 1, size: 1000 })
      .then((res: any) => {
        const items = res?.data?.items?.items ?? res?.data?.items ?? res?.items ?? []
        const options = (Array.isArray(items) ? items : []).map((it: any) => ({
          id: String(it.id),
          title: it.title || `#${it.id}`,
        }))
        cache.set(courseId, options)
        return options
      })
      .finally(() => pending.delete(courseId))
    pending.set(courseId, request)
    return request
  }

  watch([selectedCourseId, enabled], async ([courseId, active], _, onCleanup) => {
    resolved.value = undefined
    if (!active || !courseId) return
    let current = true
    onCleanup(() => { current = false })
    try {
      const options = await load(courseId)
      if (current) resolved.value = { courseId, options }
    } catch {
      // 不缓存失败；下次进入该课程或重新开启对比时可重试。
    }
  }, { immediate: true })

  const assignmentOptions = computed(() => {
    const current = resolved.value
    return enabled.value && current && current.courseId === selectedCourseId.value ? current.options : []
  })
  return { assignmentOptions }
}
