import { useRef } from 'react'

export const paymentMethods = {
  orange_money: 'Orange Money', mtn_money: 'MTN Mobile Money', cash: 'Espèces',
  bank_transfer: 'Virement bancaire', other: 'Autre',
} as const
export const paymentStatuses = {
  paid: 'Payé', partially_paid: 'Partiellement payé', pending: 'En attente',
  cancelled: 'Annulé', refunded: 'Remboursé',
} as const
export type PaymentMethod = keyof typeof paymentMethods
export type PaymentStatus = keyof typeof paymentStatuses
export type Payment = {
  id: string; subscription_id: string; period_id: string; reference: string; status: PaymentStatus;
  amount_xaf: number; method: PaymentMethod; transaction_reference: string | null; occurred_at: string;
  refunded_payment_id: string | null; actor_label: string; notes: string | null
}
export type Expense = { id: string; reference: string; description: string; amount_xaf: number; occurred_at: string; period_id: string | null }
export type Renewal = { id: string; subscription_id: string; previous_period_id: string; period_id: string; renewed_at: string }
export type FinancialOperation = (request: string, details: Record<string, unknown>) => Promise<boolean>

export function useFinancialRequest(write: FinancialOperation) {
  const current = useRef<{ request: string; payload: string } | null>(null)
  return async (details: Record<string, unknown>) => {
    const payload = JSON.stringify(details)
    if (current.current?.payload !== payload) current.current = { request: crypto.randomUUID(), payload }
    const ok = await write(current.current.request, details)
    if (ok) current.current = null
    return ok
  }
}

export const isReceipt = (payment: Payment) => payment.status === 'paid' || payment.status === 'partially_paid'
export function netAmount(payment: Payment): bigint {
  if (payment.status === 'refunded') return -BigInt(payment.amount_xaf)
  return isReceipt(payment) ? BigInt(payment.amount_xaf) : 0n
}

export function doualaInput(value: string) {
  return new Date(Date.parse(value) + 3_600_000).toISOString().slice(0, 16)
}

export function doualaTimestamp(value: string) {
  return new Date(value + ':00+01:00').toISOString()
}

export function csvCell(value: string | number | bigint | null) {
  const text = String(value ?? '')
  const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@\t\r\n]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function exportPayments(headers: string[], records: (string | number | bigint | null)[][]) {
  const csv = [headers, ...records].map(row => row.map(csvCell).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'ivanovich-paiements.csv'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
