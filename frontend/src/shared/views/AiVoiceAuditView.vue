<template>
  <div class="relative">
    <div class="min-h-screen p-4 md:p-6">
      <div class="max-w-6xl mx-auto mb-4 md:mb-6">
        <breadcrumb class="mb-2" :items="breadcrumbItems" />
        <page-header :title="t('admin.student360.auditAiVoice') || 'AI/口语审计'" :subtitle="subtitle">
          <template #actions>
            <Button variant="outline" @click="goBack">{{ t('common.back') || '返回' }}</Button>
          </template>
        </page-header>
      </div>

      <div class="max-w-6xl mx-auto space-y-4">
        <!-- 额度管理 -->
        <section class="panel-v2 panel-v2-primary glass-thin glass-tint-primary rounded-2xl border border-gray-200/40 dark:border-gray-700/40 p-4 md:p-5 space-y-4" v-glass="{ strength: 'thin', interactive: false }">
          <div class="flex items-start justify-between gap-3 flex-wrap">
            <div class="min-w-0">
              <div class="font-semibold text-gray-800 dark:text-gray-100">
                {{ t('admin.student360.quotaTitle') || 'AI额度管理' }}
              </div>
              <div v-if="quotaReady" class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {{ t('admin.student360.quotaDesc', { days: quotaBase.insightWindowDays, voiceBase: quotaBase.voiceChatWeekly }) || `支持按学生加额；语音训练基础额度为每周 ${quotaBase.voiceChatWeekly} 次。` }}
              </div>
            </div>
            <div class="flex items-center gap-2">
              <Button size="sm" variant="outline" :disabled="quotaLoading || quotaSaving" @click="reloadQuota">
                {{ t('admin.student360.quotaRefresh') || '刷新' }}
              </Button>
              <Button size="sm" variant="primary" :disabled="!quotaReady || quotaLoading || quotaSaving || !quotaDirty" @click="saveQuota">
                {{ quotaSaving ? (t('admin.student360.quotaSaving') || '保存中...') : (t('admin.student360.quotaSave') || '保存额度') }}
              </Button>
            </div>
          </div>

          <loading-overlay v-if="quotaLoading && !quotaReady" :text="String(t('common.loading'))" />
          <div v-if="quotaError" role="alert" class="text-xs text-red-500 dark:text-red-300 rounded-lg border border-red-200/60 dark:border-red-700/50 bg-red-50/70 dark:bg-red-950/20 px-3 py-2">
            {{ quotaError }}
          </div>

          <div v-if="quotaReady" class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            <div
              v-for="item in quotaMetricCards"
              :key="item.key"
              class="rounded-xl border border-gray-200/60 dark:border-gray-700/60 bg-white/40 dark:bg-white/5 px-3 py-2 space-y-1"
            >
              <div class="text-xs text-gray-500 dark:text-gray-400">{{ item.title }}</div>
              <div class="text-sm font-semibold text-gray-800 dark:text-gray-100">
                {{ t('admin.student360.quotaUsedLimit', { used: item.used, limit: item.limit }) || `已用 ${item.used} / 限额 ${item.limit}` }}
              </div>
              <div class="text-[11px] text-gray-500 dark:text-gray-400">
                {{ t('admin.student360.quotaBasePlusBonus', { base: item.base, bonus: item.bonus, limit: item.limit }) || `基础 ${item.base} + 加额 ${item.bonus} = ${item.limit}` }}
              </div>
            </div>
          </div>

          <div v-if="quotaReady" class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            <div class="rounded-xl border border-gray-200/60 dark:border-gray-700/60 bg-white/40 dark:bg-white/5 p-3 space-y-2">
              <div class="text-xs font-medium text-gray-700 dark:text-gray-200">{{ t('admin.student360.quotaAiChatBonus') || 'AI问答每周加额' }}</div>
              <glass-input
                v-model="quotaDraft.aiChatBonusWeekly"
                type="number"
                min="0"
                max="10000"
                step="1"
                :disabled="quotaLoading || quotaSaving"
              />
              <div class="text-[11px] text-gray-500 dark:text-gray-400">
                Gemini: {{ t('admin.student360.quotaBasePlusBonus', { base: quotaBase.geminiWeekly, bonus: quotaDraftNormalized.aiChatBonusWeekly, limit: quotaPreviewLimits.geminiWeekly }) || `基础 ${quotaBase.geminiWeekly} + 加额 ${quotaDraftNormalized.aiChatBonusWeekly} = ${quotaPreviewLimits.geminiWeekly}` }}
              </div>
              <div class="text-[11px] text-gray-500 dark:text-gray-400">
                GLM: {{ t('admin.student360.quotaBasePlusBonus', { base: quotaBase.glmWeekly, bonus: quotaDraftNormalized.aiChatBonusWeekly, limit: quotaPreviewLimits.glmWeekly }) || `基础 ${quotaBase.glmWeekly} + 加额 ${quotaDraftNormalized.aiChatBonusWeekly} = ${quotaPreviewLimits.glmWeekly}` }}
              </div>
            </div>

            <div class="rounded-xl border border-gray-200/60 dark:border-gray-700/60 bg-white/40 dark:bg-white/5 p-3 space-y-2">
              <div class="text-xs font-medium text-gray-700 dark:text-gray-200">{{ t('admin.student360.quotaDoubaoBonus') || '豆包问答每周加额' }}</div>
              <glass-input
                v-model="quotaDraft.doubaoChatBonusWeekly"
                type="number"
                min="0"
                max="10000"
                step="1"
                :disabled="quotaLoading || quotaSaving"
              />
              <div class="text-[11px] text-gray-500 dark:text-gray-400">
                Doubao: {{ t('admin.student360.quotaBasePlusBonus', { base: quotaBase.doubaoWeekly, bonus: quotaDraftNormalized.doubaoChatBonusWeekly, limit: quotaPreviewLimits.doubaoWeekly }) || `基础 ${quotaBase.doubaoWeekly} + 加额 ${quotaDraftNormalized.doubaoChatBonusWeekly} = ${quotaPreviewLimits.doubaoWeekly}` }}
              </div>
            </div>

            <div class="rounded-xl border border-gray-200/60 dark:border-gray-700/60 bg-white/40 dark:bg-white/5 p-3 space-y-2">
              <div class="text-xs font-medium text-gray-700 dark:text-gray-200">{{ t('admin.student360.quotaInsightBonus') || '洞见窗口加额' }}</div>
              <glass-input
                v-model="quotaDraft.insightBonusWindow"
                type="number"
                min="0"
                max="10000"
                step="1"
                :disabled="quotaLoading || quotaSaving"
              />
              <div class="text-[11px] text-gray-500 dark:text-gray-400">
                {{ t('admin.student360.quotaWindowLabel', { days: quotaBase.insightWindowDays }) || `近 ${quotaBase.insightWindowDays} 天窗口` }}
              </div>
              <div class="text-[11px] text-gray-500 dark:text-gray-400">
                {{ t('admin.student360.quotaBasePlusBonus', { base: quotaBase.insightWindow, bonus: quotaDraftNormalized.insightBonusWindow, limit: quotaPreviewLimits.insightWindow }) || `基础 ${quotaBase.insightWindow} + 加额 ${quotaDraftNormalized.insightBonusWindow} = ${quotaPreviewLimits.insightWindow}` }}
              </div>
            </div>

            <div class="rounded-xl border border-gray-200/60 dark:border-gray-700/60 bg-white/40 dark:bg-white/5 p-3 space-y-2">
              <div class="text-xs font-medium text-gray-700 dark:text-gray-200">{{ t('admin.student360.quotaVoiceBonus') || '语音聊天每周加额' }}</div>
              <glass-input
                v-model="quotaDraft.voiceChatBonusWeekly"
                type="number"
                min="0"
                max="10000"
                step="1"
                :disabled="quotaLoading || quotaSaving"
              />
              <div class="text-[11px] text-gray-500 dark:text-gray-400">
                {{ t('admin.student360.quotaBasePlusBonus', { base: quotaBase.voiceChatWeekly, bonus: quotaDraftNormalized.voiceChatBonusWeekly, limit: quotaPreviewLimits.voiceChatWeekly }) || `基础 ${quotaBase.voiceChatWeekly} + 加额 ${quotaDraftNormalized.voiceChatBonusWeekly} = ${quotaPreviewLimits.voiceChatWeekly}` }}
              </div>
              <div class="text-[11px] text-gray-500 dark:text-gray-400">
                {{ t('admin.student360.quotaVoiceWeeklyHint', { base: quotaBase.voiceChatWeekly }) || `每位学生每周基础可调用 ${quotaBase.voiceChatWeekly} 次` }}
              </div>
            </div>
          </div>
        </section>

        <!-- 固定主区域高度：页面不滚动，内部区域滚动 -->
        <div class="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch h-[calc(100vh-320px)] overflow-hidden">
          <!-- 左侧面板：tab + 搜索 + 列表 -->
        <aside class="md:col-span-4 lg:col-span-4 xl:col-span-3 filter-container panel-v2 panel-v2-secondary p-4 space-y-4 rounded-xl glass-tint-secondary flex flex-col h-full overflow-hidden" v-glass="{ strength: 'thin', interactive: false }">
          <div class="panel-v2 panel-v2-secondary rounded-2xl p-4 glass-ultraThin glass-tint-secondary border border-white/20 dark:border-white/10 flex flex-col h-full min-h-0 overflow-hidden" v-glass="{ strength: 'ultraThin', interactive: false }">
            <div class="flex items-center justify-between gap-2 mb-3 flex-wrap">
              <segmented-pills :model-value="tab" :options="tabOptions" size="sm" variant="info" @update:modelValue="(v:any)=> tab = String(v) as any" />
            </div>

            <div class="flex items-center gap-2 mb-3">
              <div class="flex-1 min-w-0">
                <glass-search-input v-model="q" :placeholder="String(t('common.search') || '搜索')" size="sm" tint="info" />
              </div>
            </div>

            <div class="flex items-center justify-between gap-3 mb-2">
              <div class="text-sm font-semibold text-gray-700 dark:text-gray-200 truncate">{{ leftTitle }}</div>
              <div class="text-xs text-gray-500 dark:text-gray-400 shrink-0">{{ leftItems.length }}</div>
            </div>

            <loading-overlay v-if="loading" :text="String(t('common.loading'))" />
            <error-state v-else-if="error" :title="String(t('common.error'))" :message="error"
              :retry-label="String(t('common.retry'))" @retry="!loading && reloadList()" />
            <div v-else class="flex-1 min-h-0 overflow-hidden">
              <div class="divide-y divide-gray-100 dark:divide-gray-700 rounded-lg border border-gray-100 dark:border-gray-700 overflow-hidden h-full overflow-y-auto">
                <Button
                  v-for="x in leftItems"
                  :key="x.id"
                  variant="menu"
                  class="w-full px-2 py-3 text-left transition-colors rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700/50 min-h-[68px] focus:outline-none focus:ring-0 focus-visible:ring-0 focus:ring-offset-0"
                  :class="selectedLeftId === String(x.id) ? 'conv-selected border-transparent ring-0 outline-none focus:ring-0 focus-visible:ring-0' : ''"
                  @click="selectLeft(String(x.id))"
                >
                  <div class="flex flex-col gap-1 w-full px-3">
                    <div class="flex items-center gap-2 w-full min-w-0">
                      <div class="font-medium truncate flex-1 min-w-0">{{ x.title || x.topic || x.name || `#${x.id}` }}</div>
                      <div class="text-[11px] text-gray-500 dark:text-gray-400 shrink-0">#{{ x.id }}</div>
                    </div>
                    <div v-if="x.model" class="text-xs text-gray-500 dark:text-gray-400 truncate">{{ x.model }}</div>
                    <div class="text-xs text-gray-500 dark:text-gray-400 truncate">{{ x.createdAt || x.updatedAt || x.startedAt || '-' }}</div>
                  </div>
                </Button>
                <div v-if="leftItems.length === 0" class="p-4">
                  <empty-state :title="String(t('common.empty') || '暂无数据')" />
                </div>
              </div>
            </div>
          </div>
        </aside>

        <!-- 右侧：聊天区（对齐 AI 助理/口语训练模板） -->
        <section class="md:col-span-8 lg:col-span-8 xl:col-span-9 panel-v2 panel-v2-primary glass-thick glass-interactive glass-tint-primary rounded-2xl border border-gray-200/40 dark:border-gray-700/40 overflow-hidden flex flex-col h-full min-h-0" v-glass="{ strength: 'thick', interactive: true }">
          <!-- 顶栏 -->
          <div class="px-4 py-3 border-b border-white/25 dark:border-white/10 bg-transparent shrink-0">
            <div class="flex items-center justify-between gap-3 flex-wrap">
              <div class="min-w-0">
                <div class="font-semibold text-gray-800 dark:text-gray-100 truncate">{{ rightTitle }}</div>
                <div class="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                  {{ rightSubtitle }}
                </div>
              </div>
              <div class="flex items-center gap-2">
                <div v-if="activeModel" class="hidden sm:block text-xs text-gray-500 dark:text-gray-400">
                  {{ t('common.model') || '模型' }}: <span class="font-medium">{{ activeModel }}</span>
                </div>
                <template v-if="tab==='ai'">
                  <Button size="sm" variant="info" :disabled="!selectedLeftId || messages.length===0" @click="exportAiAsJson">
                    <template #icon>
                      <CodeBracketIcon class="w-4 h-4" />
                    </template>
                    {{ t('admin.tools.exportJson') || '导出JSON' }}
                  </Button>
                  <Button size="sm" variant="secondary" :disabled="!selectedLeftId || messages.length===0" @click="exportAiAsMarkdown">
                    <template #icon>
                      <DocumentTextIcon class="w-4 h-4" />
                    </template>
                    {{ t('admin.tools.exportMd') || '导出MD' }}
                  </Button>
                </template>
                <template v-else>
                  <Button size="sm" variant="success" :disabled="turns.length===0" @click="exportVoiceTranscript">
                    <template #icon>
                      <DocumentTextIcon class="w-4 h-4" />
                    </template>
                    {{ t('admin.tools.exportTranscript') || '导出转写' }}
                  </Button>
                  <Button size="sm" variant="warning" :disabled="turns.length===0" @click="exportVoiceAudioZip">
                    <template #icon>
                      <ArchiveBoxArrowDownIcon class="w-4 h-4" />
                    </template>
                    {{ t('admin.tools.exportZip') || '导出ZIP' }}
                  </Button>
                </template>
              </div>
            </div>
          </div>

          <!-- 对话/回合列表 -->
          <div class="h-[60vh] overflow-y-auto p-4 space-y-4 bg-transparent">
            <loading-overlay v-if="detailLoading" :text="String(t('common.loading'))" />
            <error-state v-if="detailError" :title="String(t('common.error'))" :message="detailError"
              :retry-label="String(t('common.retry'))" @retry="readDetails(detailPage === 0)" />
            <!-- AI messages -->
            <div v-if="tab==='ai'" class="space-y-4">
              <template v-if="chatMessages.length">
                <div
                  v-for="m in chatMessages"
                  :key="m.key"
                  class="flex items-end gap-2"
                  :class="m.isUser ? 'justify-end' : 'justify-start'"
                >
                  <user-avatar v-if="!m.isUser" mode="img" :avatar="m.avatar" :size="28" class="shrink-0">
                    <div class="w-7 h-7 rounded-full bg-gray-200 dark:bg-gray-700 ring-1 ring-white/20" />
                  </user-avatar>

                  <div class="max-w-[82%] min-w-0">
                    <div class="flex items-center gap-2 mb-1 text-xs text-subtle" :class="m.isUser ? 'justify-end' : 'justify-start'">
                      <span class="glass-badge glass-badge-xs text-[10px] leading-none px-[6px]">{{ m.roleLabel }}</span>
                      <span class="truncate max-w-[220px]">{{ m.name }}</span>
                      <span>·</span>
                      <span class="whitespace-nowrap">{{ m.timeText }}</span>
                      <Button size="xs" variant="ghost" class="ml-1" :title="t('common.copy') || '复制'" @click="copyText(m.text)">
                        {{ t('common.copy') || '复制' }}
                      </Button>
                    </div>
                    <div
                      class="rounded-2xl px-4 py-2 text-sm break-words whitespace-pre-wrap"
                      :class="m.isUser ? 'glass-bubble glass-bubble-mine rounded-br-none text-white' : 'glass-bubble glass-bubble-peer rounded-bl-none text-base-content'"
                    >
                      <div class="prose prose-sm dark:prose-invert max-w-none ai-md" v-html="renderMarkdown(m.text || '-')"></div>
                    </div>
                  </div>

                  <user-avatar v-if="m.isUser" mode="img" :avatar="m.avatar" :size="28" class="shrink-0">
                    <div class="w-7 h-7 rounded-full bg-gray-200 dark:bg-gray-700 ring-1 ring-white/20" />
                  </user-avatar>
                </div>

                <div v-if="detailHasMore && !detailError" class="pt-2 flex justify-center">
                  <Button size="sm" variant="outline" :disabled="detailLoading" @click="readDetails(false)">
                    {{ t('common.loadMore') || '加载更多' }}
                  </Button>
                </div>
              </template>
              <empty-state v-else-if="!detailLoading && !detailError && !loading && !error" :title="String(t('admin.student360.selectConversation') || '请选择会话')" />
            </div>

            <!-- Voice turns -->
            <div v-else class="space-y-6">
              <template v-if="turns.length">
                <div v-for="t0 in turns" :key="t0.id" class="space-y-3">
                  <!-- user bubble -->
                  <div class="flex items-end gap-2 justify-end">
                    <div class="max-w-[82%] min-w-0">
                      <div class="flex items-center gap-2 mb-1 text-xs text-subtle justify-end">
                        <span class="glass-badge glass-badge-xs text-[10px] leading-none px-[6px]">{{ t('admin.student360.voiceUser') || '学生' }}</span>
                        <span class="truncate max-w-[220px]">{{ userDisplayName }}</span>
                        <span>·</span>
                        <span class="whitespace-nowrap">{{ formatTimeText(t0.createdAt) }}</span>
                        <Button size="xs" variant="ghost" class="ml-1" :title="t('common.copy') || '复制'" @click="copyText(String(t0.userText || ''))">
                          {{ t('common.copy') || '复制' }}
                        </Button>
                      </div>
                      <div class="rounded-2xl px-4 py-2 text-sm glass-bubble glass-bubble-mine rounded-br-none text-white whitespace-pre-wrap break-words">
                        <div class="prose prose-sm dark:prose-invert max-w-none ai-md" v-html="renderMarkdown(String(t0.userText || '-'))"></div>
                      </div>
                      <audio v-if="t0.userAudioFileId" class="mt-2 w-full" controls :src="fileStreamUrl(t0.userAudioFileId)" />
                    </div>
                    <user-avatar mode="img" :avatar="userAvatar" :size="28" class="shrink-0">
                      <div class="w-7 h-7 rounded-full bg-gray-200 dark:bg-gray-700 ring-1 ring-white/20" />
                    </user-avatar>
                  </div>

                  <!-- assistant bubble -->
                  <div class="flex items-end gap-2 justify-start">
                    <user-avatar mode="img" :avatar="aiAvatar" :size="28" class="shrink-0">
                      <div class="w-7 h-7 rounded-full bg-gray-200 dark:bg-gray-700 ring-1 ring-white/20" />
                    </user-avatar>
                    <div class="max-w-[82%] min-w-0">
                      <div class="flex items-center gap-2 mb-1 text-xs text-subtle">
                        <span class="glass-badge glass-badge-xs text-[10px] leading-none px-[6px]">{{ t('admin.student360.voiceAssistant') || 'AI' }}</span>
                        <span class="truncate max-w-[220px]">{{ aiDisplayName }}</span>
                        <span>·</span>
                        <span class="whitespace-nowrap">{{ formatTimeText(t0.createdAt) }}</span>
                        <Button size="xs" variant="ghost" class="ml-1" :title="t('common.copy') || '复制'" @click="copyText(String(t0.assistantText || ''))">
                          {{ t('common.copy') || '复制' }}
                        </Button>
                      </div>
                      <div class="rounded-2xl px-4 py-2 text-sm glass-bubble glass-bubble-peer rounded-bl-none text-base-content whitespace-pre-wrap break-words">
                        <div class="prose prose-sm dark:prose-invert max-w-none ai-md" v-html="renderMarkdown(String(t0.assistantText || '-'))"></div>
                      </div>
                      <audio v-if="t0.assistantAudioFileId" class="mt-2 w-full" controls :src="fileStreamUrl(t0.assistantAudioFileId)" />
                    </div>
                  </div>
                </div>

                <div v-if="detailHasMore && !detailError" class="pt-2 flex justify-center">
                  <Button size="sm" variant="outline" :disabled="detailLoading" @click="readDetails(false)">
                    {{ t('common.loadMore') || '加载更多' }}
                  </Button>
                </div>
              </template>
              <empty-state v-else-if="!detailLoading && !detailError && !loading && !error" :title="String(t('admin.student360.selectVoiceSession') || '请选择会话')" />
            </div>
          </div>
        </section>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 管理员 AI/口语审计视图：
 * - 按 userId 查看 AI 会话与消息
 * - 按 userId 查看口语会话与回合（含音频播放/导出）
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import PageHeader from '@/components/ui/PageHeader.vue'
import Breadcrumb from '@/components/ui/Breadcrumb.vue'
import Button from '@/components/ui/Button.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import SegmentedPills from '@/components/ui/SegmentedPills.vue'
import GlassSearchInput from '@/components/ui/inputs/GlassSearchInput.vue'
import GlassInput from '@/components/ui/inputs/GlassInput.vue'
import UserAvatar from '@/components/ui/UserAvatar.vue'
import { ArchiveBoxArrowDownIcon, CodeBracketIcon, DocumentTextIcon } from '@heroicons/vue/24/outline'
import { adminApi, type AdminAiQuotaOverview } from '@/api/admin.api'
import { buildFileUrl, fileApi } from '@/api/file.api'
import { downloadBlobAsFile } from '@/utils/download'
import { renderMarkdown, installCodeCopyHandler } from '@/shared/utils/markdownRenderer'
import { useUIStore } from '@/stores/ui'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const ui = useUIStore()

