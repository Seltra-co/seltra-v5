import assert from 'node:assert/strict'
import test from 'node:test'
import { dashboardPreferencesKey, dismissFinishNotify, enableFinishNotify, isFinishNotifyDismissed, isFinishNotifyEnabled, setFinishNotifyEnabled } from './finish-notify.ts'

const memory = (initial = {}) => { const data = { ...initial }; return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v }, data } }

test('uses the same preference key and `notifyChat` flag as the Settings switch', () => {
  const store = memory({ [dashboardPreferencesKey('u1')]: JSON.stringify({ workLabel: 'Other', appearance: { zoom: 100 } }) })
  assert.equal(isFinishNotifyEnabled(store, 'u1'), false)
  setFinishNotifyEnabled(store, 'u1', true)
  assert.equal(isFinishNotifyEnabled(store, 'u1'), true)
  // Other saved preferences are kept.
  assert.deepEqual(JSON.parse(store.data[dashboardPreferencesKey('u1')]).appearance, { zoom: 100 })
  assert.equal(dashboardPreferencesKey(undefined), 'seltra:dashboard-preferences')
})

test('opt-in asks for permission only when needed and only enables on grant', async () => {
  const granted = { permission: 'default', requestPermission: async () => 'granted' }
  const store = memory()
  assert.equal(await enableFinishNotify(store, 'u1', { Notification: granted }), 'enabled')
  assert.equal(isFinishNotifyEnabled(store, 'u1'), true)

  const denied = memory()
  assert.equal(await enableFinishNotify(denied, 'u1', { Notification: { permission: 'default', requestPermission: async () => 'denied' } }), 'denied')
  assert.equal(isFinishNotifyEnabled(denied, 'u1'), false)

  let asked = false
  const already = memory()
  await enableFinishNotify(already, 'u1', { Notification: { permission: 'granted', requestPermission: async () => { asked = true; return 'granted' } } })
  assert.equal(asked, false)

  assert.equal(await enableFinishNotify(memory(), 'u1', {}), 'unsupported')
})

test('corrupt saved preferences do not throw and read as off; dismissal is remembered', () => {
  const store = memory({ [dashboardPreferencesKey('u1')]: '{oops' })
  assert.equal(isFinishNotifyEnabled(store, 'u1'), false)
  setFinishNotifyEnabled(store, 'u1', true)
  assert.equal(isFinishNotifyEnabled(store, 'u1'), true)
  assert.equal(isFinishNotifyDismissed(store), false)
  dismissFinishNotify(store)
  assert.equal(isFinishNotifyDismissed(store), true)
})
