import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accessKeys, passkeyErrorMessage } from '../src/auth/passkeys.ts'

test('les clés d’accès affichent seulement leurs métadonnées publiques', () => {
  const item = {id:'demo',friendly_name:'iCloud',created_at:'2026-12-10',secret:'ne pas afficher'}
  assert.deepEqual(accessKeys([item,null,{}, {id:4}]), [{id:'demo',friendly_name:'iCloud',created_at:'2026-12-10',last_used_at:undefined}])
  assert.equal(accessKeys({passkeys:[item]}).length,1)
  assert.deepEqual(accessKeys(undefined),[])
})
test('les erreurs des passkeys proposent un repli sécurisé sans divulguer de détails', () => {
  assert.match(passkeyErrorMessage({code:'passkey_disabled'}),/mot de passe/)
  assert.match(passkeyErrorMessage({name:'NotAllowedError'}),/annulée/)
  assert.match(passkeyErrorMessage({code:'webauthn_challenge_expired'}),/expiré/)
  assert.match(passkeyErrorMessage({status:429}),/Trop de tentatives/)
  assert.ok(!passkeyErrorMessage(new Error('secret')).includes('secret'))
})
