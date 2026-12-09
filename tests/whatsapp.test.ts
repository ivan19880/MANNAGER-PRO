import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultMessageKind, whatsappDraft, whatsappScope } from '../src/management/whatsapp.ts'
import { whatsappUrl } from '../src/management/planning.ts'

const values = { customer: 'Client Démo', service: 'Netflix partagé', expiration: '2027-01-08', duration: '1 mois' }
test('les routes WhatsApp sont ciblées et les motifs sont validés', () => {
  assert.deepEqual(whatsappScope('whatsapp-client-IVN-000001'), { clientReference: 'IVN-000001' })
  assert.deepEqual(whatsappScope('whatsapp-abonnement-SUB-000001-renewal'), { subscriptionReference: 'SUB-000001', kind: 'renewal' })
  assert.equal(whatsappScope('whatsapp-abonnement-SUB-000001-inconnu'), undefined)
  assert.equal(whatsappScope('whatsapp-client-IVN-000001/evil'), undefined)
})
test('les quatre modèles existants sont remplis et le message personnalisé fonctionne sans abonnement', () => {
  for (const kind of ['reminder', 'expired', 'activation', 'renewal'] as const) {
    assert.equal(whatsappDraft(kind, '[Nom du client] · [Service] · [Date d’expiration] · [Durée]', values), 'Client Démo · Netflix partagé · 08/01/2027 · 1 mois')
    assert.equal(whatsappDraft(kind, undefined, values), '')
  }
  assert.equal(whatsappDraft('custom', undefined, { ...values, service: '', expiration: '', duration: '' }), 'Bonjour Client Démo,\n\n')
  assert.equal(whatsappDraft('reminder', '[Service]', { ...values, expiration: '' }), '')
  assert.equal(whatsappDraft('custom', undefined, { ...values, customer: '' }), '')
})
test('le motif par défaut respecte l’heure exacte et le brouillon modifié est encodé', () => {
  const now = Date.parse('2027-01-08T12:00:00Z')
  assert.equal(defaultMessageKind('2027-01-08T12:00:00Z', now), 'expired')
  assert.equal(defaultMessageKind('2027-01-08T12:01:00Z', now), 'reminder')
  const body = 'Bonjour, voici une modification & un emoji ✅'
  assert.equal(new URL(whatsappUrl('+237699123456', body)!).searchParams.get('text'), body)
  assert.equal(whatsappUrl('237699123456', body), undefined)
})
