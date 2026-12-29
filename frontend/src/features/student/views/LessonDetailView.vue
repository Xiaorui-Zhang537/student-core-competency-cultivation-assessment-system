<template>
  <div class="p-4 lg:p-6">
    <div class="max-w-7xl mx-auto">
      <page-scaffold
        :breadcrumb-items="breadcrumbItems"
        :title="String(lesson?.title || t('student.courses.detailTitle') || '')"
        :subtitle="pageSubtitle"
        wrapper-class="mb-4"
      >
        <template #actions>
          <div class="flex items-center gap-2">
            <Button size="sm" variant="secondary" :disabled="loading || !prevLessonId" @click="goToSiblingLesson(prevLessonId)">
              {{ t('student.lesson.prev') || '上一节' }}
            </Button>
            <Button size="sm" variant="primary" :disabled="loading || !nextLessonId" @click="goToSiblingLesson(nextLessonId)">
              {{ t('student.lesson.next') || '下一节' }}
            </Button>
          </div>
        </template>
      </page-scaffold>

      <loading-overlay v-if="loading" :text="(t('student.courses.loading') as string)" />
      <error-state
        v-else-if="lessonReadFailed"
        :title="t('student.lesson.loadFailed')"
        :retry-label="t('common.retry')"
        @retry="loadAll(String(route.params.id))"
      />
      <error-state
        v-else-if="!lesson"
        :title="String(t('student.courses.detail.notFoundTitle'))"
        :message="String(t('student.courses.detail.notFoundDesc') || '')"
        :retry-label="String(t('student.courses.detail.backToList'))"
        @retry="router.push('/student/courses')"
      />
      <div v-else class="grid grid-cols-1 lg:grid-cols-4 gap-6">
      <!-- 目录 -->
      <aside class="lg:col-span-1">
        <card padding="sm" class="max-h-[70vh] overflow-auto" tint="secondary">
          <h3 class="text-sm font-semibold mb-2">{{ t('student.courses.detail.contents') }}</h3>
          <div class="space-y-2">
            <div v-for="group in groupedChapters" :key="group.key" class="glass-ultraThin border rounded-xl">
              <div class="px-2 py-2.5 flex items-center justify-between cursor-pointer select-none" @click="toggleChapter(group.key)">
                <div class="text-sm font-semibold text-[var(--color-base-content)] truncate pl-2">{{ group.title }}</div>
                <svg v-if="isExpanded(group.key)" class="w-4 h-4" style="color: color-mix(in oklab, var(--color-base-content) 55%, transparent)" viewBox="0 0 20 20" fill="currentColor"><path d="M5.23 12.21a.75.75 0 001.06.02L10 8.73l3.71 3.5a.75.75 0 001.04-1.08l-4.23-4a.75.75 0 00-1.04 0l-4.25 4a.75.75 0 00.02 1.06z"/></svg>
                <svg v-else class="w-4 h-4" style="color: color-mix(in oklab, var(--color-base-content) 55%, transparent)" viewBox="0 0 20 20" fill="currentColor"><path d="M14.77 7.79a.75.75 0 00-1.06-.02L10 11.27 6.29 7.77a.75.75 0 00-1.04 1.08l4.23 4a.75.75 0 001.04 0l4.25-4a.75.75 0 00.02-1.06z"/></svg>
              </div>
              <ul v-show="isExpanded(group.key)" class="px-2 pb-2 space-y-1">
                <li v-for="(it, idx) in group.items" :key="it.id">
                  <router-link :to="`/student/lessons/${it.id}`" class="flex items-center gap-2 text-sm p-2 rounded-xl transition hover:bg-[color-mix(in_oklab,var(--color-base-content)_6%,transparent)]"
                    :class="{ 'font-semibold text-[var(--color-primary)] bg-[color-mix(in_oklab,var(--color-primary)_15%,transparent)] ring-1 ring-[color-mix(in_oklab,var(--color-primary)_28%,transparent)] rounded-xl': String(it.id)===String(lesson.id) }">
                    <span class="inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-medium"
                          :class="getLessonProgress(it.id) >= 100 ? 'text-[var(--color-success-content)] bg-[color-mix(in_oklab,var(--color-success)_80%,transparent)]' : 'text-[var(--color-primary-content)] bg-[color-mix(in_oklab,var(--color-primary)_70%,transparent)]'">
                      <template v-if="getLessonProgress(it.id) >= 100">✓</template>
                      <template v-else>{{ idx + 1 }}</template>
                    </span>
                    <span class="truncate flex-1">{{ it.title }}</span>
                    <span class="ml-2 shrink-0">
                      <progress-circle :value="getLessonProgress(it.id)" :size="18" :stroke="3" :show-label="false" />
                    </span>
              </router-link>
            </li>
          </ul>
            </div>
          </div>
        </card>
      </aside>

      <!-- 主体 -->
      <section class="lg:col-span-3 space-y-6">
        <!-- 本节说明（右上进度圈并入，去除额外顶部空白） -->
        <card padding="md" class="space-y-2" tint="primary">
          <h4 class="font-medium mb-4">{{ t('student.courses.detail.sectionIntro') || '本节说明' }}</h4>
          <p class="text-sm whitespace-pre-line" style="color: color-mix(in oklab, var(--color-base-content) 75%, transparent)">{{ lesson.content || lesson.description || '-' }}</p>
        </card>

        <!-- 视频 -->
        <card padding="md" class="space-y-4" tint="accent">
          <h4 class="font-medium mb-4">{{ t('student.lesson.videoTitle') || '视频' }}</h4>
          <div v-if="lesson.videoUrl" class="relative z-10" @click="onVideoClick" style="cursor: pointer;">
            <div class="aspect-video w-full rounded overflow-hidden relative">
              <video
                ref="videoRef"
                class="w-full h-full object-contain"
                style="pointer-events:auto;"
                controls
                :controlslist="controlsList"
                playsinline
                preload="metadata"
                crossorigin="anonymous"
                @loadedmetadata="onLoadedMetadata"
                @timeupdate="onTimeUpdate"
                @ended="onVideoEnded"
                @error="onVideoError"
                :key="videoSrc || lesson.videoUrl"
              >
                <source :src="videoSrc || resolveVideo(lesson.videoUrl)" :type="videoType" />
              </video>
              <!-- 覆盖底部控制栏，阻止拖动进度条（仅当不允许拖动时） -->
              <div v-if="blockScrub" class="absolute inset-x-0 bottom-0" style="height: 38px; pointer-events: auto;"></div>
            </div>
            <div v-if="videoError" class="mt-2 text-sm text-red-600">{{ videoError }}</div>
          </div>
        </card>

        <!-- 资料 -->
        <card padding="md" class="space-y-3" tint="info">
          <h4 class="font-medium mb-4">{{ t('student.lesson.materialsTitle') || t('student.courses.detail.materials') }}</h4>
            <p v-if="materialsLoadFailed" role="status" class="text-sm">
              {{ t('student.lesson.materialsLoadFailed') }}
            </p>
            <template v-else-if="materials.length">
              <ul class="space-y-3">
                <li v-for="f in materials" :key="f.id">
                  <div class="space-y-2">
                    <document-viewer :file="f" />
                    <div :data-fid="String(f.id)" :ref="makeFileSentinelRef(String(f.id))" style="height:1px;"></div>
                  </div>
                </li>
              </ul>
            </template>
            <p v-else class="text-sm" style="color: color-mix(in oklab, var(--color-base-content) 60%, transparent)">{{ t('student.courses.detail.noMaterials') }}</p>
        </card>

        <!-- 关联作业 -->
        <card padding="md" class="space-y-3" tint="warning">
          <div class="flex items-center justify-between mb-4">
            <h4 class="font-medium">{{ t('student.assignments.title') || '关联作业' }}</h4>
          </div>
          <template v-if="relatedAssignments.length">
            <ul class="space-y-2">
              <li v-for="a in relatedAssignments" :key="a.id" class="flex items-center justify-between p-3 rounded-xl border glass-ultraThin">
                <div class="min-w-0">
                  <div class="font-medium truncate">{{ a.title }}</div>
                  <div class="text-xs mt-0.5" style="color: color-mix(in oklab, var(--color-base-content) 60%, transparent)">
                    {{ t('student.assignments.due') }}{{ formatDate(a.dueDate || a.dueAt) || '-' }}
                  </div>
                </div>
                <div class="shrink-0 ml-3">
                  <Button size="sm" variant="primary" @click="goAssignment(a.id)">
                    <template #icon>
                      <eye-icon class="w-4 h-4" />
                    </template>
                    {{ t('student.assignments.actions.view') || '进入' }}
                  </Button>
                </div>
              </li>
            </ul>
          </template>
          <p v-else class="text-sm" style="color: color-mix(in oklab, var(--color-base-content) 60%, transparent)">{{ t('student.assignments.empty') || '本小节暂无关联作业' }}</p>
        </card>

        <!-- 笔记 -->
        <card padding="md" class="" tint="secondary">
          <h4 class="font-medium mb-4">{{ t('student.courses.note') || '学习笔记' }}</h4>
          <template v-if="notesState === 'ready'">
            <glass-textarea v-model="notes" :rows="4" :placeholder="t('student.courses.notePh') || '记录你的要点...'" />
            <div class="mt-2 flex justify-end">
              <Button size="sm" variant="purple" :loading="saving" @click="saveNotes">
                <template #icon>
                  <svg class="w-4 h-4" viewBox="0 0 20 20" fill="currentColor"><path d="M7.629 13.707L3.586 9.664l1.414-1.414 2.629 2.629 7.071-7.071 1.414 1.414-8.485 8.485a1 1 0 01-1.414 0z"/></svg>
                </template>
                {{ t('student.courses.save') || '保存' }}
              </Button>
            </div>
          </template>
          <div v-else class="space-y-2">
            <p role="status" class="text-sm">{{ t('student.lesson.notesUnavailable') }}</p>
            <Button size="sm" variant="outline" :loading="notesState === 'loading'" @click="loadNotes(String(lesson.id))">
              {{ t('common.retry') }}
            </Button>
          </div>
        </card>

        <!-- 课时评分 -->
        <card padding="md" class="" tint="success">
          <div class="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div class="space-y-2">
              <h4 class="font-medium">{{ t('student.lesson.ratingTitle') || '本节评分' }}</h4>
              <p class="text-sm" style="color: color-mix(in oklab, var(--color-base-content) 68%, transparent)">
                {{ t('student.lesson.ratingHint') || '给这一节一个直观反馈，系统会汇总成课程口碑分。' }}
              </p>
              <div class="flex flex-wrap items-center gap-3">
                <rive-star-rating
                  :value="lessonRating"
                  :width="168"
                  :height="40"
                  interactive
                  :use-rive="false"
                  active-color="--color-primary"
                  inactive-color="rgba(148, 163, 184, 0.28)"
                  :aria-label="String(t('student.lesson.ratingAria') || '课时评分')"
                  @update:value="updateLessonRating"
                />
                <span
                  v-if="savedLessonRating > 0 && lessonRating === savedLessonRating"
                  class="glass-ultraThin border rounded-full px-2 py-1 text-xs font-medium"
                  style="color: color-mix(in oklab, var(--color-base-content) 84%, transparent); border-color: color-mix(in oklab, var(--color-base-content) 14%, transparent)"
                >
                  {{ t('student.lesson.ratingSavedBadge') || '已保存' }}
                </span>
              </div>
            </div>
            <div class="flex flex-col items-start gap-2 md:items-end">
              <div class="text-xs" style="color: color-mix(in oklab, var(--color-base-content) 58%, transparent)">
                {{ ratingStatusText }}
              </div>
              <Button
                size="sm"
                variant="primary"
                :loading="ratingSaving"
                :disabled="ratingSaving || !lesson?.id || lessonRating < 1 || lessonRating === savedLessonRating"
                @click="saveLessonRating"
              >
                <template #icon>
                  <svg class="w-4 h-4" viewBox="0 0 20 20" fill="currentColor"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.08 3.322a1 1 0 00.95.69h3.493c.969 0 1.371 1.24.588 1.81l-2.826 2.054a1 1 0 00-.364 1.118l1.08 3.322c.3.921-.755 1.688-1.538 1.118l-2.826-2.054a1 1 0 00-1.176 0l-2.826 2.054c-.783.57-1.838-.197-1.539-1.118l1.08-3.322a1 1 0 00-.363-1.118L2.938 8.75c-.783-.57-.38-1.81.588-1.81H7.02a1 1 0 00.951-.69l1.079-3.322z"/></svg>
                </template>
                {{ t('student.lesson.ratingAction') || '提交评分' }}
              </Button>
            </div>
          </div>
        </card>
      </section>
    </div>
  </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, computed, onBeforeUnmount, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { lessonApi } from '@/api/lesson.api'
