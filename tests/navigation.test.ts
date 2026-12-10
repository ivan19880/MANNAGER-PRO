import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeTabIndex, activeTab, parentRoute, tabs, swipePosition, swipeTabIndex, isHorizontalSwipe, tabGeometry, tabWidths, dragTabPosition, dragTabTarget, swipeIntent, releaseTab, liquidLensGeometry } from '../src/navigation.ts'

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

test('la capsule adapte sa largeur aux libellés et suit le doigt selon les centres réels', () => {
  assert.equal(tabWidths.reduce((a,b) => a+b,0),100)
  assert.deepEqual(tabGeometry(0),{left:0,width:18})
  assert.deepEqual(tabGeometry(2),{left:36,width:24})
  assert.deepEqual(tabGeometry(3),{left:60,width:22})
  assert.deepEqual(tabGeometry(4),{left:82,width:18})
  assert.deepEqual(tabGeometry(1.5),{left:27,width:21})
  assert.equal(dragTabPosition(0,54,300),1)
  assert.equal(dragTabTarget(0,35,300),1)
  assert.equal(dragTabTarget(1,-35,300),0)
  assert.equal(dragTabTarget(2,69,300),3)
  assert.equal(dragTabTarget(4,100,300),4)
  assert.equal(dragTabTarget(2,8,300),2)
})

test('gestes courts iPhone : glissement horizontal, pas de changement lors d’un toucher', () => {
  assert.equal(swipeIntent(6,1),'horizontal')
  assert.equal(swipeIntent(1,8),'vertical')
  assert.equal(swipeIntent(3,2),'pending')
  assert.equal(releaseTab(0,12,360),1)
  assert.equal(releaseTab(1,-12,360),0)
  assert.equal(releaseTab(1,5,360),1)
  assert.equal(releaseTab(0,-50,360),0)
  assert.equal(releaseTab(4,50,360),4)
  assert.equal(releaseTab(0,140,360),2)
})

test('Compte remplace Plus tout en préservant les routes et la navigation des réglages', () => {
  assert.deepEqual(tabs[4], { id: 'compte', label: 'Compte', icon: 'user' })
  assert.equal(activeTab('plus'), 'compte')
  assert.equal(activeTabIndex('compte'), 4)
  for (const route of ['configuration','catalogue','promotions','calendrier','reglages','modeles-whatsapp','administrateurs','whatsapp','sauvegardes']) assert.equal(activeTabIndex(route),4)
  assert.equal(parentRoute('configuration'),'compte')
  assert.equal(parentRoute('compte'),undefined)
  assert.equal(tabs[releaseTab(3,30,360)]?.id,'compte')
})

test('la lentille garde la géométrie au repos et élargit progressivement sa zone optique', () => {
  for (let i = 0; i < tabs.length; i++) {
    const base = tabGeometry(i), idle = liquidLensGeometry(i, false, false)
    assert.equal(idle.left, base.left)
    assert.equal(idle.width, base.width)
    assert.equal(idle.zoom,1)
    assert.equal(idle.lift,0)
    const held = liquidLensGeometry(i, true, false)
    assert.ok(held.width > idle.width)
    assert.ok(held.left >= 0 && held.right >= -1e-10)
    assert.ok(held.zoom > 1 && held.lift > 0)
  }
  const crossing = liquidLensGeometry(1.5,true,true)
  assert.ok(crossing.left < 36 && crossing.left + crossing.width > 36)
  assert.ok(crossing.width > liquidLensGeometry(1.5,true,false).width)
  assert.ok(crossing.zoom > 1.1)
  assert.deepEqual(liquidLensGeometry(NaN,false,false),liquidLensGeometry(0,false,false))
})
