<template>
  <div class="p-6 min-h-screen">
    <div v-if="postDetailLoading && !currentPost" class="text-center">{{ t('shared.community.detail.loading') }}</div>
    <div v-else-if="!currentPost && failedDetailId === routePostId" class="text-center">
      <p role="status">{{ commentLabel('postLoadFailed') }}</p>
      <Button size="sm" variant="outline" @click="retryPostDetail">{{ t('common.retry') }}</Button>
    </div>
    <div v-else-if="!currentPost" class="text-center">{{ t('shared.community.detail.notFound') }}</div>
    
    <div v-if="currentPost" class="max-w-4xl mx-auto">
      <!-- Back Button -->
      <a
        href="#"
        role="button"
        tabindex="0"
        @click.stop.prevent="goBackCommunity"
        @keydown.enter.stop.prevent="goBackCommunity"
        class="inline-flex items-center text-sm text-subtle mb-4 cursor-pointer relative z-20 pointer-events-auto hover-theme-primary"
      >
        <svg class="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"></path></svg>
        {{ t('shared.community.detail.back') }}
      </a>

      <page-header
        :container="false"
        :title="safePostTitle"
        class="mb-6"
      />

      <!-- Post Header -->
      <div class="panel-v2 panel-v2-secondary glass-regular glass-tint-secondary rounded-2xl p-6 mb-6" v-glass="{ strength: 'regular', interactive: true }">
        <div class="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-subtle">
              <div class="flex items-center gap-2">
                <user-avatar :avatar="currentPost.author?.avatar" :size="20">
                  <user-icon class="w-5 h-5" />
                </user-avatar>
                <span class="text-base-content">{{ displayUserName(currentPost.author) || t('shared.community.list.anonymous') }}</span>
              </div>
              <span>{{ t('shared.community.detail.postedAt', { datetime: formatDate(currentPost.createdAt) }) }}</span>
              <div class="flex items-center gap-1"><eye-icon class="w-4 h-4" /><span>{{ currentPost.viewCount }}</span></div>
              <div class="flex items-center gap-1"><chat-bubble-left-icon class="w-4 h-4" /><span>{{ currentPost.commentCount }}</span></div>
            </div>
            <div v-if="currentPost.tags?.length" class="flex items-center flex-wrap gap-2 mt-4">
              <badge v-for="tag in currentPost.tags" :key="tag.id" size="sm" variant="secondary">#{{ tag.name }}</badge>
            </div>
          </div>

          <div class="flex items-center gap-3 shrink-0">
            <Button
              size="sm"
              variant="reaction"
              @click="activePostId && communityStore.toggleLikePost(activePostId)"
              :class="currentPost.isLiked ? 'reaction-liked' : ''"
            >
              <template #icon>
                <hand-thumb-up-icon class="w-4 h-4" />
              </template>
              <span>{{ currentPost.likeCount }}</span>
            </Button>
            <Button v-if="!isAdminModeration" variant="primary" size="sm" @click="askAiForCurrentPost">
              <sparkles-icon class="w-4 h-4 mr-2" />{{ t('shared.community.detail.askAi') }}
            </Button>
            <Button
              v-if="isAdminModeration"
              variant="secondary"
              size="sm"
              class="bg-amber-500 text-white border-amber-500 hover:bg-amber-600"
              @click="openAdminBlockPostModal"
            >
              <shield-exclamation-icon class="w-4 h-4 mr-2" />
              {{ t('admin.moderation.block') || '屏蔽' }}
            </Button>
            <Button v-if="isAdminModeration" variant="danger" size="sm" @click="onAdminDeleteCurrentPost">
              <trash-icon class="w-4 h-4 mr-2" />
              {{ t('common.delete') || '删除' }}
            </Button>
          </div>
        </div>
      </div>

      <!-- Post Content -->
      <div class="panel-v2 panel-v2-neutral glass-regular rounded-2xl p-6 mb-6" v-glass="{ strength: 'regular', interactive: true }">
        <div class="prose prose-readable dark:prose-invert max-w-none whitespace-pre-line" v-html="currentPost.content"></div>

        <!-- Attachments: resources-style -->
        <div v-if="attachments.length || attachmentListFailed" class="mt-8">
          <div class="flex items-center justify-between mb-3">
            <h3 class="text-sm font-semibold text-base-content">{{ t('shared.community.detail.attachments') }}</h3>
          </div>
          <div v-if="attachmentListFailed" class="mb-3 flex items-center gap-2">
            <span role="status" class="text-sm text-subtle">{{ commentLabel('attachmentListLoadFailed') }}</span>
            <Button size="sm" variant="outline" :disabled="attachmentListReading" @click="retryAttachmentList">{{ t('common.retry') }}</Button>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div
              v-for="f in attachments"
              :key="f.id"
              class="panel-v2 panel-v2-secondary rounded-xl overflow-hidden glass-ultraThin"
              v-glass="{ strength: 'ultraThin', interactive: true }"
            >
              <img
                v-if="isImageAttachment(f)"
                :src="f._previewUrl || undefined"
                class="w-full h-32 object-cover glass-img-border"
                @error="loadPreview(f, true)"
              />
              <div class="p-3 flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <div class="text-sm text-base-content truncate" :title="f.originalName || f.fileName">
                    {{ f.originalName || f.fileName || ('#' + f.id) }}
                  </div>
                  <div v-if="downloadStates.get(f) === 'failed'" role="status" class="text-xs text-subtle">{{ commentLabel('attachmentDownloadFailed') }}</div>
                  <div v-else class="text-xs text-subtle truncate">{{ t('shared.community.detail.attachmentHint') }}</div>
                </div>
                <Button size="xs" variant="outline" icon="download" class="shrink-0" :disabled="downloadStates.get(f) === 'pending'" @click="downloadAttachment(f)">
                  {{ t(downloadStates.get(f) === 'failed' ? 'common.retry' : 'shared.community.detail.download') }}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Comments Section -->
      <div class="panel-v2 panel-v2-primary glass-regular glass-tint-primary rounded-2xl p-6" v-glass="{ strength: 'regular', interactive: true }">
        <h2 class="text-xl font-bold text-base-content mb-4">{{ commentsConfirmed ? t('shared.community.detail.comments', { count: totalComments }) : t('shared.community.comments') }}</h2>
        
        <!-- Post Comment Form -->
        <div class="mb-7">
            <glass-textarea v-model="newComment" :rows="3" :placeholder="t('shared.community.detail.writeComment') as string" class="w-full" />
            <div class="mt-4 md:mt-5 flex items-center gap-4">
              <emoji-picker size="sm" variant="outline" tint="accent" @select="onEmojiSelect" />
              <Button size="sm" variant="primary" @click="handlePostComment" :disabled="postingComment || !newComment.trim() || detailActionBusy">
                <paper-airplane-icon class="w-4 h-4 mr-2" />
                {{ t('shared.community.detail.postComment') }}
              </Button>
            </div>
        </div>

        <!-- Comments List -->
        <div class="space-y-6">
            <div class="flex items-center justify-between mb-4">
            <div class="text-xs text-subtle">{{ t('shared.community.detail.order') }}</div>
            <div class="space-x-2">
              <Button size="xs" variant="ghost" :class="commentOrderBy==='time' ? 'font-semibold selected-accent' : (isDark ? 'text-gray-400' : '')" @click="setOrder('time')">
                <template #icon>
                  <clock-icon class="w-3.5 h-3.5" />
                </template>
                {{ t('shared.community.detail.orderTime') }}
              </Button>
              <Button size="xs" variant="ghost" :class="commentOrderBy==='hot' ? 'font-semibold selected-accent' : (isDark ? 'text-gray-400' : '')" @click="setOrder('hot')">
                <template #icon>
                  <fire-icon class="w-3.5 h-3.5" />
                </template>
                {{ t('shared.community.detail.orderHot') }}
              </Button>
            </div>
          </div>
          <comment-thread
            v-for="comment in localComments"
            :key="comment.id"
            :comment="comment"
            :post-id="activePostId"
            :admin-moderation="isAdminModeration"
            :post-title="safePostTitle"
            @deleted="onTopDeleted"
          />
          <div v-if="failedCommentsRead" class="mt-3 flex items-center gap-2">
            <span role="status" class="text-sm text-subtle">{{ commentLabel('readFailed') }}</span>
            <Button size="sm" variant="outline" :disabled="commentsReading" @click="retryComments">{{ t('common.retry') }}</Button>
          </div>
          <!-- 评论分页 -->
            <div v-if="commentsConfirmed && totalComments > commentsSize" class="mt-4 flex items-center justify-between">
              <span class="text-xs text-subtle">{{ t('shared.community.detail.total', { count: totalComments }) }}</span>
            <div class="flex items-center space-x-2">
              <span class="text-xs text-subtle">{{ t('shared.community.detail.page', { page: commentsPage }) }}</span>
              <Button v-if="!failedCommentsRead" size="sm" variant="outline" :disabled="commentsReading || commentsPage * commentsSize >= totalComments" @click="loadMoreComments">{{ t('shared.community.detail.more') }}</Button>
            </div>
          </div>
        </div>
      </div>

      <glass-modal
        v-if="adminBlock.visible"
        :title="String(t('admin.moderation.blockWithReason') || '屏蔽并告知原因')"
        size="sm"
        @close="closeAdminBlockPostModal"
      >
        <div class="space-y-3">
          <div class="text-sm text-subtle line-clamp-2">{{ safePostTitle }}</div>
          <glass-textarea
            v-model="adminBlock.reason"
            :rows="4"
            :placeholder="String(t('admin.moderation.blockReasonPlaceholder') || '请输入屏蔽原因')"
          />
        </div>
        <template #footer>
          <Button type="button" variant="secondary" @click="closeAdminBlockPostModal">{{ t('shared.community.modal.cancel') }}</Button>
          <Button type="button" variant="danger" :disabled="!adminBlock.reason.trim() || detailActionBusy" @click="confirmAdminBlockPost">
            <shield-exclamation-icon class="w-4 h-4 mr-1" />
            {{ t('admin.moderation.confirmBlock') || '确认屏蔽' }}
          </Button>
        </template>
      </glass-modal>

      <!-- Edit Current Post Modal -->
      <div v-if="editCurrent.visible" class="fixed inset-0 bg-transparent flex items-center justify-center z-50 p-4">
        <div class="modal glass-thick p-6 max-w-2xl w-full mx-4 max-h-[80vh] overflow-y-auto" v-glass="{ strength: 'thick', interactive: true }">
          <h3 class="text-lg font-medium text-gray-900 dark:text-white mb-4">{{ t('shared.community.modal.editTitle') }}</h3>
          <form @submit.prevent="handleUpdateCurrentPost" class="space-y-4">
            <p v-if="detailEditUnconfirmed" role="alert">{{ commentLabel('editFailed') }}</p>
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{{ t('shared.community.modal.title') }}</label>
              <glass-input v-model="editCurrent.form.title" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{{ t('shared.community.modal.category') }}</label>
              <glass-popover-select v-model="editCurrent.form.category" :options="categoryOptions" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{{ t('shared.community.modal.content') }}</label>
              <glass-textarea v-model="editCurrent.form.content" :rows="6" />
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{{ t('shared.community.modal.attachment') }}</label>
              <file-upload
                ref="detailEditUploader"
                :accept="'.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.zip,.rar,image/*,video/*'"
                :multiple="true"
                :autoUpload="true"
                :upload-url="`${baseURL}/files/upload`"
                :upload-headers="uploadHeaders"
                :upload-data="detailEditUploadData"
                @upload-success="onDetailEditUploadSuccess"
                @upload-error="onDetailEditUploadError"
              />
              <div v-if="detailEditAttachments.length" class="mt-3">
                <h4 class="text-sm font-medium mb-2">{{ t('shared.community.modal.existingTitle') }}</h4>
                <ul class="divide-y divide-gray-200 dark:divide-gray-700">
                  <li v-for="f in detailEditAttachments" :key="f.id" class="py-2 flex items-center justify-between">
                    <div class="min-w-0 mr-3">
                      <div class="text-sm truncate">{{ f.originalName || f.fileName || ('#' + f.id) }}</div>
                      <div class="text-xs text-gray-500">{{ (f.fileSize ? (f.fileSize/1024/1024).toFixed(1)+' MB' : '') }}</div>
                    </div>
                    <div class="flex items-center gap-2">
                      <Button size="sm" variant="outline" type="button" @click="downloadDetailEditAttachment(f)">{{ t('shared.community.modal.download') }}</Button>
                      <Button size="sm" variant="danger" type="button" @click="deleteDetailEditAttachment(f.id)">{{ t('shared.community.modal.delete') }}</Button>
                    </div>
                  </li>
                </ul>
              </div>
            </div>
            <div class="flex justify-end space-x-3 pt-4">
              <Button type="button" variant="secondary" :disabled="savingDetailEdit" @click="editCurrent.visible = false">{{ t('shared.community.modal.cancel') }}</Button>
              <Button type="submit" variant="indigo" :disabled="detailActionBusy || savingDetailEdit">{{ t('shared.community.modal.save') }}</Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, reactive, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { useCommunityStore } from '@/stores/community';
