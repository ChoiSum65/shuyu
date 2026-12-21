import {
  MAP_WORLD_HEIGHT,
  MAP_WORLD_WIDTH,
  advance,
  buildRouteLegs,
  cityCoordinate,
  cycle,
  sampleBoatPoint,
  type Book,
  type RouteLeg,
} from '@shuyu/client-core'

export interface MapCamera {
  zoom: number
  panX: number
  panY: number
}

export interface HitTarget {
  kind: 'station' | 'city'
  city: string
  stationIndex: number
  x: number
  y: number
  radius: number
}

export interface ViewportTransform {
  scale: number
  offsetX: number
  offsetY: number
  toScreen(wx: number, wy: number): [number, number]
}

export function clampZoom(z: number): number {
  return Math.max(0.8, Math.min(2.9, z))
}

export function clampPan(value: number, zoom: number, limitBase: number): number {
  const max = limitBase * Math.max(1, zoom)
  return Math.max(-max, Math.min(max, value))
}

export function computeViewportTransform(
  width: number,
  height: number,
  focusCities: readonly string[],
  camera: MapCamera,
): ViewportTransform {
  const coords = (focusCities.length ? focusCities : ['杭州']).map(c => cityCoordinate(c))
  const xs = coords.map(p => p[0])
  const ys = coords.map(p => p[1])
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const spanX = Math.max(1, maxX - minX)
  const spanY = Math.max(1, maxY - minY)

  const baseScale =
    focusCities.length <= 1 || (maxX - minX < 10 && maxY - minY < 10)
      ? 0.56
      : Math.max(0.22, Math.min(0.84, Math.min((width - 124) / spanX, (height - 86) / spanY)))

  const scale = baseScale * clampZoom(camera.zoom)
  const offsetX = width / 2 - 10 - cx * scale + camera.panX
  const offsetY = height / 2 + 4 - cy * scale + camera.panY

  return {
    scale,
    offsetX,
    offsetY,
    toScreen(wx: number, wy: number): [number, number] {
      return [wx * scale + offsetX, wy * scale + offsetY]
    },
  }
}

export class PlaybackController {
  userPaused = false
  progress = 0
  private readonly blockers = new Set<string>()
  private lastTickMs = 0
  private readonly frameIntervals: number[] = []

  setBlocker(reason: string, active: boolean): void {
    if (active) {
      this.blockers.add(reason)
      this.lastTickMs = 0
    } else {
      this.blockers.delete(reason)
      if (!this.isBlocked()) {
        this.lastTickMs = 0
      }
    }
  }

  hasBlocker(reason: string): boolean {
    return this.blockers.has(reason)
  }

  isBlocked(): boolean {
    return this.userPaused || this.blockers.size > 0
  }

  toggleUserPause(): boolean {
    this.userPaused = !this.userPaused
    this.lastTickMs = 0
    return this.userPaused
  }

  resetProgress(): void {
    this.progress = 0
    this.lastTickMs = 0
  }

  step(nowMs: number, segments: number): { progress: number; finished: boolean; advanced: boolean } {
    if (this.isBlocked()) {
      this.lastTickMs = 0
      return { progress: this.progress, finished: false, advanced: false }
    }
    if (this.lastTickMs === 0) {
      this.lastTickMs = nowMs
      return { progress: this.progress, finished: false, advanced: false }
    }
    const rawDelta = Math.max(0, nowMs - this.lastTickMs)
    this.lastTickMs = nowMs
    if (rawDelta > 0 && rawDelta < 500) {
      this.frameIntervals.push(rawDelta)
      if (this.frameIntervals.length > 240) this.frameIntervals.shift()
    }
    const clampedDelta = Math.min(rawDelta, 80)
    const res = advance(this.progress, clampedDelta, segments)
    this.progress = res.progress
    return { progress: res.progress, finished: res.finished, advanced: true }
  }

  nextIndex(currentIndex: number, delta: number, length: number): number {
    return cycle(currentIndex, delta, length)
  }