const userId = computed(() => String((route.params as any).userId || ''))
const userName = computed(() => String((route.query as any)?.name || ''))
const userAvatar = computed(() => String((route.query as any)?.avatar || ''))
const userDisplayName = computed(() => {
  const n = userName.value.trim()
  return n || `#${userId.value}`
})
const aiDisplayName = computed(() => 'AI')
const aiAvatar = computed(() => {
  // 内置 SVG：避免走 /api 静态资源导致 4xx/5xx
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#7C3AED"/>
        <stop offset="0.55" stop-color="#3B82F6"/>
        <stop offset="1" stop-color="#22C55E"/>
      </linearGradient>
      <filter id="s" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#000" flood-opacity="0.25"/>
      </filter>
    </defs>
    <circle cx="48" cy="48" r="42" fill="url(#g)" filter="url(#s)"/>
    <circle cx="48" cy="48" r="41" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="2"/>
    <path d="M28 54c6-10 34-10 40 0" fill="none" stroke="rgba(255,255,255,0.7)" stroke-width="3" stroke-linecap="round"/>
    <circle cx="36" cy="40" r="4" fill="rgba(255,255,255,0.9)"/>
    <circle cx="60" cy="40" r="4" fill="rgba(255,255,255,0.9)"/>
    <text x="48" y="76" text-anchor="middle" font-family="ui-sans-serif,system-ui,-apple-system" font-size="16" font-weight="700" fill="rgba(255,255,255,0.95)">AI</text>
  </svg>
  `.trim()
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
})
const subtitle = computed(() => {
  const n = userName.value.trim()
  return n ? `${n} · #${userId.value}` : `#${userId.value}`
})

