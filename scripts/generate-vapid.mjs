import { Buffer } from "node:buffer"
import { log } from "node:console"
import { generateKeyPairSync } from 'node:crypto'

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const jwk = privateKey.export({ format: 'jwk' })
const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])
log('VAPID_PUBLIC_KEY=' + publicKey.toString('base64url'))
log('VAPID_PRIVATE_KEY=' + jwk.d)
