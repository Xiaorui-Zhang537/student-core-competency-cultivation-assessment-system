<template>
  <card padding="md" tint="secondary">
    <div class="flex items-center justify-between gap-3 mb-3">
      <div class="text-sm font-medium">{{ t('admin.courses.contentTitle') || '课程内容' }}</div>
    </div>

    <loading-overlay v-if="loading" :text="String(t('common.loading') || '加载中…')" />
    <error-state
      v-else-if="error"
      :title="String(t('common.error') || '加载失败')"
      :message="error"
      :retry-label="String(t('common.retry') || '重试')"
      @retry="reloadAll"
    />

    <div v-else class="grid grid-cols-1 lg:grid-cols-4 gap-6">
      <!-- 左侧目录 -->
      <aside class="lg:col-span-1">
        <card padding="sm" class="max-h-[70vh] overflow-auto" tint="secondary">
          <div class="flex items-center justify-between mb-2">
            <h3 class="text-sm font-semibold">{{ t('student.courses.detail.contents') || t('admin.courses.contents') || '目录' }}</h3>
            <badge size="sm" variant="secondary">{{ lessonsFlat.length }}</badge>
          </div>

          <div class="space-y-2">
            <div v-for="group in groupedChapters" :key="group.key" class="glass-ultraThin border rounded-xl">
              <div class="px-2 py-2.5 flex items-center justify-between cursor-pointer select-none" @click="toggleChapter(group.key)">
                <div class="text-sm font-semibold truncate pl-2">{{ group.title }}</div>
                <svg
                  v-if="isExpanded(group.key)"
                  class="w-4 h-4"
                  style="color: color-mix(in oklab, var(--color-base-content) 55%, transparent)"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path
                    d="M5.23 12.21a.75.75 0 001.06.02L10 8.73l3.71 3.5a.75.75 0 001.04-1.08l-4.23-4a.75.75 0 00-1.04 0l-4.25 4a.75.75 0 00.02 1.06z"
                  />
                </svg>
                <svg
                  v-else
                  class="w-4 h-4"
                  style="color: color-mix(in oklab, var(--color-base-content) 55%, transparent)"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path
                    d="M14.77 7.79a.75.75 0 00-1.06-.02L10 11.27 6.29 7.77a.75.75 0 00-1.04 1.08l4.23 4a.75.75 0 001.04 0l4.25-4a.75.75 0 00.02-1.06z"
                  />
                </svg>
              </div>

              <ul v-show="isExpanded(group.key)" class="px-2 pb-2 space-y-1">
                <li v-for="(it, idx) in group.items" :key="String(it.id)">
                  <button
                    type="button"
                    class="w-full flex items-center gap-2 text-sm p-2 rounded-xl transition text-left hover:bg-[color-mix(in_oklab,var(--color-base-content)_6%,transparent)]"
                    :class="{
                      'font-semibold text-[var(--color-primary)] bg-[color-mix(in_oklab,var(--color-primary)_15%,transparent)] ring-1 ring-[color-mix(in_oklab,var(--color-primary)_28%,transparent)]':
                        String(it.id) === String(selectedLessonId),
                    }"
                    @click="selectLesson(String(it.id))"
                  >
                    <span class="inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-medium text-[var(--color-primary-content)] bg-[color-mix(in_oklab,var(--color-primary)_70%,transparent)]">
                      {{ idx + 1 }}
                    </span>
                    <span class="truncate flex-1">{{ it.title || `Lesson #${it.id}` }}</span>
                  </button>
                </li>
              </ul>
            </div>
          </div>

          <empty-state v-if="lessonsFlat.length === 0" :title="String(t('common.empty') || '暂无数据')" />
        </card>
      </aside>

      <!-- 右侧详情 -->
      <section class="lg:col-span-3 space-y-6">
        <empty-state v-if="!selectedLesson" :title="String(t('admin.courses.pickLesson') || '请选择一个节次')" />

        <template v-else>
          <!-- 本节说明 -->
          <card padding="md" class="space-y-2" tint="primary">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <h4 class="font-medium mb-1">{{ selectedLesson.title || `Lesson #${selectedLesson.id}` }}</h4>
                <p class="text-sm whitespace-pre-line" style="color: color-mix(in oklab, var(--color-base-content) 75%, transparent)">
                  {{ selectedLesson.content || selectedLesson.description || '-' }}
                </p>
              </div>
              <div class="shrink-0 text-xs text-subtle font-mono">#{{ selectedLesson.id }}</div>
            </div>
          </card>

          <!-- 视频 -->
          <card padding="md" class="space-y-4" tint="accent">
            <div class="flex items-center justify-between gap-3 mb-1">
              <h4 class="font-medium">{{ t('student.lesson.videoTitle') || t('admin.courses.video') || '视频' }}</h4>
              <badge v-if="selectedLesson.videoUrl" size="sm" variant="secondary">{{ t('common.preview') || '预览' }}</badge>
            </div>

            <div v-if="selectedLesson.videoUrl" class="relative z-10">
              <div class="aspect-video w-full rounded overflow-hidden relative border border-white/10 bg-black/20">
                <video
                  ref="videoRef"
                  class="w-full h-full object-contain"
                  controls
                  playsinline
                  preload="metadata"
                  crossorigin="anonymous"
                  :key="videoKey"
                >
                  <source v-if="!isHls(videoResolvedUrl)" :src="videoResolvedUrl" :type="videoType" />
                </video>
              </div>
              <div v-if="videoError" class="mt-2 text-sm text-red-600">{{ videoError }}</div>
              <div v-else-if="isHls(videoResolvedUrl)" class="mt-2 text-xs text-subtle">
                {{ t('admin.courses.video.hlsHint') || '如果无法播放 HLS（.m3u8），请尝试 Safari 或更换格式。' }}
              </div>
            </div>
            <p v-else class="text-sm" style="color: color-mix(in oklab, var(--color-base-content) 60%, transparent)">
              {{ t('admin.courses.noVideo') || '本节暂无视频。' }}
            </p>
          </card>

          <!-- 资料 -->
          <card padding="md" class="space-y-3" tint="info">
            <div class="flex items-center justify-between gap-3 mb-1">
              <h4 class="font-medium">{{ t('student.lesson.materialsTitle') || t('admin.courses.materials') || '资料' }}</h4>
              <badge v-if="materials !== null" size="sm" variant="secondary">{{ materials.length }}</badge>
            </div>
            <p v-if="materialsLoading" role="status" class="text-sm">{{ t('common.loading') }}</p>
            <div v-else-if="materials === null" role="status" class="flex items-center justify-between gap-2 text-sm">
              <span>{{ t('common.error') }}</span>
              <button type="button" class="btn btn-sm" @click="retryMaterials">{{ t('common.retry') }}</button>
            </div>
            <template v-else-if="materials.length">
              <ul class="space-y-3">
                <li v-for="f in materials" :key="String(f.id)" class="space-y-2">
                  <div class="flex items-center justify-between gap-3">
                    <div class="min-w-0">
                      <div class="text-sm font-medium truncate">{{ f.originalName || f.fileName || `#${f.id}` }}</div>
                      <div class="text-xs text-subtle truncate">#{{ f.id }}</div>
                    </div>
                    <div class="shrink-0 flex items-center gap-2">
                      <a class="btn btn-sm btn-outline rounded-full" :href="downloadHref(f.id)" target="_blank" rel="noreferrer">
                        {{ t('student.courses.detail.download') || t('common.download') || '下载' }}
                      </a>
                    </div>
                  </div>
                  <document-viewer :file="f" />
                </li>
              </ul>
            </template>
            <p v-else class="text-sm" style="color: color-mix(in oklab, var(--color-base-content) 60%, transparent)">
              {{ t('student.courses.detail.noMaterials') || t('admin.courses.noMaterials') || '本节暂无资料。' }}
            </p>
          </card>

          <!-- 关联作业 -->
          <card padding="md" class="space-y-3" tint="warning">
            <div class="flex items-center justify-between mb-1">
              <h4 class="font-medium">{{ t('student.assignments.title') || t('admin.courses.relatedAssignments') || '关联作业' }}</h4>
              <badge v-if="assignments !== null" size="sm" variant="secondary">{{ relatedAssignments.length }}</badge>
            </div>
            <p v-if="assignmentsLoading" role="status" class="text-sm">{{ t('common.loading') }}</p>
            <div v-else-if="assignments === null" role="status" class="flex items-center justify-between gap-2 text-sm">
              <span>{{ t('admin.courses.assignmentsUnavailable') }}</span>
              <button type="button" class="btn btn-sm" @click="retryAssignments">{{ t('common.retry') }}</button>
            </div>
            <template v-else-if="relatedAssignments.length">
              <ul class="space-y-2">
                <li v-for="a in relatedAssignments" :key="String(a.id)" class="flex items-center justify-between p-3 rounded-xl border glass-ultraThin">
                  <div class="min-w-0">
                    <div class="font-medium truncate">{{ a.title || `#${a.id}` }}</div>
                    <div class="text-xs mt-0.5 text-subtle">
                      {{ t('student.assignments.due') || '截止：' }}{{ formatDate(a.dueDate || a.dueAt) || '-' }}
                    </div>
                  </div>
                  <div class="shrink-0 ml-3 text-xs text-subtle font-mono">#{{ a.id }}</div>
                </li>
              </ul>
              <div class="text-xs text-subtle mt-2">
                {{ t('admin.courses.assignmentNavHint') || '管理员端当前仅展示关联信息（只读）。' }}
              </div>
            </template>
            <p v-else class="text-sm" style="color: color-mix(in oklab, var(--color-base-content) 60%, transparent)">
              {{ t('student.assignments.empty') || '本小节暂无关联作业' }}
            </p>
          </card>

          <!-- 课堂笔记审计区 -->
          <LessonNotesPanel
            :course-id="courseId"
            :lessons="lessonsFlat"
            :default-lesson-id="selectedLessonId || null"
          />
        </template>
      </section>
    </div>
  </card>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Card from '@/components/ui/Card.vue'