const breadcrumbItems = computed(() => ([
  { label: String(t('admin.sidebar.people') || '数据中心'), to: '/admin/people' },
  { label: String(t('admin.student360.auditAiVoice') || 'AI/口语审计') },
]))
type AuditTab = 'ai' | 'voice'
const tab = computed<AuditTab>({
  get: () => route.query.tab === 'voice' ? 'voice' : 'ai',
  set: value => { void router.replace({ query: { ...route.query, tab: value } }) },
})
const q = ref(String(route.query.q || ''))

const loading = ref(false)
const error = ref<string | null>(null)

const quotaLoading = ref(false)
const quotaSaving = ref(false)
const quotaError = ref<string | null>(null)
const quotaOverview = ref<AdminAiQuotaOverview | null>(null)
const quotaDraft = ref<{
  aiChatBonusWeekly: number | null
  doubaoChatBonusWeekly: number | null
  insightBonusWindow: number | null
  voiceChatBonusWeekly: number | null
}>({
  aiChatBonusWeekly: 0,
  doubaoChatBonusWeekly: 0,
  insightBonusWindow: 0,
  voiceChatBonusWeekly: 0,
})

function toNonNegativeInt(value: any, fallback = 0): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.floor(n))
}

const quotaBase = computed(() => {
  const base = quotaOverview.value?.base as any
  return {
    geminiWeekly: toNonNegativeInt(base?.geminiWeekly, 10),
    glmWeekly: toNonNegativeInt(base?.glmWeekly, 20),
    doubaoWeekly: toNonNegativeInt(base?.doubaoWeekly, 20),
    insightWindow: toNonNegativeInt(base?.insightWindow, 2),
    voiceChatWeekly: toNonNegativeInt(base?.voiceChatWeekly, 15),
    insightWindowDays: toNonNegativeInt(base?.insightWindowDays, 7),
  }
})

