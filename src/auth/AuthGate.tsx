import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { ShieldCheck, ScanFace } from 'lucide-react'
import { PasskeySettings, supportsPasskeys } from './PasskeySettings'
import { AppLockBoundary, AppLockSettings } from './AppLock'
import { LockKeyhole } from 'lucide-react'
import { passkeyErrorMessage } from './passkeys'
import { App, AppHeader } from '../App'
import { ReferenceIcon } from '../ReferenceIcon'
import { UpdatePrompt } from '../push/UpdatePrompt'
import { browserSubscription } from '../push/PushSettings'
import { unsubscribeCurrentBrowser } from '../push/pwa'
const Management = lazy(() => import('../management/Management').then(module => ({ default: module.Management })))
import { supabase } from './supabase'

type Access = 'checking' | 'allowed' | 'denied' | 'mfa' | 'enroll' | 'invited' | 'error'
type Role = 'super_admin' | 'manager'

function AuthPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="workspace auth-workspace">
      <AppHeader online={navigator.onLine} session="login" />
      <div className="content-scroll">
        <UpdatePrompt />
        <main className="auth-page">
          <section className="panel auth-panel">
            <div className="metric-icon blue"><ShieldCheck size={20} aria-hidden="true" /></div>
            <h1>{title}</h1>
            {children}
          </section>
        </main>
      </div>
    </div>
  )
}

function Credentials({ client, initialMessage }: { client: SupabaseClient; initialMessage: string }) {
  const [reset, setReset] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(initialMessage)
  const operation = useRef(false)
  const [passkeyBusy, setPasskeyBusy] = useState(false)

  async function signInWithPasskey() {
    if (operation.current || !supportsPasskeys()) return
    operation.current = true
    setPasskeyBusy(true)
    setMessage('')
    try {
      const { error } = await client.auth.signInWithPasskey()
      if (error) setMessage(passkeyErrorMessage(error))
      // All sessions still pass through the existing MFA and membership gate.
    } catch (error) { setMessage(passkeyErrorMessage(error)) }
    finally { operation.current = false; setPasskeyBusy(false) }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (operation.current) return
    operation.current = true
    setBusy(true)
    setMessage('')
    const fields = new FormData(event.currentTarget)
    const email = String(fields.get('email')).trim()
    try {
      if (reset) {
        const redirectTo = new URL('/', window.location.origin)
        redirectTo.searchParams.set('recovery', '1')
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: redirectTo.href })
        setMessage(error?.status === 429
          ? 'Trop de demandes. Réessayez plus tard.'
          : 'Si ce compte existe, un lien de récupération lui sera envoyé.')
      } else {
        const { error } = await client.auth.signInWithPassword({ email, password: String(fields.get('password')) })
        if (error) setMessage(error.status === 429 ? 'Trop de tentatives. Réessayez plus tard.' : 'Connexion impossible. Vérifiez vos identifiants et votre connexion.')
      }
    } catch {
      setMessage('Le service de connexion est indisponible. Réessayez.')
    } finally {
      operation.current = false
      setBusy(false)
    }
  }

  return (
    <AuthPanel title={reset ? 'Réinitialiser le mot de passe' : 'Connexion administrateur'}>
      <form className="auth-form" onSubmit={submit}>
        <label>Adresse e-mail<input name="email" type="email" autoComplete="username" required /></label>
        {!reset && <label>Mot de passe<input name="password" type="password" autoComplete="current-password" required /></label>}
        <button disabled={busy || passkeyBusy}>{busy ? 'Veuillez patienter…' : reset ? 'Envoyer le lien' : 'Se connecter'}</button>
      </form>
      {!reset && supportsPasskeys() && <div className="passkey-login">
        <div className="passkey-separator"><span>ou</span></div>
        <button type="button" className="passkey-button" disabled={busy || passkeyBusy} onClick={() => void signInWithPasskey()}>
          <ScanFace size={21} aria-hidden="true" />{passkeyBusy ? 'Vérification en cours…' : 'Se connecter avec Face ID / clé d’accès'}
        </button>
        <small>Face ID, Touch ID, le code de l’appareil ou une clé d’accès compatible. La double authentification reste requise selon les règles du compte.</small>
      </div>}
      <p role="status">{message}</p>
      <button className="text-button" disabled={busy || passkeyBusy} onClick={() => { setReset(!reset); setMessage('') }}>
        {reset ? 'Retour à la connexion' : 'Mot de passe oublié'}
      </button>
    </AuthPanel>
  )
}

