import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const source = fs.readFileSync(new URL('../src/components/ui/filters/FilterBar.vue', import.meta.url), 'utf8')

test('filter bars isolate left and right content for narrow screens', () => {
  assert.match(source, /min-w-0 w-full flex .*wrap \? 'flex-wrap' : 'flex-nowrap'/)
  assert.match(source, /min-w-0 flex .*wrap \? 'flex-wrap' : 'flex-nowrap'/)
  assert.match(source, /min-w-0 max-w-full flex flex-wrap/)
  assert.match(source, /wrap \? 'w-full sm:w-auto sm:ml-auto' : 'ml-auto'/)
})

