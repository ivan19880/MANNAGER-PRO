import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultMessageKind, defaultTemplates, renderMessage, templateValues, unknownVariables, whatsappScope } from '../src/management/whatsapp.ts'
import { whatsappUrl } from '../src/management/planning.ts'
import type { Client, Period, Subscription, Group, Service } from '../src/management/data.ts'

test('routes et motifs valides', () => {
  assert.deepEqual(whatsappScope('whatsapp-client-IVN-000001'), { clientReference: 'IVN-000001' })
  assert.deepEqual(whatsappScope('whatsapp-abonnement-SUB-000001-renewal'), { subscriptionReference: 'SUB-000001', kind: 'renewal' })
  assert.equal(whatsappScope('whatsapp-abonnement-SUB-000001-inconnu'), undefined)
})
test('les cinq modèles courts sont rendus sans variables ni données fictives', () => {
  const values = { 'Nom du client': 'Client Démo', 'Service': 'Netflix', 'Date d’expiration': '8 janvier 2027', 'Signature': 'Entreprise' }
  for (const template of Object.values(defaultTemplates)) {
    const result = renderMessage(template, values)
    assert.deepEqual(result.missing, [])
    assert.ok(result.text.startsWith('Bonjour Client Démo,'))
    assert.ok(result.text.endsWith('Entreprise'))
    assert.ok(!result.text.includes('['))
  }
  const missing = renderMessage('[Prénom du client] [Date d’activation] [Inconnue]', {})
  assert.deepEqual(missing.missing, ['Prénom du client','Date d’activation','Inconnue'])
  assert.equal(missing.text,'')
  assert.deepEqual(unknownVariables("[Durée] [Date d'expiration] [Inconnue]"), ['Inconnue'])
  assert.equal(renderMessage('A\n\n\n\nB', {}).text, 'A\n\nB')
})
test('les informations proviennent de la période sélectionnée et du fuseau configuré', () => {
  const customer = { full_name:'Client Test', first_name:'Prénom Test', reference:'IVN-000001' } as Client
  const subscription = {reference:'SUB-000001'} as Subscription
  const group = {name:'Partagé'} as Group
  const service = {name:'Netflix Premium'} as Service
  const period = {activation_at:'2027-01-01T00:00:00Z', expires_at:'2027-02-01T23:30:00Z', duration_quantity:1,duration_unit:'month',final_price_xaf:2000} as Period
  const values = templateValues({customer,subscription,group,service,period,company:'Société',signature:'Signature',timeZone:'Africa/Douala',now:Date.parse('2027-02-01T00:00:00Z')})
  assert.equal(values['Date d’expiration'],'2 février 2027')
  assert.equal(values['Heure d’expiration'],'00:30')
  assert.equal(values['Prénom du client'],'Prénom Test')
  assert.equal(values['Service'],'Netflix Premium')
  assert.equal(values['Type d’abonnement'],'Partagé')
  assert.equal(values['Nombre de jours restants'],'1')
  assert.equal(values['Durée du forfait'],'1 mois')
  assert.match(values['Montant du forfait'] ?? '', /2\s?000 FCFA/)
  assert.equal(templateValues({customer:{...customer,first_name:null},company:'Société',signature:'',timeZone:'Africa/Douala',now:0})['Prénom du client'],undefined)
})
test('heure exacte et encodage du message édité', () => {
  const now = Date.parse('2027-01-08T12:00:00Z')
  assert.equal(defaultMessageKind('2027-01-08T12:00:00Z', now), 'expired')
  assert.equal(defaultMessageKind('2027-01-08T12:01:00Z', now), 'reminder')
  const body = 'Bonjour, modification & emoji ✅'
  assert.equal(new URL(whatsappUrl('+237699123456', body)!).searchParams.get('text'), body)
  assert.equal(whatsappUrl('237699123456', body), undefined)
})
