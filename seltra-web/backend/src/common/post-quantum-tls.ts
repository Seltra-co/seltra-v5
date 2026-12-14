import * as tls from 'node:tls'

/**
 * Key-exchange groups for every TLS connection this process opens (payments, email, storage, AI providers, Core).
 * Hybrid X25519 + ML-KEM-768 comes first, so a recorded session cannot be decrypted later by a quantum computer
 * ("harvest now, decrypt later"). X25519 and P-256 stay in the list as the classical fallback for peers that do not
 * support ML-KEM yet. Needs Node 24+ (OpenSSL 3.5); on older runtimes the default list is left untouched.
 */
export const HYBRID_KEY_EXCHANGE_GROUPS = 'X25519MLKEM768:X25519:P-256:P-384'

export function preferHybridKeyExchange(groups = HYBRID_KEY_EXCHANGE_GROUPS): 'hybrid' | 'classical' {
  try {
    tls.createSecureContext({ ecdhCurve: groups })
  } catch {
    return 'classical'
  }
  // Documented as settable; the typings mark it read-only.
  ;(tls as { DEFAULT_ECDH_CURVE: string }).DEFAULT_ECDH_CURVE = groups
  return 'hybrid'
}
