import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { notificationAPI, type Notification, type NotificationStats } from '@/api/notification.api'
import type { PaginatedResponse } from '@/types/api'

export const useNotificationsStore = defineStore('notifications', () => {
  // 状态
  const notifications = ref<Notification[]>([])
  const currentNotification = ref<Notification | null>(null)
  const stats = ref<NotificationStats>({
    totalCount: 0,
    unreadCount: 0,
    todayCount: 0,
    typeDistribution: {}
  })
  const loading = ref(false)
  const error = ref<string | null>(null)
  // 全部已读后，短时间内避免后端旧计数回弹角标
  let unreadZeroGuard: { until: number } | undefined
  
  // 分页信息
  const pagination = ref({
    page: 1,
    size: 20,
    total: 0,
    totalPages: 0
  })

  // 过滤器
  const filters = ref({
    type: '',
    isRead: undefined as boolean | undefined,
    priority: ''
  })

  // 计算属性
  const unreadCount = computed(() => stats.value.unreadCount)

  const hasUnread = computed(() => unreadCount.value > 0)

  // 两个接口按发起顺序共享未读水位。已应用的响应或新增未读推送
  // 会淘汰更早的未读快照；仅发起或失败的查询不推进水位。
  let requestSeq = 0
  let appliedUnread = 0
  let appliedStats = 0
  const sessionGuard = () => {
    const session = localStorage.getItem('token')
    return () => localStorage.getItem('token') === session
  }
  const beginCountRequest = () => ({ seq: ++requestSeq, sameSession: sessionGuard() })

  const setUnreadCountGuarded = (next: number, seq: number) => {
    if (seq < appliedUnread) return
    const value = Math.max(0, Number(next || 0))
    const now = Date.now()
    const current = Math.max(0, Number(stats.value.unreadCount || 0))
    if (unreadZeroGuard && now < unreadZeroGuard.until && current === 0 && value > 0) {
      return
    }
    appliedUnread = seq
    stats.value.unreadCount = value
  }

  type ListQuery = NonNullable<Parameters<typeof notificationAPI.getMyNotifications>[0]>
  type FetchNotificationsMode = boolean | {
    resetPage?: boolean
    append?: boolean
    page?: number
    size?: number
  }

  let listGeneration = 0
  let activeListQuery: ListQuery | undefined
  type MutationRead = {
    sameSession: () => boolean
    afterDelete?: boolean
    repeated?: boolean
    pageCorrected?: boolean
  }
  let unreadArrivalEpoch = 0
  let listMutationEpoch = 0
  let failedRead: { query: ListQuery; append: boolean; mutation?: MutationRead } | null = null
  const hasListPage = ref(false)

  // 行与分页信息只在同一请求成功后一起替换。
  const readList = async (query: ListQuery, append: boolean, resetPage: boolean, mutation?: MutationRead): Promise<void> => {
    activeListQuery = query
    const snapshotEpoch = () => mutation?.afterDelete ? listMutationEpoch : unreadArrivalEpoch
    const epoch = snapshotEpoch()
    const generation = append && !resetPage ? listGeneration : ++listGeneration
    if (resetPage) {
      notifications.value = []
      hasListPage.value = false
    }
    failedRead = null
    loading.value = true
    error.value = null

    try {
      const data = await notificationAPI.getMyNotifications(query) as unknown as PaginatedResponse<Notification>
      if (generation !== listGeneration || mutation?.sameSession() === false) return
      // 写后刷新期间有后续变动时，不能用旧快照覆盖；每次操作最多自动重读一次。
      if (mutation && snapshotEpoch() !== epoch) {
        if (mutation.repeated) throw new Error('通知在加载期间发生变化，请重试')
        return readList(query, false, false, { ...mutation, repeated: true })
      }
      if (!Array.isArray(data?.items) || !(data.page > 0 && data.size > 0 && data.total >= 0 && data.totalPages >= 0)) {
        throw new Error('通知分页响应无效')
      }
      if (mutation?.afterDelete) {
        const lastPage = Math.max(1, data.totalPages)
        if ((query.page ?? 1) > lastPage) {
          if (mutation.pageCorrected) throw new Error('通知页数已变化，请重试')
          return readList({ ...query, page: lastPage }, false, false, { ...mutation, pageCorrected: true })
        }
      }
      if (append) notifications.value.push(...data.items)
      else notifications.value = data.items
      pagination.value = { page: data.page, size: data.size, total: data.total, totalPages: data.totalPages }
      hasListPage.value = true
    } catch (err: any) {
      if (generation !== listGeneration || mutation?.sameSession() === false) return
      console.error('获取通知列表失败:', err)
      failedRead = { query, append, mutation }
      error.value = err.message || '获取通知列表失败'
    } finally {
      if (generation === listGeneration) loading.value = false
    }
  }

  const fetchNotifications = (mode: FetchNotificationsMode = true) => {
    const options = typeof mode === 'boolean' ? { resetPage: mode, append: !mode } : mode
    const query = {
      page: options.page ?? (options.resetPage ? 1 : pagination.value.page),
      size: options.size ?? pagination.value.size,
      type: filters.value.type || undefined,
      isRead: filters.value.isRead,
      priority: filters.value.priority || undefined
    }
    return readList(query, !!options.append, !!options.resetPage)
  }

  const retryList = () => {
    if (!failedRead || loading.value) return
    if (failedRead.mutation?.sameSession() === false) {
      failedRead = null
      error.value = null
      return
    }
    const mutation = failedRead.mutation
    return readList(failedRead.query, failedRead.append, false, mutation && { sameSession: mutation.sameSession, afterDelete: mutation.afterDelete })
  }

  // 详情与铃铛/列表可以同时请求；详情页自行维护其加载和重试状态。
  const fetchNotificationDetail = async (notificationId: string, isCurrent: () => boolean = () => true) => {
    currentNotification.value = null
    const response = await notificationAPI.getNotification(notificationId)
    if (isCurrent()) currentNotification.value = response
    return response
  }

  // 标记为已读
  const markAsRead = async (notificationId: string) => {
    const sameSession = sessionGuard()
    try {
      const unreadBefore = Number(stats.value.unreadCount || 0)
      let localReduced = 0
      await notificationAPI.markAsRead(notificationId)
      if (!sameSession()) return
      
      ++listMutationEpoch
      // 更新本地状态
      const notification = notifications.value.find(n => n.id === notificationId)
      if (notification) {
        const wasUnread = !notification.isRead
        notification.isRead = true
        if (wasUnread) {
          localReduced += 1
          stats.value.unreadCount = Math.max(0, Number(stats.value.unreadCount || 0) - 1)
        }
      }
      
      if (currentNotification.value?.id === notificationId) {
        const wasUnreadCurrent = !currentNotification.value.isRead
        currentNotification.value.isRead = true
        // 详情页直接操作时，列表项可能不在当前页，仍需立即更新角标
        if (wasUnreadCurrent && !notification) {
          localReduced += 1
          stats.value.unreadCount = Math.max(0, Number(stats.value.unreadCount || 0) - 1)
        }
      }

      // 这两个刷新在首次 await 前同步领取序号；只校正本次刷新产生的回弹。
      const refresh = Promise.allSettled([fetchStats(), fetchUnreadCount()])
      const lastOwnRequest = requestSeq
      await refresh
      if (!sameSession() || appliedUnread > lastOwnRequest) return
      // 防止后端短暂延迟导致已读后角标回弹
      const optimisticTarget = Math.max(0, unreadBefore - localReduced)
      stats.value.unreadCount = Math.min(Number(stats.value.unreadCount || 0), optimisticTarget)
      
    } catch (err: any) {
      if (!sameSession()) return
      console.error('标记已读失败:', err)
      throw err
    }
  }

  // 只在写请求等待确认期间屏蔽重复点击；新推送仍可发起下一次全部已读。
  const bulkWritePending = ref(false)
  let pendingBulkSession: (() => boolean) | undefined

  // 全部标记为已读
  const markAllAsRead = async () => {
    if (pendingBulkSession?.()) return
    const sameSession = sessionGuard()
    pendingBulkSession = sameSession
    bulkWritePending.value = true
    try {
      try {
        await notificationAPI.markAllAsRead()
      } finally {
        if (pendingBulkSession === sameSession) {
          pendingBulkSession = undefined
          bulkWritePending.value = false
        }
      }
      if (!sameSession()) return
      
      ++listMutationEpoch
      // 更新本地状态
      notifications.value.forEach(notification => {
        notification.isRead = true
      })
      if (currentNotification.value) currentNotification.value.isRead = true
      stats.value.unreadCount = 0
      const guard = { until: Date.now() + 8000 }
      unreadZeroGuard = guard
      // 已读状态会改变筛选结果的成员和总数；从第一页重新查询，保留筛选与每页条数。
      const query = activeListQuery
      const filteredPage = query?.isRead !== undefined ? readList({ ...query, page: 1 }, false, true, { sameSession }) : undefined

      await Promise.allSettled([fetchStats(), fetchUnreadCount()])
      // 新未读推送会解除保护，下一次全部已读会替换它。只收尾本次操作。
      if (sameSession() && unreadZeroGuard === guard) stats.value.unreadCount = 0
      await filteredPage
      
    } catch (err: any) {
      console.error('全部标记已读失败:', err)
      throw err
    }
  }

  // 同一会话内只锁定正在删除的那一行，不影响其它通知。
  const pendingDeletes = ref(new Map<string, () => boolean>())
  const isDeletePending = (id: string) => pendingDeletes.value.get(id)?.() === true
  const deleteNotification = async (notificationId: string): Promise<boolean> => {
    if (isDeletePending(notificationId)) return false
    const sameSession = sessionGuard()
    pendingDeletes.value.set(notificationId, sameSession)
    try {
      const unreadBefore = Number(stats.value.unreadCount || 0)
      await notificationAPI.deleteNotification(notificationId)
      if (!sameSession()) return false

      // 同一条通知可能同时保存在列表和详情里。按列表的当前状态判断，
      // 不在当前页才使用缓存详情；只移除一个未读数。
      const index = notifications.value.findIndex(n => n.id === notificationId)
      const detail = currentNotification.value?.id === notificationId ? currentNotification.value : null
      const removed = index >= 0 ? notifications.value[index] : detail
      const localReduced = removed && !removed.isRead ? 1 : 0
      if (index >= 0) notifications.value.splice(index, 1)
      if (detail) currentNotification.value = null
      if (localReduced) {
        stats.value.unreadCount = Math.max(0, Number(stats.value.unreadCount || 0) - 1)
      }

      // 只在服务端确认删除后，重读当前筛选的实际分页。列表失败单独重试 GET，
      // 不撤销已确认的删除，也不阻塞成功提示。
      ++listMutationEpoch
      if (activeListQuery) {
        hasListPage.value = false // 保留其余可见行，但不展示已失效的总数和页码。
        void readList(activeListQuery, false, false, { sameSession, afterDelete: true })
      }

      const refresh = Promise.allSettled([fetchStats(), fetchUnreadCount()])
      const lastOwnRequest = requestSeq
      await refresh
      if (!sameSession()) return false
      if (appliedUnread <= lastOwnRequest) {
        const optimisticTarget = Math.max(0, unreadBefore - localReduced)
        stats.value.unreadCount = Math.min(Number(stats.value.unreadCount || 0), optimisticTarget)
      }
      return true
    } catch (err: any) {
      if (!sameSession()) return false
      throw err
    } finally {
      if (pendingDeletes.value.get(notificationId) === sameSession) pendingDeletes.value.delete(notificationId)
    }
  }

  // 获取统计信息
  const fetchStats = async () => {
    try {
      const { seq, sameSession } = beginCountRequest()
      const response: any = await notificationAPI.getNotificationStats()
      if (!sameSession()) return
      const total = (response?.totalCount ?? response?.total ?? response?.count ?? 0)
      const unread = (response?.unreadCount ?? response?.unread ?? response?.unread_count ?? 0)
      const today = (response?.todayCount ?? response?.today ?? 0)
      const dist = (response?.byType ?? response?.typeDistribution ?? {}) as Record<string, number>
      // 更新的单项计数不应阻止其余统计字段刷新。
      if (seq > appliedStats) {
        appliedStats = seq
        stats.value.totalCount = Number(total)
        stats.value.todayCount = Number(today)
        stats.value.typeDistribution = dist
      }
      setUnreadCountGuarded(Number(unread), seq)
    } catch (err: any) {
      console.error('获取通知统计失败:', err)
    }
  }

  // 获取未读数量
  const fetchUnreadCount = async () => {
    try {
      const { seq, sameSession } = beginCountRequest()
      const response: any = await notificationAPI.getUnreadCount()
      if (!sameSession()) return
      const unread = (response?.unreadCount ?? response?.unread ?? response?.count ?? 0)
      setUnreadCountGuarded(Number(unread), seq)
    } catch (err: any) {
      console.error('获取未读数量失败:', err)
    }
  }

  // 清除过滤器
  const clearFilters = () => {
    filters.value = {
      type: '',
      isRead: undefined,
      priority: ''
    }
    fetchNotifications(true)
  }

  // 加载更多
  const loadMore = async () => {
    if (pagination.value.page < pagination.value.totalPages) {
      if (!loading.value) await fetchNotifications({ page: pagination.value.page + 1, append: true })
    }
  }

  // 刷新数据
  const refresh = async (currentPage = false) => {
    await Promise.all([
      currentPage && failedRead ? retryList() : fetchNotifications({ resetPage: !currentPage }),
      fetchStats()
    ])
  }

  // --- SSE helpers ---
  const toId = (v: any) => String(v)

  const insertOrUpdateFromSse = (incoming: Notification) => {
    if (!incoming || !(incoming as any).id) return
    ++listMutationEpoch
    const id = toId((incoming as any).id)
    const idx = notifications.value.findIndex(n => toId(n.id) === id)
    if (idx >= 0) {
      notifications.value[idx] = { ...notifications.value[idx], ...incoming, id }
    } else {
      notifications.value.unshift({ ...incoming, id } as Notification)
      const max = pagination.value.page * pagination.value.size
      if (notifications.value.length > max) notifications.value.length = max
      // 新通知到达时解除“全部已读”后的回弹保护
      if (!incoming.isRead) {
        unreadZeroGuard = undefined
        ++unreadArrivalEpoch
        // 旧查询的未读数早于这次本地增量；其它统计字段仍可独立更新。
        appliedUnread = ++requestSeq
        stats.value.unreadCount = Math.max(0, Number(stats.value.unreadCount || 0) + 1)
      }
    }
  }

  const applyReadUpdateFromSse = async (payload: { id?: string | number; ids?: Array<string | number>; peerId?: string | number; conversationRead?: boolean; isRead?: boolean }) => {
    try {
      const markIds: string[] = []
      if (payload?.id != null) markIds.push(toId(payload.id))
      if (Array.isArray(payload?.ids)) markIds.push(...(payload.ids as any[]).map(toId))
      if (markIds.length) {
        ++listMutationEpoch
        for (const nid of markIds) {
          const item = notifications.value.find(n => toId(n.id) === nid)
          if (item) item.isRead = payload?.isRead ?? true
        }
      }
      if (payload?.peerId != null && payload?.conversationRead) {
        await fetchNotifications(true)
      }
      await fetchUnreadCount()
      await fetchStats()
    } catch (e) {
      await refresh()
    }
  }

  const removeByIdFromSse = (idLike: string | number) => {
    ++listMutationEpoch
    const id = toId(idLike)
    const idx = notifications.value.findIndex(n => toId(n.id) === id)
    if (idx >= 0) notifications.value.splice(idx, 1)
    if (currentNotification.value && toId(currentNotification.value.id) === id) {
      currentNotification.value = null
    }
  }

  const refreshStatsFromSse = async () => {
    await fetchUnreadCount()
    await fetchStats()
  }

  return {
    // 状态
    notifications,
    currentNotification,
    stats,
    loading,
    error,
    pagination,
    filters,
    
    // 计算属性
    unreadCount,
    hasUnread,
    
    // 方法
    fetchNotifications,
    retryList,
    hasListPage,
    fetchNotificationDetail,
    markAsRead,
    markAllAsRead,
    bulkWritePending,
    deleteNotification,
    isDeletePending,
    fetchStats,
    fetchUnreadCount,
    clearFilters,
    loadMore,
    refresh,
    // SSE helpers
    insertOrUpdateFromSse,
    applyReadUpdateFromSse,
    removeByIdFromSse,
    refreshStatsFromSse
  }
}) 