import { useAuthStore } from '@/stores/auth';
import {
  UserIcon,
  EyeIcon,
  HandThumbUpIcon,
  ChatBubbleLeftIcon,
  SparklesIcon,
  ClockIcon,
  FireIcon,
  PaperAirplaneIcon,
  ShieldExclamationIcon,
  TrashIcon,
} from '@heroicons/vue/24/outline';
import Button from '@/components/ui/Button.vue'
import CommentThread from '@/components/comments/CommentThread.vue'
import EmojiPicker from '@/components/ui/EmojiPicker.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { baseURL } from '@/api/config';
import { fileApi } from '@/api/file.api';
import FileUpload from '@/components/forms/FileUpload.vue';
import { useI18n } from 'vue-i18n'
import PageHeader from '@/components/ui/PageHeader.vue'
import GlassTextarea from '@/components/ui/inputs/GlassTextarea.vue'
import GlassInput from '@/components/ui/inputs/GlassInput.vue'
import GlassPopoverSelect from '@/components/ui/filters/GlassPopoverSelect.vue'
import Badge from '@/components/ui/Badge.vue'
import GlassModal from '@/components/ui/GlassModal.vue'
import { resolveUserDisplayName } from '@/shared/utils/user'
import { adminApi } from '@/api/admin.api'
import { notificationAPI } from '@/api/notification.api'

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const communityStore = useCommunityStore();
const { t, locale } = useI18n({ useScope: 'global' })
const { t: commentLabel } = useI18n({
  useScope: 'local',
  messages: {
    'en-US': { editFailed: 'Save not confirmed. Your edits are still here. Check the post before saving again.', readFailed: 'Could not load comments.', postLoadFailed: 'Could not load this post.', attachmentListLoadFailed: 'Could not load attachments.', attachmentDownloadFailed: 'Could not download this file.' },
    'zh-CN': { editFailed: '未收到保存确认，编辑内容已保留。请先核对帖子，再决定是否重新保存。', readFailed: '评论加载失败。', postLoadFailed: '暂时无法加载此帖子。', attachmentListLoadFailed: '暂时无法加载附件。', attachmentDownloadFailed: '此附件下载失败。' },
  },
})
const isDark = computed(() => document.documentElement.classList.contains('dark'))
const isAdminModeration = computed(() =>
  authStore.userRole === 'ADMIN' && String(route.path || '').startsWith('/admin/moderation/center')
)