import { fileApi } from '@/api/file.api'
import { baseURL } from '@/api/config'
import { studentApi } from '@/api/student.api'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import GlassTextarea from '@/components/ui/inputs/GlassTextarea.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import LoadingOverlay from '@/components/ui/LoadingOverlay.vue'
// @ts-ignore
import { useI18n } from 'vue-i18n'
import DocumentViewer from '@/components/viewers/DocumentViewer.vue'
import ProgressCircle from '@/components/ui/ProgressCircle.vue'
import { courseApi } from '@/api/course.api'
import { EyeIcon } from '@heroicons/vue/24/outline'
import { useUIStore } from '@/stores/ui'
import PageScaffold from '@/components/ui/PageScaffold.vue'
import RiveStarRating from '@/components/ui/RiveStarRating.vue'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const uiStore = useUIStore()
const loading = ref(false)
const lesson = ref<any>(null)
const lessonReadFailed = ref(false)
const toc = ref<any[]>([])
const materials = ref<any[]>([])
const progressMap = ref<Record<string, number>>({})
// 提前声明，供资料相关 computed 使用
const materialsChecked = ref<Record<string, boolean>>({})
const rawAssignments = ref<any[]>([])
const relatedAssignments = computed(() => {
  const list = visibleAssignments(Array.isArray(rawAssignments.value) ? rawAssignments.value : [])
  const lid = String(lesson.value?.id || '')
  return list.filter((a: any) => String(a.lessonId || '') === lid)
})
const notes = ref('')
const notesState = ref<'idle' | 'loading' | 'ready' | 'failed'>('idle')
const saving = ref(false)
const lessonRating = ref(0)
const savedLessonRating = ref(0)
const ratingSaving = ref(false)
const videoRef = ref<HTMLVideoElement | null>(null)
const videoSrc = ref<string>('')
const videoRequest = new AbortController()
let ownedVideoUrl: string | undefined

