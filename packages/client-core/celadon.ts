import { paths } from './celadon-data'

type Gradient = { addColorStop(offset: number, color: string): void }

// The common subset of WeChat Canvas 2D and the browser canvas.
export interface ChartContext {
  fillStyle: unknown
  strokeStyle: unknown
  lineJoin: string
  lineCap: string
  lineWidth: number
  createRadialGradient(x: number, y: number, r: number, x2: number, y2: number, r2: number): Gradient
  createLinearGradient(x: number, y: number, x2: number, y2: number): Gradient
  fillRect(x: number, y: number, width: number, height: number): void
  save(): void
  restore(): void
  translate(x: number, y: number): void
  scale(x: number, y: number): void
  beginPath(): void
  closePath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number): void
  fill(): void
  stroke(): void
}

function decode(encoded: string) {
  let i = 0
  function delta() {
    let n = 0, shift = 0, digit: number
    do {
      digit = encoded.charCodeAt(i++) - 63
      n |= (digit & 31) << shift
      shift += 5
    } while (digit >= 32)
    return (n & 1 ? ~(n >>> 1) : n >>> 1) / 16
  }
  const xy: number[] = []
  let x = 0, y = 0, area = 0
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  while (i < encoded.length) {
    const dx = delta(), dy = delta()
    area += x * dy - y * dx
    x += dx
    y += dy
    xy.push(x, y)
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  area += x * xy[1]! - y * xy[0]!
  return { xy, left, right, top, bottom, area: Math.abs(area) / 2 }
}
type Shape = ReturnType<typeof decode>
const layers: Partial<Record<keyof typeof paths, Shape[]>> = {}

function gradient(g: Gradient, stops: [number, string][]) {
  for (const [offset, color] of stops) g.addColorStop(offset, color)
  return g
}

export interface MapView { scale: number; offsetX: number; offsetY: number }

export function drawCeladon(ctx: ChartContext, width: number, height: number, view: MapView) {
  const { scale: k, offsetX, offsetY } = view
  const x0 = -offsetX/k, y0 = -offsetY/k, x1 = x0 + width/k, y1 = y0 + height/k
  ctx.save()
  ctx.translate(offsetX, offsetY)
  ctx.scale(k, k)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  ctx.fillStyle = gradient(ctx.createRadialGradient(1141, 649, 237, 1141, 649, 1575), [
    [0,'#cae8ce'], [.22,'#b9dec6'], [.37,'#a4d3bc'], [.53,'#84c1ab'],
    [.7,'#60ab98'], [.87,'#449684'], [1,'#358978'],
  ])
  ctx.fillRect(x0, y0, width/k, height/k)
  // Two separated, fading currents in open water. All strokes use screen pixels.
  ctx.strokeStyle = gradient(ctx.createLinearGradient(1730, 0, 2390, 0), [
    [0,'#fff0b800'], [.54,'#ffebac9c'], [1,'#ffe9ac00'],
  ])
  ctx.lineWidth = .55/k
  ctx.beginPath()
  ctx.moveTo(1750, 1210)
  ctx.bezierCurveTo(1930, 890, 2230, 1200, 2380, 565)
  ctx.moveTo(1750, 1270)
  ctx.bezierCurveTo(1930, 950, 2230, 1260, 2380, 625)
  ctx.stroke()

  // Skip subpixel detail at overview scale, then round the joins without moving endpoints.
  function trace(shape: Shape, closed: boolean) {
    const { xy, left, right, top, bottom, area } = shape
    if (right < x0 || left > x1 || bottom < y0 || top > y1) return
    if (closed && area*k*k < 1.2) return
    const last = xy.length - 2
    let x = xy[0]!, y = xy[1]!
    const minStep2 = 1.4 / (k*k)
    if (closed) ctx.moveTo((x + xy[last]!)/2, (y + xy[last+1]!)/2)
    else ctx.moveTo(x, y)
    for (let i = 2; i <= last; i += 2) {
      const a = xy[i]!, b = xy[i+1]!
      if (i < last && (a-x)**2 + (b-y)**2 < minStep2) continue
      ctx.quadraticCurveTo(x, y, (x+a)/2, (y+b)/2)
      x = a
      y = b
    }
    if (closed) {
      ctx.quadraticCurveTo(x, y, (x+xy[0]!)/2, (y+xy[1]!)/2)
      ctx.closePath()
    } else ctx.lineTo(x, y)
  }
  function layer(name: keyof typeof paths) {
    return layers[name] ??= paths[name].split('!').map(decode)
  }
  const land = layer('land')
  const paper = gradient(ctx.createRadialGradient(1264, 972, 319, 1264, 972, 1275), [
    [0,'#fef8ec'], [.38,'#fdf6e8'], [.7,'#fcf0da'], [1,'#fae5c8'],
  ])
  ctx.beginPath()
  for (const island of land) trace(island, true)
  ctx.fillStyle = paper
  ctx.fill()

  // Never outline small islands or tiny projected shapes, even at maximum zoom.
  ctx.beginPath()
  for (const island of land) {
    if (island.area >= 800 && island.area*k*k > 380) trace(island, true)
  }
  ctx.strokeStyle = '#bf9147bc'
  ctx.lineWidth = .8/k
  ctx.stroke()

  ctx.beginPath()
  for (const lake of layer('lakes')) trace(lake, true)
  ctx.fillStyle = '#a0ccb2'
  ctx.fill()
  for (const name of ['streams', 'rivers'] as const) {
    ctx.beginPath()
    for (const line of layer(name)) trace(line, false)
    ctx.strokeStyle = name === 'rivers' ? '#68ad8ace' : '#81b79c99'
    ctx.lineWidth = (name === 'rivers' ? 1.05 : .7)/k
    ctx.stroke()
  }
  ctx.restore()
}