const quotaBonus = computed(() => {
  const bonus = quotaOverview.value?.bonus as any
  return {
    aiChatWeekly: toNonNegativeInt(bonus?.aiChatWeekly, 0),
    doubaoChatWeekly: toNonNegativeInt(bonus?.doubaoChatWeekly, 0),
    insightWindow: toNonNegativeInt(bonus?.insightWindow, 0),
    voiceChatWeekly: toNonNegativeInt(bonus?.voiceChatWeekly, 0),
  }
})

const quotaUsage = computed(() => {
  const usage = quotaOverview.value?.usage as any
  return {
    geminiWeeklyUsed: toNonNegativeInt(usage?.geminiWeeklyUsed, 0),
    glmWeeklyUsed: toNonNegativeInt(usage?.glmWeeklyUsed, 0),
    doubaoWeeklyUsed: toNonNegativeInt(usage?.doubaoWeeklyUsed, 0),
    insightWindowUsed: toNonNegativeInt(usage?.insightWindowUsed, 0),
    voiceChatWeeklyUsed: toNonNegativeInt(usage?.voiceChatWeeklyUsed, 0),
  }
})

const quotaDraftNormalized = computed(() => ({
  aiChatBonusWeekly: toNonNegativeInt(quotaDraft.value.aiChatBonusWeekly, 0),
  doubaoChatBonusWeekly: toNonNegativeInt(quotaDraft.value.doubaoChatBonusWeekly, 0),
  insightBonusWindow: toNonNegativeInt(quotaDraft.value.insightBonusWindow, 0),
  voiceChatBonusWeekly: toNonNegativeInt(quotaDraft.value.voiceChatBonusWeekly, 0),
}))

