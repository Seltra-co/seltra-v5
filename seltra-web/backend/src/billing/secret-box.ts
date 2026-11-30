import { ServiceUnavailableException } from '@nestjs/common'
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'

// Small authenticated-encryption box for secrets we must hold briefly or opaquely (transfer auth codes, saved-card
// tokens). AES-256-GCM, key derived from DOMAIN_SECRET_KEY. Never logged.
function secret() {
  const value = process.env.DOMAIN_SECRET_KEY || process.env.ENGINE_KEY_ENCRYPTION_SECRET || process.env.JWT_SECRET
  if (!value) throw new ServiceUnavailableException('This feature is not available right now.')
  return value
}
const key = () => createHash('sha256').update(`domain-auth-code:${secret()}`).digest()

export function sealSecret(plain: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString('base64')).join('.')
}

export function openSecret(sealed: string) {
  const [iv, tag, body] = sealed.split('.').map((p) => Buffer.from(p, 'base64'))
  const decipher = createDecipheriv('aes-256-gcm', key(), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
}

/** Keyed fingerprint: lets us de-duplicate a secret without being able to read it back. */
export function fingerprint(value: string) {
  return createHmac('sha256', createHash('sha256').update(`fingerprint:${secret()}`).digest()).update(value).digest('hex')
}
