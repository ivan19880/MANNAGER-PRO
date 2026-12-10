import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, ReactNode, PointerEvent } from 'react'
import { dashboardTotals } from './management/overview'
import { doualaDateTime } from './domain/exact-times'
import type { Overview } from './management/overview'
import { money } from './management/data'
import { AlertCircle, CheckCircle2, MessageCircle, RefreshCw } from 'lucide-react'
import { createRefreshRegistry, PULL_REFRESH_THRESHOLD } from './pull-refresh'
import { PageRefreshContext } from './use-page-refresh'
import { usePullRefresh } from './use-pull-refresh'
import { UpdatePrompt } from './push/UpdatePrompt'
import { ReferenceIcon } from './ReferenceIcon'
import { RecordLink, Tile } from './Interface'
import { activeTab, activeTabIndex, currentRoute, parentRoute, tabs, tabWidths, liquidLensGeometry, dragTabPosition, releaseTab, swipeIntent } from './navigation'

function subscribeToNetwork(callback: () => void) {
  window.addEventListener('online', callback)
  window.addEventListener('offline', callback)
  return () => {
    window.removeEventListener('online', callback)
    window.removeEventListener('offline', callback)
  }
}

function subscribeToRoute(callback: () => void) {
  window.addEventListener('hashchange', callback)
  return () => window.removeEventListener('hashchange', callback)
}

export function AppHeader({ online, session, notifications }: { online: boolean; session: 'active' | 'setup' | 'login'; notifications?: number }) {
  const active = online && session === 'active'
  const logo = <img src="/streaming-by-ivanovich.png" width="660" height="220" alt="Streaming by Ivanovich" />
  return <header className="topbar">
    {session === 'login' ? <span className="header-brand">{logo}</span>
      : <a href="#accueil" className="header-brand" aria-label="Streaming by Ivanovich, accueil">{logo}</a>}
    {notifications !== undefined ? <a className="notification-link" href="#notifications" aria-label={`Notifications, ${notifications} non lues`}>
      <ReferenceIcon name="bell" />{notifications > 0 && <span aria-hidden="true">{notifications}</span>}
    </a> : <span className="notification-link notification-inactive" aria-hidden="true"><ReferenceIcon name="bell" /></span>}
    <span className={active ? 'connection connection-active' : 'connection'} role="status">
      <span className="status-dot" aria-hidden="true" />
      {online ? active ? 'Session active' : session === 'login' ? 'Connexion requise' : 'Configuration requise' : 'Hors ligne'}
    </span>
  </header>
}

