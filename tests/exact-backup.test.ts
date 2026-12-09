import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encryptBackup, openBackup } from '../src/domain/backup-crypto.ts'
import { doualaDateTime, durationEnd, fromDoualaDateTime, statusAt } from '../src/domain/exact-times.ts'

test('Douala : statut exact et calcul en mois calendaires avec conservation de l’heure', () => {
  const start = fromDoualaDateTime('2028-01-31T18:42')
  const end = fromDoualaDateTime(durationEnd(doualaDateTime(start), 1, 'month'))
  assert.equal(end,'2028-02-29T17:42:00.000Z')
  assert.equal(statusAt(start,end,Date.parse(start)-1),'scheduled')
  assert.equal(statusAt(start,end,Date.parse(end)-1),'due-today')
  assert.equal(statusAt(start,end,Date.parse(end)),'expired')
})

test('Les sauvegardes ne laissent pas apparaître les données et détectent l’altération', async () => {
  const value = { clients: ['Fiche confidentielle'] }
  const phrase = 'phrase de sauvegarde indépendante'
  const encrypted=await encryptBackup(value,phrase)
  assert.equal(encrypted.includes('Fiche confidentielle'),false)
  assert.deepEqual(await openBackup(encrypted,phrase),value)
  await assert.rejects(openBackup(encrypted,'phrase secrète erronée'),/incorrecte/)
  const altered=JSON.parse(encrypted)
  altered.ciphertext=(altered.ciphertext[0]==='A'?'B':'A')+altered.ciphertext.slice(1)
  await assert.rejects(openBackup(JSON.stringify(altered),phrase),/altéré/)
})