import Badge from '@/components/ui/Badge.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import DocumentViewer from '@/components/viewers/DocumentViewer.vue'
import LessonNotesPanel from '@/features/admin/components/course/LessonNotesPanel.vue'
import { baseURL } from '@/api/config'
import { chapterApi } from '@/api/chapter.api'
import { lessonApi } from '@/api/lesson.api'
import { assignmentApi } from '@/api/assignment.api'

const { t } = useI18n()

const props = defineProps<{
  courseId: string
  active?: boolean
}>()

const emit = defineEmits<{
  (e: 'counts', v: { lessonCount: number; chapterCount: number; materialCount: number | null; assignmentCount: number | null }): void
}>()

const loading = ref(false)
const error = ref('')
const chapters = ref<any[]>([])
const lessons = ref<any[]>([])
const assignments = ref<any[] | null>(null)
const assignmentsLoading = ref(false)
const materials = ref<any[] | null>(null)
const materialsLoading = ref(false)
const materialRetry = ref(0)

const selectedLessonId = ref<string>('')
const selectedLesson = computed(() => {
  const id = String(selectedLessonId.value || '')
  if (!id) return null
  return lessons.value.find(l => String(l?.id) === id) || null
})

const lessonsFlat = computed(() => {
  const list = Array.isArray(lessons.value) ? [...lessons.value] : []
  const orderOf = (it: any) => Number(it?.orderIndex ?? it?.order ?? it?.id ?? 0)
  return list.sort((a, b) => orderOf(a) - orderOf(b))
})

