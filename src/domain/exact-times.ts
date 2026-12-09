import { addDuration, subscriptionStatus } from './subscription-dates.ts'
import type { DurationUnit, SubscriptionStatus } from './subscription-dates.ts'

const doualaOffset = 3_600_000

export function doualaDateTime(instant: string | number) {
  const timestamp = typeof instant === 'number' ? instant : Date.parse(instant)
  return new Date(timestamp + doualaOffset).toISOString().slice(0, 16)
}

export function fromDoualaDateTime(value: string) {
  return new Date(value + ':00+01:00').toISOString()
}

export function durationEnd(localStart: string, duration: number, unit: DurationUnit) {
  return addDuration(localStart.slice(0, 10), duration, unit) + localStart.slice(10)
}

export function statusAt(activation: string, expiration: string, now: number, override?: 'suspended' | 'cancelled'): SubscriptionStatus {
  if (override) return override
  if (Date.parse(expiration) <= now) return 'expired'
  if (Date.parse(activation) > now) return 'scheduled'
  return subscriptionStatus(doualaDateTime(expiration).slice(0, 10), doualaDateTime(now).slice(0, 10))
}
