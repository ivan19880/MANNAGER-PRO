import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDuration, renewalBase, subscriptionStatus } from '../src/domain/subscription-dates.ts'
import type { SubscriptionStatus } from '../src/domain/subscription-dates.ts'

test('les mois calendaires traversent le changement d’année', () => {
  assert.equal(addDuration('2026-12-08', 1, 'month'), '2027-01-08')
  assert.equal(addDuration('2026-11-30', 3, 'month'), '2027-02-28')
})

test('le dernier jour du mois et les années bissextiles sont respectés', () => {
  assert.equal(addDuration('2028-01-31', 1, 'month'), '2028-02-29')
  assert.equal(addDuration('2028-02-29', 1, 'year'), '2029-02-28')
  assert.equal(addDuration('2099-12-31', 2, 'month'), '2100-02-28')
})

test('les durées personnalisées acceptent les jours et semaines', () => {
  assert.equal(addDuration('2028-02-28', 1, 'day'), '2028-02-29')
  assert.equal(addDuration('2026-12-28', 2, 'week'), '2027-01-11')
})

test('les dates invalides et les durées hors limites sont rejetées', () => {
  for (const value of ['2026-02-29', '2026-2-1', '0000-01-01', '2026-01-01Z']) {
    assert.throws(() => addDuration(value, 1, 'month'), RangeError)
  }
  for (const duration of [0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => addDuration('2026-01-01', duration, 'month'), RangeError)
  }
  assert.throws(() => addDuration('9999-12-31', 1, 'day'), RangeError)
})

test('le statut respecte les bornes J-7, J-2 et J-0', () => {
  const cases: [string, SubscriptionStatus][] = [
    ['2027-01-01', 'active'],
    ['2027-01-02', 'expiring-soon'],
    ['2027-01-06', 'expiring-soon'],
    ['2027-01-07', 'urgent'],
    ['2027-01-08', 'urgent'],
    ['2027-01-09', 'due-today'],
    ['2027-01-10', 'expired'],
  ]
  for (const [localDate, expected] of cases) {
    assert.equal(subscriptionStatus('2027-01-09', localDate), expected)
  }
  assert.equal(subscriptionStatus('2027-01-09', '2027-01-08', 'suspended'), 'suspended')
  assert.equal(subscriptionStatus('2027-01-09', '2027-01-10', 'cancelled'), 'cancelled')
})

test('la base de renouvellement tient compte de la date de réactivation', () => {
  assert.equal(renewalBase('2027-01-08', '2027-01-07'), '2027-01-08')
  assert.equal(renewalBase('2027-01-08', '2027-01-08'), '2027-01-08')
  assert.equal(renewalBase('2027-01-08', '2027-01-12'), '2027-01-12')
})
