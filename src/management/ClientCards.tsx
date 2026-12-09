import { useState } from 'react'
import { Archive, EllipsisVertical, Eye, MessageCircle, Pencil, Plus, Trash2, Undo2, UserRound } from 'lucide-react'
import type { Client } from './data'

export type ClientAction = (client: Client) => Promise<boolean>

function Identity({ client, trash = false }: { client: Client; trash?: boolean }) {
  return <>
    <span className="client-avatar"><UserRound size={24} aria-hidden="true" /></span>
    <span className="client-identity grow">
      <strong>{client.full_name}</strong>
      <small>{client.reference}</small>
      <small className={trash ? 'red' : client.archived_at ? 'orange' : 'green'}>
        {!trash && <i aria-hidden="true" />}{trash ? 'Dans la corbeille' : client.archived_at ? 'Client archivé' : 'Client actif'}
      </small>
    </span>
  </>
}

export function ClientCard({ client, archive, trash, administrator, busy }: {
  client: Client; archive: ClientAction; trash: ClientAction; administrator: boolean; busy: boolean
}) {
  const [confirmation, setConfirmation] = useState<'archive' | 'trash'>()
  const [failed, setFailed] = useState(false)
  const phone = client.whatsapp_normalized ?? client.phone_normalized
  return <article className="client-actions-card">
    <details className="client-menu">
      <summary aria-label={`Actions pour ${client.full_name}`}>
        <Identity client={client} />
        <span className="client-dots"><EllipsisVertical size={24} aria-hidden="true" /></span>
      </summary>
      <div className="client-menu-options">
        <a href={`#client-${client.reference}`}><Eye size={19} /> Consulter la fiche</a>
        <a className="blue" href={`#modifier-client-${client.reference}`}><Pencil size={19} /> Modifier le client</a>
        {client.archived_at ? <span className="blue unavailable" title="Désarchivez ce client pour créer un abonnement"><Plus size={19} /> Ajouter un abonnement</span>
          : <a className="blue" href={`#nouvel-abonnement-${client.reference}`}><Plus size={19} /> Ajouter un abonnement</a>}
        {phone && <a className="green" href={`https://wa.me/${phone.slice(1)}`} target="_blank" rel="noreferrer"><MessageCircle size={19} /> Contacter sur WhatsApp</a>}
        <button type="button" className="orange" disabled={busy} onClick={() => { setFailed(false); setConfirmation('archive') }}><Archive size={19} />{client.archived_at ? 'Désarchiver le client' : 'Archiver le client'}</button>
        {administrator && <button type="button" className="red" disabled={busy} onClick={() => { setFailed(false); setConfirmation('trash') }}><Trash2 size={19} /> Déplacer vers la corbeille</button>}
      </div>
      {confirmation && <div className="client-confirmation">
        <p>{confirmation === 'trash' ? 'Déplacer ce client vers la corbeille ? Les abonnements non expirés seront clôturés et les rappels annulés. Les paiements seront conservés. Restaurer la fiche ne réactivera pas les abonnements clôturés.' : client.archived_at ? 'Désarchiver ce client ?' : 'Archiver ce client ?'}</p>
        {failed && <p className="red" role="alert">Action non terminée. Consultez le message en haut de la page.</p>}
        <div className="business-actions">
          <button type="button" className="outline" disabled={busy} onClick={() => { setFailed(false); setConfirmation(undefined) }}>Annuler</button>
          <button type="button" className="primary" disabled={busy} onClick={async () => {
            setFailed(false)
            if (await (confirmation === 'trash' ? trash : archive)(client)) setConfirmation(undefined)
            else setFailed(true)
          }}>{confirmation === 'trash' ? 'Confirmer et déplacer' : 'Confirmer'}</button>
        </div>
      </div>}
    </details>
  </article>
}

export function ClientTrash({ clients, busy, restore, purge }: {
  clients: Client[]; busy: boolean; restore: ClientAction; purge: (ids: string[]) => Promise<boolean>
}) {
  const [confirmation, setConfirmation] = useState<{ title: string; ids: string[] }>()
  const [phrase, setPhrase] = useState('')
  const trashed = clients.filter(client => client.deleted_at && !client.erased_at)
    .sort((left,right) => right.deleted_at!.localeCompare(left.deleted_at!))
  const confirm = (title: string, ids: string[]) => { setPhrase(''); setConfirmation({ title, ids }) }
  return <section className="trash-screen stack">
    <div className="action-row"><Trash2 size={23} className="red" aria-hidden="true" /><h1 className="grow">Corbeille</h1>
      <span className="trash-badge">{trashed.length}</span></div>
    <p className="muted">Gérez les clients supprimés de votre application.</p>
    <div className="card trash-count"><small>Clients dans la corbeille</small><strong>{trashed.length}</strong></div>
    <button className="trash-button danger" type="button" disabled={busy || !trashed.length}
      onClick={() => confirm('Vider la corbeille',trashed.map(client => client.id))}><Trash2 size={18} /> Vider la corbeille</button>
    {confirmation && <form className="card stack" aria-label={confirmation.title} onSubmit={async event => {
      event.preventDefault()
      if (!busy && phrase === 'SUPPRIMER' && await purge(confirmation.ids)) setConfirmation(undefined)
    }}>
      <strong>{confirmation.title}</strong>
      <p>Suppression irréversible de {confirmation.ids.length} fiche(s) éligible(s). Les abonnements non expirés sont protégés et les écritures comptables liées sont anonymisées.</p>
      <label>Saisissez SUPPRIMER<input value={phrase} onChange={event => setPhrase(event.target.value)} autoComplete="off" /></label>
      <div className="business-actions">
        <button type="button" className="outline" disabled={busy} onClick={() => setConfirmation(undefined)}>Annuler</button>
        <button className="trash-button danger" disabled={busy || phrase !== 'SUPPRIMER'}>Confirmer la suppression définitive</button>
      </div>
    </form>}
    {!trashed.length && <p className="card muted">La corbeille est vide.</p>}
    {trashed.map(client => <article key={client.id} className="card trash-entry">
      <div className="action-row"><Identity client={client} trash /></div>
      <small className="trash-date">Suppression le {new Intl.DateTimeFormat('fr-FR', {
        dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Douala',
      }).format(new Date(client.deleted_at!))}</small>
      <div className="business-actions">
        <button className="trash-button" type="button" disabled={busy} onClick={() => void restore(client)}><Undo2 size={18} /> Restaurer</button>
        <button className="trash-button danger" type="button" disabled={busy}
          onClick={() => confirm(`Supprimer ${client.reference}`,[client.id])}><Trash2 size={18} /> Supprimer définitivement</button>
      </div>
    </article>)}
  </section>
}