function releaseVideoUrl() {
  if (!ownedVideoUrl) return
  URL.revokeObjectURL(ownedVideoUrl)
  ownedVideoUrl = undefined
}

function setVideoBlob(blob: Blob, type: string) {
  if (videoRequest.signal.aborted) return
  releaseVideoUrl()
  ownedVideoUrl = URL.createObjectURL(blob)
  videoSrc.value = ownedVideoUrl
  videoType.value = type
  videoError.value = ''
}
const videoType = ref<string>('video/mp4')
const videoError = ref('')
const videoProgress = ref(0)
const videoDuration = ref(0)
const videoWatchedSeconds = ref(0)
let fileObserver: IntersectionObserver | null = null
const requiredWatchPercent = 0.98
let hls: any = null

function releaseHls() {
  const player = hls
  hls = null
  try { player?.destroy() } catch {}
}
let lastAllowedTime = 0
let guardsBoundForSrc = ''

const courseTitle = ref('')
const breadcrumbItems = computed(() => {
  const base: { label: string; to?: string }[] = [{ label: String(t('student.courses.title')), to: '/student/courses' }]
  if (lesson.value?.courseId) base.push({ label: String(courseTitle.value || t('student.courses.detailTitle')), to: `/student/courses/${lesson.value.courseId}` })
  base.push({ label: String(lesson.value?.title || '') })
  return base
})

const controlsList = computed(() => {
  const l = lesson.value || {}
  const allowSpeed = (l.allowSpeedChange ?? true)
  const parts: string[] = []
  if (!allowSpeed) parts.push('noplaybackrate')
  return parts.join(' ')
})

