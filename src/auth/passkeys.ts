export type AccessKey = { id: string; friendly_name?: string; created_at?: string; last_used_at?: string }

export function accessKeys(value: unknown): AccessKey[] {
  const rows = Array.isArray(value) ? value : value && typeof value === 'object' && 'passkeys' in value && Array.isArray(value.passkeys) ? value.passkeys : []
  return rows.flatMap((row: unknown) => {
    if (!row || typeof row !== 'object' || !('id' in row) || typeof row.id !== 'string' || !row.id) return []
    const stringField = (name: string) => {
      const field = (row as Record<string, unknown>)[name]
      return typeof field === 'string' ? field : undefined
    }
    return [{ id: row.id, friendly_name: stringField('friendly_name'), created_at: stringField('created_at'), last_used_at: stringField('last_used_at') }]
  })
}

export function passkeyErrorMessage(error: unknown): string {
  const details = error && typeof error === 'object' ? error as { code?: string; name?: string; status?: number } : {}
  if (details.code === 'app_lock_wrong_account') return 'Cette clé appartient à un autre compte. Sélectionnez la clé de votre compte actuel.'
  if (details.name === 'SecurityError' || details.code === 'ERROR_INVALID_DOMAIN' || details.code === 'ERROR_INVALID_RP_ID') return 'Le domaine de la clé d’accès ne correspond pas à celui de l’application. Vérifiez la configuration Passkeys.'
  if (details.code === 'passkey_disabled') return 'Les clés d’accès ne sont pas encore activées dans Supabase. Utilisez votre mot de passe.'
  if (details.status === 429) return 'Trop de tentatives. Réessayez plus tard.'
  if (details.code === 'webauthn_credential_exists') return 'Cette clé d’accès est déjà enregistrée.'
  if (details.code === 'webauthn_credential_not_found') return 'Clé d’accès non reconnue. Utilisez votre mot de passe.'
  if (details.code === 'webauthn_challenge_expired') return 'La vérification a expiré. Réessayez.'
  if (details.name === 'NotAllowedError' || details.name === 'AbortError' || details.code === 'ERROR_CEREMONY_ABORTED') return 'Vérification annulée ou indisponible. Vous pouvez réessayer.'
  return 'Clé d’accès indisponible. Vérifiez la connexion ou utilisez votre mot de passe.'
}
