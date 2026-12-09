import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendarFile, fillTemplate, monthDays, whatsappUrl } from '../src/management/planning.ts'

test('calendrier bissextile et export ICS UTF-8 avec neutralisation des sauts de ligne', () => {
  assert.equal(monthDays('2028-02').at(-1), '2028-02-29')
  const ics = calendarFile([{ id: 'fixture', date: '2028-02-29', label: 'É'.repeat(80) + '\nSUMMARY:incorrect',
    reference: 'SUB-000001', type: 'expiration' }], '2028-02-01T09:00:00Z')
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20280229'))
  assert.ok(!ics.includes('\r\nSUMMARY:incorrect'))
  assert.ok(ics.split('\r\n').every(line => new TextEncoder().encode(line).length <= 75))
})

test('WhatsApp encode le brouillon sans modifier les valeurs insérées', () => {
  const message = fillTemplate('Bonjour [Nom du client], [Service], [Date d’expiration]', {
    customer: 'Anne [Service]', service: 'Netflix', expiration: '2028-01-02', duration: '',
  })
  assert.equal(message, 'Bonjour Anne [Service], Netflix, 02/01/2028')
  const url = new URL(whatsappUrl('+237699123456', message)!)
  assert.equal(url.hostname, 'wa.me')
  assert.equal(url.searchParams.get('text'), message)
  assert.equal(whatsappUrl('999/evil', message), undefined)
})
