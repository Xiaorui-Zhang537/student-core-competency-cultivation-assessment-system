import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmedRecordId } from '../src/features/shared/postWriteReceipt.ts'

test('recognizes positive numeric IDs and exact decimal strings without losing precision', () => {
  for (const id of [1, 81, '81', '9007199254740993']) {
    assert.equal(confirmedRecordId({ id }), id)
    assert.equal(confirmedRecordId({ code: 200, data: { id } }), id)
  }
})

test('does not confirm an unsuccessful, empty, malformed or ambiguous receipt', () => {
  for (const response of [null, undefined, true, [], { code: 200 }, { code: 200, data: null },
    { code: 1001, data: { id: 2 } }, { id: [] }, { id: '01' }, { id: false },
    { id: 1.1 }, { id: -1 }, { id: 0 }, { id: Number.MAX_SAFE_INTEGER + 1 }]) {
    assert.equal(confirmedRecordId(response), undefined)
  }
})
