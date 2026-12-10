import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { noticeDuration } from '../src/management/operation-notice.ts'

test('les confirmations disparaissent après 3 secondes et les erreurs restent lisibles', () => {
  assert.equal(noticeDuration('success'), 3000)
  assert.equal(noticeDuration('warning'), 8000)
  assert.equal(noticeDuration('error'), null)
})

test('les retours métier flottent à distance du dock et les messages intégrés respirent', async () => {
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8')
  const toast = /\.operation-toast\s*\{([^}]+)\}/.exec(css)?.[1] ?? ''
  assert.match(toast, /position:\s*fixed/)
  assert.match(toast, /inset-block-end:\s*calc\(108px \+/)
  assert.match(toast, /inline-size:\s*min\(calc\(100% - 48px\), 420px\)/)
  assert.match(css, /p\[role="alert"\], \.pwa-update\)\s*\{\s*margin-block:\s*20px/)
  assert.match(css, /\.operation-toast p\s*\{\s*margin:\s*0;/)
})
