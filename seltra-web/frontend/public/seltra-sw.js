// Seltra notification worker. It only shows desktop notifications and brings the dashboard tab forward when one is clicked.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find((client) => 'focus' in client)
    if (existing) return existing.focus()
    return self.clients.openWindow('/dashboard')
  })())
})
