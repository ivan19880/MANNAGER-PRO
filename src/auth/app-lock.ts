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
