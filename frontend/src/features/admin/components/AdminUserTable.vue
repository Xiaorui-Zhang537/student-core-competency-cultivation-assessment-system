<template>
  <div>
    <div v-if="headerTitle || $slots.header" class="flex items-center justify-between gap-3 mb-3">
      <div class="min-w-0">
        <div v-if="headerTitle" class="text-sm font-medium truncate">{{ headerTitle }}</div>
        <div v-if="headerSubtitle" class="text-xs text-subtle mt-1 whitespace-pre-line break-words">{{ headerSubtitle }}</div>
      </div>
      <div class="shrink-0 flex items-center gap-2">
        <slot name="header" />
        <Button v-if="allowCreate" variant="primary" size="sm" @click="openCreate">
          <plus-icon class="w-4 h-4 mr-2" />
          {{ t('common.create') || '创建' }}
        </Button>
      </div>
    </div>

    <loading-overlay v-if="loading" :text="String(t('common.loading') || '加载中…')" />
    <error-state
      v-else-if="error"
      class="mt-2"
      :title="String(t('common.error') || '加载失败')"
      :message="error"
      :retry-label="String(t('common.retry') || '重试')"
      @retry="reload"
    />

    <card v-else padding="md" tint="secondary" class="mt-2">
      <glass-table>
        <template #head>
          <tr>
            <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap">
              {{ t('common.columns.id') || 'ID' }}
            </th>
            <th class="px-6 py-3 text-left text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide">
              {{ personHeader }}
            </th>
            <th v-if="showRoleColumn" class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap w-40">
              {{ t('common.columns.role') || 'Role' }}
            </th>
            <th class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap w-40">
              {{ t('common.columns.status') || 'Status' }}
            </th>
            <th v-if="showActions" class="px-6 py-3 text-center text-xs font-semibold text-gray-700 dark:text-gray-200 tracking-wide whitespace-nowrap">
              {{ t('common.columns.actions') || 'Actions' }}
            </th>
          </tr>
        </template>

        <template #body>
          <tr v-for="u in items" :key="u.id" class="hover:bg-white/10 transition-colors duration-150">
            <td class="px-6 py-3 text-center font-mono text-xs">{{ u.id }}</td>
            <td class="px-6 py-3">
              <div class="flex items-start gap-3">
                <user-avatar :avatar="u.avatar" :size="36" class="shrink-0 self-center">
                  <div class="w-9 h-9 rounded-full bg-gray-200 dark:bg-gray-600 ring-1 ring-white/20" />
                </user-avatar>
                <div class="min-w-0">
                  <div class="flex items-center gap-2 min-w-0">
                    <div class="font-medium truncate">{{ u.nickname || u.username }}</div>
                    <badge v-if="showMbti(u)" size="sm" :variant="getMbtiVariant(u.mbti)">
                      MBTI · {{ String(u.mbti || '').toUpperCase() }}
                    </badge>
                  </div>

                  <div class="mt-1 space-y-0.5 text-xs text-subtle">
                    <div v-if="buildFullName(u)">
                      <span class="text-subtle">{{ t('admin.people.fields.fullName') || '姓名' }}:</span>
                      {{ buildFullName(u) }}
                    </div>

                    <div v-if="u.email">
                      <span class="text-subtle">{{ t('shared.profile.fields.email') || '邮箱' }}:</span>
                      {{ u.email }}
                    </div>

                    <template v-if="mode === 'students'">
                      <div v-if="u.studentNo">
                        <span class="text-subtle">{{ t('shared.profile.fields.studentNo') || '学号' }}:</span>
                        {{ u.studentNo }}
                      </div>
                    </template>

                    <template v-else-if="mode === 'teachers'">
                      <div v-if="u.teacherNo">
                        <span class="text-subtle">{{ t('shared.profile.fields.teacherNo') || '工号' }}:</span>
                        {{ u.teacherNo }}
                      </div>
                    </template>

                    <template v-else>
                      <div v-if="u.studentNo">
                        <span class="text-subtle">{{ t('shared.profile.fields.studentNo') || '学号' }}:</span>
                        {{ u.studentNo }}
                      </div>
                      <div v-if="u.teacherNo">
                        <span class="text-subtle">{{ t('shared.profile.fields.teacherNo') || '工号' }}:</span>
                        {{ u.teacherNo }}
                      </div>
                      <div v-if="u.createdAt">
                        <span class="text-subtle">{{ t('common.columns.createdAt') || '创建时间' }}:</span>
                        {{ formatDateTime(u.createdAt) }}
                      </div>
                    </template>
                  </div>
                </div>
              </div>
            </td>
            <td v-if="showRoleColumn" class="px-6 py-3 text-center w-40">
              <glass-popover-select
                :model-value="u.role"
                :options="roleEditOptions"
                size="sm"
                :disabled="!allowRoleEdit"
                @update:modelValue="(v:any) => onChangeRole(u, v)"
              />
            </td>
            <td class="px-6 py-3 text-center w-40">
              <glass-popover-select
                :model-value="u.status"
                :options="statusEditOptions"
                size="sm"
                @update:modelValue="(v:any) => onChangeStatus(u, v)"
              />
            </td>
            <td v-if="showActions" class="px-6 py-3 text-center whitespace-nowrap">
              <div class="inline-flex justify-center">
                <div class="relative" @click.stop :ref="(el: Element | ComponentPublicInstance | null) => setMenuButtonRef((el as HTMLElement) ?? null, String(u.id))">
                  <Button size="sm" variant="ghost" @click="toggleRowMenu(String(u.id))">
                    <ellipsis-vertical-icon class="w-4 h-4" />
                  </Button>
                  <teleport to="body">
                    <div
                      v-if="showRowMenu === String(u.id)"
                      class="fixed z-[9999] rounded-2xl shadow-lg popover-glass border border-white/25 dark:border-white/10 overflow-y-auto no-scrollbar p-1"
                      :style="{ left: menuPos.left + 'px', top: menuPos.top + 'px', width: menuPos.width + 'px', maxHeight: '220px' }"
                      @click.stop
                    >
                      <div class="py-1 space-y-1">
                        <Button v-if="canOpenDetail(u)" variant="menu" size="sm" class="w-full justify-start gap-2" @click="onMenuView(u)">
                          <eye-icon class="w-4 h-4" />
                          {{ t('common.view') || '查看' }}
                        </Button>
                        <Button v-if="canChat(u)" variant="menu" size="sm" class="w-full justify-start gap-2" @click="onMenuChat(u)">
                          <chat-bubble-left-icon class="w-4 h-4" />
                          {{ t('shared.chat.open') || '聊天' }}
                        </Button>
                        <Button variant="menu" size="sm" class="w-full justify-start gap-2" @click="onMenuAudit(u)">
                          <shield-check-icon class="w-4 h-4" />
                          {{ t('admin.student360.auditAiVoice') || 'AI/口语审计' }}
                        </Button>
                        <template v-if="mode === 'users'">
                          <hr class="my-1 border-white/10" />
                          <Button variant="menu" size="sm" class="w-full justify-start gap-2" :disabled="opLoadingId===u.id" @click="onMenuReset(u)">
                            <arrow-path-icon class="w-4 h-4" />
                            {{ t('auth.forgotPassword.send') || '重置密码' }}
                          </Button>
                        </template>
                      </div>
                    </div>
                  </teleport>
                </div>
              </div>
            </td>
          </tr>

          <tr v-if="items.length === 0">
            <td :colspan="colSpan" class="px-6 py-6">
              <empty-state :title="String(t('common.empty') || '暂无数据')" />
            </td>
          </tr>
        </template>
      </glass-table>

      <pagination-bar
        :page="page"
        :page-size="pageSize"
        :total-items="total"
        :total-pages="totalPages"
        :disabled="loading"
        @update:page="(v: number) => { page = v; reload() }"
        @update:pageSize="(v: number) => { pageSize = v; page = 1; reload() }"
      />
    </card>

    <glass-modal v-if="showCreate" :title="String(t('common.create') || '创建用户')" size="md" heightVariant="tall" @close="closeCreate">
      <form class="space-y-3" @submit.prevent="create">
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label class="block text-sm font-medium mb-1">{{ t('auth.register.form.username.label') || '用户名' }}</label>
            <glass-input v-model="form.username" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">{{ t('auth.register.form.email.label') || '邮箱' }}</label>
            <glass-input v-model="form.email" type="email" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">{{ t('auth.register.form.password.label') || '密码' }}</label>
            <glass-input v-model="form.password" type="password" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">{{ t('common.columns.role') || '角色' }}</label>
            <glass-popover-select v-model="form.role" :options="roleCreateOptions" size="sm" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">{{ t('common.columns.status') || '状态' }}</label>
            <glass-popover-select v-model="form.status" :options="statusEditOptions" size="sm" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">{{ t('admin.people.fields.nickname') || '昵称' }}</label>
            <glass-input v-model="form.nickname" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">{{ t('admin.people.fields.studentNo') || '学号' }}</label>
            <glass-input v-model="form.studentNo" />
          </div>
          <div>
            <label class="block text-sm font-medium mb-1">{{ t('admin.people.fields.teacherNo') || '工号' }}</label>
            <glass-input v-model="form.teacherNo" />
          </div>
        </div>

        <div class="flex justify-end gap-2 pt-2">
          <Button variant="ghost" type="button" @click="closeCreate">{{ t('common.cancel') || '取消' }}</Button>
          <Button variant="primary" type="submit" :disabled="createLoading">{{ t('common.confirm') || '确认' }}</Button>
        </div>
      </form>
    </glass-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch, type ComponentPublicInstance } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import Card from '@/components/ui/Card.vue'
