// The Center and Bell share the most recent selection for this router. A written
// receipt still completes in the store even when that selection is no longer current.
import { onBeforeUnmount } from 'vue'
import { useRouter, type Router } from 'vue-router'
import { useNotificationsStore } from '@/stores/notifications'

type Receipt = ReturnType<ReturnType<typeof useNotificationsStore>['markAsRead']>
type Scope = { latest?: symbol; pending: Map<string, { session: string | null; receipt: Receipt }> }
const byRouter = new WeakMap<Router, Scope>()

export function useNotificationOpenIntent() {
  const router = useRouter()
  const store = useNotificationsStore()
  const scope: Scope = byRouter.get(router) ?? { pending: new Map() }
  byRouter.set(router, scope)
  let mine: symbol | undefined
  const invalidate = () => { if (scope.latest === mine) scope.latest = undefined }
  onBeforeUnmount(invalidate)

  async function prepare(id: string, unread: boolean) {
    const own = Symbol()
    scope.latest = mine = own
    const route = router.currentRoute.value
    const session = localStorage.getItem('token')
    let outcome: Awaited<Receipt> = 'confirmed'
    if (unread) {
      let entry = scope.pending.get(id)
      if (!entry || entry.session !== session) {
        entry = { session, receipt: store.markAsRead(id) }
        scope.pending.set(id, entry)
      }
      try { outcome = await entry.receipt }
      finally { if (scope.pending.get(id) === entry) scope.pending.delete(id) }
    }
    return own === scope.latest && route === router.currentRoute.value && session === localStorage.getItem('token')
      ? outcome : 'inactive'
  }
  return { prepare, invalidate }
}
