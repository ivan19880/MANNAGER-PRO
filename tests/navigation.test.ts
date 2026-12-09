import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeTabIndex, tabs, swipePosition, swipeTabIndex, isHorizontalSwipe } from '../src/navigation.ts'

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

test('le glissement horizontal vers la droite avance et vers la gauche recule', () => {
  assert.equal(swipeTabIndex(0, 30, 70), 1)
  assert.equal(swipeTabIndex(1, -30, 70), 0)
  assert.equal(swipeTabIndex(1, 145, 70), 3)
  assert.equal(swipeTabIndex(0, -100, 70), 0)
  assert.equal(swipeTabIndex(4, 100, 70), 4)
  assert.equal(swipeTabIndex(1, 5, 70), 1)
  assert.equal(swipeTabIndex(1, 40, 0), 1)
  assert.equal(swipePosition(1, 35, 70), 1.5)
  assert.equal(swipePosition(4, 35, 70), 4)
  assert.equal(isHorizontalSwipe(30, 4), true)
  assert.equal(isHorizontalSwipe(-30, 4), true)
  assert.equal(isHorizontalSwipe(4, 30), false)
  assert.equal(isHorizontalSwipe(4, 0), false)
})
