export type DurationUnit = 'day' | 'week' | 'month' | 'year'
export type SubscriptionStatus = 'scheduled' | 'active' | 'expiring-soon' | 'urgent' | 'due-today' | 'expired' | 'suspended' | 'cancelled'

const dayInMilliseconds = 86_400_000

// UTC is used only to calculate with civil dates, independently of the machine time zone.
function parseDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    throw new RangeError('Date attendue au format AAAA-MM-JJ.')
  }
  const date = new Date(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RangeError('Date civile invalide.')
  }
  return date
}

export function addDuration(start: string, quantity: number, unit: DurationUnit): string {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new RangeError('La durée doit être un entier positif.')
  }
  const date = parseDate(start)
  switch (unit) {
    case 'day':
    case 'week':
      date.setUTCDate(date.getUTCDate() + quantity * (unit === 'week' ? 7 : 1))
      break
    case 'month':
    case 'year': {
      const initialDay = date.getUTCDate()
      date.setUTCDate(1)
      date.setUTCMonth(date.getUTCMonth() + quantity * (unit === 'year' ? 12 : 1))
      const endOfMonth = new Date(date)
      endOfMonth.setUTCMonth(endOfMonth.getUTCMonth() + 1, 0)
      date.setUTCDate(Math.min(initialDay, endOfMonth.getUTCDate()))
      break
    }
    default:
      throw new RangeError('Unité de durée invalide.')
  }
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) {
    throw new RangeError('Date calculée hors limites.')
  }
  return date.toISOString().slice(0, 10)
}

export function subscriptionStatus(
  expiryDate: string,
  localDate: string,
  override?: 'suspended' | 'cancelled',
): SubscriptionStatus {
  const daysRemaining = (parseDate(expiryDate).getTime() - parseDate(localDate).getTime()) / dayInMilliseconds
  if (override) return override
  if (daysRemaining < 0) return 'expired'
  if (daysRemaining === 0) return 'due-today'
  if (daysRemaining <= 2) return 'urgent'
  if (daysRemaining <= 7) return 'expiring-soon'
  return 'active'
}

export function renewalBase(previousExpiry: string, reactivationDate: string): string {
  return parseDate(previousExpiry) >= parseDate(reactivationDate) ? previousExpiry : reactivationDate
}
