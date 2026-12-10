import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APP_LOCK_IDLE_MS, appLockEnabled, appLockKey, sameVerifiedAccount, shouldLockOnResume, automaticLockDue, readLockPreferences } from '../src/auth/app-lock.ts'

test('préférence locale distincte par compte et organisation, désactivée par défaut', () => {
  const key = appLockKey('user','org')
  assert.notEqual(key, appLockKey('other','org'))
  assert.notEqual(key, appLockKey('user','other'))
  assert.notEqual(appLockKey('a:b','c'), appLockKey('b','c:a'))
  assert.equal(appLockEnabled({getItem: () => null},key),false)
  assert.equal(appLockEnabled({getItem: () => '1'},key),true)
  assert.equal(appLockEnabled({getItem: () => 'true'},key),false)
})

test('verrouillage immédiat en arrière-plan, après 60 secondes, ou horloge incohérente', () => {
  assert.equal(shouldLockOnResume(100,101,true),true)
  assert.equal(shouldLockOnResume(100,100+APP_LOCK_IDLE_MS-1,false),false)
  assert.equal(shouldLockOnResume(100,100+APP_LOCK_IDLE_MS,false),true)
  assert.equal(shouldLockOnResume(100,99,false),true)
  assert.equal(shouldLockOnResume(NaN,100,false),true)
})

test('une clé d’un autre utilisateur ou une réponse incomplète ne déverrouille pas', () => {
  assert.equal(sameVerifiedAccount('a','a','a'),true)
  assert.equal(sameVerifiedAccount('a','b','b'),false)
  assert.equal(sameVerifiedAccount('a','a','b'),false)
  assert.equal(sameVerifiedAccount('a',undefined,'a'),false)
  assert.equal(sameVerifiedAccount('','',''),false)
})

test('préférences de verrouillage facultatif et délais personnalisés', () => {
  const storage = (value: string | null) => ({ getItem: () => value })
  const old = readLockPreferences(storage('1'),'key')
  assert.deepEqual(old,{enabled:true,onReopen:true,idleMs:60000})
  assert.equal(readLockPreferences(storage(null),'key').enabled,false)
  const manual = {enabled:true,onReopen:false,idleMs:null} as const
  assert.deepEqual(readLockPreferences(storage(JSON.stringify(manual)),'key'),manual)
  assert.equal(automaticLockDue(manual,100,999999,true),false)
  assert.equal(automaticLockDue({...manual,enabled:false,onReopen:true,idleMs:60000},100,999999,true),false)
  assert.equal(automaticLockDue({...manual,idleMs:300000},100,300099,false),false)
  assert.equal(automaticLockDue({...manual,idleMs:300000},100,300100,false),true)
  assert.equal(automaticLockDue({...manual,onReopen:true},100,101,true),true)
})
