// Generates original Lottie animations for the dashboard icons from the lucide-react icon geometry.
// Run: node scripts/generate-nav-lottie.mjs   (writes lib/lottie/nav-icons.generated.ts)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import svgpath from 'svgpath'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const iconsDir = join(root, 'node_modules/lucide-react/dist/esm/icons')

function loadNodes(file) {
  let text = readFileSync(join(iconsDir, `${file}.js`), 'utf8')
  const alias = text.match(/export \{ default \} from '\.\/([\w-]+)\.js'/)
  if (alias) return loadNodes(alias[1])
  const start = text.indexOf('createLucideIcon(')
  const arrayStart = text.indexOf('[', start)
  const arrayEnd = text.lastIndexOf(']);')
  return new Function(`return ${text.slice(arrayStart, arrayEnd + 1)}`)()
}

const num = (value) => Number.parseFloat(value)
const staticValue = (k) => ({ a: 0, k })
const ease = { i: { x: [0.4], y: [1] }, o: { x: [0.6], y: [0] } }

function keyframes(frames, values) {
  return {
    a: 1,
    k: frames.map((t, index) => (index === frames.length - 1
      ? { t, s: values[index] }
      : { t, s: values[index], ...ease })),
  }
}

// --- geometry -> Lottie shapes -------------------------------------------------------------
function pathToShapes(d) {
  const shapes = []
  let vertices = []
  let inT = []
  let outT = []
  let closed = false
  let current = [0, 0]
  let start = [0, 0]
  const flush = () => {
    if (vertices.length > 1) {
      if (closed && vertices.length > 2) {
        const first = vertices[0]
        const last = vertices[vertices.length - 1]
        if (Math.abs(first[0] - last[0]) < 1e-6 && Math.abs(first[1] - last[1]) < 1e-6) {
          inT[0] = inT[inT.length - 1]
          vertices.pop(); inT.pop(); outT.pop()
        }
      }
      shapes.push({ ty: 'sh', ks: staticValue({ c: closed, v: vertices, i: inT, o: outT }) })
    }
    vertices = []; inT = []; outT = []; closed = false
  }
  const lineTo = (x, y) => { vertices.push([x, y]); inT.push([0, 0]); outT.push([0, 0]); current = [x, y] }
  const cubicTo = (c1x, c1y, c2x, c2y, x, y) => {
    outT[outT.length - 1] = [c1x - current[0], c1y - current[1]]
    vertices.push([x, y]); inT.push([c2x - x, c2y - y]); outT.push([0, 0]); current = [x, y]
  }
  svgpath(d).abs().unarc().unshort().iterate((segment) => {
    const [cmd, ...a] = segment
    if (cmd === 'M') { flush(); lineTo(a[0], a[1]); start = [a[0], a[1]] }
    else if (cmd === 'L') lineTo(a[0], a[1])
    else if (cmd === 'H') lineTo(a[0], current[1])
    else if (cmd === 'V') lineTo(current[0], a[0])
    else if (cmd === 'C') cubicTo(a[0], a[1], a[2], a[3], a[4], a[5])
    else if (cmd === 'Q') {
      const [qx, qy, x, y] = a
      cubicTo(current[0] + (2 / 3) * (qx - current[0]), current[1] + (2 / 3) * (qy - current[1]), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y)
    } else if (cmd === 'Z') { closed = true; current = start }
  })
  flush()
  return shapes
}

function elementToShapes([tag, attrs]) {
  if (tag === 'path') return pathToShapes(attrs.d)
  if (tag === 'circle') return [{ ty: 'el', p: staticValue([num(attrs.cx), num(attrs.cy)]), s: staticValue([num(attrs.r) * 2, num(attrs.r) * 2]) }]
  if (tag === 'ellipse') return [{ ty: 'el', p: staticValue([num(attrs.cx), num(attrs.cy)]), s: staticValue([num(attrs.rx) * 2, num(attrs.ry) * 2]) }]
  if (tag === 'rect') {
    const x = num(attrs.x ?? 0); const y = num(attrs.y ?? 0); const w = num(attrs.width); const h = num(attrs.height)
    return [{ ty: 'rc', p: staticValue([x + w / 2, y + h / 2]), s: staticValue([w, h]), r: staticValue(num(attrs.rx ?? 0)) }]
  }
  if (tag === 'line') return pathToShapes(`M${attrs.x1} ${attrs.y1}L${attrs.x2} ${attrs.y2}`)
  if (tag === 'polyline') return pathToShapes(`M${attrs.points}`.replace(/\s+/g, ' '))
  if (tag === 'polygon') return pathToShapes(`M${attrs.points}Z`.replace(/\s+/g, ' '))
  return []
}

