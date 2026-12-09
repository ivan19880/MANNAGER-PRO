import { useRef, useState } from 'react'
import { ContactRound, Upload } from 'lucide-react'
import { readContactCards } from './contact-card'
import type { ContactCard } from './contact-card'

type ContactManager = {
  select(properties: ('name' | 'tel' | 'email')[], options: { multiple: boolean }): Promise<{
    name?: string[]; tel?: string[]; email?: string[]
  }[]>
}

export function ContactPicker({ apply }: { apply: (contact: ContactCard, phone?: string) => void }) {
  const manager = (navigator as Navigator & { contacts?: ContactManager }).contacts
  const file = useRef<HTMLInputElement>(null)
  const [cards, setCards] = useState<ContactCard[]>([])
  const [selected, setSelected] = useState(0)
  const [number, setNumber] = useState(0)
  const [feedback, setFeedback] = useState('')
  const card = cards[selected]

  function choose(found: ContactCard[]) {
    if (!found.length) return
    const first = found[0]!
    if (found.length === 1 && first.phones.length <= 1) {
      apply(first, first.phones[0])
      setCards([])
      setFeedback('Coordonnées ajoutées au formulaire.')
    } else {
      setCards(found)
      setSelected(0)
      setNumber(0)
    }
  }

  return <div className="stack contact-import">
    <div className="business-actions">
      {typeof manager?.select === 'function' && <button type="button" onClick={async () => {
        setFeedback('')
        try {
          const found = await manager.select(['name', 'tel', 'email'], { multiple: false })
          choose(found.map(item => ({ name: item.name?.[0] ?? '', phones: item.tel ?? [], email: item.email?.[0] ?? '' })))
        } catch (error) {
          if (!(error instanceof DOMException && error.name === 'AbortError')) setFeedback('Sélection indisponible. Vous pouvez importer un fichier .vcf.')
        }
      }}><ContactRound size={17} aria-hidden="true" /> Choisir un contact</button>}
      <button type="button" onClick={() => file.current?.click()}><Upload size={17} aria-hidden="true" /> Importer un contact (.vcf)</button>
      <input ref={file} hidden type="file" accept=".vcf,text/vcard,text/x-vcard" onChange={async event => {
        const input = event.currentTarget
        const entry = input.files?.[0]
        input.value = ''
        if (!entry) return
        setCards([])
        setFeedback('')
        if (entry.size > 1_000_000) { setFeedback('Choisissez un fichier .vcf de moins de 1 Mo.'); return }
        try {
          const found = readContactCards(await entry.text())
          if (found.length) choose(found)
          else setFeedback('Aucun contact lisible dans ce fichier.')
        } catch { setFeedback('Impossible de lire le fichier de contact.') }
      }} />
    </div>
    {typeof manager?.select !== 'function' && <small>Sur iPhone, ouvrez Contacts, puis « Partager le contact » et « Enregistrer dans Fichiers ». Importez ensuite le fichier ici.</small>}
    {card && <div className="stack">
      {cards.length > 1 && <label>Contact à importer<select value={selected} onChange={event => { setSelected(Number(event.target.value)); setNumber(0) }}>
        {cards.map((item, index) => <option key={index} value={index}>{item.name || item.phones[0] || item.email}</option>)}
      </select></label>}
      {card.phones.length > 1 && <label>Numéro à utiliser<select value={number} onChange={event => setNumber(Number(event.target.value))}>
        {card.phones.map((phone, index) => <option key={index} value={index}>{phone}</option>)}
      </select></label>}
      <div className="business-actions">
        <button type="button" className="primary" onClick={() => { apply(card, card.phones[number]); setCards([]); setFeedback('Coordonnées ajoutées au formulaire.') }}>Utiliser ce contact</button>
        <button type="button" onClick={() => setCards([])}>Annuler la sélection</button>
      </div>
    </div>}
    {feedback && <small role="status">{feedback}</small>}
  </div>
}
