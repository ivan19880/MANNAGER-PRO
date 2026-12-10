export type OperationNotice = { text: string; tone: 'success' | 'warning' | 'error' }

/** Confirmations vanish automatically; errors stay readable until dismissed. */
export function noticeDuration(tone: OperationNotice['tone']): number | null {
  return tone === 'success' ? 3000 : tone === 'warning' ? 8000 : null
}
