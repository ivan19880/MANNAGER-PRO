import { doualaDateTime } from '../domain/exact-times.ts'
import type { Client, Group, Period, Subscription } from './data'
import { addDuration } from '../domain/subscription-dates.ts'
import { netAmount } from './finance.ts'
import type { Expense, Payment, Renewal } from './finance.ts'
import type { Notice, Receipt, Reminder } from './Reminders'

export type DashboardMonth = { clients: number; sales: number; renewals: number; income: bigint; expenses: bigint }
export const emptyDashboardMonth: DashboardMonth = { clients: 0, sales: 0, renewals: 0, income: 0n, expenses: 0n }
export type SignupMonth = { month: string; total: number }
export type Overview = {
  timeZone: string; clients: number; active: number; expired: number; dueToday: number; dueTwo: number;
  dueSeven: number; reminders: number; unread: number; currentMonth: string; months: Record<string, DashboardMonth>; financialAccess: boolean;
  upcoming: { reference: string; client: string; group: string; date: string; days: number; phone?: string }[];
}

export function overview(input: {
  clients: Client[]; groups: Group[]; subscriptions: Subscription[]; periods: Period[]; allPeriods: Period[]; payments: Payment[];
  renewals: Renewal[]; expenses: Expense[]; notices: Notice[]; receipts: Receipt[]; reminders: Reminder[]; signupMonths: SignupMonth[]; timeZone: string; quotedAt: number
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
    if (!period || clients.get(subscription.client_id)?.deleted_at || subscription.archived_at || subscription.administrative_status !== 'open') return []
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
    dueSeven: upcoming.filter(item => item.date > today).length,
    reminders: input.reminders.filter(item => !item.cancelled_at && !item.published_at && Date.parse(item.scheduled_at) >= quotedAt).length,
    currentMonth: today.slice(0, 7), months: {}, financialAccess: administrator,
    unread: input.notices.filter(item => !readIds.has(item.id)).length,
    upcoming: upcoming.slice(0, 5).map(({ date, subscription }) => {
      const client = clients.get(subscription.client_id)
      return { date, days: (Date.parse(date) - Date.parse(today)) / 86_400_000, reference: subscription.reference, client: client?.full_name ?? subscription.reference,
        group: groups.get(subscription.group_id) ?? '', phone: client?.whatsapp_normalized ?? client?.phone_normalized ?? undefined }
    }),
  }
  const month = (value: string) => doualaDateTime(value).slice(0, 7)
  const bucket = (key: string) => result.months[key] ??= { ...emptyDashboardMonth }
  for (const signup of input.signupMonths) bucket(signup.month).clients = Number(signup.total)
  const renewalPeriods = new Set(input.renewals.map(renewal => renewal.period_id))
  const firstPayments = new Map<string, string>()
  for (const payment of input.payments) {
    if (Date.parse(payment.occurred_at) > quotedAt) continue
    const amount = netAmount(payment)
    const totals = bucket(month(payment.occurred_at))
    if (administrator) totals.income += amount
    if (amount > 0n && !renewalPeriods.has(payment.period_id)) {
      const previous = firstPayments.get(payment.subscription_id)
      if (!previous || Date.parse(payment.occurred_at) < Date.parse(previous)) firstPayments.set(payment.subscription_id, payment.occurred_at)
    }
  }
  for (const opened of firstPayments.values()) bucket(month(opened)).sales++
  for (const renewal of input.renewals) {
    if (Date.parse(renewal.renewed_at) <= quotedAt) bucket(month(renewal.renewed_at)).renewals++
  }
  for (const expense of input.expenses) {
    if (administrator && Date.parse(expense.occurred_at) <= quotedAt) bucket(month(expense.occurred_at)).expenses += BigInt(expense.amount_xaf)
  }
  return result
}

export function dashboardTotals(months: Record<string, DashboardMonth>, prefix: string) {
  const totals = { ...emptyDashboardMonth }
  for (const [month, values] of Object.entries(months)) {
    if (!month.startsWith(prefix)) continue
    totals.clients += values.clients
    totals.sales += values.sales
    totals.renewals += values.renewals
    totals.income += values.income
    totals.expenses += values.expenses
  }
  return totals
}
