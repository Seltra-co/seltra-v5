// Creates the Seltra Pro recurring products in Bachs (sandbox or live, chosen by BACHS_SECRET_KEY) and prints
// the env lines. Idempotent by product metadata: re-running reuses existing products.
import 'dotenv/config'

const key = process.env.BACHS_SECRET_KEY
if (!key) throw new Error('BACHS_SECRET_KEY is not set')
const base = process.env.BACHS_API_BASE || (key.startsWith('sk_live_') ? 'https://api.bachs.io' : 'https://sandbox-api.bachs.io')
const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' }

async function call(method, path, body, idem) {
  const res = await fetch(base + path, { method, headers: { ...headers, ...(idem ? { 'Idempotency-Key': idem } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${json.error_code ?? ''} ${json.detail ?? ''}`)
  return json
}

const wanted = [
  { env: 'BACHS_PRO_MONTHLY_PRODUCT_ID', tag: 'seltra_pro_monthly', name: 'Seltra Pro Plan', amount: '15.00', interval: 'month' },
  { env: 'BACHS_PRO_YEARLY_PRODUCT_ID', tag: 'seltra_pro_yearly', name: 'Seltra Pro Plan (Yearly)', amount: '144.00', interval: 'year' },
]

const existing = await call('GET', '/v1/products?limit=100').catch(() => ({}))
const list = existing.data ?? existing.items ?? existing.products ?? []
for (const w of wanted) {
  const found = list.find((p) => p.metadata?.seltra_tag === w.tag && p.status !== 'archived')
  const product = found ?? await call('POST', '/v1/products', {
    name: w.name,
    description: 'Seltra Pro: 3 projects, custom domains, more credits.',
    price: { currency: 'USD', price_type: 'fixed', amount: w.amount },
    billing_cycle: { interval: w.interval, frequency: 1 },
    metadata: { seltra_tag: w.tag },
  }, `seltra-setup-${w.tag}`)
  console.log(`${w.env}=${product.id ?? product.product_id}`)
}
