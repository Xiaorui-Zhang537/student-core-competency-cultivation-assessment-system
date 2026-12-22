<template>
  <!-- 学生提交内容 -->
  <card padding="lg" tint="accent" v-if="showSubmissionContent">
    <template #header>
      <h2 class="text-lg font-semibold text-gray-900 dark:text-white">{{ t('teacher.grading.submission.content') }}</h2>
    </template>

    <div class="space-y-6">
      <!-- 文字内容 -->
      <div v-if="content">
        <h3 class="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">{{ t('teacher.grading.submission.answer') }}</h3>
        <div class="rounded-xl glass-ultraThin p-4" v-glass="{ strength: 'ultraThin', interactive: false }">
          <div class="prose max-w-none dark:prose-invert">
            <p class="whitespace-pre-line">{{ content }}</p>
          </div>
        </div>
      </div>

      <!-- 附件（单文件） -->
      <div v-if="fileName">
        <h3 class="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">{{ t('teacher.grading.submission.attachment') }}</h3>
        <div class="flex items-center justify-between p-3 rounded-xl glass-ultraThin border border-white/20 dark:border-white/10" v-glass="{ strength: 'ultraThin', interactive: true }">
          <div class="flex items-center space-x-3">
            <div class="flex-shrink-0">
              <document-icon class="w-6 h-6 text-gray-400" />
            </div>
            <div>
              <p class="text-sm font-medium text-gray-900 dark:text-white">{{ fileName }}</p>
            </div>
          </div>
          <div class="flex items-center space-x-2">
            <Button variant="ghost" size="sm" @click="emit('preview')" :disabled="!canPreviewSubmission">
              <eye-icon class="w-4 h-4" />
            </Button>
            <Button variant="ghost" size="sm" @click="emit('download')">
              <arrow-down-tray-icon class="w-4 h-4" />
            </Button>
          </div>
        </div>
      </div>

      <!-- 学生自评 -->
      <div v-if="selfEvaluation">
        <h3 class="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">{{ t('teacher.grading.submission.selfEvaluation') }}</h3>
        <div class="rounded-xl glass-ultraThin p-4" v-glass="{ strength: 'ultraThin', interactive: false }">
          <p class="text-sm text-gray-700 dark:text-gray-300">{{ selfEvaluation }}</p>
        </div>
      </div>
    </div>
  </card>
  <card padding="lg" tint="accent" v-else>
    <template #header>
      <h2 class="text-lg font-semibold text-gray-900 dark:text-white">{{ t('teacher.grading.submission.content') }}</h2>
    </template>
    <div class="text-sm text-gray-600 dark:text-gray-300">
      {{ t('teacher.grading.submission.returnedHint') || '作业已退回，原提交内容不再展示，等待学生重新提交。' }}
    </div>
  </card>
</template>

<script setup lang="ts">
import { ArrowDownTrayIcon, DocumentIcon, EyeIcon } from '@heroicons/vue/24/outline'
import Button from '@/components/ui/Button.vue'
import Card from '@/components/ui/Card.vue'
import { useLocale } from '@/i18n/useLocale'

defineProps<{
  showSubmissionContent: boolean
  content?: string | null
  fileName?: string | null
  selfEvaluation?: string | null
  canPreviewSubmission: boolean
}>()

const emit = defineEmits<{
  preview: []
  download: []
}>()
const { t } = useLocale()
</script>