const blockScrub = computed(() => {
  const l = lesson.value || {}
  return (l.allowScrubbing ?? true) === false
})
const flattenedLessons = computed(() => {
  const list = Array.isArray(toc.value) ? [...toc.value] : []
  return list.sort((a: any, b: any) => Number(a?.orderIndex ?? a?.order ?? a?.id ?? 0) - Number(b?.orderIndex ?? b?.order ?? b?.id ?? 0))
})
const currentLessonIndex = computed(() => flattenedLessons.value.findIndex((it: any) => String(it?.id) === String(lesson.value?.id || '')))
const prevLessonId = computed(() => {
  const idx = currentLessonIndex.value
  if (idx <= 0) return ''
  return String(flattenedLessons.value[idx - 1]?.id || '')
})
const nextLessonId = computed(() => {
  const idx = currentLessonIndex.value
  if (idx < 0 || idx >= flattenedLessons.value.length - 1) return ''
  return String(flattenedLessons.value[idx + 1]?.id || '')
})

function buildAuthedFileUrl(path: string): string {
  const token = (() => { try { return localStorage.getItem('token') } catch { return null } })()
  const cleanBase = String(baseURL || '/api').replace(/\/+$/, '')
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  if (!token) return `${cleanBase}${cleanPath}`
  const join = cleanPath.includes('?') ? '&' : '?'
  return `${cleanBase}${cleanPath}${join}token=${encodeURIComponent(String(token))}`
}

function resolveVideo(v: string) {
  return /^\d+$/.test(String(v)) ? buildAuthedFileUrl(`/files/${encodeURIComponent(String(v))}/stream`) : v
}

function guessMimeFromUrl(url: string): string {
  const u = url.toLowerCase()
  if (u.endsWith('.webm')) return 'video/webm'
  if (u.endsWith('.mkv')) return 'video/x-matroska'
  if (u.endsWith('.mov')) return 'video/quicktime'
  if (u.endsWith('.avi')) return 'video/x-msvideo'
  return 'video/mp4'
}

const materialsLoadFailed = ref(false)
let materialsKnown = false
let lessonActive = true
let watchTimer: number | undefined
function startAutoReport() {
  stopAutoReport()
  if (!lessonActive || !materialsKnown) return
  watchTimer = window.setInterval(async () => {
    try {
      const vid = videoRef.value
      const progress = Math.min(100, Math.max(0, computeCombinedProgress()))
      const curId = String(lesson.value?.id || '')
      const storedNow = Number(progressMap.value[curId] || 0)
      // 不回退：仅在合成进度高于持久化进度时才上报
      if (!(progress > storedNow)) return
      const payload: any = { progress }
      if (vid) {
        const cur = Number(vid.currentTime || 0)
        payload.lastPosition = Math.round(cur)
        payload.studyTime = 5
      }
      await lessonApi.updateLessonProgress(String(lesson.value.id), payload)
      progressMap.value[String(lesson.value.id)] = progress
    } catch {}
  }, 5000)
}
function stopAutoReport() {
  if (watchTimer) window.clearInterval(watchTimer)
  watchTimer = undefined
}