function displayUserName(u: any): string { return resolveUserDisplayName(u) || String(u?.nickname || u?.username || '') }

// 分类映射：保持前端选项值使用稳定 id，提交与回显时与后端中文互转
const categoryIdToLabel: Record<string, string> = {
  study: '学习讨论',
  help: '作业求助',
  share: '经验分享',
  qa: '问答',
  chat: '闲聊',
}
const labelToCategoryId: Record<string, string> = Object.fromEntries(
  Object.entries(categoryIdToLabel).map(([k, v]) => [v, k])
) as Record<string, string>

const { currentPost, comments, totalComments, loading, postDetailLoading, failedDetailId } = storeToRefs(communityStore);
const localComments = ref<any[]>([])
const routePostId = computed(() => {
  const n = Number(route.params.id)
  return Number.isFinite(n) && n > 0 ? n : 0
})
const activePostId = routePostId
const safePostTitle = computed(() => String((currentPost.value as any)?.title || ''))

const commentsReading = ref(false);
const detailActionBusy = computed(() => loading.value || commentsReading.value)
const commentsConfirmed = ref(false)
type CommentsQuery = { postId: number; page: number; order: 'time' | 'hot' }
const failedCommentsRead = ref<CommentsQuery | null>(null)
let commentsRead = 0;
let commentsClosed = false;
let commentWriteVisit = 0;
const newComment = ref('');
const postingComment = ref(false);
const attachments = ref<any[]>([]);
const failedAttachmentPostId = ref<number | null>(null);
const attachmentListReading = ref(false);
const attachmentListFailed = computed(() => failedAttachmentPostId.value === activePostId.value);
const uploadHeaders = {
  Authorization: localStorage.getItem('token') ? `Bearer ${localStorage.getItem('token')}` : ''
};
const detailEditUploader = ref();
const detailEditUploadData = reactive<{ purpose: string; relatedId?: string | number }>({ purpose: 'community_post' });
const detailEditAttachments = ref<any[]>([]);
const commentsPage = ref(1);
const commentsSize = ref(20);
const commentOrderBy = ref<'time' | 'hot'>('time')
const backToCommunity = computed(() => {
  if (isAdminModeration.value) return '/admin/moderation/center'
  return authStore.userRole === 'TEACHER' ? '/teacher/community' : '/student/community'
});