function FactorForm({ client, onVerified, enroll }: {
  client: SupabaseClient
  onVerified: () => void
  enroll?: boolean
}) {
  const [factor, setFactor] = useState<{ id: string; secret: string }>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function startEnrollment() {
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', issuer: 'Ivanovich Subscription Manager' })
      if (error) throw error
      setFactor({ id: data.id, secret: data.totp.secret })
    } catch {
      setMessage('Impossible de démarrer la configuration du second facteur.')
    } finally {
      setBusy(false)
    }
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    const code = String(new FormData(event.currentTarget).get('code'))
    try {
      const factors = factor ? null : await client.auth.mfa.listFactors()
      const factorId = factor?.id ?? factors?.data?.totp[0]?.id
      if (!factorId) throw new Error('Facteur indisponible.')
      const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code })
      if (error) throw error
      setFactor(undefined)
      onVerified()
    } catch {
      setMessage('Vérification impossible. Contrôlez le code puis réessayez.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="account-section">
      {enroll && !factor
        ? <button type="button" disabled={busy} onClick={() => void startEnrollment()}>Configurer le second facteur</button>
        : <>
          {factor && <p>Ajoutez cette clé dans votre application d’authentification, puis saisissez le code généré. <code>{factor.secret}</code></p>}
          <form className="auth-form" onSubmit={verify}>
            <label>Code de vérification<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label>
            <button disabled={busy}>Vérifier le code</button>
          </form>
        </>}
      <p role="status">{message}</p>
    </div>
  )
}

