import { computed, inject, provide, shallowReactive, watch, type InjectionKey, type Ref } from 'vue'

// Modal visibility is temporary; never change the teacher's own dock setting.
const dockHolds: InjectionKey<Set<symbol>> = Symbol('teacher-modal-dock-holds')

export function provideTeacherModalDock() {
  const holds = shallowReactive(new Set<symbol>())
  provide(dockHolds, holds)
  return computed(() => holds.size > 0)
}

export function useTeacherModalDock(open: Readonly<Ref<boolean>>) {
  const holds = inject(dockHolds, null)
  if (!holds) return
  const owner = Symbol('teacher-modal')
  watch(open, (visible, _, onCleanup) => {
    if (!visible) return
    holds.add(owner)
    // Vue runs this on close and when the route component is unmounted.
    onCleanup(() => { holds.delete(owner) })
  }, { immediate: true })
}
