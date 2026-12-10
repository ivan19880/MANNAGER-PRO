import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { LockKeyhole, ScanFace } from 'lucide-react'
import { AppHeader } from '../App'
import { UpdatePrompt } from '../push/UpdatePrompt'
import { appLockVerificationClient } from './supabase'
import { supportsPasskeys } from './PasskeySettings'
import { passkeyErrorMessage } from './passkeys'
import { appLockKey, automaticLockDue, defaultLockPreferences, readLockPreferences, sameVerifiedAccount, lockDelays } from './app-lock'
import type { LockDelay, LockPreferences } from './app-lock'

type LockControls = {
  enabled: boolean
  onReopen: boolean
  idleMs: LockDelay
  setOnReopen: (value: boolean) => void
  setIdleMs: (value: LockDelay) => void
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
  onSignOut: () => Promise<boolean>
  signingOut: boolean
  signOutMessage: string
  children: ReactNode
}) {
  const storageKey = appLockKey(userId, organization)
  const [preferences, setPreferences] = useState(() => {
    try { return readLockPreferences(localStorage, storageKey) }
    catch { return { ...defaultLockPreferences } }
  })
  const { enabled, onReopen, idleMs } = preferences
  const marker = storageKey + ':locked'
  const activityKey = storageKey + ':activity'
  const [locked, setLocked] = useState(() => {
    if (!enabled) return false
    try {
      const previous = sessionStorage.getItem(activityKey)
      return onReopen || sessionStorage.getItem(marker) === '1' ||
        (previous !== null && automaticLockDue(preferences, Number(previous), Date.now(), false))
    } catch { return onReopen }
  })
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const operation = useRef(false)
  const lastActivity = useRef(0)

  function savePreferences(next: LockPreferences) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setPreferences(next)
      setMessage('Préférences enregistrées sur cet appareil.')
      return true
    } catch {
      setMessage('Impossible d’enregistrer les préférences sur cet appareil.')
      return false
    }
  }

  useEffect(() => {
    if (!enabled || locked) return
    let timer: number | undefined
    const stop = () => { if (timer !== undefined) window.clearTimeout(timer) }
    const lock = () => {
      stop()
      try { sessionStorage.setItem(marker, '1') } catch { /* UI lock remains active. */ }
      setLocked(true)
    }
    const recordActivity = () => {
      lastActivity.current = Date.now()
      try { sessionStorage.setItem(activityKey, String(lastActivity.current)) } catch { /* In-memory timer still works. */ }
    }
    if (!lastActivity.current) recordActivity()
    const arm = () => {
      stop()
      if (idleMs !== null) timer = window.setTimeout(lock, Math.max(0, idleMs - (Date.now() - lastActivity.current)))
    }
    const activity = () => {
      if (automaticLockDue(preferences, lastActivity.current, Date.now(), document.hidden)) { lock(); return }
      recordActivity()
      arm()
    }
    const visibility = () => {
      if (automaticLockDue(preferences, lastActivity.current, Date.now(), document.hidden)) lock()
      else arm()
    }
    const pageHide = () => { if (onReopen) lock(); else stop() }
    const pageShow = (event: PageTransitionEvent) => { if (event.persisted && onReopen) lock(); else visibility() }
    const events = ['pointerdown', 'touchstart', 'keydown', 'scroll', 'wheel'] as const
    for (const event of events) window.addEventListener(event, activity, { passive: true, capture: true })
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', pageHide)
    window.addEventListener('pageshow', pageShow)
    window.addEventListener('focus', visibility)
    arm()
    return () => {
      stop()
      for (const event of events) window.removeEventListener(event, activity, true)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', pageHide)
      window.removeEventListener('pageshow', pageShow)
      window.removeEventListener('focus', visibility)
    }
  }, [enabled, locked, onReopen, idleMs, preferences, marker, activityKey])

  function clearMarker() {
    try { sessionStorage.removeItem(marker); sessionStorage.removeItem(activityKey) } catch { /* No persistent marker available. */ }
  }

  function changePreferences(next: LockPreferences) {
    if (operation.current || locked || signingOut) return
    if (!savePreferences(next)) return
    lastActivity.current = Date.now()
    if (!next.enabled) {
      clearMarker()
      setLocked(false)
      setMessage('Verrouillage désactivé. Votre session reste ouverte.')
    }
  }

  async function passwordFallback() {
    if (operation.current || signingOut) return
    operation.current = true
    setBusy(true)
    try {
      // Only turn off this local protection after the real app session has ended.
      if (await onSignOut()) {
        localStorage.removeItem(storageKey)
        clearMarker()
      }
    } catch { setMessage('Impossible de réinitialiser la protection locale. Réessayez.') }
    finally { operation.current = false; setBusy(false) }
  }

  async function authenticate(purpose: 'enable' | 'unlock') {
    if (operation.current || signingOut) return
    if (!supportsPasskeys()) { setMessage('Ce navigateur ne prend pas en charge les clés d’accès.'); return }
    operation.current = true
    setBusy(true)
    setMessage('')
    try {
      await verifyPasskey(userId)
      if (purpose === 'enable') {
        if (!savePreferences({ ...preferences, enabled: true })) return
        clearMarker()
        lastActivity.current = Date.now()
        setLocked(document.hidden)
        setMessage('Verrouillage activé sur cet appareil.')
      } else {
        clearMarker()
        lastActivity.current = Date.now()
        setLocked(document.hidden)
      }
    } catch (error) { setMessage(passkeyErrorMessage(error)) }
    finally { operation.current = false; setBusy(false) }
  }

  const controls: LockControls = {
    enabled, onReopen, idleMs, busy, message,
    toggle: () => { if (enabled) changePreferences({ ...preferences, enabled: false }); else void authenticate('enable') },
    setOnReopen: value => changePreferences({ ...preferences, onReopen: value }),
    setIdleMs: value => changePreferences({ ...preferences, idleMs: value }),
    lockNow: () => {
      if (enabled && !operation.current) {
        try { sessionStorage.setItem(marker, '1') } catch { /* UI lock remains active. */ }
        setMessage(''); setLocked(true)
      }
    },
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
        <button type="button" className="text-button" disabled={busy || signingOut} onClick={() => void passwordFallback()}>{signingOut ? 'Déconnexion…' : 'Se reconnecter avec mon mot de passe'}</button>
        <p role="status">{message || signOutMessage}</p>
        <small>Face ID ou le code de l’appareil est choisi par iOS. Votre session reste ouverte pendant le verrouillage. La reconnexion par mot de passe désactive le verrouillage local après déconnexion réussie.</small>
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
      <p>Protection facultative de cet appareil, distincte de la connexion par clé d’accès.</p>
      <button type="button" role="switch" aria-checked={controls.enabled} className="app-lock-toggle" disabled={controls.busy || (!controls.enabled && !supportsPasskeys())} onClick={controls.toggle}>
        <span>Verrouillage Face ID</span><span className="app-lock-toggle-track" aria-hidden="true"><span /></span>
      </button>
      {!controls.enabled && <><small>Désactivé : aucun Face ID n’est demandé pour rouvrir une session valide. Les clés d’accès et la double authentification restent inchangées.</small><small>Pour activer la protection, une clé d’accès fonctionnelle est nécessaire.</small></>}
      {controls.enabled && <>
        <button type="button" role="switch" aria-checked={controls.onReopen} className="app-lock-toggle" disabled={controls.busy} onClick={() => controls.setOnReopen(!controls.onReopen)}>
          <span>Verrouiller à la réouverture</span><span className="app-lock-toggle-track" aria-hidden="true"><span /></span>
        </button>
        <label className="app-lock-delay">Verrouiller après inactivité
          <select disabled={controls.busy} value={controls.idleMs ?? 'never'} onChange={event => {
            const value = event.target.value === 'never' ? null : Number(event.target.value)
            const delay = lockDelays.find(option => option === value)
            if (delay !== undefined) controls.setIdleMs(delay)
          }}>
            <option value="never">Jamais</option>
            <option value="60000">1 minute</option>
            <option value="300000">5 minutes</option>
            <option value="900000">15 minutes</option>
            <option value="1800000">30 minutes</option>
          </select>
        </label>
        {!controls.onReopen && controls.idleMs === null && <small>Aucun verrouillage automatique. Le bouton de verrouillage manuel reste disponible.</small>}
        <button type="button" className="outline" disabled={controls.busy} onClick={controls.lockNow}>Verrouiller maintenant</button>
      </>}
      <p role="status">{controls.message}</p>
    </div>
  </details>
}
