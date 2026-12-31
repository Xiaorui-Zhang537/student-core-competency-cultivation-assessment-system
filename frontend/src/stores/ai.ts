import { defineStore } from 'pinia'
import { ref, reactive } from 'vue'
import { aiApi } from '@/api/ai.api'
import { handleApiCall } from '@/utils/api-handler'
import { useUIStore } from '@/stores/ui'

export interface AiConversation {
  id: number
  title: string
  model?: string
  provider?: string
  pinned?: boolean
  archived?: boolean
  lastMessageAt?: string
}

export interface AiMessage {
  id: number
  role: 'user' | 'assistant' | 'system'
  content: string
  attachments?: number[]
  createdAt?: string
  /** 标记：流式生成中 */
  streaming?: boolean
  interrupted?: boolean
}

export interface PendingAttachmentMeta {
  id: number
  name?: string
  mimeType?: string
}

type ChatRequestMessage = {
  role: 'user' | 'assistant' | 'system'
  content: string
}

const CONTEXT_WINDOW_SIZE = 24

export const useAIStore = defineStore('ai', () => {
  const ui = useUIStore()
  const conversations = ref<AiConversation[]>([])
  const activeConversationId = ref<number | null>(null)
  const messagesByConvId = reactive<Record<string, AiMessage[]>>({})
  const draftsByConvId = reactive<Record<string, string>>({})
  const pendingAttachmentIds = reactive<Record<string, number[]>>({})
  const pendingAttachmentsMeta = reactive<Record<string, PendingAttachmentMeta[]>>({})
  const searchQuery = ref('')
  const model = ref('volc/doubao-seed-2.0-lite')

  const fetchConversations = async (
    params?: { q?: string; pinned?: boolean; archived?: boolean; page?: number; size?: number },
    signal?: AbortSignal
  ) => {
    if (signal?.aborted) return
    // 搜索意图变更时立即结束该次加载提示；迟到的响应仍由原请求消化，不再影响新页面。
    const res: any = await handleApiCall(() => new Promise((resolve, reject) => {
      const discard = () => resolve(null)
      signal?.addEventListener('abort', discard, { once: true })
      aiApi.listConversations(params).then(resolve, reject)
        .finally(() => signal?.removeEventListener('abort', discard))
    }), ui, '加载会话失败')
    if (signal?.aborted) return
    const data = res?.data ?? res
    const raw = data?.items || data?.list || data || []
    // 语音会话已独立到“口语训练”模块；这里过滤掉历史遗留的“语音练习-*”自动会话，避免出现在 AI 助理的“我的会话”。
    conversations.value = (Array.isArray(raw) ? raw : []).filter((c: any) => {
      const title = String(c?.title || '')
      return !title.startsWith('语音练习')
    })
  }

  const createConversation = async (payload?: { title?: string; model?: string; provider?: string }) => {
    const res: any = await handleApiCall(() => aiApi.createConversation(payload || {}), ui, '创建会话失败')
    const c = res?.data ?? res
    if (c?.id) {
      conversations.value = [c, ...conversations.value]
      activeConversationId.value = c.id
      messagesByConvId[String(c.id)] = []
      draftsByConvId[String(c.id)] = ''
      pendingAttachmentIds[String(c.id)] = []
      pendingAttachmentsMeta[String(c.id)] = []
    }
    return c
  }

  // 查找“未发送会话”：消息列表为空的会话
  const getUnsentConversation = (): AiConversation | null => {
    // 优先：当前激活且未发送
    if (activeConversationId.value) {
      const key = String(activeConversationId.value)
      const msgs = messagesByConvId[key]
      if (!msgs || msgs.length === 0) {
        const current = conversations.value.find(c => c.id === activeConversationId.value)
        if (current) return current
      }
    }
    // 其次：会话列表中第一个未发送的（createConversation 会将新会话放在最前）
    for (const c of conversations.value) {
      const msgs = messagesByConvId[String(c.id)]
      if (!msgs || msgs.length === 0) return c
    }
    return null
  }

  // 确保存在一个用于草稿的会话：若有未发送会话则复用并可更新标题，否则创建
  const ensureDraftConversation = async (title?: string): Promise<AiConversation> => {
    const existed = getUnsentConversation()
    if (existed) {
      if (title && existed.title !== title) {
        try {
          await handleApiCall(() => aiApi.updateConversation(existed.id, { title }), ui, '更新会话失败')
          const idx = conversations.value.findIndex(c => c.id === existed.id)
          if (idx >= 0) conversations.value[idx].title = title
        } catch {}
      }
      activeConversationId.value = existed.id
      const key = String(existed.id)
      if (!messagesByConvId[key]) messagesByConvId[key] = []
      if (!draftsByConvId[key]) draftsByConvId[key] = ''
      if (!pendingAttachmentIds[key]) pendingAttachmentIds[key] = []
      if (!pendingAttachmentsMeta[key]) pendingAttachmentsMeta[key] = []
      return existed
    }
    const created = await createConversation({ title, model: model.value })
    return created as AiConversation
  }

  const setDraftForActive = (text: string) => {
    if (!activeConversationId.value) return
    draftsByConvId[String(activeConversationId.value)] = text
  }

  const openConversation = async (id: number) => {
    activeConversationId.value = id
    if (!messagesByConvId[String(id)]) {
      await fetchMessages(id)
    }
    // 不再强制覆盖左侧选择器（过滤器）模型，避免右上角模型显示随切换改变
    // 左侧选择器仅用于“新建会话”的初始模型；已存在会话固定自己的模型
  }

  const renameConversation = async (id: number, title: string) => {
    await handleApiCall(() => aiApi.updateConversation(id, { title }), ui, '重命名失败')
    const idx = conversations.value.findIndex(c => c.id === id)
    if (idx >= 0) conversations.value[idx].title = title
  }

  const pinConversation = async (id: number, pinned: boolean) => {
    await handleApiCall(() => aiApi.updateConversation(id, { pinned }), ui, '置顶失败')
    const it = conversations.value.find(c => c.id === id)
    if (it) it.pinned = pinned
  }

  const archiveConversation = async (id: number, archived: boolean) => {
    await handleApiCall(() => aiApi.updateConversation(id, { archived }), ui, '归档失败')
    const it = conversations.value.find(c => c.id === id)
    if (it) it.archived = archived
  }

  const removeConversation = async (id: number) => {
    await handleApiCall(() => aiApi.removeConversation(id), ui, '删除会话失败', { successMessage: '已删除会话' })
    conversations.value = conversations.value.filter(c => c.id !== id)
    delete messagesByConvId[String(id)]
    delete draftsByConvId[String(id)]
    delete pendingAttachmentIds[String(id)]
    delete pendingAttachmentsMeta[String(id)]
    if (activeConversationId.value === id) activeConversationId.value = conversations.value[0]?.id || null
  }

  const fetchMessages = async (id: number, params?: { page?: number; size?: number }) => {
    const res: any = await handleApiCall(() => aiApi.listMessages(id, { page: params?.page || 1, size: params?.size || 100 }), ui, '加载消息失败')
    const data = res?.data ?? res
    const rawItems: any[] = data?.items || data?.list || data || []
    const items: AiMessage[] = rawItems.map((m: any) => {
      const out: AiMessage = {
        id: Number(m?.id || 0),
        role: (m?.role || 'assistant') as any,
        content: String(m?.content || ''),
        createdAt: m?.createdAt
      }
      // 后端 AiMessage.attachments 是 JSON 字符串（如 "[1,2]"），前端统一转为 number[]
      const a = m?.attachments
      if (Array.isArray(a)) {
        out.attachments = a.map((x: any) => Number(x)).filter((x: any) => Number.isFinite(x))
      } else if (typeof a === 'string' && a.trim()) {
        try {
          const parsed = JSON.parse(a)
          if (Array.isArray(parsed)) {
            out.attachments = parsed.map((x: any) => Number(x)).filter((x: any) => Number.isFinite(x))
          }
        } catch {
          // 兼容：若是 "[1,2]" 之外的格式，忽略
        }
      }
      return out
    })
    messagesByConvId[String(id)] = items
  }

  const addPendingAttachment = (id: number, fileId: number, meta?: { name?: string; mimeType?: string }) => {
    const key = String(id)
    pendingAttachmentIds[key] = pendingAttachmentIds[key] || []
    if (!pendingAttachmentIds[key].includes(fileId)) {
      pendingAttachmentIds[key].push(fileId)
    }
    pendingAttachmentsMeta[key] = pendingAttachmentsMeta[key] || []
    if (!pendingAttachmentsMeta[key].some(a => a.id === fileId)) {
      pendingAttachmentsMeta[key].push({ id: fileId, name: meta?.name, mimeType: meta?.mimeType })
    }
  }

  const clearPendingAttachments = (id: number) => {
    pendingAttachmentIds[String(id)] = []
    pendingAttachmentsMeta[String(id)] = []
  }

  const removePendingAttachment = (id: number, fileId: number) => {
    const key = String(id)
    pendingAttachmentIds[key] = (pendingAttachmentIds[key] || []).filter(x => x !== fileId)
    pendingAttachmentsMeta[key] = (pendingAttachmentsMeta[key] || []).filter(a => a.id !== fileId)
  }

  const saveDraft = (id: number, text: string) => {
    draftsByConvId[String(id)] = text
  }

  const buildRequestMessages = (conversationId: number, fallbackUserContent?: string): ChatRequestMessage[] => {
    const key = String(conversationId)
    const msgs = messagesByConvId[key] || []
    const normalized = msgs
      .filter((m) => (m.role === 'user' || m.role === 'assistant' || m.role === 'system') && !m.streaming && !m.interrupted)
      .map((m) => ({ role: m.role, content: String(m.content || '') }))
      .filter((m) => m.content.trim().length > 0)
      .slice(-CONTEXT_WINDOW_SIZE)

    if (normalized.length > 0) return normalized

    const text = String(fallbackUserContent || '').trim()
    return text ? [{ role: 'user', content: text }] : []
  }

  /** 流式生成状态 */
  const streaming = ref(false)
  let stopActiveStream: (() => void) | null = null

  /** 中断当前流式生成 */
  const abortStream = () => stopActiveStream?.()

  /**
   * 流式发送消息：通过 SSE 逐句接收 AI 回答并实时更新消息列表
   */
  const sendMessageStream = async (payload: { conversationId?: number; content: string; courseId?: number; studentIds?: number[] }) => {
    let convId = payload.conversationId || activeConversationId.value
    if (convId) {
      const curr = conversations.value.find(c => c.id === convId)
      const currModel = curr?.model || ''
      if (currModel && currModel !== model.value) {
        const created = await createConversation({ title: payload.content?.slice(0, 20) || '新对话', model: model.value })
        convId = created?.id
      }
    }
    if (!convId) {
      const created = await createConversation({ title: payload.content?.slice(0, 20) || '新对话', model: model.value })
      convId = created?.id
    }
    if (!convId || stopActiveStream) return null
    const key = String(convId)
    messagesByConvId[key] = messagesByConvId[key] || []

    // 添加用户消息
    messagesByConvId[key].push({ id: Date.now(), role: 'user', content: payload.content })
    const requestMessages = buildRequestMessages(convId, payload.content)

    // 锁定模型
    const idxBefore = conversations.value.findIndex(c => c.id === convId)
    if (idxBefore >= 0 && !conversations.value[idxBefore].model) {
      conversations.value[idxBefore].model = model.value
    }

    const attachments = (pendingAttachmentIds[key] || []).slice()

    // 保留占位对象的身份，旧回调不能改写下一次回复。
    const messages = messagesByConvId[key]
    messages.push({ id: Date.now() + 1, role: 'assistant', content: '', streaming: true })
    const placeholder = messages[messages.length - 1]
    let messageKey = key

    const streamPayload = {
      messages: requestMessages.length ? requestMessages : [{ role: 'user' as const, content: payload.content }],
      courseId: payload.courseId,
      studentIds: payload.studentIds,
      conversationId: convId,
      ...(attachments.length ? { attachmentFileIds: attachments } : {}),
    }

    return new Promise<void>((resolve) => {
      const tokenQueue: string[] = []
      let timer: ReturnType<typeof setTimeout> | undefined
      let controller: AbortController | undefined
      let fallbackController: AbortController | undefined
      let terminal = false
      let done: { messageId: number; fullText: string } | undefined
      const isActive = () => stopActiveStream === stop

      function stopTyping() {
        if (timer !== undefined) clearTimeout(timer)
        timer = undefined
        tokenQueue.length = 0
      }

      function settle() {
        stopTyping()
        stopActiveStream = null
        streaming.value = false
        resolve()
      }

      function clearPlaceholder(interrupted: boolean) {
        if (placeholder.content.trim()) {
          placeholder.interrupted = interrupted
          placeholder.streaming = false
        } else {
          const list = messagesByConvId[messageKey]
          const index = list?.indexOf(placeholder) ?? -1
          if (index >= 0) list.splice(index, 1)
        }
      }

      function stop() {
        clearPlaceholder(true)
        settle()
        controller?.abort()
        fallbackController?.abort()
      }

      function complete(answer: string, messageId: number) {
        placeholder.content = answer || placeholder.content
        placeholder.id = messageId || placeholder.id
        placeholder.streaming = false
        draftsByConvId[key] = ''
        clearPendingAttachments(convId!)
        settle()
      }

      function drawNextChunk() {
        if (!isActive()) return
        const chunk = tokenQueue.shift()
        if (chunk === undefined) {
          timer = undefined
          if (done) complete(done.fullText, done.messageId)
          return
        }
        placeholder.content += chunk
        // 保持原有打字节奏。
        timer = setTimeout(drawNextChunk, Math.min(80, Math.max(15, chunk.length * 3)))
      }

      async function fail(message: string) {
        if (!isActive() || terminal) return
        terminal = true
        stopTyping()
        const empty = !placeholder.content.trim()
        const canRetryAsNonStream = /流式连接中断|incomplete|chunked|network|failed to fetch|load failed|terminated/i.test(message || '')
        if (empty && canRetryAsNonStream) {
          fallbackController = new AbortController()
          try {
            const resp: any = await aiApi.chat(streamPayload, fallbackController.signal)
            if (!isActive()) return
            const rawAnswer = resp?.answer ?? resp?.data?.answer
            const answer = typeof rawAnswer === 'string' ? rawAnswer : (rawAnswer == null ? '' : String(rawAnswer))
            if (answer.trim()) {
              complete(answer, Number(resp?.messageId || resp?.data?.messageId || placeholder.id))
              return
            }
          } catch {
            if (!isActive()) return
          }
        }
        clearPlaceholder(false)
        ui.showNotification({
          type: 'warning',
          title: !empty && canRetryAsNonStream ? 'AI 流式连接中断' : 'AI 回复失败',
          message,
        })
        settle()
      }

      stopActiveStream = stop
      streaming.value = true
      controller = aiApi.chatStream(streamPayload, {
        onMeta: (meta) => {
          if (!isActive() || terminal || !meta.conversationId || meta.conversationId === convId || messageKey !== key) return
          if (messagesByConvId[key] !== messages) return
          messageKey = String(meta.conversationId)
          messagesByConvId[messageKey] = messages
          delete messagesByConvId[key]
        },
        onToken: (text) => {
          if (!isActive() || terminal) return
          tokenQueue.push(text)
          if (timer === undefined) drawNextChunk()
        },
        onDone: (data) => {
          if (!isActive() || terminal) return
          terminal = true
          done = data
          if (timer === undefined) complete(data.fullText, data.messageId)
        },
        onError: (message) => { void fail(message) },
      })
    })
  }

  const sendMessage = async (payload: { conversationId?: number; content: string; courseId?: number; studentIds?: number[] }) => {
    let convId = payload.conversationId || activeConversationId.value
    // 若存在激活会话但其模型与当前选择不一致，则新建会话（单会话单模型）
    if (convId) {
      const curr = conversations.value.find(c => c.id === convId)
      const currModel = curr?.model || ''
      if (currModel && currModel !== model.value) {
        const created = await createConversation({ title: payload.content?.slice(0, 20) || '新对话', model: model.value })
        convId = created?.id
      }
    }
    if (!convId) {
      const created = await createConversation({ title: payload.content?.slice(0, 20) || '新对话', model: model.value })
      convId = created?.id
    }
    if (!convId) return null
    const key = String(convId)
    messagesByConvId[key] = messagesByConvId[key] || []
    messagesByConvId[key].push({ id: Date.now(), role: 'user', content: payload.content })
    const requestMessages = buildRequestMessages(convId, payload.content)
    // 首次用户发言即锁定会话模型（即使请求失败也固定显示）
    const idxBefore = conversations.value.findIndex(c => c.id === convId)
    if (idxBefore >= 0 && !conversations.value[idxBefore].model) {
      conversations.value[idxBefore].model = model.value
    }

    const attachments = (pendingAttachmentIds[key] || []).slice()

    const resp: any = await handleApiCall(() => aiApi.chat({
      messages: requestMessages.length ? requestMessages : [{ role: 'user', content: payload.content }],
      courseId: payload.courseId,
      studentIds: payload.studentIds,
      // 单会话单模型：后端按会话模型执行
      ...(convId ? { conversationId: convId } : {}),
      ...(attachments.length ? { attachmentFileIds: attachments } : {}),
      
    }), ui, '发送失败')

    let finalResp: any = resp
    const currentConv = conversations.value.find(c => c.id === convId)
    const currentModelValue = (currentConv?.model || model.value || '').toLowerCase()
    // 若失败（null）且疑似配额/频率问题，尝试自动切换更稳模型并重试一次
    if (!finalResp) {
      const doubaoOrder = ['volc/doubao-seed-2.0-lite', 'volc/doubao-seed-2.0-mini', 'volc/doubao-seed-2.0-pro']
      const geminiOrder = ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']
      const next = (() => {
        if (currentModelValue.startsWith('volc/doubao-')) {
          const idx = doubaoOrder.findIndex(m => currentModelValue.startsWith(m))
          if (idx >= 0 && idx < doubaoOrder.length - 1) return doubaoOrder[idx + 1]
          return null
        }
        const normalized = currentModelValue.replace(/^google\//, '')
        const idx = geminiOrder.findIndex(m => normalized.startsWith(m))
        if (idx === -1) return `google/${geminiOrder[0]}`
        if (idx < geminiOrder.length - 1) return `google/${geminiOrder[idx + 1]}`
        return null
      })()
      if (next) {
        try {
          await handleApiCall(() => aiApi.updateConversation(Number(convId), { model: next }), ui, '切换模型失败')
          const idx = conversations.value.findIndex(c => c.id === convId)
          if (idx >= 0) conversations.value[idx].model = next
          ui.showNotification({ type: 'info', title: '模型已切换', message: '检测到当前模型调用受限，已自动切换候选模型并重试。' })
          finalResp = await handleApiCall(() => aiApi.chat({
            messages: requestMessages.length ? requestMessages : [{ role: 'user', content: payload.content }],
            courseId: payload.courseId,
            studentIds: payload.studentIds,
            conversationId: convId,
            ...(attachments.length ? { attachmentFileIds: attachments } : {}),
          }), ui, '发送失败')
        } catch {}
      }
    }
    if (!finalResp && currentModelValue.includes('glm')) {
      const glmOrder = ['glm-4.6', 'glm-4.5-air']
      const nextGlm = (() => {
        const idx = glmOrder.findIndex(m => currentModelValue.startsWith(m))
        if (idx === -1) return glmOrder[0]
        if (idx < glmOrder.length - 1) return glmOrder[idx + 1]
        return null
      })()
      if (nextGlm) {
        try {
          await handleApiCall(() => aiApi.updateConversation(Number(convId), { model: nextGlm }), ui, '切换模型失败')
          const idx = conversations.value.findIndex(c => c.id === convId)
          if (idx >= 0) conversations.value[idx].model = nextGlm
          ui.showNotification({ type: 'info', title: '模型已切换', message: '检测到 GLM 调用失败，已自动降级并重试。' })
          finalResp = await handleApiCall(() => aiApi.chat({
            messages: requestMessages.length ? requestMessages : [{ role: 'user', content: payload.content }],
            courseId: payload.courseId,
            studentIds: payload.studentIds,
            conversationId: convId,
            ...(attachments.length ? { attachmentFileIds: attachments } : {}),
          }), ui, '发送失败')
        } catch {}
      }
    }

    const rawAnswer = finalResp?.answer ?? finalResp?.data?.answer
    const answerText = typeof rawAnswer === 'string' ? rawAnswer : (rawAnswer == null ? '' : String(rawAnswer))
    if (typeof answerText === 'string' && answerText.trim().length > 0) {
      messagesByConvId[key].push({ id: Date.now() + 1, role: 'assistant', content: answerText })
    } else if (!finalResp) {
      // 完全失败：不插入占位，避免误导用户（也避免用户误以为已计次）
      ui.showNotification({ type: 'warning', title: 'AI 未返回', message: '本次请求未获得有效回复，请稍后重试或切换模型。' })
    } else {
      ui.showNotification({ type: 'warning', title: 'AI 回复异常', message: '模型返回为空或格式异常，请稍后重试。' })
    }
    // 一旦该会话产生（即使失败也已入列用户消息），锁定其模型显示：若会话对象缺少模型信息，则补齐为当前选择模型
    const idx = conversations.value.findIndex(c => c.id === convId)
    if (idx >= 0 && !conversations.value[idx].model) {
      conversations.value[idx].model = model.value
    }
    draftsByConvId[key] = ''
    clearPendingAttachments(convId)
    return resp
  }

  return {
    conversations,
    activeConversationId,
    messagesByConvId,
    draftsByConvId,
    pendingAttachmentIds,
    pendingAttachmentsMeta,
    searchQuery,
    model,
    streaming,
    fetchConversations,
    createConversation,
    openConversation,
    renameConversation,
    pinConversation,
    archiveConversation,
    removeConversation,
    fetchMessages,
    addPendingAttachment,
    clearPendingAttachments,
    removePendingAttachment,
    saveDraft,
    getUnsentConversation,
    ensureDraftConversation,
    setDraftForActive,
    sendMessage,
    sendMessageStream,
    abortStream,
  }
})
