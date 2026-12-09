import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { ReferenceIcon } from './ReferenceIcon'
import type { IconName } from './ReferenceIcon'

export function MenuRow({ to, icon, children, count, tone = 'blue' }: {
  to: string; icon: IconName; children: ReactNode; count?: number; tone?: string
}) {
  return <a className="menu-row" href={`#${to}`}>
    <ReferenceIcon name={icon} /><span className="grow">{children}</span>
    {count !== undefined && <span className={tone}>{count}</span>}<ReferenceIcon name="chevron" />
  </a>
}

export function Tile({ to, icon, label, value, tone }: {
  to?: string; icon: IconName; label: string; value: ReactNode; tone?: string
}) {
  const content = <><ReferenceIcon name={icon} /><small>{label}</small><strong className={`value ${tone ?? ''}`}>{value ?? '—'}</strong></>
  return to ? <a className="tile" href={`#${to}`}>{content}</a> : <div className="tile">{content}</div>
}

export function Filters({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  return <>
    <button type="button" className="outline filter-toggle" aria-controls={id} aria-expanded={expanded}
      onClick={() => setExpanded(value => !value)}><ReferenceIcon name="filter" /> Filtres</button>
    <div id={id} hidden={!expanded} className="filter-panel business-filters">
      {children}
      <button type="button" className="primary filter-close" onClick={() => setExpanded(false)}>Fermer les filtres</button>
    </div>
  </>
}

export function RecordLink({ to, name, subtitle, meta, value, status, tone = 'green' }: {
  to: string; name: ReactNode; subtitle?: ReactNode; meta?: ReactNode; value?: ReactNode; status?: ReactNode; tone?: string
}) {
  return <a className="entry" href={`#${to}`}>
    <span className="grow"><strong>{name}</strong>{subtitle && <small>{subtitle}</small>}{meta && <small>{meta}</small>}</span>
    {(value || status) && <span className="entry-end">{value && <strong className={tone}>{value}</strong>}{status && <small>{status}</small>}</span>}
    <ReferenceIcon name="chevron" />
  </a>
}
