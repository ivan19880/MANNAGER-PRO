import assert from 'node:assert/strict'
import test from 'node:test'
import { readContactCards } from '../src/management/contact-card.ts'

test('importe les champs choisis d’un vCard iPhone et traite plusieurs contacts', () => {
  const source = [
    'BEGIN:VCARD', 'VERSION:3.0', 'N:Dupont;Jean;;;', 'FN:Jean Du', ' pont',
    'item1.TEL;type=CELL:+237699999000', 'TEL;VALUE=uri:tel:+33123456789;ext=10',
    'EMAIL:jean@example.test', 'NOTE:Donnée privée ignorée', 'END:VCARD',
    'BEGIN:VCARD', 'N:Ngo;Annie;;;', 'TEL:699999001', 'END:VCARD',
  ].join('\r\n')
  assert.deepEqual(readContactCards(source), [
    { name: 'Jean Dupont', phones: ['+237699999000', '+33123456789'], email: 'jean@example.test' },
    { name: 'Annie Ngo', phones: ['699999001'], email: '' },
  ])
  assert.deepEqual(readContactCards('FN:Exemple\nTEL:699999999'), [])
})