  getFrameStats(): { samples: number; p50Ms: number; p95Ms: number; avgMs: number } {
    if (!this.frameIntervals.length) return { samples: 0, p50Ms: 0, p95Ms: 0, avgMs: 0 }
    const sorted = [...this.frameIntervals].sort((a, b) => a - b)
    const p50 = sorted[Math.floor(sorted.length * 0.5)] || 0
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0
    const avg = sorted.reduce((a, b) => a + b, 0) / sorted.length
    return {
      samples: sorted.length,
      p50Ms: Number(p50.toFixed(2)),
      p95Ms: Number(p95.toFixed(2)),
      avgMs: Number(avg.toFixed(2)),
    }
  }
}

export function hitTestMap(targets: readonly HitTarget[], x: number, y: number): HitTarget | null {
  let best: HitTarget | null = null
  let bestDist = Infinity
  for (const t of targets) {
    const d = Math.hypot(x - t.x, y - t.y)
    if (d <= t.radius && d < bestDist) {
      best = t
      bestDist = d
    }
  }
  return best
}

interface PlacedRect {
  x: number
  y: number
  hw: number
  hh: number
}

export interface MapGradient {
  addColorStop(offset: number, color: string): void
}

export interface MapCanvasContext2D {
  fillStyle: string | MapGradient
  strokeStyle: string | MapGradient
  lineWidth: number
  lineCap: string
  lineJoin: string
  globalAlpha: number
  font: string
  textAlign: string
  textBaseline: string
  clearRect(x: number, y: number, w: number, h: number): void
  fillRect(x: number, y: number, w: number, h: number): void
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): MapGradient
  save(): void
  restore(): void
  beginPath(): void
  closePath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, start: number, end: number): void
  stroke(): void
  fill(): void
  setLineDash(segments: number[]): void
  strokeText(text: string, x: number, y: number): void
  fillText(text: string, x: number, y: number): void
  translate(x: number, y: number): void
  rotate(angle: number): void
  scale(x: number, y: number): void
  drawImage(image: unknown, dx: number, dy: number, dw: number, dh: number): void
}

export interface DrawHarborMapInput {
  ctx: MapCanvasContext2D
  width: number
  height: number
  book: Book
  allCities: readonly string[]
  selectedTown: string
  selectedStation: number
  progress: number
  camera: MapCamera
  terrainImage: unknown | null
  nowMs: number
  reducedMotion: boolean
}

function drawQuadSegmentPartial(
  ctx: MapCanvasContext2D,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
  ratio: number,
): void {
  const t = Math.max(0, Math.min(1, ratio))
  if (t <= 0) return
  if (t >= 1) {
    ctx.moveTo(x1, y1)
    ctx.quadraticCurveTo(cx, cy, x2, y2)
    return
  }
  // Subdivide quadratic Bezier at parameter t via de Casteljau's algorithm.
  const qx = x1 + (cx - x1) * t
  const qy = y1 + (cy - y1) * t
  const rx = cx + (x2 - cx) * t
  const ry = cy + (y2 - cy) * t
  const px = qx + (rx - qx) * t
  const py = qy + (ry - qy) * t
  ctx.moveTo(x1, y1)
  ctx.quadraticCurveTo(qx, qy, px, py)
}

