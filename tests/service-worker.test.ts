import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

test('Le clic d’une notification ouvre une fiche locale ou le centre interne', async () => {
  const script = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8')
  const handlers = new Map<string, (event: unknown) => void>()
  const opened: string[] = []
  runInNewContext(script, {
    URL, Response, fetch,
    self: { location: { origin: 'https://ivanovich.example.test' }, addEventListener: (event: string, fn: (event: unknown) => void) => handlers.set(event, fn) },
    clients: { matchAll: async () => [], openWindow: async (url: string) => opened.push(url) },
  })
  for (const route of ['#abonnement-SUB-000021', 'https://example.invalid/account']) {
    let wait: Promise<unknown> | undefined
    handlers.get('notificationclick')!({
      notification: { close() {}, data: { route } },
      waitUntil(promise: Promise<unknown>) { wait = promise },
    })
    await wait
  }
  assert.deepEqual(opened, [
    'https://ivanovich.example.test/#abonnement-SUB-000021',
    'https://ivanovich.example.test/#notifications',
  ])
})