function goBackCommunity() {
  const target = String(backToCommunity.value || '/student/community')
  try {
    const current = router.currentRoute.value.path
    if (current === target) {
      router.replace({ path: target, query: { t: Date.now().toString() } })
    } else {
      router.push(target)
    }
  } catch {}
  // 最终兜底：若 120ms 后仍未跳转，强制 location
  setTimeout(() => {
    try {
      if (router.currentRoute.value.path !== target) window.location.href = target
    } catch {
      window.location.href = target
    }
  }, 120)
}
const categoryOptions = computed(() => [
  { label: t('shared.community.categories.study') as string, value: 'study' },
  { label: t('shared.community.categories.help') as string, value: 'help' },
  { label: t('shared.community.categories.share') as string, value: 'share' },
  { label: t('shared.community.categories.qa') as string, value: 'qa' },
  { label: t('shared.community.categories.chat') as string, value: 'chat' },
])
// 改为递归组件内部管理回复，无需本地 replyBoxFor/commentReplies

const handlePostComment = async () => {
  const postId = activePostId.value
  const draft = newComment.value
  if (!postId || !draft.trim() || postingComment.value || detailActionBusy.value) return
  const visit = commentWriteVisit
  const current = () => !commentsClosed && visit === commentWriteVisit && activePostId.value === postId
  postingComment.value = true
  try {
    const created = await communityStore.postComment(postId, draft, undefined, current)
    if (!created || !current()) return
    const { useUIStore } = await import('@/stores/ui')
    if (!current()) return
    useUIStore().showNotification({ type: 'success', title: t('shared.community.notify.commentPostedTitle') as string, message: t('shared.community.notify.commentPostedMsg') as string })
    if (newComment.value === draft) newComment.value = ''
    await readComments(1, requestedOrder, postId)
  } finally {
    if (current()) postingComment.value = false
  }
};

