type FileId = string | number

type Attachment = {
  id?: FileId
  fileId?: FileId
  filePath?: string
  originalName?: string
  fileName?: string
}

type DisplayedAttachment = {
  fileId?: FileId
  filePath?: string
  fileName?: string
}

export const attachmentId = (file: Attachment): string => String(file.id || file.fileId || '')

export function displayedAttachmentId(display: DisplayedAttachment): string {
  return String(display.fileId || '') || String(display.filePath || '').match(/\/files\/(\d+)(?:[/?#]|$)/)?.[1] || ''
}

// The legacy card displays one file even if the submission has several attachments.
export function findDisplayedAttachment<T extends Attachment>(files: T[], display: DisplayedAttachment): T | undefined {
  const available = files.filter(file => file && attachmentId(file))
  const id = displayedAttachmentId(display)
  if (id) return available.find(file => attachmentId(file) === id)

  const path = display.filePath
  const samePath = path ? available.filter(file => file.filePath === path) : []
  if (samePath.length === 1) return samePath[0]

  const name = display.fileName
  const sameName = name ? available.filter(file => (file.originalName || file.fileName) === name) : []
  return sameName.length === 1 ? sameName[0] : undefined
}