import Button from '@/components/ui/Button.vue'
import Badge from '@/components/ui/Badge.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import PaginationBar from '@/components/ui/PaginationBar.vue'
import GlassPopoverSelect from '@/components/ui/filters/GlassPopoverSelect.vue'
import GlassModal from '@/components/ui/GlassModal.vue'
import GlassInput from '@/components/ui/inputs/GlassInput.vue'
import GlassTable from '@/components/ui/tables/GlassTable.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { ArrowPathIcon, ChatBubbleLeftIcon, EllipsisVerticalIcon, EyeIcon, PlusIcon, ShieldCheckIcon } from '@heroicons/vue/24/outline'
import { adminApi, type AdminUserCreateRequest, type AdminUserListItem } from '@/api/admin.api'
import { useUIStore } from '@/stores/ui'
import { useChatStore } from '@/stores/chat'
import { useAuthStore } from '@/stores/auth'
import { getMbtiVariant } from '@/shared/utils/badgeColor'

type Mode = 'users' | 'students' | 'teachers'

const props = withDefaults(defineProps<{
  mode: Mode
  keyword?: string
  status?: string
  /** 固定 role 过滤（students/teachers tab 使用） */
  roleFixed?: string
  allowCreate?: boolean
  allowRoleEdit?: boolean
  headerTitle?: string
  headerSubtitle?: string
}>(), {
  keyword: '',
  status: '',
  roleFixed: '',
  allowCreate: false,
  allowRoleEdit: true,
  headerTitle: '',
  headerSubtitle: '',
})

