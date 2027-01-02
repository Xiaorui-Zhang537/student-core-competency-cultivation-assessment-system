import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const button = fs.readFileSync(new URL('../src/components/ui/Button.vue', import.meta.url), 'utf8')
const ripple = fs.readFileSync(new URL('../src/components/ui/RippleButton.vue', import.meta.url), 'utf8')
const icon = fs.readFileSync(new URL('../src/components/ui/RippleIconButton.vue', import.meta.url), 'utf8')

test('shared buttons balance labels and allow narrow-screen emergency wrapping', () => {
  assert.match(button, /\[text-wrap:balance\]/)
  assert.match(button, /break-words/)
  assert.match(button, /min-h-9 px-4 py-2/)
  assert.match(ripple, /\[text-wrap:balance\]/)
  assert.match(ripple, /min-w-0 max-w-full/)
})

test('icon-only buttons use a square touch target independent of label padding', () => {
  assert.match(button, /const iconOnly = computed/)
  assert.match(button, /aspect-square px-0/)
  assert.match(button, /iconOnly\.value \? 'h-7 w-7/)
  assert.match(icon, /width: 40px/)
  assert.match(icon, /min-width: 40px/)
})

