import {
  activeStories,
  storyCities,
  pickStoryStation,
  received,
  statusLabel,
  updateTime,
  type Book,
  type Context,
  type Stats,
} from '@shuyu/client-core'
import { getNavMetrics } from '../../platform/env'
import { getPlatform } from '../../platform/runtime'
import {
  fetchBook,
  fetchBookContext,
  fetchBookRelations,
} from '../../services/books'
import {
  fetchCityBooks,
  fetchHome,
  fetchHomeActivity,
  fetchPersonalHome,
  fetchPersonalRandom,
  fetchRandomBooks,
  type HomeTheme,
} from '../../services/home'
import { fetchMessages } from '../../services/flow'
import {
  clearSupplementIntent,
  setAuthReturnIntent,
  setTabIntent,
} from '../../state/intent'
import { SequenceGate } from '../../state/query'
import { setReadingContext } from '../../state/reading'
import { isLoggedIn } from '../../state/session'
import {
  PlaybackController,
  clampPan,
  clampZoom,
  createChartCache,
  drawHarborMap,
  hitTestMap,
  type HitTarget,
  type MapCamera,
  type MapCanvasContext2D,
} from './map-engine'

type RawTouch = WechatMiniprogram.TouchDetail & { x?: number; y?: number }

interface StationChip {
  index: number
  city: string
  returning: boolean
  active: boolean
}

interface StoryView {
  bookNo: string
  title: string
  author: string
  mode: 'DRIFT' | 'LOAN'
  modeText: string
  coverKey: string
  photoId: string
  indexText: string
  routeText: string
  tripsText: string
  queueText: string
  readerName: string
  readerId: string
  readerAvatar: number
  readerAnonymous: boolean
  readerCity: string
  quoteText: string
  stationTabs: StationChip[]
  primaryLabel: string
  primaryDisabled: boolean
  primaryIsInvite: boolean
  secondaryLabel: string
  secondaryToShelf: boolean
}

interface ActivityItem {
  bookNo: string
  title: string
  reader: string
  readerId: string
  avatar: number
  anonymous: boolean
  city: string
  desc: string
  timeText: string
}

interface CityBookItem {
  bookNo: string
  title: string
  author: string
  mode: 'DRIFT' | 'LOAN'
  coverKey: string
  photoId: string
  statusText: string
  city: string
}

interface HomeSnapshot {
  theme: HomeTheme
  bookNo: string
  stationIndex: number
  town: string
  userPaused: boolean
}

const THEMES: ReadonlyArray<{ key: HomeTheme; label: string }> = [
  { key: 'live', label: '漂流现场' },
  { key: 'fresh', label: '新书出发' },
  { key: 'next', label: '等你接力' },
  { key: 'trail', label: '漂流足迹' },
]