async function loadAll(lessonId: string) {
  if (loading.value) return
  loading.value = true
  lessonReadFailed.value = false
  try {
    let data
    try {
      data = await lessonApi.getLesson(lessonId)
    } catch (error) {
      if (lessonActive) {
        const code = (error as { code?: number } | null)?.code ?? -1
        lessonReadFailed.value = code === 0 || code === 408 || code === 429 || (code >= 500 && code < 600)
      }
      return
    }
    if (!data) return
    // 离开课节后不再发起旧页面的后续读取；已经发出的请求正常结束。
    if (!lessonActive) return
    lesson.value = data
    // 先读取后端持久化进度，避免初次进入显示为 0 的闪烁
    try { await syncStoredProgressOnce(String(lessonId)) } catch {}
    if (!lessonActive) return
    await loadNotes(lessonId)
    if (!lessonActive) return
    // 成功时使用同一清单渲染和初始化阅读状态；仅在读取失败时再试一次。
    let materialList: any[] | undefined
    try { materialList = await readMaterials(lessonId) } catch {}
    if (!lessonActive) return
    // 如果 videoUrl 是文件ID，则尝试预览接口优先
    if (lesson.value?.videoUrl && /^\d+$/.test(String(lesson.value.videoUrl))) {
      const id = String(lesson.value.videoUrl)
      // 直接使用 /download 播放通常可行；部分环境下需要带 token 的 blob URL
      try {
        const blob: Blob = await fetchVideoBlob(String(id))
        setVideoBlob(blob, blob.type || 'video/mp4')
        if (!lessonActive) return
      } catch {
        if (!lessonActive) return
        videoSrc.value = buildAuthedFileUrl(`/files/${encodeURIComponent(String(id))}/preview?inline=1`)
        videoType.value = 'video/mp4'
        videoError.value = ''
      }
    } else {
      const direct = String(lesson.value?.videoUrl || '')
      // 如果是我方后端直链（/files/{id}/download），用带 token 的 Blob 播放，避免 <video> 无法附带鉴权头
      const m = direct.match(/\/files\/(\d+)\/(?:download|preview|stream)(\b|$)/)
      if (direct.startsWith(baseURL) && m && m[1]) {
        try {
          const id = m[1]
          const blob: Blob = await fetchVideoBlob(String(id))
          setVideoBlob(blob, blob.type || guessMimeFromUrl(direct))
          if (!lessonActive) return
        } catch {
          if (!lessonActive) return
          const id = m[1]
          videoSrc.value = buildAuthedFileUrl(`/files/${encodeURIComponent(String(id))}/stream`)
          videoType.value = guessMimeFromUrl(direct)
          videoError.value = ''
        }
      } else {
        // HLS 处理优先
        if (/\.m3u8(\?|$)/i.test(direct)) {
          videoType.value = 'application/vnd.apple.mpegurl'
          await trySetupHls(direct)
          videoSrc.value = direct // 供 Safari 原生播放
          videoError.value = ''
        } else {
          videoSrc.value = ''
          videoType.value = direct ? guessMimeFromUrl(direct) : 'video/mp4'
          videoError.value = ''
        }
      }
    }
    await nextTick()
    if (!lessonActive) return
    attachVideoGuards()
    // 加载目录（同课程其他节次）
    try {
      const list: any = await lessonApi.getLessonsByCourse(String(data.courseId))
      toc.value = Array.isArray(list) ? list : (list?.items || [])
    } catch { toc.value = [] }
    if (!lessonActive) return
    // 读取课程标题用于面包屑
    try {
      if (data?.courseId) {
        const resp: any = await courseApi.getCourseById(Number(data.courseId))
        const ct = resp?.data?.title || resp?.title || ''
        if (ct) courseTitle.value = String(ct)
      }
    } catch { courseTitle.value = '' }
    if (!lessonActive) return
    // 加载学生在本课程下的进度列表（与本地合并取最大，避免回退）
    try {
      if (data?.courseId) {
        const res: any = await lessonApi.getStudentCourseProgressList(String(data.courseId))
        const arr = (res?.data || res || []) as any[]
        const map: Record<string, number> = {}
        for (const p of (Array.isArray(arr) ? arr : [])) {
          const lid = String(p.lessonId || p.lesson_id || p.lessonID || p.id || '')
          const val = Number(p.progress ?? p.percentage ?? 0)
          if (lid) map[lid] = Number.isFinite(val) ? Math.round(val) : 0
        }
        const merged: Record<string, number> = { ...progressMap.value }
        for (const [lid, val] of Object.entries(map)) {
          const existed = Number(merged[lid] || 0)
          merged[lid] = Math.max(existed, Number(val || 0))
        }
        progressMap.value = merged
      }
    } catch { progressMap.value = {} }
    if (!lessonActive) return
    if (materialList === undefined) {
      try { materialList = await readMaterials(lessonId) } catch {}
    }
    if (!lessonActive) return
    if (materialList !== undefined) {
      materialsChecked.value = Object.fromEntries(materialList.map(item => [String(item.id), false]))
      materials.value = materialList
      materialsKnown = true
      try { await reconcileStoredProgressWithContent() } catch {}
    } else {
      materialsLoadFailed.value = true
    }
    if (!lessonActive) return
    // 加载关联作业（按课程取，再按 lessonId 过滤）
    try {
      if (data?.courseId) {
        const res: any = await (await import('@/api/assignment.api')).assignmentApi.getAssignmentsByCourse(String(data.courseId), { page: 1, size: 200 })
        const items = res?.items || res?.data?.items || res || []
        rawAssignments.value = Array.isArray(items) ? items : (items.items || [])
      } else {
        rawAssignments.value = []
      }
    } catch { rawAssignments.value = [] }
    // 开始自动上报
    startAutoReport()
  } finally {
    loading.value = false
  }
}

async function readMaterials(lessonId: string): Promise<any[]> {
  const response: any = await lessonApi.getLessonMaterials(lessonId)
  const list = response?.data ?? response
  if (!Array.isArray(list)) throw new Error('Invalid lesson material list')
  return list
}

async function reconcileStoredProgressWithContent() {
  if (!lessonActive || !materialsKnown) return
  const id = String(lesson.value?.id || '')
  if (!id) return
  // 后端存量
  let stored = progressMap.value[id]
  if (!Number.isFinite(stored)) {
    try {
      const detail: any = await studentApi.getLessonDetails(id)
      const p = detail?.data?.progress || detail?.progress || null
      const pv = Number(p?.progress ?? p?.percentage ?? p ?? 0)
      if (Number.isFinite(pv)) stored = Math.round(pv)
    } catch { stored = 0 as any }
  }
  if (!lessonActive) return
  const hasVideo = !!String(lesson.value?.videoUrl || '')
  const hasMaterials = (materials.value || []).length > 0
  const currentSig = computeContentSignature()
  const prevSig = readContentSignature(id)
  if (!hasVideo && !hasMaterials) {
    if (!Number.isFinite(stored) || stored < 100) {
      await lessonApi.updateLessonProgress(id, { progress: 100 })
      stored = 100 as any
    }
    writeContentSignature(id, currentSig)
  } else {
    // 不下调：尊重后端已有值（可能因作业完成被置 100）
    if (!Number.isFinite(stored)) stored = 0 as any
    // 若此前为完成态且内容变化，仅记录新签名，不在进入时下调；交给学习过程自然提升
    if ((stored as any) >= 100 && prevSig && prevSig !== currentSig) {
      writeContentSignature(id, currentSig)
    }
  }
  progressMap.value[id] = Number.isFinite(stored as any) ? Math.round(stored as any) : 0
}

async function syncStoredProgressOnce(lessonId: string) {
  if (!lessonId) return
  try {
    const detail: any = await studentApi.getLessonDetails(String(lessonId))
    const p = detail?.data?.progress || detail?.progress || null
    const pv = Number(p?.progress ?? p?.percentage ?? p ?? 0)
    if (Number.isFinite(pv)) {
      progressMap.value[String(lessonId)] = Math.round(pv)
    }
    const rv = normalizeLessonRating(p?.rating)
    lessonRating.value = rv
    savedLessonRating.value = rv
  } catch {}
}

