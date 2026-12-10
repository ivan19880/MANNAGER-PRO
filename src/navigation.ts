import { whatsappScope } from './management/whatsapp.ts'

export const tabs = [
  { id: 'accueil', label: 'Accueil', icon: 'dashboard' },
  { id: 'clients', label: 'Clients', icon: 'users' },
  { id: 'abonnements', label: 'Abonnements', icon: 'card' },
  { id: 'paiements', label: 'Paiements', icon: 'wallet' },
  { id: 'compte', label: 'Compte', icon: 'user' },
] as const

const parents: Record<string, string> = {
  notifications: 'accueil', 'tous-clients': 'clients', 'nouveaux-clients': 'clients',
  'clients-a-relancer': 'clients', 'clients-contactes': 'clients', 'clients-archives': 'clients',
  corbeille: 'clients', 'nouveau-client': 'clients',
  'tous-abonnements': 'abonnements', 'abonnements-actifs': 'abonnements',
  'echeances-proches': 'abonnements', 'abonnements-expires': 'abonnements', 'abonnements-archives': 'abonnements',
  'nouvel-abonnement': 'abonnements', renouvellements: 'abonnements', 'historique-renouvellements': 'abonnements',
  'nouveau-paiement': 'paiements',
  catalogue: 'compte', promotions: 'compte', depenses: 'compte', 'nouvelle-depense': 'depenses', calendrier: 'compte', statistiques: 'compte',
  journal: 'compte', sauvegardes: 'compte', administrateurs: 'compte', reglages: 'compte', configuration: 'compte', whatsapp: 'compte',
  autorisations: 'reglages', 'appareils-push': 'reglages', 'regles-rappels': 'reglages', 'modeles-whatsapp': 'reglages',
}

const aliases: Record<string, string> = {
  plus: 'compte',
  'tableau-de-bord': 'accueil', 'donnees-metier': 'clients', rappels: 'notifications', administration: 'journal',
}

export function currentRoute() {
  const id = location.hash.slice(1)
  if (id in aliases && Object.hasOwn(aliases, id)) return aliases[id]!
  return tabs.some(tab => tab.id === id) || Object.hasOwn(parents, id) || Boolean(whatsappScope(id)) ||
    /^(?:abonnement-SUB|client-IVN|modifier-client-IVN|nouvel-abonnement-IVN|paiement-PAY)-\d{6,}$/.test(id) || /^cal-\d{4}-\d{2}-\d{2}$/.test(id) ? id : 'accueil'
}

export function parentRoute(route: string) {
  const scope = whatsappScope(route)
  if (scope?.clientReference) return `client-${scope.clientReference}`
  if (scope?.subscriptionReference) return `abonnement-${scope.subscriptionReference}`
  if (route.startsWith('abonnement-SUB-')) return 'tous-abonnements'
  if (route.startsWith('modifier-client-IVN-')) return route.slice('modifier-'.length)
  if (route.startsWith('nouvel-abonnement-IVN-')) return 'abonnements'
  if (route.startsWith('client-IVN-')) return 'tous-clients'
  if (route.startsWith('paiement-PAY-')) return 'paiements'
  if (route.startsWith('cal-')) return 'calendrier'
  return Object.hasOwn(parents, route) ? parents[route] : undefined
}

export function activeTab(route: string): string {
  if (route === 'plus') return 'compte'
  const parent = parentRoute(route)
  return parent ? activeTab(parent) : route
}

export function activeTabIndex(route: string): number {
  return Math.max(0, tabs.findIndex(tab => tab.id === activeTab(route)))
}

export function swipePosition(index: number, deltaX: number, tabWidth: number): number {
  if (!Number.isFinite(deltaX) || !Number.isFinite(tabWidth) || tabWidth <= 0) return index
  return Math.max(0, Math.min(tabs.length - 1, index + deltaX / tabWidth))
}

