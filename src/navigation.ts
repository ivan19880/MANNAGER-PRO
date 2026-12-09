import { whatsappScope } from './management/whatsapp.ts'

export const tabs = [
  { id: 'accueil', label: 'Accueil', icon: 'dashboard' },
  { id: 'clients', label: 'Clients', icon: 'users' },
  { id: 'abonnements', label: 'Abonnements', icon: 'card' },
  { id: 'paiements', label: 'Paiements', icon: 'wallet' },
  { id: 'plus', label: 'Plus', icon: 'menu' },
] as const

const parents: Record<string, string> = {
  notifications: 'accueil', 'tous-clients': 'clients', 'nouveaux-clients': 'clients',
  'clients-a-relancer': 'clients', 'clients-contactes': 'clients', 'clients-archives': 'clients',
  corbeille: 'clients', 'nouveau-client': 'clients',
  'tous-abonnements': 'abonnements', 'abonnements-actifs': 'abonnements',
  'echeances-proches': 'abonnements', 'abonnements-expires': 'abonnements', 'abonnements-archives': 'abonnements',
  'nouvel-abonnement': 'abonnements', renouvellements: 'abonnements', 'historique-renouvellements': 'abonnements',
  'nouveau-paiement': 'paiements',
  catalogue: 'plus', promotions: 'plus', depenses: 'plus', 'nouvelle-depense': 'depenses', calendrier: 'plus', statistiques: 'plus',
  journal: 'plus', sauvegardes: 'plus', administrateurs: 'plus', reglages: 'plus', configuration: 'plus', whatsapp: 'plus',
  autorisations: 'reglages', 'appareils-push': 'reglages', 'regles-rappels': 'reglages', 'modeles-whatsapp': 'reglages',
}

const aliases: Record<string, string> = {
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