function drawPaperBoat(
  ctx: MapCanvasContext2D,
  x: number,
  y: number,
  nowMs: number,
  reducedMotion: boolean,
): void {
  const bobY = reducedMotion ? 0 : Math.sin(nowMs / 380) * 2.2
  const tilt = reducedMotion ? 0 : Math.sin(nowMs / 460) * 0.055
  const ripple = reducedMotion ? 0.4 : (nowMs % 2000) / 2000

  ctx.save()
  ctx.translate(x, y + bobY)

  // Soft water ripple under hull
  ctx.save()
  ctx.beginPath()
  const rScale = 0.55 + ripple * 1.05
  ctx.ellipse(0, 6, 15 * rScale, 4.5 * rScale, 0, 0, Math.PI * 2)
  ctx.strokeStyle = `rgba(255, 255, 255, ${(1 - ripple) * 0.9})`
  ctx.lineWidth = 1.4
  ctx.stroke()
  ctx.restore()

  ctx.rotate(tilt)
  ctx.scale(0.86, 0.86)
  ctx.translate(-23, -24)

  // White crisp silhouette halo matching prototype boatSVG
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3.2
  ctx.strokeStyle = '#ffffff'
  ctx.fillStyle = '#ffffff'

  ctx.beginPath()
  ctx.moveTo(2, 14)
  ctx.lineTo(23, 19)
  ctx.lineTo(45, 14)
  ctx.lineTo(35, 29)
  ctx.lineTo(13, 29)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(9, 15)
  ctx.lineTo(23, 2)
  ctx.lineTo(38, 15)
  ctx.lineTo(23, 23)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()

  // Warm orange dual sails
  ctx.beginPath()
  ctx.moveTo(9, 15)
  ctx.lineTo(23, 2)
  ctx.lineTo(23, 21)
  ctx.closePath()
  ctx.fillStyle = '#ffbd6a'
  ctx.fill()

  ctx.beginPath()
  ctx.moveTo(23, 2)
  ctx.lineTo(39, 16)
  ctx.lineTo(23, 20)
  ctx.closePath()
  ctx.fillStyle = '#eb742d'
  ctx.fill()

  // Pine green folded hull
  ctx.beginPath()
  ctx.moveTo(2, 14)
  ctx.lineTo(23, 20)
  ctx.lineTo(45, 14)
  ctx.lineTo(35, 29)
  ctx.lineTo(13, 29)
  ctx.closePath()
  ctx.fillStyle = '#208770'
  ctx.fill()

  ctx.beginPath()
  ctx.moveTo(23, 20)
  ctx.lineTo(45, 14)
  ctx.lineTo(35, 29)
  ctx.lineTo(13, 29)
  ctx.closePath()
  ctx.fillStyle = '#0d5346'
  ctx.fill()

  ctx.restore()
}

