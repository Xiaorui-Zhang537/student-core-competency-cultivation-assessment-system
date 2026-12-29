<template>
  <details class="rounded-xl border border-slate-400/30 p-3 text-sm" @toggle="open">
    <summary class="cursor-pointer font-semibold">{{ tr('AI 素养 · 教师复核（可选）', 'AI literacy · Optional teacher review') }}</summary>
    <p class="mt-2 text-xs leading-5">{{ tr(
      '只评正文中可核实的 AI 判断与修订过程。普通作文可以跳过，不扣分。至少两次不同的已发布作业，合计覆盖 A–E 后才计分。',
      'Review observable decisions in the text. Skip ordinary essays without penalty. All five items across at least two published assignments are required.') }}</p>
    <p v-if="message" role="status" class="my-2 font-medium">{{ message }}</p>
    <button v-if="!loaded" type="button" class="underline" :disabled="busy" @click="load">{{ tr('读取复核记录','Load review') }}</button>
    <template v-else>
      <button type="button" :disabled="busy || !model || dirty" class="my-2 underline disabled:opacity-50" @click="preview">
        {{ tr('生成 AI 建议（另计一次调用）','Suggest scores (one additional call)') }}
      </button>
      <p v-if="cost" class="text-xs">{{ tr('本次建议','This suggestion') }} · {{ cost }}</p>
      <p v-else class="text-xs">{{ model || '—' }} · {{ thinking ? tr('深度思考','Thinking') : tr('普通模式','Standard') }}</p>
      <p class="my-2 text-xs">{{ tr('0 有明确错误证据 · 1 识别但处理不当 · 2 基本完成 · 3 有据取舍 · 4 核验并说明局限', '0 demonstrated error · 1 flawed action · 2 basic action · 3 justified decision · 4 verified with limits') }}</p>
      <fieldset v-for="(item,index) in items" :key="item.code" class="my-3 space-y-2" :disabled="busy" @input="dirty = true" @change="dirty = true">
        <legend class="font-medium">{{ item.code }} · {{ names[index] }}</legend>
        <select v-model="item.status" class="w-full rounded border bg-transparent p-2" @change="item.score = null">
          <option v-for="(label,key) in statuses" :key="key" :value="key">{{ label }}</option>
        </select>
        <template v-if="item.status === 'scored'">
          <select v-model="item.score" class="w-full rounded border bg-transparent p-2">
            <option :value="null">{{ tr('请选择等级','Choose a level') }}</option>
            <option v-for="score in [0,1,2,3,4]" :key="score" :value="score">{{ score }} / 4</option>
          </select>
          <label class="block">{{ tr('学生原句（至少 8 个字符）','Student quote (8+ characters)') }}
            <textarea v-model="item.quote" rows="2" maxlength="600" class="w-full rounded border bg-transparent p-2" />
          </label>
          <label v-if="['C','D'].includes(item.code)" class="block">
            {{ tr('同一正文中的核对材料或原建议原句','Source or original suggestion in the same text') }}
            <textarea v-model="item.reference" rows="2" maxlength="600" class="w-full rounded border bg-transparent p-2" />
          </label>
        </template>
        <label v-if="item.status !== 'not_applicable'" class="block">{{ tr('依据或缺少的材料','Rationale or missing evidence') }}
          <textarea v-model="item.rationale" rows="2" maxlength="800" class="w-full rounded border bg-transparent p-2" />
        </label>
        <p v-if="item.nextStep" class="text-xs">{{ item.nextStep }}</p>
      </fieldset>
      <button type="button" class="rounded-lg bg-teal-700 px-3 py-2 text-white disabled:opacity-50" :disabled="busy || !dirty" @click="save">
        {{ tr('确认并保存复核结果','Confirm and save review') }}
      </button>
      <p v-if="dirty" class="mt-2 text-xs">{{ tr('尚未保存。提交成绩不会自动确认此处的建议。','Unsaved. Publishing a grade does not confirm this review.') }}</p>
    </template>
  </details>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { api } from '@/api/config'