function Dashboard({ summary }: { summary?: Overview }) {
  const [mode, setMode] = useState<'month' | 'year' | 'all'>('month')
  const [year, setYear] = useState('')
  const [month, setMonth] = useState('')
  const [initialMonth] = useState(() => doualaDateTime(Date.now()).slice(0,7))
  const current = summary?.currentMonth ?? initialMonth
  const selectedYear = year || current.slice(0,4)
  const selectedMonth = month || current.slice(5,7)
  const prefix = mode === 'all' ? '' : mode === 'year' ? selectedYear : selectedYear + '-' + selectedMonth
  const totals = summary && dashboardTotals(summary.months, prefix)
  const years = [...new Set([current.slice(0,4), ...Object.keys(summary?.months ?? {}).map(key => key.slice(0,4))])].sort().reverse()
  const monthNames = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2000, index, 1))))
  const periodLabel = mode === 'all' ? 'Depuis le début' : mode === 'year' ? selectedYear : `${monthNames[Number(selectedMonth) - 1]} ${selectedYear}`
  const showFinance = !summary || summary.financialAccess
  return <>
    <p className="eyebrow">Espace administrateur</p>
    <h1>Tableau de bord</h1>
    <div className="period-modes" role="group" aria-label="Période du tableau de bord">
      <button type="button" aria-pressed={mode === 'month'} onClick={() => setMode('month')}>Mensuel</button>
      <button type="button" aria-pressed={mode === 'year'} onClick={() => setMode('year')}>Annuel</button>
      <button type="button" aria-pressed={mode === 'all'} onClick={() => setMode('all')}>Global</button>
    </div>
    {mode !== 'all' && <div className="period-dates">
      <ReferenceIcon name="calendar" />
      {mode === 'month' && <select aria-label="Mois" value={selectedMonth} onChange={event => setMonth(event.target.value)}>
        {monthNames.map((label,index) => <option key={label} value={String(index + 1).padStart(2,'0')}>{label[0]?.toUpperCase()}{label.slice(1)}</option>)}
      </select>}
      <select aria-label="Année" value={selectedYear} onChange={event => setYear(event.target.value)}>
        {years.map(value => <option key={value}>{value}</option>)}
      </select>
    </div>}
    <p className="muted period-label">Bilan — {periodLabel}</p>
    <div className="tile-grid" aria-label="Bilan de la période">
      <Tile to="nouveaux-clients" icon="users" label="Nouveaux clients" value={totals?.clients} tone="blue" />
      <Tile to="tous-abonnements" icon="card" label="Abonnements vendus" value={totals?.sales} tone="blue" />
      {showFinance && <>
        <Tile to="paiements" icon="wallet" label="Encaissements" value={totals && money(totals.income)} tone="blue" />
        <Tile to="depenses" icon="receipt" label="Dépenses" value={totals && money(totals.expenses)} tone="red" />
        <Tile to="statistiques" icon="trend" label="Bénéfices nets" value={totals && money(totals.income - totals.expenses)} tone="green" />
      </>}
      <Tile to="historique-renouvellements" icon="history" label="Renouvellements" value={totals?.renewals} tone="orange" />
    </div>
    <section className="current-situation">
      <h2>Situation actuelle</h2>
      <p className="muted">Indépendante de la période sélectionnée</p>
      <div className="tile-grid" aria-label="Situation actuelle">
        <Tile to="abonnements-actifs" icon="card" label="Abonnements actifs" value={summary?.active} tone="green" />
        <Tile to="echeances-proches" icon="clock" label="Échéances proches" value={summary && summary.dueToday + summary.dueSeven} tone="orange" />
        <Tile to="abonnements-expires" icon="alert" label="Abonnements expirés" value={summary?.expired} tone="red" />
        <Tile to="notifications" icon="bell" label="Rappels programmés" value={summary?.reminders} />
      </div>
    </section>
    <h2>Échéances prochaines</h2>
    <div className="stack">
      {summary?.upcoming.map(item => <div className="entry-with-action" key={item.reference}><RecordLink to={`abonnement-${item.reference}`} name={`${item.client} — ${item.group}`}
        subtitle={item.days === 0 ? 'Expire aujourd’hui' : `Expiration dans ${item.days} jour${item.days === 1 ? '' : 's'}`}
        meta={item.date} value={`J-${item.days}`} tone="orange" />
        {item.phone && <a className="quick-contact" href={`#whatsapp-abonnement-${item.reference}-reminder`} aria-label={`WhatsApp · ${item.client}`}><MessageCircle size={20} aria-hidden="true" /></a>}
      </div>)}
      {!summary?.upcoming.length && <p className="card muted">{summary ? 'Aucune échéance dans les sept prochains jours.' : 'Échéances indisponibles.'}</p>}
    </div>
  </>
}

type NavGesture = { pointer: number; x: number; y: number; index: number; trackWidth: number; intent: 'pending' | 'horizontal' | 'vertical' }

