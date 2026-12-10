import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { LockKeyhole, ScanFace } from 'lucide-react'
import { AppHeader } from '../App'
import { UpdatePrompt } from '../push/UpdatePrompt'
import { appLockVerificationClient } from './supabase'
import { supportsPasskeys } from './PasskeySettings'
import { passkeyErrorMessage } from './passkeys'
import { APP_LOCK_IDLE_MS, appLockEnabled, appLockKey, sameVerifiedAccount, shouldLockOnResume } from './app-lock'

type LockControls = {
  enabled: boolean
  busy: boolean
  message: string
  toggle: () => void
  lockNow: () => void
}

const LockContext = createContext<LockControls | null>(null)

async function verifyPasskey(userId: string) {
  const verification = appLockVerificationClient()
  let signedIn = false
  let failure: unknown
  let failed = false
  try {
    const { data, error } = await verification.auth.signInWithPasskey()
    if (error) throw error
    signedIn = !!data.session
    if (!data.session || !data.user) throw new Error('Session de vérification absente.')
    const result = await verification.auth.getUser()
    if (result.error) throw result.error
    if (!sameVerifiedAccount(userId, result.data.user?.id, data.session.user.id)) {
      throw Object.assign(new Error('Compte différent.'), { code: 'app_lock_wrong_account' })
    }
  } catch (error) {
    failed = true
    failure = error
  }
  // Only revoke the temporary session, never the persistent app session.
  if (signedIn) {
    const { error } = await verification.auth.signOut({ scope: 'local' })
    if (error) throw error
  }
  if (failed) throw failure
}

export function AppLockBoundary({ userId, organization, onSignOut, signingOut, signOutMessage, children }: {
  userId: string
  organization: string
  onSignOut: () => Promise<void>
  signingOut: boolean
  signOutMessage: string
  children: ReactNode
}) {
  const storageKey = appLockKey(userId, organization)
  const [enabled, setEnabled] = useState(() => {
    try { return appLockEnabled(localStorage, storageKey) }
    catch { return false }
  })
  // A new document or a remounted authorized account is always locked
  // when the local preference is enabled.
  const [locked, setLocked] = useState(enabled)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const operation = useRef(false)
  const lastActivity = useRef(0)

  useEffect(() => {
    if (!enabled || locked) return
    let timer: number | undefined
    const stop = () => { if (timer !== undefined) window.clearTimeout(timer) }
    const lock = () => { stop(); setLocked(true) }
    const arm = () => {
      stop()
      timer = window.setTimeout(lock, Math.max(0, APP_LOCK_IDLE_MS - (Date.now() - lastActivity.current)))
    }
    const activity = () => {
      if (shouldLockOnResume(lastActivity.current, Date.now(), document.hidden)) { lock(); return }
      lastActivity.current = Date.now()
      arm()
    }
    const visibility = () => {
      if (shouldLockOnResume(lastActivity.current, Date.now(), document.hidden)) lock()
      else arm()
    }
    const pageShow = (event: PageTransitionEvent) => { if (event.persisted) lock(); else visibility() }
    const events = ['pointerdown', 'touchstart', 'keydown', 'scroll', 'wheel'] as const
    for (const event of events) window.addEventListener(event, activity, { passive: true, capture: true })
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', lock)
    window.addEventListener('pageshow', pageShow)
    window.addEventListener('focus', visibility)
    arm()
    return () => {
      stop()
      for (const event of events) window.removeEventListener(event, activity, true)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', lock)
      window.removeEventListener('pageshow', pageShow)
      window.removeEventListener('focus', visibility)
    }
  }, [enabled, locked])

  async function authenticate(purpose: 'enable' | 'disable' | 'unlock') {
    if (operation.current || signingOut) return
    if (!supportsPasskeys()) { setMessage('Ce navigateur ne prend pas en charge les clés d’accès.'); return }
    operation.current = true
    setBusy(true)
    setMessage('')
    try {
      await verifyPasskey(userId)
      if (purpose === 'enable') {
        localStorage.setItem(storageKey, '1')
        lastActivity.current = Date.now()
        setEnabled(true)
        setLocked(document.hidden)
        setMessage('Verrouillage activé sur cet appareil.')
      } else if (purpose === 'disable') {
        localStorage.removeItem(storageKey)
        setEnabled(false)
        setLocked(false)
        setMessage('Verrouillage désactivé sur cet appareil.')
      } else {
        lastActivity.current = Date.now()
        setLocked(document.hidden)
      }
    } catch (error) { setMessage(passkeyErrorMessage(error)) }
    finally { operation.current = false; setBusy(false) }
  }

  const controls: LockControls = {
    enabled, busy, message,
    toggle: () => void authenticate(enabled ? 'disable' : 'enable'),
    lockNow: () => { if (enabled && !operation.current) { setMessage(''); setLocked(true) } },
  }

  if (!locked) return <LockContext.Provider value={controls}>{children}</LockContext.Provider>
  // Unmount the business workspace while locked; no client data are rendered.
  return <div className="workspace auth-workspace">
    <AppHeader online={navigator.onLine} session="active" />
    <main className="content-scroll auth-page app-lock-page">
      <UpdatePrompt />
      <section className="panel auth-panel app-lock-panel">
        <div className="app-lock-symbol"><ScanFace size={60} aria-hidden="true" /></div>
        <h1>Application verrouillée</h1>
        <p>Identifiez-vous pour retrouver votre espace.</p>
        <button type="button" className="passkey-button" disabled={busy || signingOut} onClick={() => void authenticate('unlock')}>
          <ScanFace size={22} aria-hidden="true" /> {busy ? 'Vérification…' : 'Déverrouiller avec Face ID'}
        </button>
        <button type="button" className="text-button" disabled={busy || signingOut} onClick={() => void onSignOut()}>{signingOut ? 'Déconnexion…' : 'Se reconnecter avec mon mot de passe'}</button>
        <p role="status">{message || signOutMessage}</p>
        <small>Face ID ou le code de l’appareil est choisi par iOS. Votre session reste ouverte pendant le verrouillage.</small>
      </section>
    </main>
  </div>
}

