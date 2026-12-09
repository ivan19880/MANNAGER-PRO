import { useState } from 'react'
import { Trash2 } from 'lucide-react'
export type DeleteRecord = (entity: string, id: string, phrase: string, reason: string) => Promise<boolean>
export function DeleteControl({ title, description, busy, remove }: { title: string; description: string; busy: boolean; remove: (phrase: string, reason: string) => Promise<boolean> }) {
  const [open,setOpen]=useState(false)
  const [phrase,setPhrase]=useState('')
  const [reason,setReason]=useState('')
  const [failed,setFailed]=useState(false)
  const valid=phrase==='SUPPRIMER' && reason.trim().length>=5 && reason.trim().length<=240
  if (!open) return <button type="button" className="trash-button danger" disabled={busy} onClick={()=>{setOpen(true);setPhrase('');setReason('');setFailed(false)}}><Trash2 size={16} /> Supprimer</button>
  return <form className="card stack" onSubmit={async e=>{e.preventDefault();if(!valid||busy)return;setFailed(false);if(await remove(phrase,reason.trim()))setOpen(false);else setFailed(true)}}>
    <strong className="red">Supprimer : {title}</strong>
    <p>{description}</p>
    <p>Cette action est irréversible dans l’application. Vérifiez la fiche et conservez les pièces nécessaires avant de continuer.</p>
    <label>Motif de suppression<input required minLength={5} maxLength={240} value={reason} onChange={e=>setReason(e.target.value)} /></label>
    <label>Saisissez SUPPRIMER<input autoComplete="off" value={phrase} onChange={e=>setPhrase(e.target.value)} /></label>
    {failed&&<p role="alert" className="red">Suppression refusée ou indisponible. Consultez le message de l’application.</p>}
    <div className="business-actions"><button type="button" disabled={busy} onClick={()=>setOpen(false)}>Annuler</button><button className="trash-button danger" disabled={busy||!valid}>Supprimer définitivement</button></div>
  </form>
}
