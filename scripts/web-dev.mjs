import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { resolveCoreIntegrationEnv } from './web-dev-config.mjs'

// This file lives in <workspace>/scripts; service paths are workspace-relative.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const logDir = path.join(root, '.logs')
const npmCli = process.env.npm_execpath
if (!npmCli) throw new Error('Run web:dev through npm so its package runner can be located.')

const backendRoot = path.join(root, 'seltra-web', 'backend')
const coreRoot = path.join(root, 'seltra-web', 'core')
const backendRequire = createRequire(path.join(backendRoot, 'package.json'))
const { parse: parseDotenv } = backendRequire('dotenv')
const readEnvFile = (file) => fs.existsSync(file) ? parseDotenv(fs.readFileSync(file, 'utf8')) : {}
const coreIntegrationEnv = resolveCoreIntegrationEnv({
  processEnv: process.env,
  coreWebEnv: readEnvFile(path.join(coreRoot, '.env.web')),
  backendEnv: readEnvFile(path.join(backendRoot, '.env')),
})

fs.mkdirSync(logDir, { recursive: true })

// Stable mode (`npm run web:dev:stable`, or `--stable`) runs the Backend from a fresh build with no
// file watcher, so a source edit cannot restart it in the middle of a long run or a manual test.
// It builds first so the prebuilt dist is never silently older than the source; pass `--no-build`
// to skip that. SELTRA_BACKEND_SCRIPT=start is still honoured for compatibility.
const args = process.argv.slice(2)
const stable = args.includes('--stable') || process.env.SELTRA_BACKEND_SCRIPT === 'start'
if (stable && !args.includes('--no-build')) {
  process.stdout.write('[web:dev] stable mode: building the Backend before starting (no file watcher)\n')
  const build = spawnSync(process.execPath, [npmCli, 'run', 'build'], { cwd: backendRoot, stdio: 'inherit', windowsHide: true })
  if (build.status !== 0) {
    process.stderr.write('[web:dev] Backend build failed; not starting.\n')
    process.exit(build.status ?? 1)
  }
} else if (stable) {
  process.stdout.write('[web:dev] stable mode: using the existing Backend dist (--no-build); it may be older than the source\n')
}
const services = [
  { name: 'next', cwd: path.join(root, 'seltra-web', 'frontend'), script: 'dev' },
  { name: 'core', cwd: coreRoot, script: 'web:dev' },
  { name: 'backend', cwd: backendRoot, script: stable ? 'start' : 'dev' },
]
const children = []
const redact = (text) => text
  .replace(/("(?:authorization|cookie|[^"\s]*(?:secret|token|api.?key|password|credential)[^"\s]*)"\s*:\s*)"(?:\\.|[^"\\])*"/gi, '$1"[redacted]"')
  .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
  .replace(/\b([A-Z0-9_]*(?:SECRET|TOKEN|API_KEY|DATABASE_URL|PASSWORD|CREDENTIAL)[A-Z0-9_]*)=([^\s]+)/gi, '$1=[redacted]')
  .replace(/\b(?:sk_seltra_[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,})\b/g, '[redacted]')

function recordLine(service, stream, rawLine) {
  const line = redact(rawLine)
  let parsed
  try { parsed = JSON.parse(line) } catch { parsed = undefined }
  const record = parsed?.service && parsed?.timestamp
    ? line
    : JSON.stringify({ timestamp: new Date().toISOString(), service, requestId: parsed?.requestId ?? parsed?.request_id ?? parsed?.traceId ?? randomUUID(), message: line })
  stream.write(record + '\n')
  process.stdout.write(record + '\n')
}

function tee(service, source, stream) {
  let buffered = ''
  source.setEncoding('utf8')
  source.on('data', (chunk) => {
    buffered += chunk
    const lines = buffered.split(/\r?\n/)
    buffered = lines.pop() ?? ''
    for (const line of lines) if (line) recordLine(service, stream, line)
  })
  source.on('end', () => { if (buffered) recordLine(service, stream, buffered) })
}

for (const service of services) {
  const output = fs.createWriteStream(path.join(logDir, `${service.name}.log`), { flags: 'a' })
  const child = spawn(process.execPath, [npmCli, 'run', service.script], {
    cwd: service.cwd,
    env: service.name === 'core' ? { ...process.env, ...coreIntegrationEnv } : process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  })
  children.push({ ...service, child, output })
  tee(service.name, child.stdout, output)
  tee(service.name, child.stderr, output)
}

// Next compiles each route the first time it is requested. A browser that opens the dashboard right after a restart
// pays for that compile (the page freezes, then reloads and loses the first message). Request the routes once here,
// as soon as Next answers, so the compile happens before anyone opens the page.
async function warmFrontend() {
  const base = process.env.WEB_DEV_FRONTEND_URL || 'http://localhost:3000'
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const deadline = Date.now() + 180_000
  while (Date.now() < deadline && !stopping) {
    try { await fetch(base + '/', { redirect: 'manual', signal: AbortSignal.timeout(5000) }); break } catch { await wait(1000) }
  }
  for (const route of ['/dashboard', '/login', '/']) {
    if (stopping) return
    try { await fetch(base + route, { redirect: 'manual', signal: AbortSignal.timeout(120_000) }) } catch { /* the route will compile on first visit instead */ }
  }
  if (!stopping) process.stdout.write('[web:dev] frontend routes warmed\n')
}

let stopping = false
function stopAll() {
  if (stopping) return
  stopping = true
  for (const { child } of children) {
    if (child.exitCode !== null || child.killed) continue
    if (process.platform === 'win32' && child.pid) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else if (child.pid) { try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill('SIGTERM') } }
  }
  for (const { output } of children) output.end()
}

process.once('SIGINT', stopAll)
process.once('SIGTERM', stopAll)
void warmFrontend()
await Promise.race(children.map(({ child }) => new Promise((resolve) => child.once('exit', (code) => resolve(code ?? 1)))))
stopAll()
