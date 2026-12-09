import type { Client, Group, Period, Service, Subscription } from './data.ts'

export type MessageKind = 'reminder' | 'expired' | 'activation' | 'renewal' | 'custom'
export type WhatsAppScope = { clientReference?: string; subscriptionReference?: string; kind?: MessageKind }

export const messageKinds: Record<MessageKind, string> = {
  reminder: 'Rappel avant expiration',
  expired: 'Abonnement expiré',
  activation: 'Confirmation d’activation',
  renewal: 'Confirmation de renouvellement',
  custom: 'Message personnalisé',
}

export function whatsappScope(route: string): WhatsAppScope | undefined {
  const client = /^whatsapp-client-(IVN-\d{6,})$/.exec(route)
  if (client) return { clientReference: client[1] }
  const subscription = /^whatsapp-abonnement-(SUB-\d{6,})(?:-(reminder|expired|activation|renewal|custom))?$/.exec(route)
  if (subscription) return { subscriptionReference: subscription[1], kind: subscription[2] as MessageKind | undefined }
}

export function defaultMessageKind(expiration: string | undefined, now: number): MessageKind {
  return expiration && Date.parse(expiration) <= now ? 'expired' : 'reminder'
}

export const defaultTemplates: Record<MessageKind,string> = {
  "reminder": "Bonjour [Nom du client],\n\nVotre abonnement [Service] expire le [Date d’expiration]. Pensez à le renouveler pour éviter toute interruption.\n\n[Signature]",
  "expired": "Bonjour [Nom du client],\n\nVotre abonnement [Service] a expiré le [Date d’expiration]. Nous restons disponibles pour son renouvellement.\n\n[Signature]",
  "activation": "Bonjour [Nom du client],\n\nVotre abonnement [Service] est désormais actif jusqu’au [Date d’expiration].\n\nMerci pour votre confiance.\n\n[Signature]",
  "renewal": "Bonjour [Nom du client],\n\nVotre abonnement [Service] a bien été renouvelé jusqu’au [Date d’expiration].\n\nMerci pour votre fidélité.\n\n[Signature]",
  "custom": "Bonjour [Nom du client],\n\n[Signature]"
}

export const variableNames = ['Nom du client','Prénom du client','Service','Type d’abonnement','Date d’activation','Date d’expiration','Heure d’expiration','Durée du forfait','Nombre de jours restants','Montant du forfait','Référence du client','Référence de l’abonnement','Nom de l’entreprise','Signature'] as const
type VariableName = typeof variableNames[number]
export type TemplateValues = Partial<Record<VariableName,string>>
const aliases: Record<string,string> = { 'Durée': 'Durée du forfait' }
const canonical = (key: string) => key.replaceAll("'", "’").trim()
export function unknownVariables(body: string) {
  return [...new Set([...body.matchAll(/\[([^\[\]\n]+)\]/g)].map(m => canonical(m[1] ?? '')).filter(key => !variableNames.includes((aliases[key] ?? key) as VariableName)))]
}
export function renderMessage(body: string, values: TemplateValues) {
  const missing = new Set<string>()
  const text = body.replace(/\[([^\[\]\n]+)\]/g, (_, raw: string) => {
    const key = canonical(raw)
    const name = (aliases[key] ?? key) as VariableName
    if (!variableNames.includes(name) || values[name] === undefined || (name !== 'Signature' && !values[name]?.trim())) {
      missing.add(key); return ''
    }
    return values[name] ?? ''
  }).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return { text, missing: [...missing] }
}
export function templateValues({ customer, subscription, period, group, service, company, signature, timeZone, now }: {
  customer?: Client; subscription?: Subscription; period?: Period; group?: Group; service?: Service;
  company: string; signature: string; timeZone: string; now: number
}): TemplateValues {
  const date = (value?: string) => value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(new Date(value)) : undefined
  const time = (value?: string) => value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(value)) : undefined
  const units = { day: ['jour','jours'], week: ['semaine','semaines'], month: ['mois','mois'], year: ['an','ans'] } as const
  const duration = period ? `${period.duration_quantity} ${units[period.duration_unit][period.duration_quantity === 1 ? 0 : 1]}` : undefined
  return {
    'Nom du client': customer?.full_name, 'Prénom du client': customer?.first_name ?? undefined,
    'Service': service?.name ?? group?.name, 'Type d’abonnement': group?.name,
    'Date d’activation': date(period?.activation_at), 'Date d’expiration': date(period?.expires_at),
    'Heure d’expiration': time(period?.expires_at), 'Durée du forfait': duration,
    'Nombre de jours restants': period && Number.isFinite(Date.parse(period.expires_at)) ? String(Math.max(0,Math.ceil((Date.parse(period.expires_at)-now)/86400000))) : undefined,
    'Montant du forfait': period && Number.isFinite(period.final_price_xaf) ? new Intl.NumberFormat('fr-CM').format(period.final_price_xaf)+' FCFA' : undefined,
    'Référence du client': customer?.reference, 'Référence de l’abonnement': subscription?.reference,
    'Nom de l’entreprise': company, 'Signature': signature,
  }
}
