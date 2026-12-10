import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchesClient, sortClients } from '../src/management/client-order.ts'

const clients = [
  {reference:'IVN-000010',full_name:'Émile',created_at:'2026-12-10T08:00:00Z'},
  {reference:'IVN-000002',full_name:'Zoé',created_at:'2026-12-09T08:00:00Z'},
  {reference:'IVN-000001',full_name:'SNY',created_at:'2026-12-08T08:00:00Z'},
]
test('tri par référence numérique, nom et date dans les deux sens', () => {
  assert.deepEqual(sortClients(clients).map(c=>c.reference),['IVN-000001','IVN-000002','IVN-000010'])
  assert.deepEqual(sortClients(clients,'reference-desc').map(c=>c.reference),['IVN-000010','IVN-000002','IVN-000001'])
  assert.deepEqual(sortClients(clients,'name-asc').map(c=>c.full_name),['Émile','SNY','Zoé'])
  assert.deepEqual(sortClients(clients,'name-desc').map(c=>c.full_name),['Zoé','SNY','Émile'])
  assert.deepEqual(sortClients(clients,'date-asc').map(c=>c.full_name),['SNY','Zoé','Émile'])
  assert.deepEqual(sortClients(clients,'date-desc').map(c=>c.full_name),['Émile','Zoé','SNY'])
  assert.equal(clients[0]?.reference,'IVN-000010')
})
test('recherche insensible aux accents, casse et zéros de la référence', () => {
  assert.equal(matchesClient(clients[0]!, 'emile'),true)
  assert.equal(matchesClient(clients[2]!, 'ivn 001'),true)
  assert.equal(matchesClient(clients[1]!, '000002'),true)
  assert.equal(matchesClient(clients[0]!, 'sny'),false)
  assert.equal(matchesClient({...clients[0]!,full_name:'𝐓𝐄𝐒𝐓'},'test'),true)
})
