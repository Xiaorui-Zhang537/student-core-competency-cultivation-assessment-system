import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const breadcrumb = fs.readFileSync(new URL('../src/components/ui/Breadcrumb.vue', import.meta.url), 'utf8')
const badge = fs.readFileSync(new URL('../src/components/ui/Badge.vue', import.meta.url), 'utf8')

test('breadcrumbs and badges keep translated labels inside their containers', () => {
  assert.match(breadcrumb, /flex flex-wrap items-center gap-x-2 gap-y-1/)
  assert.match(breadcrumb, /break-words leading-snug/)
  assert.match(badge, /max-w-full min-w-0/)
  assert.match(badge, /whitespace-normal break-words text-center leading-snug/)
})