const groupedChapters = computed(() => {
  const buckets: Record<string, any[]> = {}
  for (const l of lessonsFlat.value) {
    const key = (l as any)?.chapterId ? String((l as any).chapterId) : '__ungrouped__'
    if (!buckets[key]) buckets[key] = []
    buckets[key].push(l)
  }
  const chapterKeys = Object.keys(buckets).filter(k => k !== '__ungrouped__')
  // 仅索引一次；重复 ID 与原先的 find 一样取首项，缺失章节仍使用原有回退值。
  const chapterById = new Map<string, any>()
  if (chapterKeys.length) {
    const missing = new Set(chapterKeys)
    for (const chapter of chapters.value) {
      const id = String(chapter?.id)
      if (missing.delete(id)) chapterById.set(id, chapter)
      if (!missing.size) break
    }
  }
  const orderOfChapter = (id: string) => {
    const c = chapterById.get(id)
    return Number(c?.orderIndex ?? c?.order ?? c?.id ?? 0)
  }
  chapterKeys.sort((a, b) => orderOfChapter(a) - orderOfChapter(b))
  const list: Array<{ key: string; title: string; items: any[] }> = []
  for (let i = 0; i < chapterKeys.length; i++) {
    const k = chapterKeys[i]
    const title = String(chapterById.get(k)?.title || '') || `第${i + 1}章`
    list.push({ key: k, title, items: buckets[k] || [] })
  }
  const ungrouped = buckets['__ungrouped__'] || []
  if (ungrouped.length) {
    list.push({ key: '__ungrouped__', title: (t('student.courses.detail.noChapter') as any) || '未分组', items: ungrouped })
  }
  return list
})

