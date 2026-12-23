<template>
  <div :class="wrapperClass" :style="wrapperStyle">
    <img
      v-if="modeResolved === 'img' && finalSrc"
      :src="finalSrc"
      :alt="alt || 'avatar'"
      :class="['w-full h-full', fitClass]"
      @error="onImgError"
    />
    <slot v-else></slot>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api } from '@/api/config'
import { fileApi } from '@/api/file.api'

const props = withDefaults(defineProps<{
  avatar?: string | null
  size?: number | string
  alt?: string
  rounded?: boolean
  fit?: 'cover' | 'contain'
  mode?: 'auto' | 'img' | 'background'
  fallbackSrc?: string | null
}>(), {
  size: 32,
  rounded: true,
  fit: 'cover',
  mode: 'auto',
  fallbackSrc: null
})

const wrapperClass = computed(() => [
  'overflow-hidden bg-gray-100 dark:bg-gray-700 flex items-center justify-center',
  props.rounded ? 'rounded-full' : 'rounded'
])

const sizeStyle = computed(() => ({
  width: typeof props.size === 'number' ? `${props.size}px` : String(props.size),
  height: typeof props.size === 'number' ? `${props.size}px` : String(props.size)
}))

function extractFileIdFromPath(path: string): string | null {
  try {
    const m = String(path).match(/\/files\/(\d+)(?:\/|$)/)
    return m && m[1] ? m[1] : null
  } catch { return null }
}

const avatarKind = computed<'none' | 'http' | 'path' | 'fileId'>(() => {
  const av = props.avatar
  if (!av) return 'none'
  const s = String(av)
  if (/^data:/i.test(s)) return 'http'
  if (/^https?:\/\//i.test(s)) return 'http'
  if (s.startsWith('/')) return 'path'
  if (/^\d+$/.test(s)) return 'fileId'
  return 'none'
})

const imgSrc = computed(() => {
  const av = props.avatar
  if (!av) return null
  const s = String(av)
  const isHttp = /^https?:\/\//i.test(s)
  if (/^data:/i.test(s)) return s
  if (isHttp) return s
  // 非 http 的资源（fileId 或相对路径）需要带鉴权头，交给 tryLoadBlob 通过 fetch/axios 拉取
  return null
})

const isSvgLike = computed(() => {
  const av = props.avatar
  if (!av) return false
  const s = String(av)
  return /\.svg(\?|#|$)/i.test(s) || /format=svg/i.test(s) || /^data:image\/svg\+xml/i.test(s)
})

const modeResolved = computed(() => {
  if (props.mode === 'img' || props.mode === 'background') return props.mode
  return isSvgLike.value ? 'background' : 'img'
})

const fitClass = computed(() => (props.fit === 'contain' ? 'object-contain' : 'object-cover'))

const backgroundStyle = computed(() => {
  if (modeResolved.value !== 'background' || !imgSrc.value) return {}
  return {
    backgroundImage: `url("${imgSrc.value}")`,
    backgroundSize: props.fit === 'contain' ? 'contain' : 'cover',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat'
  } as Record<string, string>
})

const wrapperStyle = computed(() => ({
  ...sizeStyle.value,
  ...backgroundStyle.value
}))

const hadError = ref(false)
const blobUrl = ref<string | null>(null)
const finalSrc = computed(() => {
  if (hadError.value) return props.fallbackSrc || null
  // 非 http 头像必须先走鉴权拉取 blob（否则 <img> 直链会 401/400 并刷屏）
  if (avatarKind.value === 'http') return imgSrc.value
  return blobUrl.value || props.fallbackSrc || null
})

// 每次预览只持有自己的对象 URL；切换头像或卸载后不再采用此前的响应。
watch(() => props.avatar, async (av, _, onCleanup) => {
  let active = true
  let ownedUrl: string | null = null
  onCleanup(() => {
    active = false
    if (ownedUrl) URL.revokeObjectURL(ownedUrl)
  })
  blobUrl.value = null
  hadError.value = false
  if (!av || avatarKind.value === 'http') return

  try {
    const token = localStorage.getItem('token')
    if (!token) {
      hadError.value = true
      return
    }
    const s = String(av)
    const id = s.startsWith('/') ? extractFileIdFromPath(s) : s
    let resp: Blob
    if (id && /^\d+$/.test(id)) {
      resp = await fileApi.getPreview(id)
    } else if (s.startsWith('/')) {
      resp = await api.get(s, { responseType: 'blob' })
    } else {
      return
    }
    if (!active) return
    ownedUrl = URL.createObjectURL(resp)
    blobUrl.value = ownedUrl
    hadError.value = false
  } catch {
    if (active) hadError.value = true
  }
}, { immediate: true })

const onImgError = () => { hadError.value = true }
</script>

<style scoped></style>

