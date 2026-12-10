export const clientSorts = {
  'reference-asc': 'Numéro IVN · croissant',
  'reference-desc': 'Numéro IVN · décroissant',
  'name-asc': 'Nom · A à Z',
  'name-desc': 'Nom · Z à A',
  'date-asc': 'Inscription · plus ancienne',
  'date-desc': 'Inscription · plus récente',
} as const
export type ClientSort = keyof typeof clientSorts
type ClientIdentity = { reference: string; full_name: string; created_at: string; phone_normalized?: string | null; email?: string | null }
const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true })
const normalized = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr')
const referenceNumber = (reference: string) => /^IVN-(\d+)$/.exec(reference)?.[1]

function compareReference(a: ClientIdentity, b: ClientIdentity) {
  const left = referenceNumber(a.reference), right = referenceNumber(b.reference)
  if (left !== undefined && right !== undefined) {
    const x = BigInt(left), y = BigInt(right)
    if (x !== y) return x < y ? -1 : 1
  } else if (left !== undefined) return -1
  else if (right !== undefined) return 1
  return collator.compare(a.reference, b.reference)
}
export function sortClients<T extends ClientIdentity>(clients: readonly T[], sort: ClientSort = 'reference-asc'): T[] {
  return [...clients].sort((a,b) => {
    const order = sort.startsWith('name') ? collator.compare(normalized(a.full_name), normalized(b.full_name))
      : sort.startsWith('date') ? Date.parse(a.created_at) - Date.parse(b.created_at) : compareReference(a,b)
    return (sort.endsWith('desc') ? -order : order) || compareReference(a,b)
  })
}
export function matchesClient(client: ClientIdentity, search: string) {
  const query = normalized(search.trim())
  if (!query) return true
  const number = /^(?:ivn[\s-]*)?(\d+)$/i.exec(query)?.[1]
  const ref = referenceNumber(client.reference)
  if (number !== undefined && ref !== undefined && BigInt(number) === BigInt(ref)) return true
  return [client.full_name,client.reference,client.phone_normalized,client.email].some(value => value && normalized(value).includes(query))
}
