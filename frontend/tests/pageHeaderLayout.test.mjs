import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const pageHeader = fs.readFileSync(new URL('../src/components/ui/PageHeader.vue', import.meta.url), 'utf8')

test('shared page headers keep long bilingual titles readable on narrow screens', () => {
  assert.equal((pageHeader.match(/flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between/g) || []).length, 2)
  assert.equal((pageHeader.match(/break-words leading-tight \[text-wrap:balance\]/g) || []).length, 2)
  assert.equal((pageHeader.match(/flex max-w-full flex-wrap items-center gap-2 sm:justify-end/g) || []).length, 2)
  assert.doesNotMatch(pageHeader, /font-bold truncate/)
})
