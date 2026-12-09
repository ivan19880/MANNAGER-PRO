import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeTabIndex, tabs } from '../src/navigation.ts'

test('la capsule suit les cinq onglets principaux et leurs pages imbriquées', () => {
  tabs.forEach((tab,index) => assert.equal(activeTabIndex(tab.id), index))
  assert.equal(activeTabIndex('notifications'), 0)
  assert.equal(activeTabIndex('client-IVN-000001'), 1)
  assert.equal(activeTabIndex('whatsapp-client-IVN-000001'), 1)
  assert.equal(activeTabIndex('whatsapp-abonnement-SUB-000001-renewal'), 2)
  assert.equal(activeTabIndex('paiement-PAY-000001'), 3)
  assert.equal(activeTabIndex('modeles-whatsapp'), 4)
  assert.equal(activeTabIndex('inconnu'), 0)
})
