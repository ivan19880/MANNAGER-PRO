import type { SupabaseClient } from '@supabase/supabase-js'
import type { DurationUnit } from '../domain/subscription-dates'

export type Client = { id: string; created_at: string; reference: string; full_name: string; first_name?: string | null; phone: string | null; whatsapp: string | null; whatsapp_normalized: string | null; phone_normalized: string | null; country: string; email: string | null; notes: string | null; archived_at: string | null; deleted_at: string | null; erased_at: string | null; updated_at: string }
export type Service = { id: string; slug: string; name: string; description: string | null; category: string | null; logo_path: string | null; available: boolean; updated_at: string }
export type Group = { id: string; service_id: string; slug: string; name: string; license_type: string; distribution_authorized: boolean; available: boolean; updated_at: string }
export type Plan = { id: string; group_id: string; name: string; duration_quantity: number; duration_unit: DurationUnit; price_xaf: number; available: boolean; updated_at: string }
export type Promotion = { id: string; group_id: string; plan_id: string; price_xaf: number; starts_at: string; ends_at: string; enabled: boolean; updated_at: string }
export type Subscription = { id: string; client_id: string; group_id: string; reference: string; archived_at: string | null; administrative_status: 'open' | 'suspended' | 'cancelled'; notes: string | null; updated_at: string }
export type Period = { id: string; updated_at: string; subscription_id: string; plan_id: string | null; duration_quantity: number; duration_unit: DurationUnit; activation_date: string; expiration_date: string; activation_at: string; expires_at: string; normal_price_xaf: number; discount_xaf: number; final_price_xaf: number }
export type ReferencePrice = { service_id: string; duration_quantity: number; duration_unit: DurationUnit; price_xaf: number }

export async function rows<T>(db: SupabaseClient, table: string, org: string, order = 'id'): Promise<T[]> {
  const result: T[] = []
  const size = 500
  for (let offset = 0; ; offset += size) {
    let query = db.from(table).select('*').eq('organization_id', org).order(order)
    if (table === 'reminder_overrides') query = query.order('rule_id')
    if (table === 'service_reference_prices') query = query.order('duration_quantity').order('duration_unit')
    const { data, error } = await query.range(offset, offset + size - 1)
    if (error) throw error
    result.push(...data as T[])
    if (data.length < size) return result
  }
}

export async function saveRow(
  db: SupabaseClient, org: string, table: string, values: Record<string, unknown>,
  existing?: { id: string; updated_at: string },
) {
  if (existing) {
    const { data, error } = await db.from(table).update(values).eq('organization_id', org)
      .eq('id', existing.id).eq('updated_at', existing.updated_at).select('id').maybeSingle()
    if (error) throw error
    if (!data) throw new Error('La fiche a été modifiée entre-temps. Actualisez la liste.')
  } else {
    const { error } = await db.from(table).insert({ ...values, organization_id: org })
    if (error) throw error
  }
}

export const money = (value: number | bigint) => new Intl.NumberFormat('fr-CM').format(value) + ' FCFA'
export const unitLabels: Record<DurationUnit, string> = { day: 'jour(s)', week: 'semaine(s)', month: 'mois', year: 'année(s)' }

export function businessDate(timeZone: string, instant = Date.now()) {
  const parts = new Intl.DateTimeFormat('fr', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant)
  const part = (name: string) => parts.find(entry => entry.type === name)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function message(error: unknown) {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null
  if (code === '23505') return 'Une fiche ou un numéro normalisé identique existe déjà.'
  if (code === '42501') return 'Vos droits ne permettent pas cette opération.'
  if (code === '40001') return 'La fiche a été modifiée entre-temps. Actualisez la liste.'
  if (code === '23514') return 'Vérifiez les valeurs saisies et le statut de distribution.'
  if ((code === '22023' || error instanceof Error) && typeof error === 'object' && error !== null && 'message' in error) return String(error.message)
  return 'L’opération a échoué. Vérifiez la connexion puis réessayez.'
}