Page({
  data: {
    loading: true,
    loadError: '',
    isEmpty: false,
    navTotalHeight: 88,
    mapHeightPx: 250,
    themes: THEMES,
    activeTheme: 'live' as HomeTheme,
    statsBooks: 0,
    statsCities: 0,
    statsReaders: 0,
    allCities: [] as string[],
    myCity: '',
    folded: false,
    focused: false,
    paused: false,
    canPopHistory: false,
    selectedTown: '',
    townPage: 1,
    townHasMore: false,
    townLoadingMore: false,
    townHere: [] as CityBookItem[],
    townPast: [] as CityBookItem[],
    story: null as StoryView | null,
    activityList: [] as ActivityItem[],
    currentTicker: null as ActivityItem | null,
    canShufflePicks: true,
    picks: [] as Array<{
      bookNo: string
      title: string
      author: string
      coverKey: string
      photoId: string
      eyebrow: string
      quote: string
      readerName: string
      readerId: string
      readerAvatar: number
      readerAnonymous: boolean
      city: string
    }>,
    returnAlertCount: 0,
    sheetMode: '' as '' | 'cities' | 'feed' | 'quote',
    quoteDetail: { title: '', reader: '', readerId: '', city: '', text: '', bookNo: '' },
  },

  // Runtime non-reactive state (never sent through setData on animation frames)
  pool: [] as Book[],
  frameCities: [] as string[],
  activityBooks: [] as Book[],
  shownPickNos: [] as string[],
  currentBook: null as Book | null,
  currentIndex: 0,
  selectedStation: -1,
  tickerIndex: 0,
  historyStack: [] as HomeSnapshot[],
  contextsByBook: {} as Record<string, Context>,
  relationByBook: {} as Record<string, { held: boolean; published: boolean; queued: boolean; saved: boolean }>,
  playback: new PlaybackController(),
  camera: { zoom: 1, panX: 0, panY: 0 } as MapCamera,
  canvasNode: null as WechatMiniprogram.Canvas | null,
  canvasCtx: null as MapCanvasContext2D | null,
  canvasWidth: 390,
  canvasHeight: 250,
  canvasLeft: 0,
  canvasTop: 0,
  drawChart: undefined as ReturnType<typeof createChartCache> | undefined,
  hitTargets: [] as HitTarget[],
  rafId: 0,
  reducedMotion: false,
  pageVisible: false,
  touchStartPoints: [] as Array<{ x: number; y: number }>,
  touchOriginCamera: { zoom: 1, panX: 0, panY: 0 } as MapCamera,
  touchStartDist: 0,
  touchMoved: false,
  cardTouchStart: null as { x: number; y: number; fromHandle: boolean } | null,
  gate: new SequenceGate(false),

  onLoad() {
    const metrics = getNavMetrics()
    const compactMapH = Math.max(182, Math.min(270, Math.round(metrics.windowHeight * 0.275)))
    this.canvasWidth = metrics.windowWidth
    this.canvasHeight = compactMapH
    this.setData({ navTotalHeight: metrics.totalHeight, mapHeightPx: compactMapH })
    void this.loadInitial('live')
  },

  onReady() {
    this.initCanvas()
  },

  onShow() {
    this.pageVisible = true
    this.playback.setBlocker('hidden', false)
    if (isLoggedIn()) {
      void this.refreshPersonalState()
    } else {
      this.contextsByBook = {}
      this.relationByBook = {}
      this.setData({ returnAlertCount: 0, myCity: '' })
      this.syncStoryCard()
    }
    this.ensureAnimationLoop()
  },

  onHide() {
    this.pageVisible = false
    this.playback.setBlocker('hidden', true)
    this.stopAnimationLoop()
  },

  onUnload() {
    this.pageVisible = false
    this.stopAnimationLoop()
    this.gate.invalidate()
    this.canvasNode = null
    this.canvasCtx = null
    this.drawChart = undefined
  },

  initCanvas() {
    const query = wx.createSelectorQuery().in(this)
    query
      .select('#harborCanvas')
      .fields({ node: true, size: true, rect: true })
      .exec((res) => {
        const entry = res && res[0]
        if (!entry || !entry.node) return
        const canvas = entry.node as WechatMiniprogram.Canvas
        const ctx = canvas.getContext('2d') as unknown as MapCanvasContext2D | null
        if (!ctx) return
        const dpr = getNavMetrics().pixelRatio || 2
        const w = entry.width || this.canvasWidth
        const h = entry.height || this.canvasHeight
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
        ctx.scale(dpr, dpr)
        this.canvasNode = canvas
        this.canvasCtx = ctx
        this.canvasWidth = w
        this.canvasHeight = h
        this.canvasLeft = entry.left || 0
        this.canvasTop = entry.top || 0

        this.drawChart = undefined
        if (typeof wx.createOffscreenCanvas === 'function') {
          const layer = wx.createOffscreenCanvas({ type: '2d', width: canvas.width, height: canvas.height })
          const surface = layer.getContext('2d') as unknown as MapCanvasContext2D | null
          if (surface) {
            surface.scale(dpr, dpr)
            this.drawChart = createChartCache(layer, surface)
          }
        }

        this.renderCanvasFrame(Date.now())
        this.ensureAnimationLoop()
      })
  },

  ensureAnimationLoop() {
    if (!this.pageVisible || this.rafId || !this.canvasNode) return
    const tick = () => {
      if (!this.pageVisible || !this.canvasNode) {
        this.rafId = 0
        return
      }
      const now = Date.now()
      if (this.currentBook) {
        const segments = Math.max(0, this.currentBook.stations.length - 1)
        const step = this.playback.step(now, segments)
        if (step.finished) {
          this.advanceToNextBook(1)
        }
        this.renderCanvasFrame(now)
      }
      this.rafId = this.canvasNode.requestAnimationFrame(tick)
    }
    this.rafId = this.canvasNode.requestAnimationFrame(tick)
  },

  stopAnimationLoop() {
    if (this.rafId && this.canvasNode) {
      this.canvasNode.cancelAnimationFrame(this.rafId)
    }
    this.rafId = 0
  },

  renderCanvasFrame(nowMs: number) {
    if (!this.canvasCtx || !this.currentBook) return
    this.hitTargets = drawHarborMap({
      ctx: this.canvasCtx,
      width: this.canvasWidth,
      height: this.canvasHeight,
      book: this.currentBook,
      frameCities: this.frameCities,
      allCities: this.data.allCities,
      selectedTown: this.data.selectedTown,
      selectedStation: this.selectedStation,
      progress: this.playback.progress,
      camera: this.camera,
      drawChart: this.drawChart,
      nowMs,
      reducedMotion: this.reducedMotion,
    })
  },

  async loadInitial(theme: HomeTheme) {
    const valid = this.gate.begin()
    this.playback.setBlocker('loading', true)
    this.setData({ loading: true, loadError: '' })
    try {
      const [home, activity, random] = await Promise.all([
        fetchHome(theme),
        fetchHomeActivity(),
        fetchRandomBooks('', 6),
      ])
      if (!valid()) return
      const liveItems = activeStories(home.items)
      this.pool = liveItems
      this.frameCities = storyCities(liveItems)
      this.activityBooks = activeStories(activity.items)
      const stats: Stats = home.stats
      const sortedCities = [...(stats.cities || [])].sort((a, b) => a.localeCompare(b, 'zh-CN'))
      this.setData({
        loading: false,
        isEmpty: liveItems.length === 0,
        activeTheme: theme,
        statsBooks: stats.books,
        statsCities: sortedCities.length,
        statsReaders: stats.readers,
        allCities: sortedCities,
        canShufflePicks: stats.books > 3,
      })
      this.syncActivity(this.activityBooks)
      this.syncPicks(activeStories(random.items))
      if (liveItems.length) {
        this.currentIndex = 0
        this.currentBook = liveItems[0]!
        this.selectedStation = -1
        this.historyStack = []
        this.camera = { zoom: 1, panX: 0, panY: 0 }
        this.playback.resetProgress()
        this.syncStoryCard()
        this.renderCanvasFrame(Date.now())
      }
      if (isLoggedIn()) {
        void this.refreshPersonalState()
      }
    } catch {
      if (!valid()) return
      this.setData({ loading: false, loadError: '暂时无法加载漂流地图，请检查网络后重试' })
    } finally {
      if (valid()) {
        this.playback.setBlocker('loading', false)
        this.ensureAnimationLoop()
      }
    }
  },

  async refreshPersonalState() {
    if (!isLoggedIn()) return
    try {
      const [rel, msgs] = await Promise.all([
        fetchBookRelations(),
        fetchMessages().catch(() => []),
      ])
      const map: Record<string, { held: boolean; published: boolean; queued: boolean; saved: boolean }> = {}
      for (const item of rel.items) {
        map[item.bookNo] = item
      }
      this.relationByBook = map
      const importantUnread = msgs.filter(m => m.important && m.unread).length
      this.setData({
        returnAlertCount: importantUnread,
        myCity: (rel.city || '').trim(),
      })
      if (this.currentBook) {
        const ctx = await fetchBookContext(this.currentBook.bookNo)
        this.contextsByBook[this.currentBook.bookNo] = ctx
        this.syncStoryCard()
      }
    } catch {
      // Keep public homepage readable even when personal context fetch fails.
    }
  },

  async ensureCurrentContext(bookNo: string) {
    if (!isLoggedIn() || this.contextsByBook[bookNo]) return
    try {
      const ctx = await fetchBookContext(bookNo)
      this.contextsByBook[bookNo] = ctx
      if (this.currentBook?.bookNo === bookNo) {
        this.syncStoryCard()
      }
    } catch {
      // Do not show unverified actions if context fails.
    }
  },

  syncActivity(items: Book[]) {
    const now = Date.now()
    const list: ActivityItem[] = items.map(b => {
      const last = b.stations[b.stations.length - 1] || b.stations[0]!
      const verb =
        last.kind === 'RETURN'
          ? '收回了'
          : last.kind === 'PUBLISH'
            ? '放出了'
            : b.publicStatus === 'DRIFT_TRANSIT'
              ? '正在传递'
              : last.message
                ? '留言于'
                : '接过了'
      const hasReaderId = Boolean(last.readerId)
      return {
        bookNo: b.bookNo,
        title: b.title,
        reader: last.reader,
        readerId: last.readerId || '',
        avatar: hasReaderId ? (last.avatar ?? 0) : -1,
        anonymous: !hasReaderId,
        city: last.city,
        desc: `${verb}《${b.title}》`,
        timeText: updateTime(b.lastEventAt || b.updatedAt, now),
      }
    })
    this.tickerIndex = list.length ? this.tickerIndex % list.length : 0
    this.setData({
      activityList: list,
      currentTicker: list[this.tickerIndex] || null,
    })
  },

  syncPicks(items: Book[], preferFresh = false) {
    const base = items.filter(b => b.bookNo !== this.currentBook?.bookNo)
    let chosen: Book[] = []
    if (preferFresh && this.shownPickNos.length) {
      const prevSet = new Set(this.shownPickNos)
      const fresh = base.filter(b => !prevSet.has(b.bookNo))
      const fallback = base.filter(b => prevSet.has(b.bookNo))
      chosen = fresh.concat(fallback).slice(0, 3)
    } else {
      chosen = base.slice(0, 3)
    }
    this.shownPickNos = chosen.map(b => b.bookNo)
    const picks = chosen.map(b => {
      const { station, quote } = pickStoryStation(b)
      const count = received(b)
      const distinctCities = new Set(b.stations.map(s => s.city)).size
      const hasReaderId = Boolean(station.readerId)
      return {
        bookNo: b.bookNo,
        title: b.title,
        author: b.author,
        coverKey: b.coverKey || '',
        photoId: b.photos[0] || '',
        eyebrow: count
          ? `已走过 ${distinctCities} 座城市`
          : b.mode === 'LOAN'
            ? '等待第一位借阅者'
            : '等待第一位读者',
        quote: quote || b.author,
        readerName: station.reader,
        readerId: station.readerId || '',
        readerAvatar: hasReaderId ? (station.avatar ?? 0) : -1,
        readerAnonymous: !hasReaderId,
        city: station.city,
      }
    })
    this.setData({ picks })
  },

  syncStoryCard() {
    const b = this.currentBook
    if (!b) {
      this.setData({ story: null })
      return
    }
    const { station, index: chosenIdx, quote } = pickStoryStation(b, this.selectedStation)
    const idx = this.pool.findIndex(item => item.bookNo === b.bookNo)
    const count = received(b)
    const firstCity = b.stations[0]?.city || ''
    const lastStation = b.stations[b.stations.length - 1]
    const lastCity = lastStation?.city || firstCity
    const routeText =
      b.stations.length <= 1
        ? `${firstCity}出发`
        : lastStation?.kind === 'RETURN'
          ? `${b.stations[b.stations.length - 2]?.city || firstCity} ↩ ${lastCity}`
          : `${firstCity} → ${lastCity}`

    const fallbackQuote =
      station.kind === 'PUBLISH'
        ? b.note || '放书人没有留下寄语。'
        : `${station.date}，${station.reader}在${station.city}${station.kind === 'RETURN' ? '收回了' : '接过了'}这本书。`

    const ctx = this.contextsByBook[b.bookNo]
    const rel = this.relationByBook[b.bookNo]
    let primaryLabel = '我想读'
    let primaryDisabled = false
    let primaryIsInvite = false
    let secondaryToShelf = false

    if (isLoggedIn() && !ctx) {
      primaryLabel = '核对中…'
      primaryDisabled = true
    } else if (ctx) {
      if (ctx.action === 'RESPOND') {
        primaryLabel = '查看邀请'
        primaryIsInvite = true
        secondaryToShelf = true
      } else if (ctx.cycleId) {
        primaryLabel = '查看进度'
        secondaryToShelf = true
      } else if (ctx.action === 'MANAGE' && b.publicStatus === 'DRIFT_READING') {
        primaryLabel = '看完了'
        secondaryToShelf = true
      } else if (ctx.action === 'MANAGE' && b.queueSize > 0 && b.publicStatus.endsWith('READY')) {
        primaryLabel = b.mode === 'LOAN' ? '发起借出' : '我要传递'
        secondaryToShelf = true
      } else if (ctx.action === 'MANAGE' && b.queueSize === 0 && b.publicStatus.endsWith('READY')) {
        primaryLabel = '等待读者'
        primaryDisabled = true
        secondaryToShelf = true
      } else if (ctx.queuePosition) {
        primaryLabel = `已排第 ${ctx.queuePosition} 位`
      } else if (rel?.held || rel?.published) {
        primaryLabel = '查看详情'
        secondaryToShelf = true
      }
    }

    const stationTabs: StationChip[] = b.stations.map((s, i) => ({
      index: i,
      city: s.city,
      returning: s.kind === 'RETURN',
      active: i === chosenIdx,
    }))

    const hasReaderId = Boolean(station.readerId)
    const story: StoryView = {
      bookNo: b.bookNo,
      title: b.title,
      author: b.author,
      mode: b.mode,
      modeText: b.mode === 'LOAN' ? '借阅' : '漂流',
      coverKey: b.coverKey || '',
      photoId: b.photos[0] || '',
      indexText: idx >= 0 ? `${String(idx + 1).padStart(2, '0')} / ${this.pool.length}` : '随风漂流',
      routeText,
      tripsText: `${count} 次${b.mode === 'LOAN' ? '借阅' : '漂流'}`,
      queueText: `${b.queueSize} 人排队`,
      readerName: station.reader,
      readerId: station.readerId || '',
      readerAvatar: hasReaderId ? (station.avatar ?? 0) : -1,
      readerAnonymous: !hasReaderId,
      readerCity: station.city,
      quoteText: quote || fallbackQuote,
      stationTabs,
      primaryLabel,
      primaryDisabled,
      primaryIsInvite,
      secondaryLabel: secondaryToShelf ? '我的书架' : '查看详情',
      secondaryToShelf,
    }

    this.setData({
      story,
      focused: this.selectedStation >= 0,
      paused: this.playback.userPaused || this.selectedStation >= 0,
      canPopHistory: this.historyStack.length > 0,
    })
  },

  advanceToNextBook(delta: number) {
    if (!this.pool.length) return
    this.currentIndex = this.playback.nextIndex(this.currentIndex, delta, this.pool.length)
    this.currentBook = this.pool[this.currentIndex]!
    this.selectedStation = -1
    this.playback.resetProgress()
    if (this.data.activityList.length) {
      this.tickerIndex = this.playback.nextIndex(this.tickerIndex, delta, this.data.activityList.length)
      this.setData({ currentTicker: this.data.activityList[this.tickerIndex] || null })
    }
    this.syncStoryCard()
    this.renderCanvasFrame(Date.now())
    void this.ensureCurrentContext(this.currentBook.bookNo)
  },

  pushHistory() {
    if (!this.currentBook) return
    this.historyStack.push({
      theme: this.data.activeTheme,
      bookNo: this.currentBook.bookNo,
      stationIndex: this.selectedStation,
      town: this.data.selectedTown,
      userPaused: this.playback.userPaused,
    })
    if (this.historyStack.length > 15) this.historyStack.shift()
  },

  async onSelectTheme(e: WechatMiniprogram.BaseEvent) {
    const theme = e.currentTarget.dataset.theme as HomeTheme
    if (!theme || theme === this.data.activeTheme) return
    const valid = this.gate.begin()
    this.playback.setBlocker('loading', true)
    try {
      const items =
        theme === 'next' && isLoggedIn()
          ? (await fetchPersonalHome()).items
          : (await fetchHome(theme)).items
      if (!valid()) return
      const liveItems = activeStories(items)
      if (!liveItems.length) {
        getPlatform().toast('这个主题暂时没有符合条件的书')
        return
      }
      this.pool = liveItems
      this.frameCities = storyCities(liveItems)
      this.currentIndex = 0
      this.currentBook = liveItems[0]!
      this.selectedStation = -1
      this.historyStack = []
      this.camera = { zoom: 1, panX: 0, panY: 0 }
      this.playback.userPaused = false
      this.playback.setBlocker('city', false)
      this.playback.setBlocker('focus', false)
      this.playback.resetProgress()
      this.setData({ activeTheme: theme, selectedTown: '', folded: false })
      this.syncStoryCard()
      this.renderCanvasFrame(Date.now())
      void this.ensureCurrentContext(this.currentBook.bookNo)
    } catch {
      if (valid()) getPlatform().toast('切换主题失败，请稍后重试')
    } finally {
      if (valid()) this.playback.setBlocker('loading', false)
    }
  },

  async onWander() {
    const exclude = this.currentBook?.bookNo || ''
    const valid = this.gate.begin()
    this.playback.setBlocker('loading', true)
    try {
      const sel = isLoggedIn() ? await fetchPersonalRandom(exclude) : await fetchRandomBooks(exclude, 12)
      if (!valid()) return
      const candidates = activeStories(sel.items)
      const currentCity = this.currentBook?.stations[this.currentBook.stations.length - 1]?.city || ''
      const pick = candidates.find(b => b.stations[b.stations.length - 1]?.city !== currentCity) || candidates[0]
      if (!pick) {
        getPlatform().toast('暂时没有其他漂流中的书')
        return
      }
      this.pushHistory()
      this.currentBook = pick
      this.frameCities = storyCities([...this.pool, pick])
      this.selectedStation = -1
      this.camera = { zoom: 1, panX: 0, panY: 0 }
      this.playback.userPaused = false
      this.playback.setBlocker('city', false)
      this.playback.setBlocker('focus', false)
      this.playback.resetProgress()
      this.setData({ selectedTown: '', folded: false })
      this.syncStoryCard()
      this.renderCanvasFrame(Date.now())
      void this.ensureCurrentContext(pick.bookNo)
    } catch {
      if (valid()) getPlatform().toast('随风漂流暂时不可用')
    } finally {
      if (valid()) this.playback.setBlocker('loading', false)
    }
  },

  onTogglePlay() {
    if (this.selectedStation >= 0) {
      this.selectedStation = -1
      this.playback.setBlocker('focus', false)
      this.playback.userPaused = false
      this.playback.resetProgress()
    } else {
      this.playback.toggleUserPause()
    }
    this.syncStoryCard()
    this.renderCanvasFrame(Date.now())
  },

  onStepStory(e: WechatMiniprogram.BaseEvent) {
    const delta = Number(e.currentTarget.dataset.delta || 1)
    this.advanceToNextBook(delta)
  },

  onToggleFold() {
    this.setData({ folded: !this.data.folded })
  },

  onEnterFocus() {
    if (!this.currentBook) return
    if (this.currentBook.stations.length <= 1) {
      void this.openTown(this.currentBook.stations[0]!.city)
      return
    }
    if (this.selectedStation >= 0) {
      this.onPopHistory()
      return
    }
    this.pushHistory()
    this.selectedStation = pickStoryStation(this.currentBook).index
    this.playback.setBlocker('focus', true)
    this.setData({ folded: false })
    this.syncStoryCard()
    this.renderCanvasFrame(Date.now())
  },

  onPickStation(e: WechatMiniprogram.BaseEvent) {
    const idx = Number(e.currentTarget.dataset.index)
    if (!this.currentBook || !Number.isFinite(idx)) return
    if (this.selectedStation < 0) {
      this.pushHistory()
    }
    this.selectedStation = Math.max(0, Math.min(this.currentBook.stations.length - 1, idx))
    this.playback.setBlocker('focus', true)
    this.setData({ selectedTown: '', folded: false })
    this.playback.setBlocker('city', false)
    this.syncStoryCard()
    this.renderCanvasFrame(Date.now())
  },

  async openTown(city: string, page = 1, append = false) {
    if (!city) return
    const valid = this.gate.begin()
    this.playback.setBlocker('city', true)
    if (append) this.setData({ townLoadingMore: true })
    try {
      const visit = await fetchCityBooks(city, page)
      if (!valid()) return
      if (!append && this.data.selectedTown !== city) {
        this.pushHistory()
      }
      const mapRow = (b: Book): CityBookItem => {
        const baseStatus = statusLabel[b.publicStatus] || b.publicStatus
        const statusText =
          b.queueSize === 0 && (b.publicStatus === 'DRIFT_READY' || b.publicStatus === 'LOAN_READY')
            ? `${baseStatus} · 无人排队`
            : baseStatus
        return {
          bookNo: b.bookNo,
          title: b.title,
          author: b.author,
          mode: b.mode,
          coverKey: b.coverKey || '',
          photoId: b.photos[0] || '',
          statusText,
          city: b.stations[b.stations.length - 1]?.city || '',
        }
      }
      const nextHere = append ? this.data.townHere.concat(visit.here.map(mapRow)) : visit.here.map(mapRow)
      const nextPast = append ? this.data.townPast.concat(visit.past.map(mapRow)) : visit.past.map(mapRow)
      if (!append) this.camera = { zoom: 1, panX: 0, panY: 0 }
      this.setData({
        selectedTown: city,
        townPage: page,
        townHasMore: visit.here.length >= 60 || visit.past.length >= 60,
        townLoadingMore: false,
        townHere: nextHere,
        townPast: nextPast,
        folded: false,
        sheetMode: '',
        canPopHistory: this.historyStack.length > 0,
      })
      this.playback.setBlocker('sheet', false)
      this.renderCanvasFrame(Date.now())
    } catch {
      if (valid()) {
        this.setData({ townLoadingMore: false })
        getPlatform().toast('加载城市书单失败，请稍后重试')
        if (!this.data.selectedTown) this.playback.setBlocker('city', false)
      }
    }
  },

  onLoadMoreTown() {
    if (!this.data.selectedTown || !this.data.townHasMore || this.data.townLoadingMore) return
    void this.openTown(this.data.selectedTown, this.data.townPage + 1, true)
  },

  onPopHistory() {
    const snap = this.historyStack.pop()
    if (!snap) {
      this.selectedStation = -1
      this.playback.setBlocker('city', false)
      this.playback.setBlocker('focus', false)
      this.setData({ selectedTown: '', canPopHistory: false })
      this.syncStoryCard()
      this.renderCanvasFrame(Date.now())
      return
    }
    const found = this.pool.find(b => b.bookNo === snap.bookNo)
    if (found) {
      this.currentBook = found
      this.currentIndex = this.pool.indexOf(found)
      this.frameCities = storyCities(this.pool)
    }
    this.selectedStation = snap.stationIndex
    this.playback.userPaused = snap.userPaused
    this.playback.setBlocker('city', Boolean(snap.town))
    this.playback.setBlocker('focus', snap.stationIndex >= 0)
    this.camera = { zoom: 1, panX: 0, panY: 0 }
    this.setData({ selectedTown: snap.town, canPopHistory: this.historyStack.length > 0 })
    this.syncStoryCard()
    this.renderCanvasFrame(Date.now())
  },

  async focusBookByNo(bookNo: string, latestStation = false) {
    const valid = this.gate.begin()
    this.setData({ sheetMode: '' })
    this.playback.setBlocker('sheet', false)
    try {
      const book = await fetchBook(bookNo)
      if (!valid()) return
      if (book.publicStatus === 'UNLISTED' || book.publicStatus === 'TREASURED') {
        getPlatform().toast('这本书的旅程已结束')
        void this.loadInitial(this.data.activeTheme)
        return
      }
      this.pushHistory()
      this.currentBook = book
      this.frameCities = storyCities([...this.pool, book])
      this.selectedStation = latestStation ? book.stations.length - 1 : pickStoryStation(book).index
      this.camera = { zoom: 1, panX: 0, panY: 0 }
      this.playback.setBlocker('city', false)
      this.playback.setBlocker('focus', true)
      this.setData({ selectedTown: '', folded: false })
      this.syncStoryCard()
      this.renderCanvasFrame(Date.now())
      void this.ensureCurrentContext(book.bookNo)
    } catch {
      if (valid()) getPlatform().toast('这本书已移除或暂时无法查看')
    }
  },

  onOpenCitiesSheet() {
    this.playback.setBlocker('sheet', true)
    this.setData({ sheetMode: 'cities' })
  },

  onOpenFeedSheet() {
    this.playback.setBlocker('sheet', true)
    this.setData({ sheetMode: 'feed' })
  },

  onOpenQuoteSheet() {
    const s = this.data.story
    if (!s) return
    this.playback.setBlocker('sheet', true)
    this.setData({
      sheetMode: 'quote',
      quoteDetail: {
        title: s.title,
        reader: s.readerName,
        readerId: s.readerId,
        city: s.readerCity,
        text: s.quoteText,
        bookNo: s.bookNo,
      },
    })
  },

  onCloseSheet() {
    this.setData({ sheetMode: '' })
    this.playback.setBlocker('sheet', false)
  },

  onTapCityOption(e: WechatMiniprogram.BaseEvent) {
    const city = String(e.currentTarget.dataset.city || '')
    void this.openTown(city)
  },

  onTapActivityItem(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (bookNo) void this.focusBookByNo(bookNo, true)
  },

  onTapPickCard(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (bookNo) void this.focusBookByNo(bookNo, false)
  },

  onTapTownBook(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (bookNo) void this.focusBookByNo(bookNo, false)
  },

  onViewCityLibrary() {
    const city = this.data.selectedTown
    if (!city) return
    setTabIntent({ tab: 'library', city })
    void getPlatform().switchTab('/pages/library/index')
  },

  async onShufflePicks() {
    if (!this.data.canShufflePicks) return
    try {
      const random = await fetchRandomBooks(this.currentBook?.bookNo || '', 12)
      this.syncPicks(activeStories(random.items), true)
    } catch {
      getPlatform().toast('换一批失败，请稍后再试')
    }
  },

  onTapStoryReader(e: WechatMiniprogram.BaseEvent) {
    const id = String(e.currentTarget.dataset.readerId || '').trim()
    if (!id) return
    this.setData({ sheetMode: '' })
    this.playback.setBlocker('sheet', false)
    void getPlatform().navigateTo(`/account/reader/index?id=${encodeURIComponent(id)}`)
  },

  onTapStoryCity(e: WechatMiniprogram.BaseEvent) {
    const city = String(e.currentTarget.dataset.city || '').trim()
    if (city) void this.openTown(city)
  },

  onPrimaryAction() {
    const b = this.currentBook
    if (!b || this.data.story?.primaryDisabled) return
    const ctx = this.contextsByBook[b.bookNo]
    // Q06: Invitation CTA navigates directly to the active cycle; opening does NOT accept.
    if (ctx?.action === 'RESPOND' && ctx.cycleId) {
      void getPlatform().navigateTo(`/flow/detail/index?cycleId=${encodeURIComponent(ctx.cycleId)}&bookNo=${encodeURIComponent(b.bookNo)}`)
      return
    }
    if (ctx?.cycleId) {
      void getPlatform().navigateTo(`/flow/detail/index?cycleId=${encodeURIComponent(ctx.cycleId)}&bookNo=${encodeURIComponent(b.bookNo)}`)
      return
    }
    if (ctx?.action === 'MANAGE' && b.publicStatus.endsWith('READY') && b.queueSize > 0) {
      void getPlatform().navigateTo(`/flow/select/index?bookNo=${encodeURIComponent(b.bookNo)}`)
      return
    }
    setReadingContext({ source: 'home', backLabel: '首页', libraryQuery: { status: 'ACTIVE', sort: 'NEWEST' } })
    void getPlatform().navigateTo(`/pages/book/index?bookNo=${encodeURIComponent(b.bookNo)}&autoAction=intent`)
  },

  onSecondaryAction() {
    const s = this.data.story
    if (!s) return
    if (s.secondaryToShelf) {
      setTabIntent({ tab: 'shelf', shelfTab: 'mine' })
      void getPlatform().switchTab('/pages/shelf/index')
      return
    }
    setReadingContext({ source: 'home', backLabel: '首页', libraryQuery: { status: 'ACTIVE', sort: 'NEWEST' } })
    void getPlatform().navigateTo(`/pages/book/index?bookNo=${encodeURIComponent(s.bookNo)}`)
  },

  onOpenBookDetail() {
    if (!this.currentBook) return
    this.setData({ sheetMode: '' })
    this.playback.setBlocker('sheet', false)
    setReadingContext({ source: 'home', backLabel: '首页', libraryQuery: { status: 'ACTIVE', sort: 'NEWEST' } })
    void getPlatform().navigateTo(`/pages/book/index?bookNo=${encodeURIComponent(this.currentBook.bookNo)}`)
  },

  onOpenSearch() {
    setTabIntent({ tab: 'library' })
    void getPlatform().switchTab('/pages/library/index')
  },

  onOpenPublishEmpty() {
    clearSupplementIntent()
    if (!isLoggedIn()) {
      setAuthReturnIntent({ action: 'publish' })
      void getPlatform().navigateTo('/account/auth/index?mode=login')
      return
    }
    void getPlatform().navigateTo('/publish/form/index?source=home')
  },

  onOpenReturnAlert() {
    setTabIntent({ tab: 'me' })
    void getPlatform().switchTab('/pages/me/index')
  },

  onRetry() {
    void this.loadInitial(this.data.activeTheme)
  },

  // Map Zoom & Reset Controls
  onZoomMap(e: WechatMiniprogram.BaseEvent) {
    const dir = Number(e.currentTarget.dataset.dir || 1)
    const nextZoom = clampZoom(this.camera.zoom * (dir > 0 ? 1.3 : 1 / 1.3))
    const factor = nextZoom / this.camera.zoom
    this.camera = {
      overview: this.camera.overview,
      zoom: nextZoom,
      panX: clampPan(this.camera.panX * factor, nextZoom, 210),
      panY: clampPan(this.camera.panY * factor, nextZoom, 170),
    }
    this.renderCanvasFrame(Date.now())
  },

  onResetMap() {
    this.camera = { overview: true, zoom: 1, panX: 0, panY: 0 }
    this.renderCanvasFrame(Date.now())
  },

  // Map Touch Gestures (Pan, Pinch-Zoom, Station Hit-Test, strictly isolated from card gestures)
  readTouchPoint(t: RawTouch): { x: number; y: number } {
    return {
      x: typeof t.x === 'number' ? t.x : t.clientX - this.canvasLeft,
      y: typeof t.y === 'number' ? t.y : t.clientY - this.canvasTop,
    }
  },

  onMapTouchStart(e: WechatMiniprogram.TouchEvent) {
    const touches = (e.touches || []) as RawTouch[]
    this.playback.setBlocker('drag', true)
    this.touchMoved = false
    this.touchOriginCamera = { ...this.camera }
    this.touchStartPoints = touches.map(t => this.readTouchPoint(t))
    if (this.touchStartPoints.length >= 2) {
      const [a, b] = this.touchStartPoints
      this.touchStartDist = Math.hypot(a!.x - b!.x, a!.y - b!.y)
    } else {
      this.touchStartDist = 0
    }
  },

  onMapTouchMove(e: WechatMiniprogram.TouchEvent) {
    const touches = (e.touches || []) as RawTouch[]
    if (!touches.length || !this.touchStartPoints.length) return
    if (touches.length >= 2 && this.touchStartPoints.length >= 2 && this.touchStartDist > 8) {
      const p0 = this.readTouchPoint(touches[0]!)
      const p1 = this.readTouchPoint(touches[1]!)
      const dist = Math.hypot(p0.x - p1.x, p0.y - p1.y)
      const nextZoom = clampZoom((this.touchOriginCamera.zoom * dist) / this.touchStartDist)
      this.camera = {
        overview: this.camera.overview,
        zoom: nextZoom,
        panX: clampPan(this.touchOriginCamera.panX, nextZoom, 210),
        panY: clampPan(this.touchOriginCamera.panY, nextZoom, 170),
      }
      this.touchMoved = true
      this.renderCanvasFrame(Date.now())
      return
    }
    const curr = this.readTouchPoint(touches[0]!)
    const start = this.touchStartPoints[0]!
    const dx = curr.x - start.x
    const dy = curr.y - start.y
    if (!this.touchMoved && Math.hypot(dx, dy) < 6) return
    this.touchMoved = true
    this.camera = {
      overview: this.camera.overview,
      zoom: this.touchOriginCamera.zoom,
      panX: clampPan(this.touchOriginCamera.panX + dx, this.touchOriginCamera.zoom, 210),
      panY: clampPan(this.touchOriginCamera.panY + dy, this.touchOriginCamera.zoom, 170),
    }
    this.renderCanvasFrame(Date.now())
  },

  onMapTouchEnd(e: WechatMiniprogram.TouchEvent) {
    if (!this.touchMoved && e.changedTouches && e.changedTouches[0]) {
      const { x, y } = this.readTouchPoint(e.changedTouches[0] as RawTouch)
      const hit = hitTestMap(this.hitTargets, x, y)
      if (hit) {
        if (hit.kind === 'station' && hit.stationIndex >= 0 && this.currentBook && this.currentBook.stations.length > 1) {
          this.pushHistory()
          this.selectedStation = hit.stationIndex
          this.playback.setBlocker('focus', true)
          this.setData({ folded: false })
          this.syncStoryCard()
          this.renderCanvasFrame(Date.now())
        } else {
          void this.openTown(hit.city)
        }
      }
    }
    this.touchStartPoints = []
    this.touchStartDist = 0
    this.touchMoved = false
    this.playback.setBlocker('drag', false)
  },

  // Story Card Gestures (vertical handle drag folds/unfolds, horizontal swipe switches book)
  onCardTouchStart(e: WechatMiniprogram.TouchEvent) {
    const t = e.touches && e.touches[0]
    if (!t) return
    this.playback.setBlocker('card', true)
    this.cardTouchStart = {
      x: t.clientX,
      y: t.clientY,
      fromHandle: e.currentTarget.dataset.zone === 'handle',
    }
  },

  onCardTouchEnd(e: WechatMiniprogram.TouchEvent) {
    const start = this.cardTouchStart
    this.cardTouchStart = null
    this.playback.setBlocker('card', false)
    const t = e.changedTouches && e.changedTouches[0]
    if (!start || !t) return
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (start.fromHandle && Math.abs(dy) > 22 && Math.abs(dy) > Math.abs(dx) * 1.2) {
      this.setData({ folded: dy > 0 })
    } else if (!start.fromHandle && !this.data.selectedTown && Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      this.advanceToNextBook(dx < 0 ? 1 : -1)
    }
  },
})
