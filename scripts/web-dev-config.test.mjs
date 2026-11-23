import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveCoreIntegrationEnv } from './web-dev-config.mjs'

const backendEnv = {
  CORE_TOKEN_SECRET: 't'.repeat(40),
  CORE_SERVICE_SECRET: 's'.repeat(40),
  NEST_INTERNAL_URL: 'http://127.0.0.1:3001/',
  DATABASE_URL: 'postgres://must-not-be-forwarded',
}

test('resolves only the Backend integration settings for v5-core', () => {
  assert.deepEqual(
    resolveCoreIntegrationEnv({ processEnv: {}, coreWebEnv: {}, backendEnv }),
    {
      CORE_TOKEN_SECRET: backendEnv.CORE_TOKEN_SECRET,
      CORE_SERVICE_SECRET: backendEnv.CORE_SERVICE_SECRET,
      NEST_INTERNAL_URL: backendEnv.NEST_INTERNAL_URL,
    },
  )
})

test('uses explicit Core URL settings but rejects mismatched Backend secrets', () => {
  assert.equal(
    resolveCoreIntegrationEnv({
      processEnv: { NEST_INTERNAL_URL: 'http://localhost:3001' },
      coreWebEnv: {},
      backendEnv,
    }).NEST_INTERNAL_URL,
    'http://localhost:3001',
  )

  assert.throws(
    () => resolveCoreIntegrationEnv({
      processEnv: {},
      coreWebEnv: { CORE_TOKEN_SECRET: 'x'.repeat(40) },
      backendEnv,
    }),
    /CORE_TOKEN_SECRET.*must match/,
  )
})

test('fails early when the integrated launcher lacks a required setting', () => {
  assert.throws(
    () => resolveCoreIntegrationEnv({
      processEnv: {},
      coreWebEnv: {},
      backendEnv: { ...backendEnv, NEST_INTERNAL_URL: '' },
    }),
    /NEST_INTERNAL_URL/,
  )
})

test('rejects unsafe or non-base Backend URLs', () => {
  assert.throws(
    () => resolveCoreIntegrationEnv({
      processEnv: { NEST_INTERNAL_URL: 'http://user:password@localhost:3001' },
      coreWebEnv: {},
      backendEnv,
    }),
    /without credentials/,
  )
})