const collapsedChapters = ref<Set<string>>(new Set<string>())
function isExpanded(key: string): boolean {
  return !collapsedChapters.value.has(key)
}
function toggleChapter(key: string) {
  const set = new Set(collapsedChapters.value)
  if (set.has(key)) set.delete(key)
  else set.add(key)
  collapsedChapters.value = set
}

// 按接口返回顺序分组，切换节次时不再逐项扫描同一页作业。
const assignmentsByLesson = computed(() => {
  const groups = new Map<string, any[]>()
  for (const assignment of Array.isArray(assignments.value) ? assignments.value : []) {
    const key = String(assignment?.lessonId || '')
    if (!key) continue
    const group = groups.get(key)
    if (group) group.push(assignment)
    else groups.set(key, [assignment])
  }
  return groups
})

const relatedAssignments = computed(() => {
  const id = String(selectedLessonId.value || '')
  return id ? assignmentsByLesson.value.get(id) ?? [] : []
})

function formatDate(v?: string) {
  if (!v) return ''
  return String(v).replace('T', ' ').slice(0, 19)
}

function downloadHref(fileId: string | number): string {
  const token = (() => {
    try {
      return localStorage.getItem('token')
    } catch {
      return null
    }
  })()
  const qs = token ? `?token=${encodeURIComponent(String(token))}` : ''
  return `${baseURL}/files/${encodeURIComponent(String(fileId))}/download${qs}`
}

let disposed = false
let baseVersion = 0
let assignmentVersion = 0
let baseReady = false

function validRows(payload: unknown): any[] | null {
  return Array.isArray(payload) && payload.every(row => row && typeof row === 'object' && row.id != null)
    ? payload : null
}

async function loadAssignments() {
  if (disposed || props.active === false || !baseReady) return
  const course = props.courseId
  const request = ++assignmentVersion
  const current = () => !disposed && props.active !== false && baseReady
    && props.courseId === course && request === assignmentVersion
  assignments.value = null
  assignmentsLoading.value = true
  try {
    const res: any = await assignmentApi.getAssignmentsByCourse(course, { page: 1, size: 200 })
    if (!current()) return
    const items = res?.items ?? res?.data?.items ?? res?.data ?? res
    const rows = validRows(items)
    if (!rows) throw new Error('Invalid assignment list')
    assignments.value = rows
  } catch {
    if (current()) assignments.value = null
  } finally {
    if (current()) {
      assignmentsLoading.value = false
      emitContentCounts()
    }
  }
}

async function retryAssignments() {
  if (assignmentsLoading.value || assignments.value !== null) return
  await loadAssignments()
}

async function reloadAll() {
  if (disposed || props.active === false || loading.value) return
  const course = props.courseId
  const request = ++baseVersion
  const current = () => !disposed && props.active !== false && props.courseId === course && request === baseVersion
  baseReady = false
  ++assignmentVersion
  assignments.value = null
  assignmentsLoading.value = false
  loading.value = true
  error.value = ''
  try {
    const [cRes, lRes] = await Promise.all([chapterApi.listByCourse(course), lessonApi.getLessonsByCourse(course)])
    if (!current()) return
    const cRows = validRows((cRes as any)?.data ?? cRes)
    const lRows = validRows((lRes as any)?.data ?? lRes)
    if (!cRows || !lRows) throw new Error(String(t('common.error')))
    chapters.value = cRows
    lessons.value = lRows
    baseReady = true

    if (!lRows.some(row => String(row.id) === selectedLessonId.value)) {
      const first = lessonsFlat.value[0]
      selectedLessonId.value = first?.id == null ? '' : String(first.id)
    }
    // 主目录和节次内容已确认；关联作业独立读取，不能阻塞资料及课堂笔记。
    void loadAssignments()
    emitContentCounts()
  } catch (e: any) {
    if (current()) error.value = e?.message || 'Failed to load'
  } finally {
    if (current()) loading.value = false
  }
}

async function selectLesson(id: string) {
  selectedLessonId.value = id
}

// Video (HLS via CDN, same approach as student)
const videoRef = ref<HTMLVideoElement | null>(null)
const videoError = ref('')
const videoType = computed(() => guessMimeFromUrl(videoResolvedUrl.value))

const videoResolvedUrl = computed(() => {
  const v = String((selectedLesson.value as any)?.videoUrl || '')
  if (!v) return ''
  if (/^\\d+$/.test(v)) return buildAuthedFileUrl(`/files/${encodeURIComponent(v)}/stream`)
  if (v.startsWith('/')) return buildAuthedFileUrl(v)
  return v
})

