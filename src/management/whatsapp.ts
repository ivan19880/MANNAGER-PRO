import { fillTemplate } from './planning.ts'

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

export function whatsappDraft(kind: MessageKind, template: string | undefined, values: {
  customer: string; service: string; expiration: string; duration: string
}) {
  if (!values.customer) return ''
  if (kind === 'custom') return `Bonjour ${values.customer},\n\n`
  if (!template || !values.expiration || !values.service) return ''
  return fillTemplate(template, values)
}