const { t } = useI18n()
const ui = useUIStore()
const router = useRouter()
const chat = useChatStore()
const auth = useAuthStore()

const myUserId = computed(() => {
  try {
    const id = (auth.user as any)?.id
    if (id != null && id !== '') return Number(id)
  } catch {}
  try {
    const ls = localStorage.getItem('userId')
    if (ls) return Number(ls)
  } catch {}
  return NaN
})

function isSelf(u: AdminUserListItem): boolean {
  const mine = Number(myUserId.value)
  const target = Number((u as any)?.id)
  if (!Number.isFinite(mine)) return false
  return mine === target
}

function canChat(u: AdminUserListItem): boolean {
  return !isSelf(u)
}

const loading = ref(false)
const error = ref<string | null>(null)
const items = ref<AdminUserListItem[]>([])
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const totalPages = ref(1)

const opLoadingId = ref<number | null>(null)
const showRowMenu = ref<string | null>(null)
const menuButtonMap = new Map<string, HTMLElement>()
const menuPos = ref({ left: 0, top: 0, width: 168 })
let followHandler: (() => void) | null = null

const showRoleColumn = computed(() => props.mode === 'users')
const showActions = computed(() => true)
const colSpan = computed(() => 4 + (showRoleColumn.value ? 1 : 0))

const personHeader = computed(() => {
  if (props.mode === 'students') return t('admin.tabs.students') || '学生'
  if (props.mode === 'teachers') return t('admin.tabs.teachers') || '教师'
  return t('admin.tabs.users') || '用户'
})

