# Post-quantum migration plan

Goal: no Seltra traffic recorded today can be decrypted by a future quantum computer ("harvest now, decrypt later"), without breaking any client that cannot speak post-quantum yet.

## Approach

1. **Inventory** — see CBOM.md. Every place we encrypt, sign, hash or exchange keys, in code, infrastructure and vendors.
2. **Prioritise key exchange.** Recorded TLS sessions are the only thing an attacker can harvest today. Signatures (certificates, JWTs) can only be forged in real time, so they wait for vendors.
3. **Hybrid, never pure PQ.** X25519MLKEM768 combines classical X25519 with ML-KEM-768 (FIPS 203). The session is safe if either holds. Clients without ML-KEM fall back to X25519 automatically.
4. **Verify, do not assume.** Each step is confirmed with a TLS probe that reports the negotiated group.

## Status (2026-12-14)

| Step | Status |
|---|---|
| Public hosts (seltra.co, commerce, api, stores) negotiate X25519MLKEM768 | Done (vendor edge) |
| Backend outbound TLS prefers hybrid groups, classical fallback | Done: `backend/src/common/post-quantum-tls.ts`, logged at boot |
| Backend runtime has ML-KEM (Node 24, OpenSSL 3.5) | Done: `engines` pinned; confirm Render log shows `hybrid` after deploy |
| Cloudflare → origin post-quantum | Manual: dashboard setting (CLOUDFLARE-HARDENING.md) |
| Prisma → Neon | Open: Prisma engine uses its own TLS. Revisit when Prisma or Neon supports hybrid groups |
| Certificates / signatures (ML-DSA) | Waiting on vendors; no action |

## How to verify

Run with Node 24 or newer:

```js
const tls = require('node:tls')
const s = tls.connect({ host: 'api.seltra.co', port: 443, servername: 'api.seltra.co', ecdhCurve: 'X25519MLKEM768' }, () => {
  console.log(s.getProtocol(), s.getEphemeralKeyInfo()); s.end()
})
```

A result of `TLSv1.3` with name `X25519MLKEM768` means the host is ready. Also usable: an online checker such as "is my website post-quantum".

## Rules for new code

- Never pin TLS groups to classical only; leave `tls.DEFAULT_ECDH_CURVE` as set at boot.
- New symmetric encryption: AES-256-GCM or ChaCha20-Poly1305 with 256-bit keys.
- New MACs: HMAC-SHA256 or stronger, compared with `timingSafeEqual`.
- New vendors must support TLS 1.3; record them in CBOM.md.