export function AppLockAction() {
  const controls = useContext(LockContext)
  if (!controls?.enabled) return null
  return <button type="button" className="menu-row account-lock-action" disabled={controls.busy} onClick={controls.lockNow}><LockKeyhole size={20} aria-hidden="true"/><span className="grow">Verrouiller l’application</span></button>
}

export function AppLockSettings() {
  const controls = useContext(LockContext)
  if (!controls) return null
  return <details>
    <summary><LockKeyhole size={20} aria-hidden="true" /> Verrouillage Face ID</summary>
    <div className="passkey-settings">
      <p>Protection de cet appareil. Verrouille l’écran à la réouverture et après une minute sans activité, sans déconnecter la session.</p>
      <div className="app-lock-status"><span>Verrouillage automatique</span><strong className={controls.enabled ? 'green' : 'muted'}>{controls.enabled ? 'Activé' : 'Désactivé'}</strong></div>
      <small>À la réouverture : immédiatement · Inactivité : 1 minute.</small>
      {!controls.enabled && <small>Une clé d’accès fonctionnelle est nécessaire. Enregistrez-la dans Face ID et clés d’accès, puis confirmez l’activation.</small>}
      <button type="button" className="passkey-button" disabled={controls.busy || !supportsPasskeys()} onClick={controls.toggle}>
        <ScanFace size={20} aria-hidden="true" />{controls.busy ? 'Vérification…' : controls.enabled ? 'Désactiver le verrouillage' : 'Activer le verrouillage Face ID'}
      </button>
      {controls.enabled && <button type="button" className="outline" disabled={controls.busy} onClick={controls.lockNow}>Verrouiller maintenant</button>}
      <p role="status">{controls.message}</p>
    </div>
  </details>
}