const quotaPreviewLimits = computed(() => ({
  geminiWeekly: quotaBase.value.geminiWeekly + quotaDraftNormalized.value.aiChatBonusWeekly,
  glmWeekly: quotaBase.value.glmWeekly + quotaDraftNormalized.value.aiChatBonusWeekly,
  doubaoWeekly: quotaBase.value.doubaoWeekly + quotaDraftNormalized.value.doubaoChatBonusWeekly,
  insightWindow: quotaBase.value.insightWindow + quotaDraftNormalized.value.insightBonusWindow,
  voiceChatWeekly: quotaBase.value.voiceChatWeekly + quotaDraftNormalized.value.voiceChatBonusWeekly,
}))

const quotaDirty = computed(() =>
  quotaDraftNormalized.value.aiChatBonusWeekly !== quotaBonus.value.aiChatWeekly
    || quotaDraftNormalized.value.doubaoChatBonusWeekly !== quotaBonus.value.doubaoChatWeekly
    || quotaDraftNormalized.value.insightBonusWindow !== quotaBonus.value.insightWindow
    || quotaDraftNormalized.value.voiceChatBonusWeekly !== quotaBonus.value.voiceChatWeekly,
)

const quotaMetricCards = computed(() => ([
  {
    key: 'gemini',
    title: String(t('admin.student360.quotaMetricGemini') || 'Gemini 问答（每周）'),
    used: quotaUsage.value.geminiWeeklyUsed,
    limit: quotaBase.value.geminiWeekly + quotaBonus.value.aiChatWeekly,
    base: quotaBase.value.geminiWeekly,
    bonus: quotaBonus.value.aiChatWeekly,
  },
  {
    key: 'glm',
    title: String(t('admin.student360.quotaMetricGlm') || 'GLM 问答（每周）'),
    used: quotaUsage.value.glmWeeklyUsed,
    limit: quotaBase.value.glmWeekly + quotaBonus.value.aiChatWeekly,
    base: quotaBase.value.glmWeekly,
    bonus: quotaBonus.value.aiChatWeekly,
  },
  {
    key: 'doubao',
    title: String(t('admin.student360.quotaMetricDoubao') || '豆包问答（每周）'),
    used: quotaUsage.value.doubaoWeeklyUsed,
    limit: quotaBase.value.doubaoWeekly + quotaBonus.value.doubaoChatWeekly,
    base: quotaBase.value.doubaoWeekly,
    bonus: quotaBonus.value.doubaoChatWeekly,
  },
  {
    key: 'insight',
    title: String(t('admin.student360.quotaMetricInsight', { days: quotaBase.value.insightWindowDays }) || `洞见生成（近 ${quotaBase.value.insightWindowDays} 天）`),
    used: quotaUsage.value.insightWindowUsed,
    limit: quotaBase.value.insightWindow + quotaBonus.value.insightWindow,
    base: quotaBase.value.insightWindow,
    bonus: quotaBonus.value.insightWindow,
  },
  {
    key: 'voice',
    title: String(t('admin.student360.quotaMetricVoice') || '语音聊天（每周）'),
    used: quotaUsage.value.voiceChatWeeklyUsed,
    limit: quotaBase.value.voiceChatWeekly + quotaBonus.value.voiceChatWeekly,
    base: quotaBase.value.voiceChatWeekly,
    bonus: quotaBonus.value.voiceChatWeekly,
  },
]))

const aiConversations = ref<any[]>([])
const messages = ref<any[]>([])
const voiceSessions = ref<any[]>([])
const turns = ref<any[]>([])

const selectedLeftId = ref<string>('')

// The selected list item owns one detail pager, independently of student quota.
const detailSize = 50
const detailPage = ref(0)
const detailHasMore = ref(false)
const detailLoading = ref(false)
const detailError = ref<string | null>(null)
let mounted = true
let quotaEpoch = 0
let listEpoch = 0
let detailEpoch = 0
const quotaReady = computed(() => !!quotaOverview.value && String(quotaOverview.value.studentId) === userId.value)
function sameUser(id: string) {
  return mounted && !!id && route.name === 'AdminAiVoiceAudit' && userId.value === id
}

