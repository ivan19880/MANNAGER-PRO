import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canStartPull, pullIntent, pullDistance, PULL_REFRESH_THRESHOLD, PULL_REFRESH_MAX, createRefreshRegistry } from '../src/pull-refresh.ts'

test('actualisation uniquement depuis le sommet et pour un geste descendant à un doigt', () => {
  assert.equal(canStartPull(0,1,false),true)
  assert.equal(canStartPull(-10,1,false),true)
  assert.equal(canStartPull(10,1,false),false)
  assert.equal(canStartPull(0,2,false),false)
  assert.equal(canStartPull(0,1,true),false)
  assert.equal(pullIntent(2,3),'pending')
  assert.equal(pullIntent(2,30),'pull')
  assert.equal(pullIntent(2,-30),'scroll')
  assert.equal(pullIntent(35,10),'scroll')
  assert.ok(pullDistance(30) < PULL_REFRESH_THRESHOLD)
  assert.ok(pullDistance(120) >= PULL_REFRESH_THRESHOLD)
  assert.equal(pullDistance(1000),PULL_REFRESH_MAX)
  assert.equal(pullDistance(-100),0)
})
test('le registre attend toutes les lectures et signale les échecs', async () => {
  const registry = createRefreshRegistry()
  await assert.rejects(registry.run())
  let count = 0
  const remove = registry.register(async () => { count++ })
  const removeError = registry.register(async () => { throw new Error('offline') })
  await assert.rejects(registry.run())
  assert.equal(count,1)
  removeError()
  await registry.run()
  assert.equal(count,2)
  remove()
  await assert.rejects(registry.run())
})