async function loadNotes(lessonId: string) {
  if (!lessonActive || notesState.value === 'loading' || notesState.value === 'ready') return
  notesState.value = 'loading'
  try {
    const response: any = await lessonApi.getLessonNotes(lessonId)
    const saved = response?.data?.notes ?? response?.notes
    if (typeof saved !== 'string') throw new Error('Invalid lesson notes')
    if (!lessonActive) return
    notes.value = saved
    notesState.value = 'ready'
  } catch {
    if (lessonActive) notesState.value = 'failed'
  }
}

async function saveNotes() {
  if (!lesson.value?.id || notesState.value !== 'ready') return
  saving.value = true
  try {
    await lessonApi.addLessonNotes(String(lesson.value.id), notes.value.trim())
    uiStore.showNotification({
      type: 'success',
      title: '保存成功',
      message: String(t('student.lesson.notesSaved') || '笔记已保存')
    })
  } catch {
    uiStore.showNotification({
      type: 'error',
      title: '保存失败',
      message: String(t('student.lesson.notesSaveFailed') || '笔记保存失败，请稍后重试')
    })
  } finally {
    saving.value = false
  }
}

async function saveLessonRating() {
  if (!lesson.value?.id) return
  const nextRating = normalizeLessonRating(lessonRating.value)
  if (nextRating < 1) return
  ratingSaving.value = true
  try {
    await lessonApi.rateLesson(String(lesson.value.id), nextRating)
    lessonRating.value = nextRating
    savedLessonRating.value = nextRating
    uiStore.showNotification({
      type: 'success',
      title: String(t('student.lesson.ratingSavedTitle') || '评分成功'),
      message: String(t('student.lesson.ratingSaved') || '你的课时评分已保存，并会汇总到课程口碑分。')
    })
  } catch {
    uiStore.showNotification({
      type: 'error',
      title: String(t('student.lesson.ratingSaveFailedTitle') || '评分失败'),
      message: String(t('student.lesson.ratingSaveFailed') || '评分保存失败，请稍后重试')
    })
  } finally {
    ratingSaving.value = false
  }
}

onMounted(() => {
  const id = String(route.params.id || '')
  if (id) loadAll(id)
})
onBeforeUnmount(() => {
  lessonActive = false
  videoRequest.abort()
  releaseVideoUrl()
  releaseHls()
  stopAutoReport()
})
onBeforeUnmount(() => { if (fileObserver) { try { fileObserver.disconnect() } catch {} fileObserver = null } })

function onVideoClick() {
  const v = videoRef.value
  if (!v) return
  if (v.paused) v.play().catch(() => {})
}

function onLoadedMetadata() {
  const v = videoRef.value
  if (!v) return
  videoDuration.value = Number(v.duration || 0)
}

function onTimeUpdate() {
  const v = videoRef.value
  if (!v) return
  const dur = Number(v.duration || 0)
  const cur = Number(v.currentTime || 0)
  if (dur > 0) videoProgress.value = Math.min(1, cur / dur)
  // 记录观看秒数（简单累加，依赖 timeupdate 触发频率）
  videoWatchedSeconds.value = Math.max(videoWatchedSeconds.value, Math.floor(cur))
}

function onVideoEnded() {
  videoProgress.value = 1
  try { reportProgressImmediate('video_end') } catch {}
}

function attachVideoGuards() {
  const v = videoRef.value
  if (!v) return
  const allowScrub = (lesson.value?.allowScrubbing ?? true)
  const allowSpeed = (lesson.value?.allowSpeedChange ?? true)

  // 只在源变更时重新绑定
  const curSrc = v.currentSrc || (videoSrc.value || resolveVideo(String(lesson.value?.videoUrl || '')))
  if (guardsBoundForSrc === curSrc) return
  guardsBoundForSrc = curSrc

  lastAllowedTime = 0
  v.addEventListener('loadedmetadata', () => {
    if (!allowSpeed) {
      try { v.playbackRate = 1 } catch {}
    }
    lastAllowedTime = 0
  }, { once: true })

  v.addEventListener('timeupdate', () => {
    lastAllowedTime = v.currentTime || lastAllowedTime
  })

  v.addEventListener('ratechange', () => {
    if (!allowSpeed && Math.abs(v.playbackRate - 1) > 0.001) {
      try { v.playbackRate = 1 } catch {}
    }
  })

  v.addEventListener('seeking', () => {
    if (!allowScrub) {
      const cur = v.currentTime || 0
      if (Math.abs(cur - lastAllowedTime) > 1) {
        try { v.currentTime = lastAllowedTime } catch {}
      }
    }
  })

  // 进一步阻止点击控制栏改变 currentTime（进度条点击/拖动）
  if (!allowScrub) {
    v.addEventListener('mousedown', (e) => {
      const target = e.target as HTMLElement
      // 拦截对 <video> 控制区域的点击尝试（大部分浏览器将 seek 映射为控件事件）
      try { e.stopPropagation() } catch {}
    }, { capture: true })
    v.addEventListener('click', (e) => { try { e.stopPropagation() } catch {} }, { capture: true })
  }
}

// 当 allow 配置改变时，重新应用限制
watch(() => [lesson.value?.allowScrubbing, lesson.value?.allowSpeedChange, videoSrc.value], async () => {
  await nextTick()
  attachVideoGuards()
})

