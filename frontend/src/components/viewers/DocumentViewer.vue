<template>
  <div class="w-full">
    <liquid-glass class="rounded-2xl overflow-hidden" containerClass="border border-white/30 dark:border-white/10">
      <div v-if="loading" class="text-sm text-gray-500 py-6 text-center">{{ t('student.courses.loading') }}</div>
      <div v-else-if="error" class="text-sm text-red-500 py-6 text-center">{{ error }}</div>

      <!-- PDF 预览 -->
      <div v-else-if="mode==='pdf'" ref="containerRef">
        <iframe :src="pdfSrc" class="w-full h-[70vh]" referrerpolicy="no-referrer"></iframe>
      </div>

      <!-- DOCX 预览（mammoth 转 HTML） -->
      <div v-else-if="mode==='docx'" ref="containerRef" class="prose max-w-none bg-white dark:bg-gray-800 p-4 overflow-auto" style="max-height: 70vh;">
        <div v-html="docxHtml"></div>
      </div>

      <!-- 其他类型：给出下载提示 -->
      <div v-else class="text-sm text-gray-600 py-6 text-center">
        <slot name="fallback">
          {{ t('student.courses.detail.noInlinePreview') || '该文件不支持在线预览，请下载查看。' }}
        </slot>
        <div class="mt-3">
          <a
            :href="downloadHref"
            class="btn btn-sm btn-primary rounded-full"
            :download="displayName"
          >
            {{ t('student.courses.detail.download') || '下载' }}
          </a>
        </div>
      </div>
    </liquid-glass>
  </div>
  
</template>

<script lang="ts">
interface MammothPreview {
  convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }>
}

let mammothLoad: Promise<MammothPreview> | undefined

function loadMammoth(): Promise<MammothPreview> {
  const win = window as Window & { mammoth?: MammothPreview }
  if (win.mammoth?.convertToHtml) return Promise.resolve(win.mammoth)

  if (!mammothLoad) {
    mammothLoad = new Promise<MammothPreview>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://unpkg.com/mammoth/mammoth.browser.min.js'
      script.onload = () => {
        if (win.mammoth?.convertToHtml) resolve(win.mammoth)
        else {
          script.remove()
          reject(new Error('mammoth load failed'))
        }
      }
      script.onerror = () => {
        script.remove()
        reject(new Error('mammoth load failed'))
      }
      document.head.appendChild(script)
    }).finally(() => { mammothLoad = undefined })
  }
  return mammothLoad
}
</script>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import apiClient, { baseURL } from '@/api/config'
import LiquidGlass from '@/components/ui/LiquidGlass.vue'

interface FileLike { id: string|number; originalName?: string; fileName?: string; mimeType?: string; extension?: string }
interface Props { file: FileLike }

const props = defineProps<Props>()
const { t } = useI18n()

const loading = ref(true)
const error = ref('')
const mode = ref<'pdf' | 'docx' | 'other'>('other')
const pdfSrc = ref('')
const docxHtml = ref('')
const containerRef = ref<HTMLElement | null>(null)
const displayName = ref('')
const downloadHref = computed(() => {
  const token = localStorage.getItem('token')
  const qs = token ? `?token=${encodeURIComponent(token)}` : ''
  return `${baseURL}/files/${encodeURIComponent(String(props.file.id))}/download${qs}`
})

let previewRequest: AbortController | undefined

function getExt(): string {
  const name = (props.file.originalName || props.file.fileName || '').toLowerCase()
  const ext = props.file.extension || name.split('.').pop() || ''
  return ext.toLowerCase()
}

async function preview() {
  previewRequest?.abort()
  const request = new AbortController()
  previewRequest = request
  const { signal } = request
  loading.value = true
  error.value = ''
  pdfSrc.value = ''
  docxHtml.value = ''

  try {
    const ext = getExt()
    displayName.value = props.file.originalName || props.file.fileName || `#${props.file.id}`
    if (ext === 'pdf') {
      // 直接使用服务端预览直链 + token 查询参数，让浏览器 PDF 工具栏读取响应头中的文件名
      const token = localStorage.getItem('token')
      const qs = token ? `?token=${encodeURIComponent(token)}` : ''
      pdfSrc.value = `${baseURL}/files/${encodeURIComponent(String(props.file.id))}/preview${qs}`
      mode.value = 'pdf'
    } else if (ext === 'docx') {
      const arrBuf: ArrayBuffer = await apiClient.get(`/files/${encodeURIComponent(String(props.file.id))}/download`, { responseType: 'arraybuffer', signal })
      if (signal.aborted) return
      const mammoth = await loadMammoth()
      if (signal.aborted) return
      const result = await mammoth.convertToHtml({ arrayBuffer: arrBuf })
      if (signal.aborted) return
      docxHtml.value = result.value
      mode.value = 'docx'
    } else {
      mode.value = 'other'
    }
  } catch (e: any) {
    if (signal.aborted) return
    let message = e?.message || '加载失败'
    try {
      // 某些响应错误体由 Axios 读成 Blob。
      if (e?.response?.data instanceof Blob) {
        message = await e.response.data.text() || message
      }
    } catch {}
    if (signal.aborted) return
    error.value = message
    mode.value = 'other'
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

onMounted(preview)
onBeforeUnmount(() => { previewRequest?.abort() })
watch(() => props.file?.id, preview)
</script>

<style scoped>
.prose :deep(h1,h2,h3,h4,h5) { margin: 0.5rem 0; }
.prose :deep(p) { margin: 0.25rem 0; }
</style>