function drawRoundedPill(
  ctx: MapCanvasContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  r: number,
): void {
  const x = cx - w / 2
  const y = cy - h / 2
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

export function drawHarborMap(input: DrawHarborMapInput): HitTarget[] {
  const {
    ctx,
    width,
    height,
    book,
    allCities,
    selectedTown,
    selectedStation,
    progress,
    camera,
    terrainImage,
    nowMs,
    reducedMotion,
  } = input

  ctx.clearRect(0, 0, width, height)

  // Base warm paper sea tone
  const bg = ctx.createLinearGradient(0, 0, 0, height)
  bg.addColorStop(0, '#f8f6ec')
  bg.addColorStop(0.55, '#eef1e6')
  bg.addColorStop(1, '#e7eee7')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, width, height)

  const routeCities = selectedTown ? [selectedTown] : book.stations.map(s => s.city)
  const vp = computeViewportTransform(width, height, routeCities, camera)

  // Terrain relief image (or graceful geometric contour fallback if image not ready)
  const bw = vp.scale * MAP_WORLD_WIDTH
  const bh = vp.scale * MAP_WORLD_HEIGHT
  if (terrainImage) {
    ctx.save()
    ctx.globalAlpha = 0.92
    ctx.drawImage(terrainImage, vp.offsetX, vp.offsetY, bw, bh)
    ctx.restore()
  } else {
    ctx.save()
    ctx.strokeStyle = 'rgba(130, 162, 144, 0.2)'
    ctx.lineWidth = 1
    for (let r = 40; r < Math.max(width, height); r += 48) {
      ctx.beginPath()
      ctx.ellipse(width * 0.48, height * 0.52, r * 1.4, r * 0.85, -0.15, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }

  // Subtle top vignette blending into banner area
  const topFade = ctx.createLinearGradient(0, 0, 0, 44)
  topFade.addColorStop(0, 'rgba(250, 249, 241, 0.95)')
  topFade.addColorStop(1, 'rgba(250, 249, 241, 0)')
  ctx.fillStyle = topFade
  ctx.fillRect(0, 0, width, 44)

  const legs: RouteLeg[] = selectedTown ? [] : buildRouteLegs(book.stations)
  const screenLegs = legs.map(leg => {
    const [x1, y1] = vp.toScreen(leg.x1, leg.y1)
    const [cx, cy] = vp.toScreen(leg.cx, leg.cy)
    const [x2, y2] = vp.toScreen(leg.x2, leg.y2)
    return { leg, x1, y1, cx, cy, x2, y2 }
  })

  // Draw route curves: white halo + orange dashed track + solid traced progress
  if (screenLegs.length) {
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    ctx.beginPath()
    for (const s of screenLegs) {
      ctx.moveTo(s.x1, s.y1)
      ctx.quadraticCurveTo(s.cx, s.cy, s.x2, s.y2)
    }
    ctx.strokeStyle = '#fffdf3'
    ctx.lineWidth = 5.4
    ctx.setLineDash([])
    ctx.stroke()

    ctx.beginPath()
    for (const s of screenLegs) {
      ctx.moveTo(s.x1, s.y1)
      ctx.quadraticCurveTo(s.cx, s.cy, s.x2, s.y2)
    }
    ctx.strokeStyle = '#de7433'
    ctx.lineWidth = 2.5
    ctx.setLineDash([5, 6])
    ctx.stroke()

    // Traced progress curve
    const totalProgress = selectedStation >= 0 ? 1 : Math.min(1, progress * 1.08)
    const scaled = totalProgress * screenLegs.length
    ctx.beginPath()
    for (let i = 0; i < screenLegs.length; i++) {
      const s = screenLegs[i]!
      const legRatio = Math.max(0, Math.min(1, scaled - i))
      if (legRatio > 0) {
        drawQuadSegmentPartial(ctx, s.x1, s.y1, s.cx, s.cy, s.x2, s.y2, legRatio)
      }
    }
    ctx.setLineDash([])
    ctx.strokeStyle = '#e77832'
    ctx.lineWidth = 2.9
    ctx.stroke()
    ctx.restore()
  }

  // Reserve overlay control zones + route samples for label collision avoidance
  const placed: PlacedRect[] = []
  const routeSamples: Array<[number, number]> = []
  for (const s of screenLegs) {
    for (let k = 0; k <= 16; k++) {
      const t = k / 16
      const u = 1 - t
      routeSamples.push([
        u * u * s.x1 + 2 * t * u * s.cx + t * t * s.x2,
        u * u * s.y1 + 2 * t * u * s.cy + t * t * s.y2,
      ])
    }
  }

  const fits = (x: number, y: number, hw: number, hh: number): boolean => {
    if (x - hw < 6 || x + hw > width - 6 || y - hh < 6 || y + hh > height - 6) return false
    // Avoid top-left "找城市" pill
    if (x - hw < 92 && y - hh < 46) return false
    // Avoid bottom-right zoom/reset controls
    if (x + hw > width - 54 && y + hh > height - 156) return false
    return !placed.some(p => Math.abs(x - p.x) < hw + p.hw + 4 && Math.abs(y - p.y) < hh + p.hh + 4)
  }

  const clearOfRoute = (x: number, y: number, hw: number, hh: number): boolean =>
    !routeSamples.some(([rx, ry]) => Math.abs(rx - x) < hw + 14 && Math.abs(ry - y) < hh + 12)

  const hitTargets: HitTarget[] = []
  const activeCity = selectedTown
    || (selectedStation >= 0 ? book.stations[selectedStation]?.city : book.stations[book.stations.length - 1]?.city)
    || ''

  // Unique route stations (keep latest station index for each city)
  const routePinMap = new Map<string, number>()
  if (selectedTown) {
    routePinMap.set(selectedTown, 0)
  } else {
    book.stations.forEach((s, idx) => routePinMap.set(s.city, idx))
  }

  // Reserve station dot centers first
  const routeEntries = Array.from(routePinMap.entries()).map(([city, stationIndex]) => {
    const [wx, wy] = cityCoordinate(city)
    const [x, y] = vp.toScreen(wx, wy)
    placed.push({ x, y, hw: 10, hh: 10 })
    return { city, stationIndex, x, y, hot: city === activeCity }
  })

  // Draw nearby ambient cities first so route markers always sit cleanly above them
  const nearbyCities = allCities.filter(c => !routePinMap.has(c))
  ctx.save()
  ctx.font = '600 11px sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (const city of nearbyCities) {
    const [wx, wy] = cityCoordinate(city)
    const [x, y] = vp.toScreen(wx, wy)
    const tw = Math.max(24, city.length * 11)
    if (!fits(x + tw / 2, y, tw / 2 + 8, 10) || !clearOfRoute(x + tw / 2, y, tw / 2 + 6, 10)) continue
    placed.push({ x: x + tw / 2, y, hw: tw / 2 + 8, hh: 10 })

    ctx.beginPath()
    ctx.arc(x, y, 3.2, 0, Math.PI * 2)
    ctx.fillStyle = '#59947b'
    ctx.fill()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 1.2
    ctx.stroke()

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)'
    ctx.lineWidth = 3
    ctx.strokeText(city, x + 7, y)
    ctx.fillStyle = '#426754'
    ctx.fillText(city, x + 7, y)

    hitTargets.push({ kind: 'city', city, stationIndex: -1, x: x + 12, y, radius: 22 })
  }
  ctx.restore()

  // Draw route station dots & collision-free labels
  const labelOffsets: ReadonlyArray<readonly [number, number]> = [
    [0, 24], [42, 0], [-42, 0], [32, 22], [-32, 22], [0, -26], [42, -20], [-42, -20],
  ]

  for (const entry of routeEntries) {
    const { city, stationIndex, x, y, hot } = entry
    ctx.save()
    if (hot) {
      ctx.beginPath()
      ctx.arc(x, y, 12.5, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(18, 96, 72, 0.18)'
      ctx.fill()
      ctx.beginPath()
      ctx.arc(x, y, 7.2, 0, Math.PI * 2)
      ctx.fillStyle = '#10715a'
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 2.4
      ctx.stroke()
    } else {
      ctx.beginPath()
      ctx.arc(x, y, 5.8, 0, Math.PI * 2)
      ctx.fillStyle = '#f08c3f'
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 2.2
      ctx.stroke()
    }

    const hw = Math.max(22, city.length * 7 + (hot ? 12 : 4))
    const hh = hot ? 12 : 10
    const chosen =
      labelOffsets.find(([dx, dy]) => fits(x + dx, y + dy, hw, hh) && clearOfRoute(x + dx, y + dy, hw, hh)) ||
      labelOffsets.find(([dx, dy]) => fits(x + dx, y + dy, hw, hh)) ||
      labelOffsets[0]!
    const lx = x + chosen[0]
    const ly = y + chosen[1]
    placed.push({ x: lx, y: ly, hw: hw + 2, hh: hh + 2 })

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (hot) {
      const pw = Math.max(44, city.length * 13 + 18)
      const ph = 23
      drawRoundedPill(ctx, lx, ly, pw, ph, 11.5)
      ctx.fillStyle = '#106451'
      ctx.fill()
      ctx.font = '600 12px sans-serif'
      ctx.fillStyle = '#ffffff'
      ctx.fillText(city, lx, ly + 0.5)
    } else {
      ctx.font = '700 13px sans-serif'
      ctx.strokeStyle = 'rgba(255, 255, 252, 0.96)'
      ctx.lineWidth = 3.6
      ctx.strokeText(city, lx, ly)
      ctx.fillStyle = '#193d33'
      ctx.fillText(city, lx, ly)
    }
    ctx.restore()

    hitTargets.push({
      kind: selectedTown ? 'city' : 'station',
      city,
      stationIndex,
      x,
      y,
      radius: 26,
    })
  }

  // Draw animated paper boat when sailing (hide in town list or static focused station mode)
  if (!selectedTown && selectedStation < 0 && legs.length > 0) {
    const sample = sampleBoatPoint(legs, progress)
    if (sample) {
      const [bx, by] = vp.toScreen(sample.x, sample.y)
      // On steep short return routes (e.g. Suzhou-Hangzhou), offset slightly sideways to keep dots clear.
      const sxs = routeEntries.map(e => e.x)
      const sys = routeEntries.map(e => e.y)
      const spanX = Math.max(...sxs) - Math.min(...sxs)
      const spanY = Math.max(...sys) - Math.min(...sys)
      const offsetX = spanX < spanY * 0.66 && spanX < 46 ? 22 : 0
      const offsetY = offsetX ? 0 : -10
      drawPaperBoat(ctx, bx + offsetX, by + offsetY, nowMs, reducedMotion)
    }
  }

  return hitTargets
}