const tabOptions = computed(() => ([
  { label: String(t('admin.student360.aiChat') || 'AI问答'), value: 'ai' },
  { label: String(t('admin.student360.voice') || '口语训练'), value: 'voice' },
]))

const leftTitle = computed(() => tab.value === 'ai' ? String(t('admin.student360.aiConversations') || '会话列表') : String(t('admin.student360.voiceSessions') || '会话列表'))
const rightTitle = computed(() => tab.value === 'ai' ? String(t('admin.student360.aiMessages') || '消息') : String(t('admin.student360.voiceTurns') || '回合'))

const leftItems = computed(() => tab.value === 'ai' ? aiConversations.value : voiceSessions.value)

const rightSubtitle = computed(() => {
  const sid = String(selectedLeftId.value || '').trim()
  if (!sid) return String(t('admin.student360.selectConversation') || '请选择会话')
  if (tab.value === 'ai') {
    const conv: any = (aiConversations.value || []).find((x: any) => String(x?.id) === sid)
    const title = String(conv?.title || conv?.topic || conv?.name || `#${sid}`)
    return `${userDisplayName.value} · ${title}`
  }
  const sess: any = (voiceSessions.value || []).find((x: any) => String(x?.id) === sid)
  const title = String(sess?.title || sess?.topic || sess?.name || `#${sid}`)
  return `${userDisplayName.value} · ${title}`
})

const activeModel = computed(() => {
  const sid = String(selectedLeftId.value || '').trim()
  if (!sid) return ''
  if (tab.value === 'ai') {
    const conv: any = (aiConversations.value || []).find((x: any) => String(x?.id) === sid)
    return String(conv?.model || '')
  }
  const sess: any = (voiceSessions.value || []).find((x: any) => String(x?.id) === sid)
  return String(sess?.model || '')
})

function fileUrl(fileId: string | number) {
  return buildFileUrl(`/files/${encodeURIComponent(String(fileId))}/download`)
}

function authToken(): string {
  try { return String(localStorage.getItem('token') || '') } catch { return '' }
}

function fileStreamUrl(fileId: string | number) {
  const fid = encodeURIComponent(String(fileId))
  const token = authToken()
  // audio/video 标签无法自动带 Authorization header，因此用 token query（与 VoicePracticeView 同策略）
  const path = token ? `/files/${fid}/stream?token=${encodeURIComponent(token)}` : `/files/${fid}/stream`
  return buildFileUrl(path)
}

function fileDownloadUrl(fileId: string | number) {
  const fid = encodeURIComponent(String(fileId))
  const token = authToken()
  const path = token ? `/files/${fid}/download?token=${encodeURIComponent(token)}` : `/files/${fid}/download`
  return buildFileUrl(path)
}

function formatTimeText(v?: string) {
  if (!v) return '-'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return String(v)
  return d.toLocaleString()
}

function normalizeRole(raw: any): 'user' | 'assistant' | 'system' | 'unknown' {
  const r = String(raw || '').toLowerCase()
  if (r === 'user' || r === 'student') return 'user'
  if (r === 'assistant' || r === 'ai') return 'assistant'
  if (r === 'system') return 'system'
  return 'unknown'
}

const chatMessages = computed(() => {
  const list = Array.isArray(messages.value) ? messages.value : []
  return list.map((m: any, idx: number) => {
    const role = normalizeRole(m?.role ?? m?.senderRole ?? m?.sender_role ?? m?.type)
    const isUser = role === 'user'
    const text = String(m?.content ?? m?.text ?? m?.message ?? '').trim()
    const createdAt = String(m?.createdAt ?? m?.created_at ?? m?.time ?? '') || ''
    return {
      key: String(m?.id ?? `${idx}`),
      role,
      roleLabel: role === 'user' ? (t('admin.student360.voiceUser') || '学生') : role === 'assistant' ? 'AI' : (role === 'system' ? 'system' : 'unknown'),
      isUser,
      name: isUser ? userDisplayName.value : aiDisplayName.value,
      avatar: isUser ? userAvatar.value : aiAvatar.value,
      timeText: formatTimeText(createdAt),
      text,
      raw: m,
    }
  })
})

async function copyText(text: string) {
  const s = String(text || '')
  if (!s.trim()) return
  try {
    await navigator.clipboard.writeText(s)
  } catch {
    // ignore
  }
}

function syncQuotaDraftFromOverview(next: AdminAiQuotaOverview | null) {
  quotaDraft.value = {
    aiChatBonusWeekly: toNonNegativeInt((next as any)?.bonus?.aiChatWeekly, 0),
    doubaoChatBonusWeekly: toNonNegativeInt((next as any)?.bonus?.doubaoChatWeekly, 0),
    insightBonusWindow: toNonNegativeInt((next as any)?.bonus?.insightWindow, 0),
    voiceChatBonusWeekly: toNonNegativeInt((next as any)?.bonus?.voiceChatWeekly, 0),
  }
}

function acceptQuota(result: AdminAiQuotaOverview, student: string) {
  const bonus = result?.bonus
  const editable = [bonus?.aiChatWeekly, bonus?.doubaoChatWeekly, bonus?.insightWindow, bonus?.voiceChatWeekly]
  if (String(result?.studentId) !== student || !editable.every(n => Number.isInteger(n) && n >= 0)) {
    // Never turn an absent bonus into a zero in the next update payload.
    quotaOverview.value = null
    syncQuotaDraftFromOverview(null)
    throw new Error(String(t('admin.student360.quotaLoadFailed')))
  }
  quotaOverview.value = result
  syncQuotaDraftFromOverview(result)
}

async function reloadQuota() {
  const student = userId.value
  if (!sameUser(student) || quotaLoading.value || quotaSaving.value) return
  const epoch = ++quotaEpoch
  const current = () => epoch === quotaEpoch && sameUser(student)
  quotaLoading.value = true
  quotaError.value = null
  try {
    const res = await adminApi.getAiQuota({ studentId: student })
    if (current()) acceptQuota(res, student)
  } catch (e: any) {
    if (!current()) return
    quotaOverview.value = null
    syncQuotaDraftFromOverview(null)
    quotaError.value = e?.message || String(t('admin.student360.quotaLoadFailed') || '加载额度失败')
  } finally {
    if (current()) quotaLoading.value = false
  }
}

