import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { Overview } from './management/overview'
import { money } from './management/data'
import { MessageCircle } from 'lucide-react'
import { UpdatePrompt } from './push/UpdatePrompt'
import { ReferenceIcon } from './ReferenceIcon'
import { RecordLink, Tile } from './Interface'
import { activeTab, currentRoute, parentRoute, tabs } from './navigation'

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
  const finance = summary?.finance
  return <>
    <p className="eyebrow">Espace administrateur</p>
    <h1>Tableau de bord</h1>
    <p className="muted">Vue générale de votre activité</p>
    <div className="tile-grid" aria-label="Indicateurs">
      <Tile to="clients" icon="users" label="Clients" value={summary?.clients} />
      <Tile to="abonnements-actifs" icon="card" label="Abonnements actifs" value={summary?.active} />
      <Tile to="echeances-proches" icon="clock" label="À renouveler" value={summary && summary.dueToday + summary.dueSeven} />
      <Tile to="abonnements-expires" icon="alert" label="Abonnements expirés" value={summary?.expired} tone="red" />
      {(!summary || finance) && <>
        <Tile to="paiements" icon="wallet" label="Encaissements" value={finance && money(finance.month)} />
        <Tile to="statistiques" icon="trend" label="Bénéfices" value={finance && money(finance.profit)} tone="green" />
      </>}
    </div>
    <h2>Échéances prochaines</h2>
    <div className="stack">
      {summary?.upcoming.map(item => <div className="entry-with-action" key={item.reference}><RecordLink to={`abonnement-${item.reference}`} name={`${item.client} — ${item.group}`}
        subtitle={item.days === 0 ? 'Expire aujourd’hui' : `Expiration dans ${item.days} jour${item.days === 1 ? '' : 's'}`}
        meta={item.date} value={`J-${item.days}`} tone="orange" />
        {item.phone && <a className="quick-contact" href={`https://wa.me/${item.phone.slice(1)}`} target="_blank" rel="noreferrer" aria-label={`WhatsApp · ${item.client}`}><MessageCircle size={20} aria-hidden="true" /></a>}
      </div>)}
      {!summary?.upcoming.length && <p className="card muted">{summary ? 'Aucune échéance dans les sept prochains jours.' : 'Échéances indisponibles.'}</p>}
    </div>
    {finance && <details className="card dashboard-breakdown">
      <summary>Détail de l’activité</summary>
      <dl className="dashboard-list">
        <div><dt>Échéances aujourd’hui</dt><dd>{summary?.dueToday}</dd></div>
        <div><dt>Échéances dans les deux prochains jours</dt><dd>{summary?.dueTwo}</dd></div>
        <div><dt>Encaissements aujourd’hui</dt><dd>{money(finance.day)}</dd></div>
        <div><dt>Cette année</dt><dd>{money(finance.year)}</dd></div>
        <div><dt>Dépenses du mois</dt><dd>{money(finance.expenses)}</dd></div>
      </dl>
    </details>}
  </>
}

export function App({ account, management }: { account?: ReactNode; management?: (online: boolean, report: (value: Overview | undefined) => void, route: string) => ReactNode }) {
  const online = useSyncExternalStore(subscribeToNetwork, () => navigator.onLine)
  const route = useSyncExternalStore(subscribeToRoute, currentRoute)
  const [summary, report] = useState<Overview>()
  const main = useRef<HTMLElement>(null)
  const parent = parentRoute(route)
  const current = online ? summary : undefined

  useEffect(() => {
    if (main.current) main.current.scrollTop = 0
  }, [route])

  return <div className="workspace">
    <a className="skip-link" href="#contenu" onClick={event => { event.preventDefault(); main.current?.focus() }}>Aller au contenu</a>
    <AppHeader online={online} session={account ? 'active' : 'setup'} notifications={management ? current?.unread ?? 0 : undefined} />
    <main ref={main} className="content-scroll" id="contenu" tabIndex={-1}>
      <UpdatePrompt />
      {parent && <a className="back-link" href={`#${parent}`}><ReferenceIcon name="left" /> Retour</a>}
      {!online && <p className="offline-note">Vous êtes hors ligne.</p>}
      {route === 'accueil' && <Dashboard summary={current} />}
      {route === 'configuration' && <><h1>Sécurité du compte</h1><div className="card">{account ?? <p>Connexion à Supabase requise.</p>}</div></>}
      {management?.(online, report, route)}
      {!management && route !== 'accueil' && route !== 'configuration' && <p className="card muted">Connexion à Supabase requise.</p>}
    </main>
    <nav className="navigation" aria-label="Navigation principale">
      {tabs.map(tab => <a key={tab.id} href={`#${tab.id}`} aria-current={activeTab(route) === tab.id ? 'page' : undefined}>
        <ReferenceIcon name={tab.icon} /><span>{tab.label}</span>
      </a>)}
    </nav>
  </div>
}
