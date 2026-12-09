export type ContactCard = { name: string; phones: string[]; email: string }

function unescapeCard(value: string) {
  return value.replace(/\\([nN,;\\])/g, (_, character: string) => character.toLowerCase() === 'n' ? ' ' : character).trim()
}

export function readContactCards(text: string): ContactCard[] {
  const cards: ContactCard[] = []
  let card: ContactCard | undefined
  let structuredName = ''
  for (const line of text.replace(/^\uFEFF/, '').replace(/\r?\n[ \t]/g, '').split(/\r\n|\r|\n/)) {
    if (/^BEGIN:VCARD$/i.test(line.trim())) {
      card = { name: '', phones: [], email: '' }
      structuredName = ''
    } else if (/^END:VCARD$/i.test(line.trim())) {
      if (card) {
        card.name ||= structuredName
        if (card.name || card.phones.length || card.email) cards.push(card)
      }
      card = undefined
    } else if (card) {
      const separator = line.indexOf(':')
      if (separator < 1) continue
      const field = line.slice(0, separator).split(';')[0]?.split('.').at(-1)?.toUpperCase()
      const value = line.slice(separator + 1)
      if (field === 'FN') card.name = unescapeCard(value)
      if (field === 'N') {
        const [family, given, additional, prefix, suffix] = value.split(/(?<!\\);/).map(unescapeCard)
        structuredName = [prefix, given, additional, family, suffix].filter(Boolean).join(' ')
      }
      if (field === 'TEL') {
        const phone = unescapeCard(value).replace(/^tel:/i, '').split(';')[0]?.trim()
        if (phone && !card.phones.includes(phone)) card.phones.push(phone)
      }
      if (field === 'EMAIL' && !card.email) card.email = unescapeCard(value).replace(/^mailto:/i, '')
    }
  }
  return cards
}