async function onVideoError() {
  if (!lessonActive) return
  try {
    const v = String(lesson.value?.videoUrl || '')
    if (!v) return
    // 如果此前未尝试 Blob，则尝试一次带鉴权的 Blob 拉取
    if (!/^blob:/.test(videoSrc.value)) {
      if (/^\d+$/.test(v)) {
        const blob: Blob = await fetchVideoBlob(String(v))
        setVideoBlob(blob, blob.type || 'video/mp4')
        if (!lessonActive) return
        await nextTick(); videoRef.value?.load?.()
        return
      }
      const m = v.match(/\/files\/(\d+)\/(?:download|preview|stream)(\b|$)/)
      if (v.startsWith(baseURL) && m && m[1]) {
        const blob: Blob = await fetchVideoBlob(String(m[1]))
        setVideoBlob(blob, blob.type || guessMimeFromUrl(v))
        if (!lessonActive) return
        await nextTick(); videoRef.value?.load?.()
        return
      }
    }
    // HLS 回退提示
    if (/\.m3u8(\?|$)/i.test(v)) {
      const ok = await trySetupHls(v)
      if (lessonActive && !ok) videoError.value = (t('student.courses.video.hlsNotSupported') as any) || '该浏览器不支持 HLS 播放，请尝试使用 Safari 或更换视频格式。'
    } else {
      videoError.value = (t('student.courses.video.playFailed') as any) || '视频播放失败，请检查网络或文件格式。'
    }
  } catch {
    if (!lessonActive) return
    videoError.value = (t('student.courses.video.playFailed') as any) || '视频播放失败，请检查网络或文件格式。'
  }
}

async function trySetupHls(url: string): Promise<boolean> {
  if (!lessonActive) return false
  try {
    // 若浏览器原生支持（如 Safari），无需 HLS.js
    const v = videoRef.value
    if (!v) return false
    const canNative = v.canPlayType('application/vnd.apple.mpegurl')
    if (canNative) return true
    // 运行时从 CDN 加载 hls.js，避免打包期解析依赖
    let HlsCtor: any = (window as any).Hls
    if (!HlsCtor) {
      const ok = await loadHlsFromCdn()
      if (!ok) return false
      HlsCtor = (window as any).Hls
    }
    if (!lessonActive || videoRef.value !== v) return false
    releaseHls()
    if (HlsCtor && HlsCtor.isSupported && HlsCtor.isSupported()) {
      const player = new HlsCtor()
      hls = player
      try {
        player.loadSource(url)
        player.attachMedia(v)
        return true
      } catch {
        releaseHls()
      }
    }
    return false
  } catch {
    return false
  }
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

// 统一的受保护视频 Blob 获取：按多端点与 inline 优先策略回退
async function fetchVideoBlob(id: string): Promise<Blob> {
  const client = (await import('@/api/config')).default as any
  const tries = [
    `/files/${encodeURIComponent(id)}/stream`,
    `/files/${encodeURIComponent(id)}/download`
  ]
  let lastErr: any = null
  const signal = videoRequest.signal
  for (const path of tries) {
    signal.throwIfAborted()
    try {
      const resp: any = await client.get(path, { responseType: 'blob', signal })
      const blob: Blob = resp instanceof Blob ? resp : new Blob([resp])
      if (blob && blob.size > 0) return blob
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr || new Error('Unable to fetch video blob')
}

function makeFileSentinelRef(id: string) {
  return (el: Element | import('vue').ComponentPublicInstance | null) => registerFileSentinel(el instanceof Element ? el : null, id)
}

function registerFileSentinel(el: Element | null, id: string) {
  if (!el) return
  if (!('IntersectionObserver' in window)) {
    materialsChecked.value[id] = true
    return
  }
  if (!fileObserver) {
    fileObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const fid = (entry.target as HTMLElement).getAttribute('data-fid') || ''
        if (entry.isIntersecting && fid) {
          materialsChecked.value[fid] = true
          try { fileObserver?.unobserve(entry.target) } catch {}
          try { reportProgressImmediate('material_seen') } catch {}
        }
      }
    }, { root: null, rootMargin: '0px', threshold: 1.0 })
  }
  try { fileObserver.observe(el as Element) } catch {}
}

// 内容签名：用于判定“后期新增内容”导致的重算，仅在此前为完成态时触发下调
function computeContentSignature(): string {
  try {
    const vid = String(lesson.value?.videoUrl || '')
    const mcount = (materials.value || []).length
    return `${vid ? 'v1' : 'v0'}#m${mcount}`
  } catch { return 'v0#m0' }
}

function signatureStorageKey(lessonId: string) { return `lesson_sig_${lessonId}` }
function readContentSignature(lessonId: string): string | null {
  try { return localStorage.getItem(signatureStorageKey(lessonId)) } catch { return null }
}
function writeContentSignature(lessonId: string, sig: string) {
  try { localStorage.setItem(signatureStorageKey(lessonId), sig) } catch {}
}

function goAssignment(id: string | number) {
  router.push(`/student/assignments/${id}/submit`)
}

function goToSiblingLesson(lessonId: string) {
  if (!lessonId) return
  router.push(`/student/lessons/${lessonId}`)
}

function formatDate(v: any) {
  try { const d = new Date(v); if (isNaN(d.getTime())) return ''; return d.toLocaleString() } catch { return '' }
}

function visibleAssignments(list: any[]): any[] {
  const now = Date.now()
  return (Array.isArray(list) ? list : []).filter((a: any) => {
    const st = String(a?.status || '').toLowerCase()
    if (!st) return true
    if (st === 'crafted' || st === 'draft') return false
    if (st === 'scheduled') {
      const ts = a?.publishAt || a?.publish_at
      if (!ts) return false
      try { return now >= new Date(ts).getTime() } catch { return false }
    }
    return true
  })
}

const totalMaterials = computed(() => (materials.value || []).length)
const viewedMaterials = computed(() => Object.values(materialsChecked.value || {}).filter(Boolean).length)
const materialsProgressPercent = computed(() => {
  const total = Number(totalMaterials.value || 0)
  if (total <= 0) return 0
  const viewed = Number(viewedMaterials.value || 0)
  return Math.min(100, Math.round((viewed / total) * 100))
})

