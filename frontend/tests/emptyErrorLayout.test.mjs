import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const empty = fs.readFileSync(new URL('../src/components/ui/EmptyState.vue', import.meta.url), 'utf8')
const error = fs.readFileSync(new URL('../src/components/ui/ErrorState.vue', import.meta.url), 'utf8')

test('empty and error messages balance long bilingual copy', () => {
  for (const source of [empty, error]) {
    assert.match(source, /leading-snug break-words \[text-wrap:balance\]/)
    assert.match(source, /max-w-prose text-sm leading-relaxed break-words \[text-wrap:pretty\]/)
    assert.match(source, /flex flex-wrap items-center justify-center gap-2/)
  }
  assert.match(error, /import Button from/)
  assert.match(error, /variant="primary"/)
})
