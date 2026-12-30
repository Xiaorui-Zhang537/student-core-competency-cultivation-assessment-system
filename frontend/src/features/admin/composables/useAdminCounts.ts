import { ref } from 'vue'
import { adminApi } from '@/api/admin.api'

type CacheEntry = { at: number; value: number; session?: string | null }

const countCache = new Map<string, CacheEntry>()
// 同一状态并发刷新时，过期响应不得重新写入缓存（包括新请求失败之后）。
const pendingStrictCounts = new Map<string, symbol>()

function num(v: any): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

async function cachedCount(key: string, fetcher: () => Promise<number>, ttlMs = 12_000): Promise<number> {
  const now = Date.now()
  const hit = countCache.get(key)
  if (hit && now - hit.at <= ttlMs) return hit.value
  const value = await fetcher()
  countCache.set(key, { at: now, value })
  return value
}

export class InvalidAdminCountError extends Error {}

// 严格区分未确认总数与合法零值，列表与独立统计采用同一规则。
export function parseAdminCount(raw: unknown): number | undefined {
  const value = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

async function strictCachedCount(key: string, fetchTotal: () => Promise<unknown>, invalidMessage: string, ttlMs = 12_000): Promise<number> {
  const session = localStorage.getItem('token')
  const now = Date.now()
  const hit = countCache.get(key)
  if (hit && hit.session === session && now - hit.at <= ttlMs) return hit.value
  const request = Symbol()
  pendingStrictCounts.set(key, request)
  try {
    const raw = await fetchTotal()
    const value = parseAdminCount(raw)
    if (value === undefined) throw new InvalidAdminCountError(invalidMessage)
    if (localStorage.getItem('token') !== session) throw new InvalidAdminCountError(invalidMessage)
    if (pendingStrictCounts.get(key) === request) countCache.set(key, { at: now, value, session })
    return value
  } finally {
    if (pendingStrictCounts.get(key) === request) pendingStrictCounts.delete(key)
  }
}

export function useAdminCounts() {
  const loading = ref(false)
  const error = ref<string | null>(null)

  function clearCache(prefix?: string) {
    for (const key of pendingStrictCounts.keys()) {
      if (!prefix || key.startsWith(prefix)) pendingStrictCounts.delete(key)
    }
    if (!prefix) {
      countCache.clear()
      return
    }
    Array.from(countCache.keys()).forEach((k) => {
      if (k.startsWith(prefix)) countCache.delete(k)
    })
  }

  async function countUsers(params: { role?: string; status?: string; keyword?: string; includeDeleted?: boolean }, ttlMs?: number) {
    const key = `users:${JSON.stringify(params || {})}`
    return strictCachedCount(key, async () => (await adminApi.pageUsers({ page: 1, size: 1, ...params }))?.total,
      'Invalid user count', ttlMs)
  }

  async function countCourses(params: { status?: string; query?: string; category?: string; difficulty?: string; teacherId?: number }, ttlMs?: number) {
    const key = `courses:${JSON.stringify(params || {})}`
    return strictCachedCount(key, async () => {
      const res = await adminApi.pageCourses({ page: 1, size: 1, ...params })
      return res && typeof res === 'object' && 'total' in res ? res.total : undefined
    }, 'Invalid course count', ttlMs)
  }

  async function countPosts(params: { status?: string; keyword?: string; category?: string; pinned?: boolean; includeDeleted?: boolean }, ttlMs?: number) {
    const key = `posts:${JSON.stringify(params || {})}`
    return cachedCount(
      key,
      async () => {
        const res = await adminApi.pageCommunityPosts({ page: 1, size: 1, ...params })
        return num((res as any)?.total)
      },
      ttlMs
    )
  }

  async function countComments(params: { status?: string; keyword?: string; postId?: number; includeDeleted?: boolean }, ttlMs?: number) {
    const key = `comments:${JSON.stringify(params || {})}`
    return cachedCount(
      key,
      async () => {
        const res = await adminApi.pageCommunityComments({ page: 1, size: 1, ...params })
        return num((res as any)?.total)
      },
      ttlMs
    )
  }

  return {
    loading,
    error,
    clearCache,
    countUsers,
    countCourses,
    countPosts,
    countComments,
  }
}