export function swipeTabIndex(index: number, deltaX: number, tabWidth: number): number {
  if (!Number.isFinite(deltaX) || !Number.isFinite(tabWidth) || tabWidth <= 0) return index
  if (Math.abs(deltaX) < Math.max(18, tabWidth * .28)) return index
  const steps = Math.max(1, Math.round(Math.abs(deltaX) / tabWidth))
  return Math.max(0, Math.min(tabs.length - 1, index + Math.sign(deltaX) * steps))
}

export function isHorizontalSwipe(dx: number, dy: number): boolean {
  return Math.abs(dx) >= 9 && Math.abs(dx) > Math.abs(dy) * 1.25
}

/** Widths proportional to the French labels, with sufficient space for the longest. */
export const tabWidths = [18, 18, 24, 22, 18] as const
export function tabGeometry(position: number) {
  const bounded = Number.isFinite(position) ? Math.max(0, Math.min(tabs.length - 1, position)) : 0
  const start = Math.floor(bounded), end = Math.min(tabs.length - 1, start + 1), fraction = bounded - start
  const left = tabWidths.slice(0, start).reduce((sum, width) => sum + width, 0)
  const width = tabWidths[start] ?? 18, next = tabWidths[end] ?? width
  return { left: left + width * fraction, width: width + (next - width) * fraction }
}
export function dragTabPosition(index: number, deltaX: number, trackWidth: number) {
  if (!Number.isFinite(deltaX) || !Number.isFinite(trackWidth) || trackWidth <= 0) return index
  const center = (i: number) => { const g = tabGeometry(i); return g.left + g.width / 2 }
  const point = Math.max(center(0), Math.min(center(tabs.length - 1), center(index) + deltaX / trackWidth * 100))
  for (let i = 0; i < tabs.length - 1; i++) {
    const left = center(i), right = center(i + 1)
    if (point <= right) return i + (point - left) / (right - left)
  }
  return tabs.length - 1
}
export function dragTabTarget(index: number, deltaX: number, trackWidth: number) {
  const difference = dragTabPosition(index, deltaX, trackWidth) - index
  if (Math.abs(deltaX) < 18 || Math.abs(difference) < .28) return index
  return Math.max(0, Math.min(tabs.length - 1, index + Math.sign(difference) * Math.max(1, Math.round(Math.abs(difference)))))
}

// Touch and mouse share the same directional intent and release threshold.
export function swipeIntent(dx: number, dy: number): 'horizontal' | 'vertical' | 'pending' {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return 'pending'
  if (Math.abs(dx) >= Math.abs(dy) * 1.15) return 'horizontal'
  if (Math.abs(dy) >= Math.abs(dx) * 1.3) return 'vertical'
  return 'pending'
}
export function releaseTab(index: number, dx: number, trackWidth: number): number {
  if (!Number.isFinite(dx) || !Number.isFinite(trackWidth) || trackWidth <= 0 || Math.abs(dx) < 12) return index
  const target = dragTabTarget(index, dx, trackWidth)
  return target !== index ? target : Math.max(0, Math.min(tabs.length - 1, index + Math.sign(dx)))
}

/** Optical lens bounds, in percentages of the real navigation track.
 *  The lens widens while held and stretches between adjacent tabs.
 *  Keep its edges inside the track even on the first and last tab. */
export function liquidLensGeometry(position: number, pressed: boolean, dragging: boolean) {
  const bounded = Number.isFinite(position) ? Math.max(0, Math.min(tabs.length - 1, position)) : 0
  const base = tabGeometry(bounded)
  const middle = bounded - Math.floor(bounded)
  const tension = dragging ? Math.sin(Math.PI * middle) : 0
  const active = pressed || dragging
  const width = Math.min(100, base.width * (active ? 1.16 : 1) + 5 * tension)
  const center = base.left + base.width / 2
  const left = Math.max(0, Math.min(100 - width, center - width / 2))
  return { left, right: 100 - left - width, width, center, lift: active ? 4 + 2 * tension : 0, zoom: active ? 1.10 + .025 * tension : 1 }
}
