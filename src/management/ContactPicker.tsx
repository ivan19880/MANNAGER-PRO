import { useState } from 'react'
import { ContactRound } from 'lucide-react'
import type { ContactCard } from './contact-card'
type ContactManager = { select(properties: ('name' | 'tel')[], options: { multiple: boolean }): Promise<{name?: string[]; tel?: string[]}[]> }
export function contactManager() { return (navigator as Navigator & {contacts?: ContactManager}).contacts }
export function ContactPicker({apply}: {apply: (contact: ContactCard, phone?: string)=>void}) {
  const [card,setCard]=useState<ContactCard>()
  const [number,setNumber]=useState('')
  const [feedback,setFeedback]=useState('')
  const [busy,setBusy]=useState(false)
  const manager=contactManager()
  async function pick() {
    if (!manager || busy) return
    setBusy(true);setFeedback('');setCard(undefined)
    try {
      const found=await manager.select(['name','tel'],{multiple:false})
      const item=found[0]
      if (!item) return
      const phones=[...new Set((item.tel??[]).map(x=>x.trim()).filter(Boolean))]
      const next={name:item.name?.[0]??'',phones,email:''}
      if (!phones.length) {setFeedback('Ce contact ne possède aucun numéro.');return}
      if (phones.length===1) {apply(next,phones[0]);setFeedback('Numéro sélectionné.')}
      else {setCard(next);setNumber(phones[0]!)}
    } catch {setFeedback('Sélection annulée ou indisponible. Vous pouvez saisir le numéro manuellement.')}
    finally {setBusy(false)}
  }
  return <div className="stack contact-import">
    <button type="button" className="outline full" disabled={busy || typeof manager?.select!=='function'} onClick={()=>void pick()}><ContactRound size={17}/> Liste des contacts</button>
    {typeof manager?.select!=='function' && <small>Accès indisponible ici. Sur iPhone, vérifiez Contact Picker API dans les réglages avancés de Safari ou saisissez le numéro.</small>}
    {card && <><label>Numéro à utiliser<select value={number} onChange={e=>setNumber(e.target.value)}>{card.phones.map(p=><option key={p}>{p}</option>)}</select></label><button type="button" onClick={()=>{apply(card,number);setCard(undefined);setFeedback('Numéro sélectionné.')}}>Utiliser ce numéro</button><button type="button" onClick={()=>setCard(undefined)}>Annuler</button></>}
    {feedback && <small role="status">{feedback}</small>}
  </div>
}
