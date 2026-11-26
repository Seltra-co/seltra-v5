import EmbeddedPostgres from 'embedded-postgres'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const port = 55432
const pg = new EmbeddedPostgres({
  databaseDir: path.join(root, '.data', 'postgres'),
  user: 'seltra',
  password: 'seltra_local_only',
  port,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
})

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

try {
  await pg.initialise()
} catch (error) {
  const message = messageOf(error)
  if (!/already|exist|initiali/i.test(message)) throw error
  console.log('Postgres data directory is already initialised.')
}

await pg.start()

try {
  await pg.createDatabase('seltra_local')
  console.log('Created database seltra_local.')
} catch (error) {
  const message = messageOf(error)
  if (!/already exists/i.test(message)) throw error
  console.log('Database seltra_local already exists.')
}

console.log(`Postgres listening on 127.0.0.1:${port}`)
await new Promise(() => {})
