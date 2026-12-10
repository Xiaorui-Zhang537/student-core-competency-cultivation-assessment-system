import { api, baseURL } from './config'

type ChatRole = 'user' | 'assistant' | 'system'

const AI_CHAT_TIMEOUT = 120000

export interface AiStreamCallbacks {
  onMeta?: (data: { conversationId: number; model: string }) => void
  onToken?: (text: string) => void
  onDone?: (data: { messageId: number; fullText: string }) => void
  onError?: (message: string) => void
}

export interface AiModelOption {
  id: string
  label: string
  provider?: string
  surface?: string
  capabilities?: string[]
  quotaGroup?: string
  visible?: boolean
  defaultModel?: boolean
}

export interface AiModelsPayload {
  surface: string
  audience: string
  defaultModel: string
  models: AiModelOption[]
  showSelector?: boolean
}

export const aiApi = {
  getModels: (params?: { surface?: 'assistant' | 'voice' | 'grading' }): Promise<AiModelsPayload> => {
    return api.get('/ai/models', { params })
  },

  chat: (data: { messages: { role: ChatRole; content: string }[]; courseId?: number; studentIds?: number[]; model?: string; conversationId?: number; attachmentFileIds?: number[]; jsonOnly?: boolean; useGradingPrompt?: boolean }, signal?: AbortSignal): Promise<{ answer: string }> => {
    return api.post('/ai/chat', data, { timeout: AI_CHAT_TIMEOUT, signal })
  },

  /**
   * 流式聊天：通过 fetch + ReadableStream 接收 SSE 事件
   * 返回 AbortController 以支持中断生成
   */
  chatStream: (
    data: { messages: { role: ChatRole; content: string }[]; courseId?: number; studentIds?: number[]; model?: string; conversationId?: number; attachmentFileIds?: number[] },
    callbacks: AiStreamCallbacks
  ): AbortController => {
    const controller = new AbortController()
    const token = (() => { try { return localStorage.getItem('token') } catch { return null } })()
    const url = `${baseURL}/ai/chat/stream`

    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(data),
      signal: controller.signal,
    }).then(async (response) => {
      if (controller.signal.aborted) return
      if (!response.ok) {
        let msg = 'AI 请求失败'
        try {
          const errBody = await response.json()
          msg = errBody?.message || errBody?.data?.message || msg
        } catch { /* ignore */ }
        if (!controller.signal.aborted) callbacks.onError?.(msg)
        return
      }
      const reader = response.body?.getReader()
      if (!reader) { callbacks.onError?.('浏览器不支持流式读取'); return }

      const decoder = new TextDecoder()
      let buffer = ''
      let terminalEventReceived = false
      let previousChunkEndedInCR = false

      function appendText(text: string) {
        if (!text) return
        // A CRLF pair can be split between two chunks; count it as one newline.
        if (previousChunkEndedInCR && text.startsWith('\n')) text = text.slice(1)
        previousChunkEndedInCR = text.endsWith('\r')
        buffer += text.replace(/\r\n?/g, '\n')
      }

      /** 解析并分派缓冲区中的所有完整 SSE 事件 */
      function flushEvents() {
        // 归一化后，空行标记 SSE 事件边界
        const blocks = buffer.split('\n\n')
        buffer = blocks.pop() || '' // 保留最后一个不完整的块
        for (const block of blocks) {
          if (terminalEventReceived || controller.signal.aborted) break
          if (!block.trim()) continue
          let evName = ''
          let evData = ''
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) evName = line.slice(6).trim()
            else if (line.startsWith('data:')) evData += (evData ? '\n' : '') + line.slice(5)
            else if (line.startsWith(':')) { /* SSE comment, ignore */ }
          }
          if (!evName || !evData) continue
          try {
            const parsed = JSON.parse(evData.trim())
            switch (evName) {
              case 'meta': callbacks.onMeta?.(parsed); break
              case 'token': callbacks.onToken?.(parsed.text || ''); break
              case 'done':
                terminalEventReceived = true
                callbacks.onDone?.(parsed)
                break
              case 'error':
                terminalEventReceived = true
                callbacks.onError?.(parsed.message || 'AI 请求失败')
                break
              // ping 事件忽略
            }
          } catch { /* 非 JSON 数据忽略 */ }
        }
      }

      const flushRemainder = () => {
        appendText(decoder.decode())
        // Preserve compatibility with a final complete JSON frame without a trailing blank line.
        if (buffer.trim()) { buffer += '\n\n'; flushEvents() }
      }

      try {
        while (!terminalEventReceived && !controller.signal.aborted) {
          const { done, value } = await reader.read()
          if (controller.signal.aborted || done) break
          appendText(decoder.decode(value, { stream: true }))
          flushEvents()
        }
        if (!terminalEventReceived && !controller.signal.aborted) {
          flushRemainder()
          if (!terminalEventReceived && !controller.signal.aborted) {
            // Do not silently finish or trigger a second model call on a clean but premature EOF.
            callbacks.onError?.('回复在生成完成前结束，请重试')
          }
        }
      } catch (readErr: any) {
        if (!terminalEventReceived && !controller.signal.aborted && readErr?.name !== 'AbortError') {
          flushRemainder()
          if (!terminalEventReceived && !controller.signal.aborted) {
            callbacks.onError?.(readErr?.message || '流式连接中断，请重试')
          }
        }
      } finally {
        if (terminalEventReceived || controller.signal.aborted) {
          try { await reader.cancel() } catch { /* already closed or aborted */ }
        }
        reader.releaseLock()
      }
    }).catch((err) => {
      if (controller.signal.aborted || err?.name === 'AbortError') return // 用户主动中断
      callbacks.onError?.(err.message || 'AI 请求失败')
    })

    return controller
  },
  // Conversations
  createConversation: (data: { title?: string; model?: string; provider?: string }) => api.post('/ai/conversations', data),
  listConversations: (params?: { q?: string; pinned?: boolean; archived?: boolean; page?: number; size?: number }) => api.get('/ai/conversations', { params }),
  updateConversation: (
    id: string | number,
    data: { title?: string; pinned?: boolean; archived?: boolean; model?: string; provider?: string }
  ) => api.put(`/ai/conversations/${id}`, data),
  removeConversation: (id: string | number) => api.delete(`/ai/conversations/${id}`),
  listMessages: (id: string | number, params?: { page?: number; size?: number }) => api.get(`/ai/conversations/${id}/messages`, { params }),
  // Memory
  getMemory: () => api.get('/ai/memory'),
  updateMemory: (data: { enabled?: boolean; content?: string }) => api.put('/ai/memory', data)
}