function LiquidNavigation({ route }: { route: string }) {
  const index = activeTabIndex(route)
  const [position, setPosition] = useState<number | null>(null)
  const [pressed, setPressed] = useState(false)
  const nav = useRef<HTMLElement>(null)
  const gesture = useRef<NavGesture | null>(null)
  const suppressClickUntil = useRef(0)
  const selected = useRef(index)
  useEffect(() => { selected.current = index }, [index])

  // Safari/iOS: use native non-passive touch events. Pointer capture alone may
  // lose the gesture when WebKit takes over scrolling or synthesizes a click.
  useEffect(() => {
    const element = nav.current
    if (!element) return
    let touch: NavGesture | null = null
    function start(event: TouchEvent) {
      if (event.touches.length !== 1) { touch = null; setPosition(null); setPressed(false); return }
      const finger = event.touches[0]
      const width = element?.querySelector('.liquid-navigation-track')?.getBoundingClientRect().width ?? 0
      if (!finger || !width) return
      suppressClickUntil.current = 0
      setPressed(true)
      touch = { pointer: finger.identifier, x: finger.clientX, y: finger.clientY, index: selected.current, trackWidth: width, intent: 'pending' }
    }
    function move(event: TouchEvent) {
      if (!touch) return
      if (event.touches.length !== 1) { touch = null; setPosition(null); setPressed(false); return }
      const finger = Array.from(event.touches).find(item => item.identifier === touch?.pointer)
      if (!finger) return
      const dx = finger.clientX - touch.x, dy = finger.clientY - touch.y
      if (touch.intent === 'pending') touch.intent = swipeIntent(dx,dy)
      if (touch.intent === 'vertical') setPressed(false)
      if (touch.intent !== 'horizontal') return
      if (event.cancelable) event.preventDefault()
      suppressClickUntil.current = Date.now() + 700
      setPosition(dragTabPosition(touch.index,dx,touch.trackWidth))
    }
    function finish(event: TouchEvent) {
      if (!touch) return
      const finger = Array.from(event.changedTouches).find(item => item.identifier === touch?.pointer)
      if (!finger) return
      const g = touch
      touch = null
      const dx = finger.clientX - g.x, dy = finger.clientY - g.y
      if (g.intent === 'horizontal' || (g.intent === 'pending' && swipeIntent(dx,dy) === 'horizontal')) {
        if (event.cancelable) event.preventDefault()
        suppressClickUntil.current = Date.now() + 700
        const target = tabs[releaseTab(g.index,dx,g.trackWidth)]
        if (target && target.id !== tabs[g.index]?.id) {
          selected.current = releaseTab(g.index,dx,g.trackWidth)
          window.location.hash = target.id
        }
      }
      setPosition(null)
      setPressed(false)
    }
    function cancel() { touch = null; setPosition(null); setPressed(false) }
    element.addEventListener('touchstart',start,{ passive: true })
    element.addEventListener('touchmove',move,{ passive: false })
    element.addEventListener('touchend',finish,{ passive: false })
    element.addEventListener('touchcancel',cancel)
    return () => {
      element.removeEventListener('touchstart',start)
      element.removeEventListener('touchmove',move)
      element.removeEventListener('touchend',finish)
      element.removeEventListener('touchcancel',cancel)
    }
  }, [])

  function pointerDown(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'touch' || !event.isPrimary || event.button !== 0 || gesture.current) return
    suppressClickUntil.current = 0
    const width = event.currentTarget.querySelector('.liquid-navigation-track')?.getBoundingClientRect().width ?? 0
    if (!width) return
    setPressed(true)
    gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, index, trackWidth: width, intent: 'pending' }
  }
  function pointerMove(event: PointerEvent<HTMLElement>) {
    const g = gesture.current
    if (!g || g.pointer !== event.pointerId || g.intent === 'vertical') return
    const dx = event.clientX - g.x, dy = event.clientY - g.y
    if (g.intent === 'pending') {
      g.intent = swipeIntent(dx,dy)
      if (g.intent === 'vertical') setPressed(false)
      if (g.intent === 'horizontal') event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (g.intent !== 'horizontal') return
    suppressClickUntil.current = Date.now() + 700
    setPosition(dragTabPosition(g.index,dx,g.trackWidth))
  }
  function pointerEnd(event: PointerEvent<HTMLElement>, cancelled: boolean) {
    const g = gesture.current
    if (!g || g.pointer !== event.pointerId) return
    gesture.current = null
    const dx = event.clientX - g.x, dy = event.clientY - g.y
    if (!cancelled && (g.intent === 'horizontal' || (g.intent === 'pending' && swipeIntent(dx,dy) === 'horizontal'))) {
      suppressClickUntil.current = Date.now() + 700
      const target = tabs[releaseTab(g.index,dx,g.trackWidth)]
      if (target && target.id !== tabs[g.index]?.id) window.location.hash = target.id
    }
    setPosition(null)
    setPressed(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const lens = liquidLensGeometry(position ?? index, pressed, position !== null)
  const lensStyle = { '--lens-left': `${lens.left}%`, '--lens-right': `${lens.right}%`, '--lens-center': `${lens.center}%`, '--lens-lift': `${lens.lift}px`, '--lens-zoom': lens.zoom } as CSSProperties
  return <nav ref={nav} className="navigation liquid-navigation" aria-label="Navigation principale" style={{ gridTemplateColumns: tabWidths.map(width => `${width}%`).join(' ') }}
    data-dragging={position !== null ? 'true' : undefined}
    data-pressed={pressed ? 'true' : undefined}
    onPointerDown={pointerDown} onPointerMove={pointerMove}
    onPointerUp={event => pointerEnd(event,false)} onPointerCancel={event => pointerEnd(event,true)}
    onLostPointerCapture={event => pointerEnd(event,true)}
    onPointerLeave={event => { if (gesture.current?.intent !== 'horizontal') pointerEnd(event,true) }}
    onClickCapture={event => {
      if (event.detail !== 0 && Date.now() < suppressClickUntil.current) { event.preventDefault(); event.stopPropagation() }
    }}
    onContextMenu={event => event.preventDefault()}>
    {tabs.map(tab => <a key={tab.id} href={`#${tab.id}`} aria-label={tab.label} aria-current={activeTab(route) === tab.id ? 'page' : undefined} draggable={false}>
      <ReferenceIcon name={tab.icon} /><span>{tab.label}</span>
    </a>)}
    {/* The blue copy is optical only. Its rounded clip moves with the glass,
        so it recolors and magnifies exactly the portion underneath the lens. */}
    <div className="liquid-navigation-track" style={lensStyle} aria-hidden="true">
      <div className="liquid-navigation-indicator" />
      <div className="liquid-navigation-optics">
        <div className="liquid-navigation-copy" style={{ gridTemplateColumns: tabWidths.map(width => `${width}%`).join(' ') }}>
          {tabs.map(tab => <div className="liquid-navigation-copy-item" key={tab.id}>
            <ReferenceIcon name={tab.icon} /><span>{tab.label}</span>
          </div>)}
        </div>
      </div>
      <div className="liquid-navigation-rim" />
    </div>
  </nav>
}

export function App({ account, accountSummary, accountActions, management }: { account?: ReactNode; accountSummary?: ReactNode; accountActions?: ReactNode; management?: (online: boolean, report: (value: Overview | undefined) => void, route: string) => ReactNode }) {
  const online = useSyncExternalStore(subscribeToNetwork, () => navigator.onLine)
  const route = useSyncExternalStore(subscribeToRoute, currentRoute)
  const [summary, report] = useState<Overview>()
  const main = useRef<HTMLElement>(null)
  const [registry] = useState(createRefreshRegistry)
  const { distance, phase, refresh } = usePullRefresh(main, registry)
  const parent = parentRoute(route)
  const current = online ? summary : undefined

  useEffect(() => {
    if (main.current) main.current.scrollTop = 0
  }, [route])

  const pulling = distance > 0 && phase !== 'refreshing'
  const refreshText = pulling ? distance >= PULL_REFRESH_THRESHOLD ? 'Relâchez pour actualiser' : 'Tirez pour actualiser'
    : phase === 'refreshing' ? 'Actualisation…' : phase === 'success' ? 'Données actualisées'
      : phase === 'offline' ? 'Connexion indisponible. Réessayez.' : 'Actualisation impossible. Réessayez.'
  return <PageRefreshContext.Provider value={registry}><div className="workspace">
    <a className="skip-link" href="#contenu" onClick={event => { event.preventDefault(); main.current?.focus() }}>Aller au contenu</a>
    <AppHeader online={online} session={account ? 'active' : 'setup'} notifications={management ? current?.unread ?? 0 : undefined} />
    <main ref={main} className="content-scroll" id="contenu" tabIndex={-1}>
      <button type="button" className="refresh-accessible" disabled={phase === 'refreshing'} onClick={() => void refresh()}>Actualiser la page</button>
      <UpdatePrompt />
      {parent && <a className="back-link" href={`#${parent}`}><ReferenceIcon name="left" /> Retour</a>}
      {!online && <p className="offline-note">Vous êtes hors ligne.</p>}
      {route === 'accueil' && <Dashboard summary={current} />}
      {route === 'configuration' && <><h1>Sécurité du compte</h1><div className="card">{account ?? <p>Connexion à Supabase requise.</p>}</div></>}
      {route === 'compte' && <><h1>Compte</h1>{accountSummary}</>}
      {management?.(online, report, route)}
      {route === 'compte' && accountActions}
      {!management && route !== 'accueil' && route !== 'configuration' && <p className="card muted">Connexion à Supabase requise.</p>}
    </main>
    <div className="liquid-navigation-scrim" aria-hidden="true" />
    <LiquidNavigation route={route} />
    {(pulling || phase !== 'idle') && <div className="pull-refresh-layer" data-phase={pulling ? 'pulling' : phase}
      style={{ '--pull-offset': pulling ? `${Math.max(0,distance-34)}px` : '8px' } as CSSProperties}>
      <div className="pull-refresh-pill" role="status">
        {pulling || phase === 'refreshing' ? <RefreshCw className={phase === 'refreshing' ? 'refresh-spin' : ''} size={20} aria-hidden="true" />
          : phase === 'success' ? <CheckCircle2 size={20} aria-hidden="true" /> : <AlertCircle size={20} aria-hidden="true" />}
        <span>{refreshText}</span>
      </div>
    </div>}
  </div></PageRefreshContext.Provider>
}