const videoKey = computed(() => `${selectedLessonId.value}::${videoResolvedUrl.value}`)

function isHls(url: string) {
  return /\.m3u8(\?|$)/i.test(String(url || ''))
}

function buildAuthedFileUrl(path: string): string {
  const token = (() => {
    try {
      return localStorage.getItem('token')
    } catch {
      return null
    }
  })()
  const cleanBase = String(baseURL || '/api').replace(/\/+$/, '')
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  if (!token) return `${cleanBase}${cleanPath}`
  const join = cleanPath.includes('?') ? '&' : '?'
  return `${cleanBase}${cleanPath}${join}token=${encodeURIComponent(String(token))}`
}

function guessMimeFromUrl(url: string): string {
  const u = String(url || '').toLowerCase()
  if (u.endsWith('.webm')) return 'video/webm'
  if (u.endsWith('.mov')) return 'video/quicktime'
  if (u.endsWith('.avi')) return 'video/x-msvideo'
  return 'video/mp4'
}

async function loadHlsFromCdn(): Promise<boolean> {
  try {
    if ((window as any).Hls) return true
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement('script')
      s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.14/dist/hls.min.js'
      s.async = true
      s.onload = () => resolve()
      s.onerror = () => reject(new Error('hls.js cdn failed'))
      document.head.appendChild(s)
    })
    return !!(window as any).Hls
  } catch {
    return false
  }
}

function retryMaterials() {
  if (!materialsLoading.value && materials.value === null) materialRetry.value++
}

function emitContentCounts() {
  if (disposed || !baseReady || props.active === false) return
  const materialCount = materials.value?.length ?? null
  emit('counts', {
    lessonCount: Array.isArray(lessons.value) ? lessons.value.length : 0,
    chapterCount: Array.isArray(chapters.value) ? chapters.value.length : 0,
    materialCount,
    assignmentCount: assignments.value?.length ?? null,
  })
}

watch(
  [() => props.courseId, selectedLessonId, materialRetry],
  async ([, id], _previous, onCleanup) => {
    let current = true
    onCleanup(() => { current = false })
    materials.value = null
    materialsLoading.value = !!id
    if (!id) return
    emitContentCounts()
    try {
      const response: any = await lessonApi.getLessonMaterials(id)
      const rows = response?.data ?? response
      if (current && Array.isArray(rows) && rows.every(row =>
        row && ((typeof row.id === 'string' && row.id.trim()) || Number.isFinite(row.id))
      )) materials.value = rows
    } catch {
      // 未能确认资料列表，保留未知状态，允许单独重试。
    } finally {
      if (current) {
        materialsLoading.value = false
        emitContentCounts()
      }
    }
  },
  { immediate: true, flush: 'sync' }
)

// 播放器只属于当前视频元素。迟到的脚本不能替换新节次的播放器。
let pendingHls: Promise<boolean> | null = null
watch([videoRef, videoKey], async ([video], _old, onCleanup) => {
  let current = true
  let player: any = null
  function destroyPlayer() {
    if (!player) return
    try { player.destroy() } catch {}
    player = null
  }
  onCleanup(() => {
    current = false
    destroyPlayer()
  })
  videoError.value = ''
  const url = videoResolvedUrl.value
  if (!video || !url) return
  if (!isHls(url)) {
    try { video.load() } catch {}
    return
  }
  if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url
    return
  }
  try {
    if (!(window as any).Hls) {
      pendingHls ??= loadHlsFromCdn().finally(() => { pendingHls = null })
      await pendingHls
    }
    if (!current || video !== videoRef.value || url !== videoResolvedUrl.value) return
    const Hls = (window as any).Hls
    if (!Hls?.isSupported?.()) throw new Error('HLS unavailable')
    player = new Hls()
    player.loadSource(url)
    player.attachMedia(video)
  } catch {
    destroyPlayer()
    if (current) videoError.value = String(t('student.courses.video.hlsNotSupported'))
  }
}, { flush: 'post' })

watch(
  () => props.active,
  (v) => {
    if (v && !chapters.value.length && !lessons.value.length && !loading.value) reloadAll()
  }
)

onMounted(() => {
  if (props.active !== false) reloadAll()
})
onBeforeUnmount(() => { disposed = true; ++baseVersion; ++assignmentVersion })
</script>

