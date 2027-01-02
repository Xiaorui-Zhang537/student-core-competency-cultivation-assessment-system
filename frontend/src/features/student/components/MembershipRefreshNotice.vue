<template>
  <p v-if="reading" class="mb-4 text-center" role="status">{{ t('student.courses.membershipSyncing') }}</p>
  <ErrorState v-else class="mb-4" :title="t('student.courses.membershipSyncFailed')"
    :retry-label="t('common.retry')" @retry="$emit('retry')" />
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import ErrorState from '@/components/ui/ErrorState.vue'

defineProps<{ reading: boolean }>()
defineEmits<{ retry: [] }>()
const { t } = useI18n()
</script>