function computeCombinedProgress(): number {
  const hasVideo = !!String(lesson.value?.videoUrl || '')
  const hasMaterials = (totalMaterials.value || 0) > 0
  const videoPct = Math.round((videoProgress.value || 0) * 100)
  const materialsPct = materialsProgressPercent.value
  if (hasVideo && hasMaterials) return Math.round((videoPct + materialsPct) / 2)
  if (hasVideo) return videoPct
  if (hasMaterials) return materialsPct
  return 0
}

async function reportProgressImmediate(reason?: string) {
  if (!lessonActive || !materialsKnown) return
  try {
    const progress = Math.min(100, Math.max(0, computeCombinedProgress()))
    const curId = String(lesson.value?.id || '')
    const storedNow = Number(progressMap.value[curId] || 0)
    // 不回退：仅当新合成进度高于已存进度时才上报
    if (!(progress > storedNow)) return
    const v = videoRef.value
    const payload: any = { progress }
    if (v) {
      const cur = Number(v.currentTime || 0)
      payload.lastPosition = Math.round(cur)
    }
    await lessonApi.updateLessonProgress(String(lesson.value.id), payload)
    progressMap.value[String(lesson.value.id)] = progress
    if (progress >= 100) {
    try {
      const cid = String(lesson.value?.courseId || '')
      if (cid) {
          const res: any = await lessonApi.getStudentCourseProgressList(cid)
          const arr = (res?.data || res || []) as any[]
          const map: Record<string, number> = {}
          for (const p of (Array.isArray(arr) ? arr : [])) {
            const lid = String(p.lessonId || p.lesson_id || p.lessonID || p.id || '')
            const val = Number(p.progress ?? p.percentage ?? 0)
            if (lid) map[lid] = Number.isFinite(val) ? Math.round(val) : 0
          }
          progressMap.value = { ...progressMap.value, ...map }
        }
      } catch {}
      }
    } catch {}
}

// 章节分组与折叠
const groupedChapters = computed(() => {
  const buckets: Record<string, any[]> = {}
  for (const l of (toc.value || [])) {
    const key = (l as any)?.chapterId ? String((l as any).chapterId) : '__ungrouped__'
    if (!buckets[key]) buckets[key] = []
    buckets[key].push(l)
  }
  const chapterKeys = Object.keys(buckets).filter(k => k !== '__ungrouped__')
  const orderOf = (it: any) => Number(it?.orderIndex ?? it?.order ?? it?.id ?? 0)
  const sorted = Object.fromEntries(Object.entries(buckets).map(([key, items]) =>
    [key, [...items].sort((a, b) => orderOf(a) - orderOf(b))]
  ))
  chapterKeys.sort((a, b) => {
    const la = sorted[a][0]
    const lb = sorted[b][0]
    return orderOf(la) - orderOf(lb)
  })
  const list: Array<{ key: string, title: string, items: any[] }> = []
  for (let i = 0; i < chapterKeys.length; i++) {
    const k = chapterKeys[i]
    const items = sorted[k]
    const title = `第${i + 1}章`
    list.push({ key: k, title, items })
  }
  const ungrouped = buckets['__ungrouped__'] || []
  if (ungrouped.length) {
    const items = sorted.__ungrouped__
    list.push({ key: '__ungrouped__', title: (t('student.courses.detail.noChapter') as any) || '未分组', items })
  }
  return list
})

const collapsedChapters = ref<Set<string>>(new Set<string>())
function isExpanded(key: string): boolean { return !collapsedChapters.value.has(key) }
function toggleChapter(key: string) {
  const set = new Set(collapsedChapters.value)
  if (set.has(key)) {
    set.delete(key)
  } else {
    set.add(key)
  }
  collapsedChapters.value = set
}

// 进度
function getLessonProgress(lessonId: string | number): number {
  const v = progressMap.value[String(lessonId)]
  return Number.isFinite(v) ? Math.round(v) : 0
}
const myProgressPercent = computed(() => {
  const id = String(lesson.value?.id || '')
  if (!id) return Math.min(100, Math.max(0, computeCombinedProgress()))
  const v = progressMap.value[id]
  if (Number.isFinite(v)) return Math.round(v)
  return Math.min(100, Math.max(0, computeCombinedProgress()))
})

// 页面级子标题：以“温暖鼓励”为基调（后续 copy-i18n 会统一收敛到 i18n keys）
const pageSubtitle = computed(() => {
  const p = Math.round(Number(myProgressPercent.value || 0))
  if (!Number.isFinite(p) || p <= 0) return String(t('student.lesson.subtitleStart'))
  if (p >= 100) return String(t('student.lesson.subtitleDone'))
  // 统一用 i18n 模板句
  return String(t('student.lesson.subtitleProgress', { progress: p }))
})

const ratingStatusText = computed(() => {
  if (savedLessonRating.value > 0 && lessonRating.value === savedLessonRating.value) {
    return String(t('student.lesson.ratingCurrent') || '已保存你的评分')
  }
  if (lessonRating.value > 0) {
    return String(t('student.lesson.ratingPending') || '已选择星级，点击提交即可保存')
  }
  return String(t('student.lesson.ratingSelectHint') || '点击星星即可选择 1-5 分。')
})

function normalizeLessonRating(value: unknown): number {
  const safe = Number(value)
  if (!Number.isFinite(safe) || safe <= 0) return 0
  return Math.max(1, Math.min(5, Math.round(safe)))
}

function updateLessonRating(value: number) {
  lessonRating.value = normalizeLessonRating(value)
}
</script>

 
