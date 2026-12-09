const format = 'ivanovich-aes-gcm-v1'
const encoder = new TextEncoder()
const rounds = 600_000

function encode(input: Uint8Array) {
  let value = ''
  for (let offset = 0; offset < input.length; offset += 8192) value += String.fromCharCode(...input.subarray(offset, offset + 8192))
  return btoa(value)
}
function decode(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0))
}
async function key(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  if (passphrase.length < 14) throw new Error('Saisissez une phrase secrète d’au moins 14 caractères.')
  const secret = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: rounds, salt }, secret,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function encryptBackup(value: unknown, passphrase: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(format) },
    await key(passphrase, salt), encoder.encode(JSON.stringify(value)))
  return JSON.stringify({ format, salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) })
}

export async function openBackup(file: string, passphrase: string): Promise<unknown> {
  const header = JSON.parse(file)
  if (header?.format !== format) return header
  if (typeof header.salt !== 'string' || header.salt.length !== 24 || typeof header.iv !== 'string' ||
    header.iv.length !== 16 || typeof header.ciphertext !== 'string' || header.ciphertext.length > 11_000_000) {
    throw new Error('Sauvegarde chiffrée invalide ou trop volumineuse.')
  }
  try {
    const salt = decode(header.salt)
    const iv = decode(header.iv)
    const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(format) },
      await key(passphrase, salt), decode(header.ciphertext))
    return JSON.parse(new TextDecoder().decode(clear))
  } catch { throw new Error('Phrase secrète incorrecte ou fichier altéré.') }
}
