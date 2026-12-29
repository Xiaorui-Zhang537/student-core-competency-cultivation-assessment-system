import { computed, onMounted, ref } from 'vue'
import { aiApi } from '@/api/ai.api'

/** One catalog for both teacher workflows. A failed load leaves submission disabled. */
export function useGradingModels() {
  const gradingModel = ref('')
  const gradingModelOptions = ref<{ label: string; value: string }[]>([])
  const thinking = ref(true)
  const loadingModels = ref(false)
  const ready = computed(() => gradingModelOptions.value.some(option => option.value === gradingModel.value))

  async function loadModels() {
    if (loadingModels.value) return
    loadingModels.value = true
    gradingModel.value = ''
    gradingModelOptions.value = []
    try {
      const catalog = await aiApi.getModels({ surface: 'grading' })
      if (catalog.surface !== 'grading' || catalog.audience !== 'teacher') return
      const options = catalog.models.filter(m => m.visible && m.capabilities?.includes('thinking'))
        .map(m => ({ label: m.label, value: m.id }))
      gradingModelOptions.value = options
      if (options.some(option => option.value === catalog.defaultModel)) gradingModel.value = catalog.defaultModel
    } catch {
      gradingModelOptions.value = []
    } finally {
      loadingModels.value = false
    }
  }

  function gradingSettings() {
    if (!ready.value) throw new Error('No authorized grading model')
    return { model: gradingModel.value, thinking: thinking.value }
  }

  onMounted(loadModels)
  return { gradingModel, gradingModelOptions, thinking, loadingModels, ready, loadModels, gradingSettings }
}