const editCurrent = reactive<{ visible: boolean; form: { title: string; category: string; content: string; allowComments: boolean } }>({
  visible: false,
  form: { title: '', category: 'study', content: '', allowComments: true }
})
const adminBlock = reactive<{ visible: boolean; reason: string }>({
  visible: false,
  reason: '',
})

const openEditCurrentPost = () => {
  if (!currentPost.value || savingDetailEdit.value) return
  ++detailEditVisit
  detailEditUnconfirmed.value = false
  editCurrent.visible = true
  editCurrent.form.title = currentPost.value.title
  // 将后端中文分类转换为前端英文 id（保持选项值稳定）
  editCurrent.form.category = labelToCategoryId[currentPost.value.category] || currentPost.value.category
  editCurrent.form.content = currentPost.value.content
  editCurrent.form.allowComments = Boolean((currentPost.value as any).allowComments ?? true)
  detailEditUploadData.relatedId = activePostId.value
  refreshDetailEditAttachments()
}

let detailEditVisit = 0
const savingDetailEdit = ref(false)
const detailEditUnconfirmed = ref(false)
const handleUpdateCurrentPost = async () => {
  const id = activePostId.value
  if (!id || !editCurrent.visible || savingDetailEdit.value || commentsClosed) return
  const visit = detailEditVisit
  const isCurrent = () => visit === detailEditVisit && !commentsClosed && routePostId.value === id
  savingDetailEdit.value = true
  detailEditUnconfirmed.value = false
  try {
    const confirmed = await communityStore.updatePost(id, {
      title: editCurrent.form.title,
      category: categoryIdToLabel[editCurrent.form.category] || editCurrent.form.category,
      content: editCurrent.form.content,
      allowComments: editCurrent.form.allowComments,
    }, isCurrent)
    if (!isCurrent()) return
    if (!confirmed) {
      detailEditUnconfirmed.value = true
      return
    }
    // Confirmed writes are never retried to repair a failed detail GET.
    editCurrent.visible = false
    currentPost.value = null
    await loadInitialPost()
  } finally {
    if (isCurrent()) savingDetailEdit.value = false
  }
}