async function saveQuota() {
  const student = userId.value
  if (!sameUser(student) || !quotaReady.value || !quotaDirty.value || quotaSaving.value || quotaLoading.value) return
  const epoch = ++quotaEpoch
  const current = () => epoch === quotaEpoch && sameUser(student)
  quotaSaving.value = true
  quotaError.value = null
  try {
    const payload = {
      aiChatBonusWeekly: quotaDraftNormalized.value.aiChatBonusWeekly,
      doubaoChatBonusWeekly: quotaDraftNormalized.value.doubaoChatBonusWeekly,
      insightBonusWindow: quotaDraftNormalized.value.insightBonusWindow,
      voiceChatBonusWeekly: quotaDraftNormalized.value.voiceChatBonusWeekly,
    }
    const updated = await adminApi.updateAiQuota(student, payload)
    if (!current()) return
    acceptQuota(updated, student)
    ui.showNotification({
      type: 'success',
      title: String(t('common.success') || '成功'),
      message: String(t('admin.student360.quotaSaveSuccess') || '额度已更新'),
    })
  } catch (e: any) {
    if (!current()) return
    const msg = e?.message || String(t('admin.student360.quotaSaveFailed') || '更新额度失败')
    quotaError.value = msg
    ui.showNotification({
      type: 'error',
      title: String(t('common.error') || '错误'),
      message: msg,
    })
  } finally {
    if (current()) quotaSaving.value = false
  }
}

function goBack() {
  router.push('/admin/people')
}

function deriveHasMore(res: any, loadedCount: number, page: number, size: number): boolean {
  const totalPages = Number(res?.totalPages ?? res?.data?.totalPages ?? 0)
  if (totalPages > 0) return page < totalPages
  const total = Number(res?.total ?? res?.data?.total ?? 0)
  if (total > 0) return page * size < total
  // fallback heuristic
  return loadedCount >= size
}

function resetDetails(id = '') {
  ++detailEpoch
  selectedLeftId.value = id
  messages.value = []
  turns.value = []
  detailPage.value = 0
  detailHasMore.value = false
  detailLoading.value = false
  detailError.value = null
}

async function reloadList() {
  const epoch = ++listEpoch, student = userId.value, mode = tab.value
  const current = () => epoch === listEpoch && sameUser(student) && tab.value === mode
  resetDetails()
  aiConversations.value = []
  voiceSessions.value = []
  error.value = null
  loading.value = !!student
  if (!current()) return
  try {
    const params = { studentId: student, q: q.value || undefined, page: 1, size: 50 }
    const res: any = mode === 'ai' ? await adminApi.listAiConversations(params) : await adminApi.listVoiceSessions(params)
    if (!current()) return
    const rows = mode === 'ai' ? aiConversations : voiceSessions
    rows.value = res?.items || (mode === 'voice' && Array.isArray(res) ? res : [])
    if (rows.value.length) void selectLeft(String(rows.value[0].id))
  } catch (e: any) {
    if (current()) error.value = e?.message || String(t('common.error') || '加载失败')
  } finally {
    if (current()) loading.value = false
  }
}

async function selectLeft(id: string) {
  if (!id || (selectedLeftId.value === id && detailLoading.value)) return
  resetDetails(id)
  await readDetails(true)
}

async function readDetails(first: boolean) {
  const epoch = detailEpoch, student = userId.value, id = selectedLeftId.value, mode = tab.value
  const current = () => epoch === detailEpoch && sameUser(student) && tab.value === mode && selectedLeftId.value === id
  if (!id || !current() || detailLoading.value || (!first && !detailHasMore.value)) return
  const page = first ? 1 : detailPage.value + 1
  detailLoading.value = true
  detailError.value = null
  try {
    const params = { studentId: student, page, size: detailSize }
    const res: any = mode === 'ai' ? await adminApi.listAiMessages(id, params) : await adminApi.listVoiceTurns(id, params)
    if (!current()) return
    const items = res?.items || res?.data?.items || (mode === 'voice' && Array.isArray(res) ? res : [])
    const records = mode === 'ai' ? messages : turns
    records.value = first ? items : [...records.value, ...items]
    detailPage.value = page
    detailHasMore.value = deriveHasMore(res, items.length, page, detailSize)
  } catch (e: any) {
    if (current()) detailError.value = e?.message || String(t('common.error') || '加载失败')
  } finally {
    if (current()) detailLoading.value = false
  }
}

