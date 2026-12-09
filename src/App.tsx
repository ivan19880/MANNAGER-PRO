import { useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { Overview } from './management/overview'
import { money } from './management/data'
import { UpdatePrompt } from './push/UpdatePrompt'
import { Activity, ArrowUpRight, Bell, CalendarDays, ChartNoAxesCombined, CircleHelp, Clock, CreditCard, Database, LayoutDashboard, Layers, ListFilter, Settings, ShieldCheck, Users, Wallet, WifiOff } from 'lucide-react'

const navigation = [
  { label: 'Tableau de bord', href: '#tableau-de-bord', icon: LayoutDashboard },
  { label: 'Données métier', href: '#donnees-metier', icon: Database },
  { label: 'Rappels', href: '#rappels', icon: Bell },
  { label: 'Configuration', href: '#configuration', icon: Settings },
]

const metrics = [
  { label: 'Clients', description: 'Base clients', icon: Users, tone: 'blue' },
  { label: 'Abonnements actifs', description: 'Toutes les formules', icon: CreditCard, tone: 'green' },
  { label: 'Échéances à 7 jours', description: 'Douala · UTC+1', icon: Clock, tone: 'orange' },
  { label: 'Encaissements du mois', description: 'FCFA (XAF)', icon: Wallet, tone: 'violet' },
]

function subscribeToNetwork(callback: () => void) {
  window.addEventListener('online', callback)
  window.addEventListener('offline', callback)
  return () => {
    window.removeEventListener('online', callback)
    window.removeEventListener('offline', callback)
  }
}

const managementNavigation = [
  navigation[0]!,
  { label: 'Clients', href: '#clients', icon: Users },
  { label: 'Abonnements', href: '#abonnements', icon: CreditCard },
  { label: 'Paiements', href: '#paiements', icon: Wallet },
  { label: 'Catalogue', href: '#catalogue', icon: Layers },
  navigation[3]!,
]

export function AppHeader({ online, session, notifications }: { online: boolean; session: 'active' | 'setup' | 'login'; notifications?: number }) {
  const active = online && session === 'active'
  const logo = <img src="/streaming-by-ivanovich.png" width="660" height="220" alt="Streaming by Ivanovich" />
  return <header className="topbar">
    {session === 'login' ? <span className="header-brand">{logo}</span>
      : <a href="#tableau-de-bord" className="header-brand" aria-label="Streaming by Ivanovich, accueil">{logo}</a>}
    <span className="topbar-name">Ivanovich Subscription Manager</span>
    {notifications !== undefined ? <a className="notification-link" href="#notifications" aria-label={`Notifications, ${notifications} non lues`}>
      <Bell size={18} aria-hidden="true" />{notifications > 0 && <span aria-hidden="true">{notifications}</span>}
    </a> : <span className="notification-link notification-inactive" aria-hidden="true"><Bell size={18} /></span>}
    <span className={active ? 'connection connection-active' : 'connection'} role="status">
      {online ? <span className="status-dot" aria-hidden="true" /> : <WifiOff size={15} aria-hidden="true" />}
      {online ? active ? 'Session active' : session === 'login' ? 'Connexion requise' : 'Configuration requise' : 'Hors ligne'}
    </span>
  </header>
}

export function App({ account, management }: { account?: ReactNode; management?: (online: boolean, report: (value: Overview | undefined) => void) => ReactNode }) {
  const online = useSyncExternalStore(subscribeToNetwork, () => navigator.onLine)
  const [summary, report] = useState<Overview>()
  const current = online ? summary : undefined
  const metricValues = [current?.clients, current?.active, current?.dueSeven, current?.finance && money(current.finance.month)]

  return (
    <>
      <a className="skip-link" href="#tableau-de-bord">Aller au contenu</a>
      <aside className="sidebar">
        <a href="#tableau-de-bord" className="brand" aria-label="Streaming by Ivanovich, accueil">
          <img src="/streaming-by-ivanovich.png" width="660" height="220" alt="Streaming by Ivanovich" />
        </a>
        <p className="nav-label">Espace de gestion</p>
        <nav className={management ? 'navigation management-navigation' : 'navigation'} aria-label="Navigation principale">
          {(management ? managementNavigation : navigation).map(({ label, href, icon: Icon }) => (
            <a key={href} href={href}><Icon size={19} aria-hidden="true" /><span>{label}</span></a>
          ))}
        </nav>
        <div className="sidebar-footer"><ShieldCheck size={19} aria-hidden="true" /><div>{account ? 'Espace privé' : 'Environnement local'}<small>V2.0</small></div></div>
      </aside>
      <div className="workspace">
        <AppHeader online={online} session={account ? 'active' : 'setup'} notifications={management ? current?.unread ?? 0 : undefined} />
        <div className="content-scroll">
        <UpdatePrompt />
        <main id="tableau-de-bord" tabIndex={-1}>
          <div className="page-heading">
            <div>
              <p className="eyebrow">Streaming by Ivanovich</p>
              <h1>Tableau de bord</h1>
              <p className="muted">Suivi des abonnements, des échéances et des paiements.</p>
            </div>
            <span className="timezone"><CalendarDays size={17} aria-hidden="true" /> {current?.timeZone ?? 'Africa/Douala'}</span>
          </div>
          {!online && <p className="offline-note">Vous êtes hors ligne. Les services en ligne sont indisponibles.</p>}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Indicateurs">
            {metrics.map(({ label, description, icon: Icon, tone }, index) => (
              <section key={label} className="panel metric">
                <div className={`metric-icon ${tone}`}><Icon size={20} aria-hidden="true" /></div>
                <h2>{label}</h2>
                <p className="metric-value">{metricValues[index] ?? <><span aria-hidden="true">—</span><span className="sr-only">Donnée indisponible</span></>}</p>
                <p className="metric-description">{description}</p>
              </section>
            ))}
          </div>
          <div className="detail-grid">
            <section className="panel detail" id={management ? undefined : "donnees-metier"}>
              <div className="panel-heading"><div><ChartNoAxesCombined size={19} aria-hidden="true" /><h2>Encaissements</h2></div><span>Ce mois</span></div>
              {current?.finance ? <dl className="dashboard-list">
                <div><dt>Aujourd’hui</dt><dd>{money(current.finance.day)}</dd></div>
                <div><dt>Cette année</dt><dd>{money(current.finance.year)}</dd></div>
                <div><dt>Dépenses du mois</dt><dd>{money(current.finance.expenses)}</dd></div>
                <div><dt>Bénéfice du mois</dt><dd>{money(current.finance.profit)}</dd></div>
              </dl> : <div className="empty">
                <div className="empty-icon"><Activity size={25} aria-hidden="true" /></div>
                <h3>{current ? 'Accès financier réservé' : 'Encaissements indisponibles'}</h3>
                {current && <p>Ce bilan est réservé au super administrateur.</p>}
              </div>}
            </section>
            <section className="panel detail" id="rappels">
              <div className="panel-heading"><div><Bell size={19} aria-hidden="true" /><h2>Prochaines expirations</h2></div><ListFilter size={17} aria-hidden="true" /></div>
              {current ? <div className="dashboard-list">
                <p>{current.dueToday} aujourd’hui · {current.dueTwo} dans les deux prochains jours · {current.expired} expiré(s)</p>
                {current.upcoming.length ? <ul>{current.upcoming.map(item => <li key={item.reference}>
                  <a href={`#abonnement-${item.reference}`}>{item.client} · {item.group} · {item.date}</a>
                  {item.phone && <a href={`https://wa.me/${item.phone.slice(1)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
                </li>)}</ul> : <p>Aucune échéance dans les sept prochains jours.</p>}
              </div> : <div className="empty">
                <div className="empty-icon"><CalendarDays size={25} aria-hidden="true" /></div>
                <h3>Échéances indisponibles</h3>
                <p>Les échéances sont chargées depuis le projet connecté.</p>
              </div>}
            </section>
          </div>
          {management?.(online, report)}
          <section className="panel setup" id="configuration">
            <div className="metric-icon orange"><CircleHelp size={21} aria-hidden="true" /></div>
            <div>
              <h2>{account ? 'Compte et sécurité' : 'Configuration de l’application'}</h2>
              {management && <a className="push-settings-link" href="#appareils-push">Gérer mes notifications Push</a>}
              {account ?? <p>Interface locale. L’accès administrateur nécessite le projet Supabase dédié.</p>}
            </div>
            <a href="https://github.com/ivan19880/ivanovich-subscription-manager#readme" target="_blank" rel="noreferrer">Documentation <ArrowUpRight size={16} aria-hidden="true" /></a>
          </section>
        </main>
        </div>
      </div>
    </>
  )
}