function PasswordForm({ client, onSaved, recovery }: {
  client: SupabaseClient
  onSaved: () => void
  recovery: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [codeRequired, setCodeRequired] = useState(false)

  async function requestCode() {
    setBusy(true)
    try {
      const { error } = await client.auth.reauthenticate()
      setMessage(error ? 'Impossible d’envoyer le code.' : 'Un code de confirmation a été demandé par e-mail.')
    } catch {
      setMessage('Le service de connexion est indisponible.')
    } finally {
      setBusy(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const password = String(fields.get('new-password'))
    if (password !== fields.get('confirm-password')) {
      setMessage('Les mots de passe doivent correspondre.')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const { error } = await client.auth.updateUser({
        password,
        nonce: String(fields.get('code') ?? '') || undefined,
      })
      if (error?.code === 'reauthentication_needed' || error?.code === 'reauthentication_not_valid') {
        setCodeRequired(true)
        setMessage('Confirmez votre identité avec un code envoyé par e-mail.')
      } else if (error) {
        setMessage('Modification impossible. Vérifiez le mot de passe et le code éventuel.')
      } else {
        form.reset()
        setCodeRequired(false)
        setMessage('Mot de passe modifié.')
        onSaved()
      }
    } catch {
      setMessage('Le service de connexion est indisponible.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form className="auth-form" onSubmit={submit}>
        <label>Nouveau mot de passe<input type="password" name="new-password" autoComplete="new-password" minLength={12} required /></label>
        <label>Confirmer le mot de passe<input type="password" name="confirm-password" autoComplete="new-password" minLength={12} required /></label>
        {codeRequired && <label>Code reçu par e-mail<input name="code" inputMode="numeric" autoComplete="one-time-code" required /></label>}
        <button disabled={busy}>{recovery ? 'Enregistrer et revenir à la connexion' : 'Changer le mot de passe'}</button>
      </form>
      {codeRequired && <button type="button" className="text-button" disabled={busy} onClick={() => void requestCode()}>Demander un code</button>}
      <p role="status">{message}</p>
    </>
  )
}

function getRecoveryRequest(client: SupabaseClient) {
  const callback = new URL(window.location.href)
  if (callback.searchParams.get('recovery') !== '1') return null
  const code = callback.searchParams.get('code')
  for (const key of ['code', 'recovery', 'error', 'error_code', 'error_description']) {
    callback.searchParams.delete(key)
  }
  window.history.replaceState(null, '', callback)
  if (!code) return Promise.resolve(false)
  let recoveryEvent = false
  const { data } = client.auth.onAuthStateChange(event => {
    if (event === 'PASSWORD_RECOVERY') recoveryEvent = true
  })
  return client.auth.exchangeCodeForSession(code)
    .then(({ error }) => !error && recoveryEvent)
    .catch(() => false)
    .finally(() => data.subscription.unsubscribe())
}

const recoveryRequest = supabase ? getRecoveryRequest(supabase) : null
const invitationToken = (() => {
  const match = /^#invitation=([a-fA-F0-9]{32,256})(?:&type=(invite|magiclink))?$/.exec(window.location.hash)
  if (window.location.hash.startsWith('#invitation=')) window.history.replaceState(null, '', window.location.pathname + window.location.search)
  return match ? { hash: match[1]!, type: match[2] === 'magiclink' ? 'magiclink' as const : 'invite' as const } : undefined
})()

function AcceptInvitation({ client, onDone }: { client: SupabaseClient; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function accept() {
    setBusy(true); setError('')
    try {
      const result = await client.rpc('accept_admin_invitation')
      if (result.error) throw result.error
      onDone()
    } catch { setError('Activation impossible : vérifiez le mot de passe, le second facteur et la validité de votre invitation.') }
    finally { setBusy(false) }
  }
  return <div className="account-section">
    <p>Choisissez votre mot de passe personnel. Votre espace sera indépendant de celui des autres administrateurs.</p>
    <PasswordForm client={client} recovery={false} onSaved={() => { void accept() }} />
    {busy && <p role="status">Activation de votre espace…</p>}
    {error && <p role="alert">{error}</p>}
  </div>
}

function sessionIdentity(session: Session) {
  // Used only to retain the existing shell while the same session is rechecked.
  // Account membership and permissions still come from the database.
  try {
    const encoded = session.access_token.split('.')[1]
    if (!encoded) return undefined
    const claims: { sub?: string; session_id?: string; aal?: string } =
      JSON.parse(atob(encoded.replaceAll('-', '+').replaceAll('_', '/')))
    if (claims.sub === session.user.id && claims.session_id && (claims.aal === 'aal1' || claims.aal === 'aal2')) {
      return [claims.sub, claims.session_id, claims.aal].join(':')
    }
  } catch { /* A malformed token must never retain authorization. */ }
  return undefined
}

function ConnectedApp({ client }: { client: SupabaseClient }) {
  const [session, setSession] = useState<Session | null>()
  const [verified, setVerified] = useState<{ token: string; identity?: string; access: Access; role?: Role; organization?: string; mfaConfigured?: boolean; platformOwner?: boolean }>()
  const [recovery, setRecovery] = useState(Boolean(recoveryRequest))
  const [recoveryPending, setRecoveryPending] = useState(Boolean(recoveryRequest))
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(0)
  const [inviteToken, setInviteToken] = useState(invitationToken)
  const [redeeming, setRedeeming] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const logoutLock = useRef(false)

  useEffect(() => {
    let active = true
    const { data } = client.auth.onAuthStateChange((_event, current) => {
      if (active) setSession(current)
    })
    void recoveryRequest?.then(valid => {
      if (!active) return
      setRecovery(valid)
      setRecoveryPending(false)
      if (!valid) setMessage('Le lien de récupération est invalide, expiré ou a été ouvert dans un autre navigateur.')
    })
    return () => { active = false; data.subscription.unsubscribe() }
  }, [client])

  useEffect(() => {
    const refresh = () => setRetry(n => n + 1)
    const timer = window.setInterval(refresh, 30_000)
    window.addEventListener('focus', refresh)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [])

  useEffect(() => {
    if (!session || inviteToken) return
    let active = true
    const token = session.access_token
    const userId = session.user.id
    const identity = sessionIdentity(session)
    async function verifyAccess() {
      try {
        const { data: user, error: identityError } = await client.auth.getUser()
        if (identityError || user.user?.id !== userId) throw identityError ?? new Error('Session invalide.')
        const { data: assurance, error: mfaError } = await client.auth.mfa.getAuthenticatorAssuranceLevel()
        if (mfaError || !assurance) throw mfaError ?? new Error('Facteur indisponible.')
        if (!active) return
        if (assurance.nextLevel === 'aal2' && assurance.currentLevel !== 'aal2') {
          setVerified({ token, access: 'mfa' })
          return
        }
        const { data: invitationState, error: invitationError } = await client.rpc('my_independent_admin_state')
        if (invitationError) throw invitationError
        if (!active) return
        if (['pending','active'].includes(invitationState) && assurance.currentLevel !== 'aal2') {
          setVerified({ token, access: assurance.nextLevel === 'aal2' ? 'mfa' : 'enroll' })
          return
        }
        if (invitationState === 'pending') {
          setVerified({ token, access: 'invited' })
          return
        }
        const { data, error } = await client.from('memberships').select('role, organization_id').eq('active', true).maybeSingle()
        if (error) throw error
        const { data: owner, error: ownerError } = await client.rpc('is_platform_owner')
        if (ownerError) throw ownerError
        if (!active) return
        const resolvedRole = data?.role === 'super_admin' || data?.role === 'manager' ? data.role : undefined
        setVerified({ token, identity, access: resolvedRole ? 'allowed' : 'denied', role: resolvedRole,
          organization: data?.organization_id, mfaConfigured: assurance.nextLevel === 'aal2', platformOwner: owner === true })
      } catch {
        if (active) setVerified({ token, access: 'error' })
      }
    }
    void verifyAccess()
    return () => { active = false }
  }, [session, client, retry, inviteToken])

  async function signOut() {
    if (logoutLock.current) return
    logoutLock.current = true
    setSigningOut(true)
    setMessage('')
    try {
      if (verified?.organization) {
        const push = await browserSubscription()
        if (push) {
          try {
            await client.rpc('manage_push_device', { target_org: verified.organization, action: 'retire_current',
              details: { endpoint: push.endpoint } }).abortSignal(AbortSignal.timeout(3000))
          } catch { /* Local unsubscription still runs if the registry is unavailable. */ }
        }
      }
      void unsubscribeCurrentBrowser().catch(() => undefined)
      const { error } = await client.auth.signOut({ scope: 'local' })
      if (error) throw error
      setRecovery(false)
      setVerified(undefined)
      setSession(null)
      window.history.replaceState(null, '', window.location.pathname + window.location.search + '#accueil')
    } catch {
      setMessage('Déconnexion impossible. Vérifiez la connexion et réessayez.')
    } finally {
      logoutLock.current = false
      setSigningOut(false)
    }
  }

  async function redeemInvitation() {
    if (!inviteToken || session || redeeming) return
    setRedeeming(true); setMessage('')
    try {
      const { error } = await client.auth.verifyOtp({ token_hash: inviteToken.hash, type: inviteToken.type })
      if (error) throw error
      setInviteToken(undefined)
      setRetry(n => n + 1)
    } catch { setMessage('Lien invalide, utilisé ou expiré. Demandez une nouvelle invitation.') }
    finally { setRedeeming(false) }
  }

  const identity = session && sessionIdentity(session)
  const authorization = verified && session && (verified.token === session.access_token ||
    (verified.access === 'allowed' && Boolean(identity) && verified.identity === identity)) ? verified : undefined
  const { access = 'checking', role, organization, mfaConfigured, platformOwner } = authorization ?? {}
  const logout = <button type="button" className="text-button" disabled={signingOut} onClick={() => void signOut()}>{signingOut ? 'Déconnexion…' : 'Se déconnecter'}</button>
  if (session === undefined || recoveryPending) return <AuthPanel title="Vérification de la session"><p role="status">Chargement…</p></AuthPanel>
  if (inviteToken) return <AuthPanel title="Invitation administrateur">
    <p>{session ? 'Déconnectez le compte actuel avant d’accepter cette invitation.' : 'Acceptez uniquement une invitation reçue directement du propriétaire.'}</p>
    <div style={{ display: 'grid', gap: 12, marginTop: 20 }}>
      {session ? logout : <button type="button" style={{ background: '#2563eb', color: '#fff', border: '1px solid #2563eb', borderRadius: 12, padding: '14px 16px', minHeight: 48, fontWeight: 600 }} disabled={redeeming} onClick={() => void redeemInvitation()}>{redeeming ? 'Acceptation…' : 'Accepter l’invitation'}</button>}
      <button type="button" style={{ background: '#fff', color: '#172235', border: '1px solid #fff', borderRadius: 12, padding: '14px 16px', minHeight: 48, fontWeight: 600 }} disabled={redeeming} onClick={() => setInviteToken(undefined)}>Annuler</button>
    </div>
    <p role="status">{message}</p>
  </AuthPanel>
  if (!session) return <Credentials client={client} initialMessage={message} />
  if (access === 'enroll') return <AuthPanel title="Sécuriser votre compte"><p>La double authentification est obligatoire pour votre espace indépendant.</p><FactorForm client={client} enroll onVerified={() => setRetry(n => n + 1)} />{logout}</AuthPanel>
  if (access === 'invited') return <AuthPanel title="Créer votre espace"><AcceptInvitation client={client} onDone={() => setRetry(n => n + 1)} />{logout}</AuthPanel>
  if (access === 'mfa') {
    return <AuthPanel title="Double authentification"><FactorForm client={client} onVerified={() => setRetry(n => n + 1)} />{logout}<p role="status">{message}</p></AuthPanel>
  }
  if (access !== 'allowed' || !role || !organization) {
    const title = access === 'denied' ? 'Accès non autorisé' : access === 'error' ? 'Accès indisponible' : 'Vérification des droits'
    return (
      <AuthPanel title={title}>
        {access === 'denied' && <p>Ce compte ne dispose d’aucune autorisation active.</p>}
        {access === 'error' && <button className="text-button" onClick={() => setRetry(n => n + 1)}>Réessayer</button>}
        {logout}
        <p role="status">{message}</p>
      </AuthPanel>
    )
  }
  if (recovery) return <AuthPanel title="Choisir un nouveau mot de passe"><PasswordForm client={client} recovery onSaved={() => void signOut()} />{logout}<p role="status">{message}</p></AuthPanel>

  return (
    <AppLockBoundary key={organization + ':' + session.user.id} userId={session.user.id} organization={organization} onSignOut={signOut} signingOut={signingOut} signOutMessage={message}>
    {lock => <App key={organization + ':' + session.user.id} accountSummary={<div className="card account-overview"><span className="account-avatar"><ReferenceIcon name="user" /></span><div className="grow"><strong>{platformOwner ? 'Propriétaire de la plateforme' : role === 'super_admin' ? 'Administrateur indépendant' : 'Gestionnaire'}</strong><small>{session.user.email}</small></div></div>} accountActions={<div className="account-logout-section">{lock.enabled && <button type="button" className="menu-row account-lock-action" onClick={lock.lockNow}><LockKeyhole size={20} aria-hidden="true"/><span className="grow">Verrouiller l’application</span></button>}<button type="button" className="menu-row account-logout" disabled={signingOut} onClick={() => void signOut()}><ReferenceIcon name="logout" /><span className="grow">{signingOut ? 'Déconnexion…' : 'Se déconnecter'}</span></button>{message && <p role="status" className="red">{message}</p>}</div>} management={(online, report, route) => <Suspense fallback={<p role="status">Chargement des données métier…</p>}><Management key={organization} db={client} org={organization} administrator={role === 'super_admin'} platformOwner={platformOwner} online={online} report={report} route={route} /></Suspense>} account={
      <div className="account-section">
        <p>{platformOwner ? 'Propriétaire de la plateforme' : role === 'super_admin' ? 'Administrateur indépendant' : 'Gestionnaire'} · {session.user.email}</p>
        <details><summary>Mot de passe et sécurité</summary>
          <PasswordForm client={client} recovery={false} onSaved={() => {}} />
          {mfaConfigured
            ? <p>Double authentification activée.</p>
            : <FactorForm client={client} enroll onVerified={() => setRetry(n => n + 1)} />}
        </details>
        <PasskeySettings key={session.user.id} client={client} userId={session.user.id} />
        <AppLockSettings controls={lock} />
        {logout}
        <p role="status">{message}</p>
      </div>
    } />}
    </AppLockBoundary>
  )
}

export function AuthGate() {
  return supabase ? <ConnectedApp client={supabase} /> : <App />
}
