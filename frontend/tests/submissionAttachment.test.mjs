import assert from 'node:assert/strict'
import test from 'node:test'
import { displayedAttachmentId, findDisplayedAttachment } from '../src/features/teacher/components/grading/submissionAttachment.ts'

const shown = { id: 17, originalName: 'notes.pdf', filePath: '/fixture/notes-17.pdf' }
const other = { id: 18, originalName: 'reflection.pdf', filePath: '/fixture/reflection-18.pdf' }

test('selects the displayed file despite reversed related-list ordering', () => {
  const display = { fileName: shown.originalName, filePath: shown.filePath }
  assert.equal(findDisplayedAttachment([other, shown], display), shown)
  assert.equal(findDisplayedAttachment([shown, other], display), shown)
})

test('uses stored path to resolve duplicate display names', () => {
  const sameName = { ...other, originalName: shown.originalName }
  assert.equal(findDisplayedAttachment([sameName, shown], { fileName: shown.originalName, filePath: shown.filePath }), shown)
  assert.equal(findDisplayedAttachment([sameName, shown], { fileName: shown.originalName }), undefined)
})

test('supports legacy links and a unique original name but never substitutes another attachment', () => {
  assert.equal(displayedAttachmentId({ filePath: '/api/files/17/download' }), '17')
  assert.equal(findDisplayedAttachment([other, shown], { filePath: '/api/files/17/download' }), shown)
  assert.equal(findDisplayedAttachment([other, shown], { fileName: shown.originalName }), shown)
  assert.equal(findDisplayedAttachment([other], { fileName: shown.originalName }), undefined)
  assert.equal(findDisplayedAttachment([other], { fileId: shown.id }), undefined)
})
