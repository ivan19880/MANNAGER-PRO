import assert from 'node:assert/strict'
import { test } from 'node:test'
import { noticeDuration } from '../src/management/operation-notice.ts'

test('les confirmations disparaissent après 3 secondes et les erreurs restent lisibles', () => {
  assert.equal(noticeDuration('success'), 3000)
  assert.equal(noticeDuration('warning'), 8000)
  assert.equal(noticeDuration('error'), null)
})