const roleEditOptions = computed(() => ([
  { label: String(t('admin.roles.student') || 'student'), value: 'student' },
  { label: String(t('admin.roles.teacher') || 'teacher'), value: 'teacher' },
  { label: String(t('admin.roles.admin') || 'admin'), value: 'admin' },
]))
const roleCreateOptions = roleEditOptions
const statusEditOptions = computed(() => ([
  { label: String(t('admin.people.userStatus.active') || 'active'), value: 'active' },
  { label: String(t('admin.people.userStatus.disabled') || 'disabled'), value: 'disabled' },
]))

// 三个页签分别保留自己的分页和请求顺序，只有当前表格的最新请求可以更新列表。
let loadVersion = 0

async function reload() {
  const version = ++loadVersion
  loading.value = true
  error.value = null
  try {
    const res = await adminApi.pageUsers({
      page: page.value,
      size: pageSize.value,
      keyword: (props.keyword || '').trim() || undefined,
      role: (props.roleFixed || '').trim() || undefined,
      status: (props.status || '').trim() || undefined,
    })
    if (version !== loadVersion) return
    items.value = (res?.items || []) as any
    total.value = Number((res as any)?.total || 0)
    totalPages.value = Number((res as any)?.totalPages || 1)
  } catch (e: any) {
    if (version !== loadVersion) return
    error.value = e?.message || 'Failed to load'
  } finally {
    if (version === loadVersion) loading.value = false
  }
}

async function onChangeRole(u: AdminUserListItem, v: string) {
  if (!props.allowRoleEdit) return
  opLoadingId.value = u.id
  try {
    await adminApi.updateUserRole(u.id, String(v))
    u.role = String(v)
    ui.showNotification({ type: 'success', title: 'OK', message: 'Role updated' })
  } catch (e: any) {
    ui.showNotification({ type: 'error', title: 'Error', message: e?.message || 'Failed' })
  } finally {
    opLoadingId.value = null
  }
}

async function onChangeStatus(u: AdminUserListItem, v: string) {
  opLoadingId.value = u.id
  try {
    await adminApi.updateUserStatus(u.id, String(v))
    u.status = String(v)
    ui.showNotification({ type: 'success', title: 'OK', message: 'Status updated' })
  } catch (e: any) {
    ui.showNotification({ type: 'error', title: 'Error', message: e?.message || 'Failed' })
  } finally {
    opLoadingId.value = null
  }
}

async function sendReset(u: AdminUserListItem) {
  opLoadingId.value = u.id
  try {
    await adminApi.sendResetPasswordEmail(u.id, (localStorage.getItem('locale') || 'zh-CN') as any)
    ui.showNotification({ type: 'success', title: 'OK', message: 'Reset email sent' })
  } catch (e: any) {
    ui.showNotification({ type: 'error', title: 'Error', message: e?.message || 'Failed' })
  } finally {
    opLoadingId.value = null
  }
}

function buildFullName(u: AdminUserListItem) {
  const first = String(u.firstName || '').trim()
  const last = String(u.lastName || '').trim()
  const joined = `${last}${first}`.trim()
  return joined || ''
}

function showMbti(u: AdminUserListItem): boolean {
  const code = String(u.mbti || '').trim()
  if (!code) return false
  if (props.mode === 'students' || props.mode === 'teachers') return true
  const role = String(u.role || '').toLowerCase()
  return role === 'student' || role === 'teacher'
}

function formatDateTime(v?: string) {
  if (!v) return '-'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return String(v)
  return d.toLocaleString()
}

function canOpenDetail(u: AdminUserListItem) {
  if (props.mode === 'students' || props.mode === 'teachers') return true
  const role = String(u.role || '').toLowerCase()
  return role === 'student' || role === 'teacher'
}

function openDetailByUser(u: AdminUserListItem) {
  const id = Number(u.id)
  if (props.mode === 'students') return router.push(`/admin/students/${id}`)
  if (props.mode === 'teachers') return router.push(`/admin/teachers/${id}`)
  const role = String(u.role || '').toLowerCase()
  if (role === 'student') return router.push(`/admin/students/${id}`)
  if (role === 'teacher') return router.push(`/admin/teachers/${id}`)
}

