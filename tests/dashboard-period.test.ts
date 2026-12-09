import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dashboardTotals, overview } from '../src/management/overview.ts'
import type { Payment } from '../src/management/finance.ts'

test('le bilan à Douala distingue les périodes, remboursements et indicateurs courants', () => {
  const receipt = (id: string, occurred_at: string, amount_xaf: number, status: Payment['status'], period_id = 'initial'): Payment => ({
    id, occurred_at, amount_xaf, status, period_id, subscription_id: 'contrat', reference: id, method: 'cash',
    transaction_reference: null, refunded_payment_id: null, actor_label: 'Fixture', notes: null,
  })
  const input = {
    clients: [], groups: [], subscriptions: [], periods: [], allPeriods: [], notices: [], receipts: [], timeZone: 'UTC',
    signupMonths: [{ month: '2025-12', total: 3 }, { month: '2026-01', total: 2 }],
    payments: [
      receipt('initial', '2025-12-31T22:59:00Z', 600, 'partially_paid'),
      receipt('solde', '2025-12-31T23:00:00Z', 400, 'paid'),
      receipt('remboursement', '2026-01-01T00:00:00Z', 100, 'refunded'),
      receipt('futur', '2026-02-01T12:00:00Z', 999, 'paid'),
      receipt('renouvellement', '2026-01-02T12:00:00Z', 500, 'paid', 'suite'),
    ],
    renewals: [{ id: 'R', subscription_id: 'contrat', previous_period_id: 'initial', period_id: 'suite', renewed_at: '2026-01-02T11:00:00Z' }],
    expenses: [{ id: 'E', reference: 'E', description: 'Fixture', amount_xaf: 250, occurred_at: '2026-01-01T12:00:00Z', period_id: null }],
    reminders: [{ id: 'J', subscription_id: 'contrat', period_id: 'suite', rule_id: 'regle', expiration_date: '2026-02-01',
      scheduled_at: '2026-01-18T12:00:00Z', published_at: null, cancelled_at: null }],
    quotedAt: Date.parse('2026-01-03T12:00:00Z'),
  }
  const report = overview(input, true)
  assert.equal(report.currentMonth, '2026-01')
  assert.equal(report.reminders, 1)
  assert.deepEqual(dashboardTotals(report.months,'2025'), { clients:3, sales:1, renewals:0, income:600n, expenses:0n })
  assert.deepEqual(dashboardTotals(report.months,'2026-01'), { clients:2, sales:0, renewals:1, income:800n, expenses:250n })
  assert.deepEqual(dashboardTotals(report.months,''), { clients:5, sales:1, renewals:1, income:1400n, expenses:250n })
  assert.equal(overview(input, false).months['2026-01']?.income,0n)
})
