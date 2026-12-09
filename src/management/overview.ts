import { doualaDateTime } from '../domain/exact-times'
import { businessDate } from './data'
import type { Client, Group, Period, Subscription } from './data'
import { addDuration } from '../domain/subscription-dates'
import { netAmount } from './finance'
import type { Expense, Payment, Renewal } from './finance'
import type { Notice, Receipt } from './Reminders'

export type Overview = {
  timeZone: string; clients: number; active: number; expired: number; dueToday: number; dueTwo: number;
  dueSeven: number; renewals: number; unread: number;
  upcoming: { reference: string; client: string; group: string; date: string; days: number; phone?: string }[];
  finance?: { day: bigint; month: bigint; year: bigint; expenses: bigint; profit: bigint }
}

export function overview(input: {
  clients: Client[]; groups: Group[]; subscriptions: Subscription[]; periods: Period[]; allPeriods: Period[]; payments: Payment[];
  renewals: Renewal[]; expenses: Expense[]; notices: Notice[]; receipts: Receipt[]; timeZone: string; quotedAt: number
}, administrator: boolean): Overview {
  const { timeZone, quotedAt } = input
  const today = doualaDateTime(quotedAt).slice(0, 10)
  const withinTwo = addDuration(today, 2, 'day')
  const withinWeek = addDuration(today, 7, 'day')
  const current = new Map(input.periods.map(period => [period.subscription_id, period]))
  const clients = new Map(input.clients.map(client => [client.id, client]))
  const groups = new Map(input.groups.map(group => [group.id, group.name]))
  const live = input.subscriptions.flatMap(subscription => {
    const period = current.get(subscription.id)
    if (!period || subscription.archived_at || subscription.administrative_status !== 'open') return []
    const active = input.allPeriods.find(item => item.subscription_id === subscription.id &&
      Date.parse(item.activation_at) <= quotedAt && Date.parse(item.expires_at) > quotedAt)
    const effective = active && Date.parse(period.activation_at) > quotedAt ? active : period
    return [{ date: doualaDateTime(period.expires_at).slice(0, 10), subscription,
      active: Date.parse(effective.activation_at) <= quotedAt && Date.parse(effective.expires_at) > quotedAt,
      expired: Date.parse(period.expires_at) <= quotedAt }]
  })
  const pending = live.filter(item => !item.expired)
  const upcoming = pending.filter(item => item.date <= withinWeek).sort((a, b) => a.date.localeCompare(b.date))
  const readIds = new Set(input.receipts.filter(item => item.read_at || item.archived_at).map(item => item.notification_id))
  const result: Overview = {
    timeZone, clients: input.clients.filter(item => !item.deleted_at && !item.archived_at).length, active: live.filter(item => item.active).length,
    expired: live.filter(item => item.expired).length, dueToday: upcoming.filter(item => item.date === today).length,
    dueTwo: upcoming.filter(item => item.date > today && item.date <= withinTwo).length,
    dueSeven: upcoming.filter(item => item.date > today).length, renewals: input.renewals.length,
    unread: input.notices.filter(item => !readIds.has(item.id)).length,
    upcoming: upcoming.slice(0, 5).map(({ date, subscription }) => {
      const client = clients.get(subscription.client_id)
      return { date, days: (Date.parse(date) - Date.parse(today)) / 86_400_000, reference: subscription.reference, client: client?.full_name ?? subscription.reference,
        group: groups.get(subscription.group_id) ?? '', phone: client?.whatsapp_normalized ?? client?.phone_normalized }
    }),
  }
  if (!administrator) return result
  const finance = { day: 0n, month: 0n, year: 0n, expenses: 0n, profit: 0n }
  const financialToday = businessDate(timeZone, quotedAt)
  const thisMonth = financialToday.slice(0, 7)
  const thisYear = financialToday.slice(0, 4)
  for (const payment of input.payments) {
    const timestamp = Date.parse(payment.occurred_at)
    if (timestamp > quotedAt) continue
    const date = businessDate(timeZone, timestamp)
    const amount = netAmount(payment)
    if (date === financialToday) finance.day += amount
    if (date.startsWith(thisMonth)) finance.month += amount
    if (date.startsWith(thisYear)) finance.year += amount
  }
  for (const expense of input.expenses) {
    const timestamp = Date.parse(expense.occurred_at)
    if (timestamp <= quotedAt && businessDate(timeZone, timestamp).startsWith(thisMonth)) finance.expenses += BigInt(expense.amount_xaf)
  }
  finance.profit = finance.month - finance.expenses
  return { ...result, finance }
}