/**
 * 打开与指定用户的一对一聊天抽屉。
 */
function openChat(u: AdminUserListItem) {
  if (isSelf(u)) {
    ui.showNotification({ type: 'warning', title: '提示', message: '不能给自己发送消息' })
    return
  }
  const name = String(u.nickname || u.username || `#${u.id}`)
  const avatar = String((u as any).avatar || '')
  chat.openChat(u.id, name, null, avatar || null)
}

function openAudit(u: AdminUserListItem) {
  const name = String(u.nickname || u.username || `#${u.id}`)
  const avatar = String((u as any).avatar || '')
  const role = String((u as any).role || '')
  router.push({ path: `/admin/audit/${u.id}`, query: { name, avatar: avatar || undefined, role: role || undefined } })
}

function setMenuButtonRef(el: HTMLElement | null, id: string) {
  if (!id) return
  if (el) menuButtonMap.set(id, el)
  else menuButtonMap.delete(id)
}

function computeMenuPos(id: string) {
  const btn = menuButtonMap.get(id)
  if (!btn) return
  const rect = btn.getBoundingClientRect()
  const margin = 6
  const viewportW = window.innerWidth
  const viewportH = window.innerHeight
  const minWidth = 168
  const preferredWidth = Math.max(minWidth, rect.width)
  let left = rect.right - preferredWidth
  left = Math.max(8, Math.min(left, viewportW - preferredWidth - 8))
  let top = rect.bottom + margin
  const estimatedMenuH = 180
  if (top + estimatedMenuH > viewportH - 8) top = Math.max(8, rect.top - margin - estimatedMenuH)
  menuPos.value = { left, top, width: preferredWidth }
}

function bindMenuFollowHandler() {
  if (followHandler) return
  followHandler = () => {
    if (!showRowMenu.value) return
    computeMenuPos(showRowMenu.value)
  }
  window.addEventListener('scroll', followHandler, { passive: true })
  window.addEventListener('resize', followHandler, { passive: true })
}

function unbindMenuFollowHandler() {
  if (!followHandler) return
  window.removeEventListener('scroll', followHandler)
  window.removeEventListener('resize', followHandler)
  followHandler = null
}

function closeRowMenu() {
  showRowMenu.value = null
}

function toggleRowMenu(id: string) {
  if (showRowMenu.value === id) {
    closeRowMenu()
    return
  }
  showRowMenu.value = id
  nextTick(() => {
    computeMenuPos(id)
    bindMenuFollowHandler()
  })
}

function onMenuView(u: AdminUserListItem) {
  closeRowMenu()
  openDetailByUser(u)
}

function onMenuChat(u: AdminUserListItem) {
  closeRowMenu()
  openChat(u)
}

function onMenuAudit(u: AdminUserListItem) {
  closeRowMenu()
  openAudit(u)
}

function onMenuReset(u: AdminUserListItem) {
  closeRowMenu()
  sendReset(u)
}

// Create modal
const showCreate = ref(false)
const createLoading = ref(false)
const form = reactive<AdminUserCreateRequest & { status: 'active' | 'disabled' }>({
  username: '',
  email: '',
  password: '',
  role: 'student',
  status: 'active',
  nickname: '',
  studentNo: '',
  teacherNo: '',
})

function openCreate() {
  showCreate.value = true
}
function closeCreate() {
  showCreate.value = false
}

async function create() {
  createLoading.value = true
  try {
    await adminApi.createUser(form)
    ui.showNotification({ type: 'success', title: 'OK', message: 'User created' })
    closeCreate()
    page.value = 1
    await reload()
  } catch (e: any) {
    ui.showNotification({ type: 'error', title: 'Error', message: e?.message || 'Failed' })
  } finally {
    createLoading.value = false
  }
}

watch(() => [props.keyword, props.status, props.roleFixed], () => {
  page.value = 1
  reload()
})

const handleDocClick = () => closeRowMenu()

onMounted(() => {
  reload()
  document.addEventListener('click', handleDocClick)
})

onUnmounted(() => {
  loadVersion++
  document.removeEventListener('click', handleDocClick)
  unbindMenuFollowHandler()
})

watch(showRowMenu, (v) => {
  if (v) bindMenuFollowHandler()
  else unbindMenuFollowHandler()
})
</script>

