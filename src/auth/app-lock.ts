export const APP_LOCK_IDLE_MS = 60_000

export function appLockKey(userId: string, organization: string) {
  return 'ivn-app-lock:v1:' + encodeURIComponent(organization) + ':' + encodeURIComponent(userId)
}

export function appLockEnabled(storage: Pick<Storage, 'getItem'>, key: string): boolean {
  return storage.getItem(key) === '1'
}

export function shouldLockOnResume(lastActivity: number, now: number, hidden: boolean) {
  return hidden || !Number.isFinite(lastActivity) || !Number.isFinite(now) || now < lastActivity || now - lastActivity >= APP_LOCK_IDLE_MS
}

export function sameVerifiedAccount(expected: string, verified: string | undefined, sessionUser: string | undefined) {
  return !!expected && expected === verified && expected === sessionUser
}

export const lockDelays = [null, 60_000, 300_000, 900_000, 1_800_000] as const
export type LockDelay = typeof lockDelays[number]
export type LockPreferences = { enabled: boolean; onReopen: boolean; idleMs: LockDelay }
export const defaultLockPreferences: LockPreferences = { enabled: false, onReopen: true, idleMs: APP_LOCK_IDLE_MS }

export function readLockPreferences(storage: Pick<Storage, 'getItem'>, key: string): LockPreferences {
  const value = storage.getItem(key)
  if (value === '1') return { ...defaultLockPreferences, enabled: true }
  try {
    const parsed = JSON.parse(value ?? 'null') as Partial<LockPreferences> | null
    if (parsed && typeof parsed.enabled === 'boolean' && typeof parsed.onReopen === 'boolean' && lockDelays.some(delay => delay === parsed.idleMs)) {
      return { enabled: parsed.enabled, onReopen: parsed.onReopen, idleMs: parsed.idleMs as LockDelay }
    }
  } catch { /* Unknown old preference: use defaults. */ }
  return { ...defaultLockPreferences }
}

export function idleLockDue(last: number, now: number, delay: LockDelay): boolean {
  return delay !== null && (!Number.isFinite(last) || !Number.isFinite(now) || now < last || now - last >= delay)
}

export function automaticLockDue(preferences: LockPreferences, last: number, now: number, hidden: boolean) {
  return preferences.enabled && ((preferences.onReopen && hidden) || idleLockDue(last, now, preferences.idleMs))
}
