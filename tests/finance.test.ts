import assert from 'node:assert/strict'
import { test } from 'node:test'
import { csvCell, doualaInput, doualaTimestamp, netAmount } from '../src/management/finance.ts'
import type { Payment } from '../src/management/finance.ts'

test('les transactions en attente ou annulées ne sont pas des revenus', () => {
  const amount = 3500
  const ledger = ['paid', 'partially_paid', 'pending', 'cancelled', 'refunded'] as const
  assert.deepEqual(ledger.map(status => netAmount({ amount_xaf: amount, status } as Payment)), [3500n, 3500n, 0n, 0n, -3500n])
})

test('le CSV neutralise les formules et conserve les montants avec signe', () => {
  assert.equal(csvCell('  =2+2'), "\"'  =2+2\"")
  assert.equal(csvCell('+237699000001'), "\"'+237699000001\"")
  assert.equal(csvCell('client "A"'), '"client ""A"""')
  assert.equal(csvCell(-500n), '"-500"')
})

test('la date et l’heure restent modifiables au fuseau de Douala', () => {
  assert.equal(doualaTimestamp('2027-01-01T00:15'), '2026-12-31T23:15:00.000Z')
  assert.equal(doualaInput('2026-12-31T23:15:00.000Z'), '2027-01-01T00:15')
})