// --- motion presets (frames at 30fps, 24 frames = 0.8s) ----------------------------------------
const FRAMES = [0, 6, 12, 18, 24]
const presets = {
  sway:   { p: [[0, 0], [-2, 0], [2, 0], [-1, 0], [0, 0]] },
  lift:   { p: [[0, 0], [0, -3], [0, 0.5], [0, -1], [0, 0]] },
  wiggle: { r: [0, -14, 10, -4, 0] },
  pop:    { s: [100, 118, 108, 104, 100], p: [[0, 0], [0, -1], [0, 0], [0, 0], [0, 0]] },
  rise:   { p: [[0, 0], [2, -3], [1, -1], [0, 0], [0, 0]], s: [100, 108, 104, 100, 100] },
  beat:   { s: [100, 120, 96, 110, 100] },
  ring:   { r: [0, 16, -14, 9, 0] },
  tilt:   { r: [0, -14, 6, -2, 0], s: [100, 112, 105, 101, 100] },
}

function transform(preset, extra = {}) {
  const p = preset.p ?? FRAMES.map(() => [0, 0])
  const r = preset.r ?? FRAMES.map(() => 0)
  const s = preset.s ?? FRAMES.map(() => 100)
  return {
    o: staticValue(100),
    r: keyframes(FRAMES, r.map((value) => [value])),
    p: keyframes(FRAMES, p.map(([x, y]) => [12 + x, 12 + y, 0])),
    a: staticValue([12, 12, 0]),
    s: keyframes(FRAMES, s.map((value) => [value, value, 100])),
    ...extra,
  }
}

function layer(index, name, shapes, ks) {
  const stroke = { ty: 'st', c: staticValue([1, 1, 1, 1]), o: staticValue(100), w: staticValue(2), lc: 2, lj: 2, ml: 4, nm: 'Stroke' }
  const groupTransform = { ty: 'tr', p: staticValue([0, 0]), a: staticValue([0, 0]), s: staticValue([100, 100]), r: staticValue(0), o: staticValue(100), sk: staticValue(0), sa: staticValue(0) }
  return { ddd: 0, ind: index, ty: 4, nm: name, sr: 1, ks, ao: 0, shapes: [{ ty: 'gr', it: [...shapes, stroke, groupTransform], nm: name }], ip: 0, op: FRAMES.at(-1), st: 0 }
}

function lottie(name, layers) {
  return { v: '5.7.0', fr: 30, ip: 0, op: FRAMES.at(-1), w: 24, h: 24, nm: name, ddd: 0, assets: [], layers }
}

function simpleIcon(name, file, presetName) {
  const shapes = loadNodes(file).flatMap(elementToShapes)
  return lottie(name, [layer(1, name, shapes, transform(presets[presetName]))])
}

// The globe: the frame stays, the meridian turns edge-on and back while the whole icon tilts.
function globeIcon() {
  const nodes = loadNodes('globe')
  const meridian = nodes.find(([tag, attrs]) => tag === 'path' && attrs.d.startsWith('M12 2a14.5'))
  const rest = nodes.filter((node) => node !== meridian).flatMap(elementToShapes)
  const turn = {
    o: staticValue(100), r: staticValue(0), p: staticValue([12, 12, 0]), a: staticValue([12, 12, 0]),
    s: keyframes([0, 12, 24], [[100, 100, 100], [4, 100, 100], [100, 100, 100]]),
  }
  return lottie('globe', [
    layer(1, 'meridian', elementToShapes(meridian), turn),
    layer(2, 'frame', rest, transform(presets.tilt)),
  ])
}

const icons = {
  home: simpleIcon('agent', 'user-round', 'sway'),
  mission: simpleIcon('dashboard', 'house', 'lift'),
  store: simpleIcon('store', 'store', 'lift'),
  orders: simpleIcon('orders', 'shopping-bag', 'wiggle'),
  products: simpleIcon('products', 'package', 'pop'),
  invoices: simpleIcon('invoices', 'file-text', 'sway'),
  sales: simpleIcon('sales', 'trending-up', 'rise'),
  payments: simpleIcon('payments', 'wallet', 'wiggle'),
  customers: simpleIcon('customers', 'users', 'beat'),
  analytics: simpleIcon('analytics', 'chart-column', 'rise'),
  marketing: simpleIcon('marketing', 'megaphone', 'ring'),
  globe: globeIcon(),
}

mkdirSync(join(root, 'lib/lottie'), { recursive: true })
writeFileSync(
  join(root, 'lib/lottie/nav-icons.generated.ts'),
  `// Generated by scripts/generate-nav-lottie.mjs — original Lottie animations built from the lucide icon geometry. Do not edit by hand.\n/* eslint-disable */\nexport const NAV_LOTTIE: Record<string, unknown> = ${JSON.stringify(icons)}\n`,
)
console.log(`wrote ${Object.keys(icons).length} icons`)