const props = defineProps<{ submissionId: string | number; source: string; submissionCount?: number; model: string; thinking: boolean }>()
const { locale } = useI18n()
const tr = (zh: string, en: string) => locale.value.startsWith('zh') ? zh : en
const names = computed(() => [
  tr('任务边界','Task boundaries'), tr('人机协作','Collaboration'), tr('批判核验','Verification'),
  tr('自主修订','Revision'), tr('责任与披露','Disclosure')
])
const statuses = computed(() => ({
  not_applicable: tr('不适用','Not applicable'), insufficient: tr('证据不足','Insufficient evidence'),
  review: tr('待核查','Needs review'), scored: tr('有证据，评分','Score with evidence')
}))
type Item = { code: string; status: string; score: number | null; quote: string; reference: string; rationale: string; nextStep: string }
const items = ref<Item[]>([])
const path = () => '/ability/teacher/literacy/' + props.submissionId
const busy = ref(false), loaded = ref(false), dirty = ref(false)
const message = ref(''), cost = ref('')
let revision: { digest: string; revision: number; version: number }
function open(event: Event) {
  if ((event.target as HTMLDetailsElement).open && !loaded.value) void load()
}
// An old request may finish after a different revision has already started loading.
let generation = 0
onBeforeUnmount(() => { generation++ })
async function run(action: (current: () => boolean) => Promise<void>) {
  if (busy.value) return
  const started = generation
  const current = () => started === generation
  busy.value = true
  message.value = tr('处理中…','Working…')
  try {
    await action(current)
  } catch (error: any) {
    if (!current()) return
    message.value = error?.message || tr('请核对引文、等级及提交版本。','Check the quotes, scores and submission version.')
  } finally {
    if (current()) busy.value = false
  }
}
function populate(data: any) {
  revision = { digest: data.digest, revision: data.revision, version: data.version }
  items.value = data.items.length ? data.items : [...'ABCDE'].map(code => ({
    code, status:'not_applicable', score:null, quote:'', reference:'', rationale:'', nextStep:''
  }))
  dirty.value = false
  loaded.value = true
}
const staleMessage = () => tr('学生已更新提交，请刷新作业后再复核。','The submission changed. Reload the assignment before reviewing.')
watch(() => [props.submissionId, props.source, props.submissionCount], () => {
  generation++
  busy.value = false
  dirty.value = false
  loaded.value = false
  items.value = []
  cost.value = ''
  message.value = staleMessage()
}, { flush: 'sync' })
const load = () => run(async current => {
  const res: any = await api.get(path())
  if (!current()) return
  const data = res?.data ?? res
  if (data.source !== props.source ||
      (props.submissionCount != null && data.revision !== Number(props.submissionCount))) {
    throw new Error(staleMessage())
  }
  populate(data)
  message.value = revision.version ? tr('已确认','Confirmed') : tr('未测','Not assessed')
})
const preview = () => run(async current => {
  if (!loaded.value || dirty.value || !props.model) return
  const { model, thinking } = props
  const res: any = await api.post(path() + '/preview', { digest: revision.digest, revision: revision.revision,
    model, thinking }, { timeout: 360000 })
  if (!current()) return
  const data = res?.data ?? res
  const usage = data.usage
  if (usage?.modelId !== model || usage.thinkingRequested !== thinking) {
    throw new Error(tr('建议的模型或推理模式与请求不符，未采用。','Model or thinking mode mismatch. Suggestion discarded.'))
  }
  const estimate = usage.complete && Number.isFinite(usage.estimatedCny)
    ? '≈ ¥' + usage.estimatedCny.toFixed(6) : tr('待核账','Cost pending')
  cost.value = [model, thinking ? tr('深度思考','Thinking') : tr('普通模式','Standard'), estimate].join(' · ')
  items.value = data.items
  dirty.value = true
  message.value = tr('建议未入分，请逐项核实。','Draft only. Verify each item.')
})
const save = () => run(async current => {
  if (!loaded.value || !dirty.value) return
  const res: any = await api.put(path(), { ...revision, items: items.value })
  if (!current()) return
  populate(res?.data ?? res)
  message.value = tr('复核已保存。成绩发布后，符合条件的证据参与课程汇总。','Saved. Eligible evidence counts after grade publication.')
})
</script>