async function exportVoiceAudioZip() {
  const student = userId.value, epoch = detailEpoch
  const current = () => sameUser(student) && tab.value === 'voice' && epoch === detailEpoch
  if (!current()) return
  try {
    const { default: JSZip } = await import('jszip')
    if (!current()) return
    const zip = new JSZip()
    const toCompactTime = (v?: string) => {
      if (!v) return 'unknown_time'
      const d = new Date(v)
      if (Number.isNaN(d.getTime())) return 'unknown_time'
      const yyyy = d.getFullYear()
      const mm = String(d.getMonth() + 1).padStart(2, '0')
      const dd = String(d.getDate()).padStart(2, '0')
      const hh = String(d.getHours()).padStart(2, '0')
      const mi = String(d.getMinutes()).padStart(2, '0')
      const ss = String(d.getSeconds()).padStart(2, '0')
      return `${yyyy}${mm}${dd}_${hh}${mi}${ss}`
    }
    const safeName = (s: string) => String(s || '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120)

    const list = Array.isArray(turns.value) ? turns.value : []
    const entries: Array<{ fid: string | number; filename: string }> = []
    for (let i = 0; i < list.length; i++) {
      const t0: any = list[i]
      const idx = String(i + 1).padStart(3, '0')
      const time = toCompactTime(t0?.createdAt)
      const qFid = t0?.userAudioFileId
      const aFid = t0?.assistantAudioFileId
      if (qFid) entries.push({ fid: qFid, filename: `turn_${idx}_Q_${time}_${String(qFid)}` })
      if (aFid) entries.push({ fid: aFid, filename: `turn_${idx}_A_${time}_${String(aFid)}` })
    }
    // 去重（同一个 fileId 只保留第一次命名），并限制总数
    const seen = new Set<string>()
    const limited = entries.filter(e => {
      const k = String(e.fid)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    }).slice(0, 50)

    for (const e of limited) {
      if (!current()) return
      try {
        let name = e.filename
        try {
          const info: any = await fileApi.getFileInfo(String(e.fid))
          const original = info?.originalName || info?.filename || info?.name
          // 保留原扩展名，便于播放器识别（但不依赖原始全名）
          if (original) {
            const ext = (() => {
              const s = String(original)
              const dot = s.lastIndexOf('.')
              return dot >= 0 ? s.slice(dot) : ''
            })()
            if (ext) name = `${name}${ext}`
          }
        } catch {}
        if (!current()) return
        name = safeName(name)
        const url = fileDownloadUrl(e.fid)
        const res = await fetch(url, {
          method: 'GET',
        })
        if (!res.ok) continue
        const blob = await res.blob()
        zip.file(`audio/${name}`, blob)
      } catch {}
    }
    if (!current()) return
    const out = await zip.generateAsync({ type: 'blob' })
    if (current()) downloadBlobAsFile(out, `voice_audit_${student}.zip`)
  } catch { /* ignore */ }
}

function exportAiAsJson() {
  try {
    const convId = String(selectedLeftId.value || '')
    if (!convId) return
    const payload = {
      exportedAt: new Date().toISOString(),
      studentId: String(userId.value || ''),
      conversationId: convId,
      conversation: (aiConversations.value || []).find((c: any) => String(c?.id) === convId) || null,
      messages: messages.value || [],
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
    downloadBlobAsFile(blob, `ai_audit_${userId.value}_${convId}.json`)
  } catch { /* ignore */ }
}

function exportAiAsMarkdown() {
  try {
    const convId = String(selectedLeftId.value || '')
    if (!convId) return
    const title = (() => {
      const c: any = (aiConversations.value || []).find((x: any) => String(x?.id) === convId)
      return String(c?.title || c?.topic || c?.name || `#${convId}`)
    })()
    const lines: string[] = []
    lines.push(`# AI 审计导出`)
    lines.push(`- studentId: ${String(userId.value || '')}`)
    lines.push(`- conversationId: ${convId}`)
    lines.push(`- title: ${title}`)
    lines.push(`- exportedAt: ${new Date().toLocaleString()}`)
    lines.push(``)
    for (const m of chatMessages.value) {
      lines.push(`## ${m.roleLabel}（${m.name}）`)
      lines.push(`- time: ${m.timeText}`)
      lines.push(``)
      lines.push(String(m.text || '-'))
      lines.push(``)
    }
    const md = lines.join('\n')
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    downloadBlobAsFile(blob, `ai_audit_${userId.value}_${convId}.md`)
  } catch { /* ignore */ }
}

function exportVoiceTranscript() {
  try {
    const sessionId = String(selectedLeftId.value || '')
    if (!sessionId) return
    const lines: string[] = []
    lines.push(`# 口语审计转写导出`)
    lines.push(`- studentId: ${String(userId.value || '')}`)
    lines.push(`- sessionId: ${sessionId}`)
    lines.push(`- exportedAt: ${new Date().toLocaleString()}`)
    lines.push(``)
    const list = Array.isArray(turns.value) ? turns.value : []
    for (const t0 of list) {
      lines.push(`## 回合 #${String(t0?.id ?? '-')}`)
      lines.push(`- time: ${formatTimeText(t0?.createdAt)}`)
      lines.push(``)
      lines.push(`**${String(t('admin.student360.voiceUser') || '学生')}**：`)
      lines.push(String(t0?.userText || '-'))
      lines.push(``)
      lines.push(`**${String(t('admin.student360.voiceAssistant') || 'AI')}**：`)
      lines.push(String(t0?.assistantText || '-'))
      lines.push(``)
    }
    const md = lines.join('\n')
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    downloadBlobAsFile(blob, `voice_transcript_${userId.value}_${sessionId}.md`)
  } catch { /* ignore */ }
}

watch(userId, () => {
  ++quotaEpoch
  quotaLoading.value = quotaSaving.value = false
  quotaOverview.value = null
  quotaError.value = null
  syncQuotaDraftFromOverview(null)
  void reloadQuota()
}, { immediate: true })
watch([userId, tab], () => { void reloadList() }, { immediate: true })
watch(q, value => {
  if (String(route.query.q || '') !== value) void router.replace({ query: { ...route.query, q: value || undefined } })
})
watch(() => route.query.q, value => { q.value = String(value || '') })

onMounted(() => {
  try { installCodeCopyHandler() } catch {}
})
onBeforeUnmount(() => { mounted = false })
</script>

<style scoped lang="postcss">
.conv-selected {
  background-color: color-mix(in oklab, var(--color-base-200) 36%, transparent);
  outline: none;
  box-shadow: none;
  border-color: transparent !important;
  border-top-width: 0 !important;
}

/* Markdown 展示（对齐 AI 助理的可读性） */
.ai-md :deep(pre) { margin: 0.5rem 0; border-radius: 0.5rem; overflow-x: auto; }
.ai-md :deep(code) { background-color: color-mix(in oklab, var(--color-base-200) 55%, transparent); padding: 0.125rem 0.25rem; border-radius: 0.375rem; font-size: 0.85em; }
.ai-md :deep(pre code) { display: block; padding: 0.75rem 1rem; background: transparent; }
.ai-md :deep(a) { color: var(--color-primary); text-decoration: underline; }
.ai-md :deep(table.ai-table) { width: 100%; border-collapse: collapse; margin: 0.5rem 0; }
.ai-md :deep(table.ai-table th),
.ai-md :deep(table.ai-table td) { border: 1px solid var(--glass-border-color, rgba(128,128,128,0.3)); padding: 0.5rem 0.75rem; }
.ai-md :deep(table.ai-table thead th) { background-color: color-mix(in oklab, var(--color-base-200) 45%, transparent); }
.dark .ai-md :deep(table.ai-table thead th) { background-color: color-mix(in oklab, var(--color-base-200) 25%, transparent); }
.ai-md :deep(ul), .ai-md :deep(ol) { padding-left: 1.5em; margin: 0.25rem 0; }
.ai-md :deep(li) { margin: 0.15rem 0; }
.ai-md :deep(blockquote) { border-left: 3px solid var(--color-primary, #3b82f6); padding-left: 0.75rem; margin: 0.5rem 0; opacity: 0.9; }
.ai-md :deep(h1), .ai-md :deep(h2), .ai-md :deep(h3), .ai-md :deep(h4) { margin: 0.75rem 0 0.25rem; font-weight: 600; }
.ai-md :deep(hr) { border-color: var(--glass-border-color, rgba(128,128,128,0.2)); margin: 0.75rem 0; }
</style>