function pad2(n: number) { return String(n).padStart(2, '0') }
const formatDate = (dateString: string) => {
  if (!dateString) return ''
  const d = new Date(dateString)
  if (isNaN(d.getTime())) return ''
  const h = pad2(d.getHours())
  const m = pad2(d.getMinutes())
  const loc = String(locale.value || 'zh-CN')
  if (loc.startsWith('zh')) {
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${h}:${m}`
  }
  const month = d.toLocaleString('en-US', { month: 'short' })
  return `${month} ${d.getDate()}, ${d.getFullYear()} ${h}:${m}`
}

const readCurrentPost = (id: number) => communityStore.fetchPostById(id, () => !commentsClosed && routePostId.value === id);
const loadInitialPost = async () => {
  const postId = routePostId.value;
  if (!postId || !await readCurrentPost(postId) || commentsClosed || routePostId.value !== postId) return;
  await Promise.all([
    readComments(1, commentOrderBy.value, postId),
    refreshMainAttachments(),
  ]);
};
const retryPostDetail = () => {
  if (!postDetailLoading.value && failedDetailId.value === routePostId.value) return loadInitialPost();
};
onMounted(loadInitialPost);
watch(routePostId, (id, previous) => {
  if (commentsClosed || !id || id === previous) return;
  ++detailEditVisit;
  ++commentWriteVisit;
  savingDetailEdit.value = false;
  ++commentsRead;
  ++previewListVersion;
  releasePreviews();
  currentPost.value = null;
  comments.value = [];
  localComments.value = [];
  attachments.value = [];
  commentsConfirmed.value = false;
  failedCommentsRead.value = null;
  commentsReading.value = false;
  failedAttachmentPostId.value = null;
  attachmentListReading.value = false;
  commentsPage.value = 1;
  commentOrderBy.value = 'time';
  requestedOrder = 'time';
  newComment.value = '';
  postingComment.value = false;
  editCurrent.visible = false;
  void loadInitialPost();
});

onUnmounted(() => {
  commentsClosed = true;
  ++commentsRead;
  previewsClosed = true;
  releasePreviews();
  currentPost.value = null;
  comments.value = [];
  attachments.value = [];
});

// 只在响应成功时推进页码；排序刷新可以取代旧请求。
let requestedOrder: 'time' | 'hot' = 'time'
async function readComments(page: number, order: 'time' | 'hot', postId = activePostId.value) {
  if (!postId || commentsClosed) return
  const read = ++commentsRead
  const isCurrent = () => read === commentsRead && !commentsClosed
  requestedOrder = order
  commentsReading.value = true
  try {
    const rows = await communityStore.fetchComments(postId, { page, size: commentsSize.value, orderBy: order }, isCurrent)
    if (!isCurrent()) return
    if (!rows) {
      failedCommentsRead.value = { postId, page, order }
      return
    }
    commentsConfirmed.value = true
    failedCommentsRead.value = null
    localComments.value = page === 1 ? rows.slice() : [...localComments.value, ...rows]
    commentsPage.value = page
    commentOrderBy.value = order
  } finally {
    if (isCurrent()) {
      commentsReading.value = false
      requestedOrder = commentOrderBy.value
    }
  }
}

const retryComments = () => {
  const failed = failedCommentsRead.value
  if (!failed || commentsReading.value || failed.postId !== activePostId.value) return
  return readComments(failed.page, failed.order, failed.postId)
}

const loadMoreComments = () => {
  if (commentsReading.value || commentsPage.value * commentsSize.value >= totalComments.value) return
  return readComments(commentsPage.value + 1, commentOrderBy.value)
}

const setOrder = (order: 'time' | 'hot') => {
  if (requestedOrder === order) return
  return readComments(1, order)
}

const onTopDeleted = (id: number) => {
  // 从顶层移除已删除评论
  localComments.value = localComments.value.filter(c => c.id !== id)
}

const askAiForCurrentPost = () => {
  if (!currentPost.value) return
  if (isAdminModeration.value) return
  const content = (currentPost.value.title ? `【问题标题】${currentPost.value.title}\n` : '') +
                  (currentPost.value.content ? `【问题内容】${currentPost.value.content}` : '')
  // 角色统一使用教师AI页面；如需学生也支持，可按角色跳不同路由
  const target = authStore.userRole === 'TEACHER' ? { path: '/teacher/assistant' } : { path: '/student/assistant' }
  router.push({ ...target, query: { q: content } })
}

const openAdminBlockPostModal = () => {
  adminBlock.visible = true
  adminBlock.reason = ''
}

const closeAdminBlockPostModal = () => {
  adminBlock.visible = false
  adminBlock.reason = ''
}

const sendAdminBlockNotification = async (reason: string) => {
  if (!currentPost.value) return
  const recipientId = currentPost.value.author?.id || currentPost.value.authorId
  if (!recipientId) return
  await notificationAPI.batchSend({
    recipientIds: [recipientId],
    title: '社区帖子已被屏蔽',
    content: `你发布的社区帖子《${safePostTitle.value || '未命名帖子'}》已被管理员屏蔽。原因：${reason}`,
    type: 'system',
    category: 'communityModeration',
    priority: 'high',
    relatedType: 'community_post',
    relatedId: String(activePostId.value),
  })
}

const sendAdminDeleteNotification = async () => {
  if (!currentPost.value) return
  const recipientId = currentPost.value.author?.id || currentPost.value.authorId
  if (!recipientId) return
  await notificationAPI.batchSend({
    recipientIds: [recipientId],
    title: '社区帖子已被删除',
    content: `你发布的社区帖子《${safePostTitle.value || '未命名帖子'}》已被管理员删除。`,
    type: 'system',
    category: 'communityModeration',
    priority: 'high',
    relatedType: 'community_post',
    relatedId: String(activePostId.value),
  })
}

const confirmAdminBlockPost = async () => {
  if (!activePostId.value) return
  const reason = adminBlock.reason.trim()
  if (!reason) return
  try {
    await adminApi.moderatePost(activePostId.value, { status: 'deleted', deleted: true })
    await sendAdminBlockNotification(reason)
    const { useUIStore } = await import('@/stores/ui')
    const ui = useUIStore()
    ui.showNotification({ type: 'success', title: 'OK', message: String(t('admin.moderation.blockedAndNotified') || '已屏蔽并通知作者') })
    closeAdminBlockPostModal()
    goBackCommunity()
  } catch (e: any) {
    const { useUIStore } = await import('@/stores/ui')
    const ui = useUIStore()
    ui.showNotification({ type: 'error', title: 'Error', message: e?.message || 'Failed' })
  }
}

const onAdminDeleteCurrentPost = async () => {
  if (!activePostId.value) return
  try {
    await adminApi.moderatePost(activePostId.value, { deleted: true })
    await sendAdminDeleteNotification()
    const { useUIStore } = await import('@/stores/ui')
    const ui = useUIStore()
    ui.showNotification({ type: 'success', title: 'OK', message: '删除成功，已通知作者' })
    goBackCommunity()
  } catch (e: any) {
    const { useUIStore } = await import('@/stores/ui')
    const ui = useUIStore()
    ui.showNotification({ type: 'error', title: 'Error', message: e?.message || 'Failed' })
  }
}

const refreshDetailEditAttachments = async () => {
  if (!currentPost.value) return
  const res: any = await fileApi.getRelatedFiles('community_post', activePostId.value);
  detailEditAttachments.value = res?.data || res || [];
};

const onDetailEditUploadSuccess = async () => {
  await refreshDetailEditAttachments();
  const { useUIStore } = await import('@/stores/ui')
  const ui = useUIStore()
  ui.showNotification({ type: 'success', title: t('shared.community.notify.attachmentUploadedTitle') as string, message: t('shared.community.notify.attachmentUploadedMsg') as string })
};

const onDetailEditUploadError = (msg: string) => {
  console.error('帖子详情附件上传失败:', msg);
};

const deleteDetailEditAttachment = async (fileId: number | string) => {
  await fileApi.deleteFile(String(fileId));
  await refreshDetailEditAttachments();
  const { useUIStore } = await import('@/stores/ui')
  const ui = useUIStore()
  ui.showNotification({ type: 'success', title: t('shared.community.notify.attachmentDeletedTitle') as string, message: t('shared.community.notify.attachmentDeletedMsg') as string })
};

const downloadDetailEditAttachment = async (f: any) => {
  await fileApi.downloadFile(f.id, f.originalName || f.fileName || `attachment_${f.id}`);
};


// 正文区域附件下载（带鉴权）
const downloadStates = reactive(new WeakMap<object, 'pending' | 'failed'>());
const downloadAttachment = async (f: any) => {
  if (downloadStates.get(f) === 'pending') return;
  downloadStates.set(f, 'pending');
  try {
    await fileApi.downloadFile(f.id, f.originalName || f.fileName || `attachment_${f.id}`);
    downloadStates.delete(f);
  } catch {
    if (!previewsClosed && attachments.value.includes(f)) downloadStates.set(f, 'failed');
    else downloadStates.delete(f);
  }
};

// 工具：是否为图片
const isImageAttachment = (f: any) => {
  const mime = (f.mimeType || f.contentType || '').toLowerCase();
  const name = String(f.originalName || f.fileName || '').toLowerCase();
  const ext = name.split('.').pop() || '';
  return mime.startsWith('image/') || ['png','jpg','jpeg','gif','webp','bmp'].includes(ext);
};

// 只管理此详情页创建的 blob URL，不动下载链接或其他页面的预览。
const previews = new Map<object, { url: string; retried: boolean }>();
let previewListVersion = 0;
let previewsClosed = false;
const releasePreviews = () => {
  for (const { url } of previews.values()) {
    if (url) URL.revokeObjectURL(url);
  }
  previews.clear();
};

const refreshMainAttachments = async () => {
  const postId = activePostId.value;
  if (previewsClosed || !currentPost.value || !postId) return;
  const version = ++previewListVersion;
  const isCurrent = () => !previewsClosed && version === previewListVersion && activePostId.value === postId;
  attachmentListReading.value = true;
  let nextFiles: any[];
  try {
    const result: any = await fileApi.getRelatedFiles('community_post', postId);
    nextFiles = result?.data ?? result;
    if (!Array.isArray(nextFiles) || nextFiles.some(file => !file || typeof file !== 'object' || file.id == null)) throw new Error('Expected an attachment list');
  } catch {
    if (isCurrent()) failedAttachmentPostId.value = postId;
    return;
  } finally {
    if (isCurrent()) attachmentListReading.value = false;
  }
  if (!isCurrent()) return;
  failedAttachmentPostId.value = null;
  releasePreviews();
  attachments.value = nextFiles;
  // 保留附件展示顺序，最多三个初始预览读取并发；慢图不阻塞其余图片。
  const list = attachments.value;
  let next = 0;
  const loadNext = async () => {
    while (isCurrent() && next < list.length) {
      const f = list[next++];
      if (!isImageAttachment(f)) continue;
      previews.set(f, { url: '', retried: false });
      await loadPreview(f);
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, list.length) }, loadNext));
};

const retryAttachmentList = () => {
  if (attachmentListFailed.value && !attachmentListReading.value) return refreshMainAttachments();
};

// 选择表情回调（避免模板中隐式 any）
const onEmojiSelect = (emoji: string) => {
  newComment.value = (newComment.value || '') + emoji
}

const loadPreview = async (f: any, decodeFailed = false) => {
  const state = previews.get(f);
  if (!state) return;
  if (decodeFailed) {
    if (!state.url) return;
    URL.revokeObjectURL(state.url);
    state.url = '';
    f._previewUrl = '';
    if (state.retried) return;
    state.retried = true;
  }
  try {
    const blob = await fileApi.getPreview(f.id);
    if (previews.get(f) !== state) return;
    state.url = URL.createObjectURL(blob);
    f._previewUrl = state.url;
  } catch (_) {
    if (previews.get(f) === state) f._previewUrl = '';
  }
};


</script>

<style scoped>
.selected-accent svg { color: var(--color-accent) !important; }
.selected-accent svg * { stroke: currentColor !important; fill: none !important; }
/* 面包屑 hover 跟随主题主色 */
.hover-theme-primary:hover { color: var(--color-primary) !important; }
.hover-theme-primary:focus-visible { outline: none; box-shadow: 0 0 0 2px color-mix(in oklab, var(--color-primary) 40%, transparent); border-radius: 8px; }
</style>
