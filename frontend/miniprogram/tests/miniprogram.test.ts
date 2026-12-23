import { beforeEach, describe, expect, it, vi } from 'vitest'
import { storyCities, type Book } from '@shuyu/client-core'
import {
  PlaybackController,
  computeViewportTransform,
  createChartCache,
  drawHarborMap,
  hitTestMap,
  type MapCanvasContext2D,
} from '../src/pages/home/map-engine'
import { resetPlatformAdapter, setPlatformAdapter, type PlatformAdapter } from '../src/platform/runtime'
import { ApiError, mpGet, mpPost } from '../src/services/api'
import { loginByEmail, switchAccountByEmail } from '../src/services/auth'
import {
  clearDraft,
  collectUploadedDraftAssetIds,
  getOrCreateDraft,
  hasDraftContent,
  updateDraft,
} from '../src/state/draft'
import {
  clearSupplementIntent,
  consumeAddressPickResult,
  consumeSupplementIntent,
  peekSupplementIntent,
  setAddressPickResult,
  setSupplementIntent,
} from '../src/state/intent'
import { SequenceGate, getPrivateCache, setPrivateCache } from '../src/state/query'
import {
  getPreferredView,
  getReadingContext,
  resetReadingContext,
  setPreferredView,
  setReadingContext,
} from '../src/state/reading'
import {
  applyAuthenticatedSession,
  clearSession,
  getAuthToken,
  getEpoch,
  getSessionState,
  resetSessionForTests,
  updateSessionUser,
} from '../src/state/session'

function createBook(overrides: Partial<Book> = {}): Book {
  return {
    bookNo: 'B00003821',
    title: '山茶文具店',
    author: '小川糸',
    mode: 'DRIFT',
    publicStatus: 'DRIFT_READY',
    note: '夹了一张明信片',
    queueSize: 2,
    coverKey: 'camellia',
    photos: [],
    category: '文学',
    publisher: '湖南文艺出版社',
    year: '2018',
    isbn: '9787540485337',
    conditions: ['无问题'],
    conditionNote: '',
    publishedAt: '2026-05-01T00:00:00Z',
    updatedAt: '2026-05-10T00:00:00Z',
    stayDays: 4,
    exitReason: '',
    stations: [
      { city: '厦门', date: '2026-05-01', kind: 'PUBLISH', reader: '南风' },
      { city: '广州', date: '2026-05-03', kind: 'RECEIVE', reader: '林小满' },
      { city: '杭州', date: '2026-05-06', kind: 'RECEIVE', reader: '鹿鸣' },
    ],
    ...overrides,
  }
}

function createMockCanvas2d(): MapCanvasContext2D {
  const grad = { addColorStop: vi.fn() }
  return {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    createLinearGradient: vi.fn(() => grad),
    createRadialGradient: vi.fn(() => grad),
    bezierCurveTo: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    setLineDash: vi.fn(),
    strokeText: vi.fn(),
    fillText: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    drawImage: vi.fn(),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  } as unknown as MapCanvasContext2D
}

describe('MP0-1 首页航行状态机与 Canvas 地图引擎', () => {
  it('手动暂停不会被拖图或切后台的阻塞解除覆盖，切后台不补算时间', () => {
    const ctrl = new PlaybackController()
    // First tick anchors lastTickMs; second tick advances progress
    expect(ctrl.step(1000, 2).advanced).toBe(false)
    const second = ctrl.step(1050, 2)
    expect(second.advanced).toBe(true)
    expect(second.progress).toBeGreaterThan(0)

    // Drag pauses temporarily, release resumes without jumping across hidden gap
    ctrl.setBlocker('drag', true)
    const frozen = ctrl.progress
    expect(ctrl.step(5000, 2).advanced).toBe(false)
    expect(ctrl.progress).toBe(frozen)
    ctrl.setBlocker('drag', false)
    // First frame after resume re-anchors timestamp without charging elapsed 4s
    expect(ctrl.step(9000, 2).progress).toBe(frozen)
    expect(ctrl.step(9032, 2).progress).toBeGreaterThan(frozen)

    // Explicit user pause stays paused after drag/hide cycle
    ctrl.toggleUserPause()
    ctrl.setBlocker('hidden', true)
    ctrl.setBlocker('hidden', false)
    expect(ctrl.isBlocked()).toBe(true)
    expect(ctrl.step(9200, 2).advanced).toBe(false)
  })

  it('底图只在相机变化时重绘，不随船的动画逐帧绘制', () => {
    const ctx = createMockCanvas2d(), surface = createMockCanvas2d()
    const paint = createChartCache({}, surface)
    const view = { scale: 1, offsetX: -1350, offsetY: -910 }
    paint(ctx, 320, 200, view)
    paint(ctx, 320, 200, { ...view })
    expect(surface.fillRect).toHaveBeenCalledTimes(1)
    paint(ctx, 320, 200, { ...view, scale: 2 })
    paint(ctx, 320, 200, { ...view, offsetX: -1300 })
    expect(surface.fillRect).toHaveBeenCalledTimes(3)
    expect(ctx.drawImage).toHaveBeenCalledTimes(4)
  })

  it('不同跨度的故事共用同一幅底图，切书时保留各自的可点击站点', () => {
    const ctx = createMockCanvas2d(), surface = createMockCanvas2d()
    const drawChart = createChartCache({}, surface)
    const books = [['成都', '南京'], ['广州'], ['苏州', '杭州']].map(cities => createBook({
      stations: cities.map(city => ({ city, date: '2026-05-01', kind: 'PUBLISH', reader: '一苇' })),
    }))
    const frameCities = storyCities(books)
    for (const book of books) {
      const hits = drawHarborMap({
        ctx, drawChart, width: 390, height: 250, book, frameCities, allCities: [],
        selectedTown: '', selectedStation: -1, progress: .5,
        camera: { zoom: 1, panX: 0, panY: 0 }, nowMs: 0, reducedMotion: true,
      })
      expect(hits.map(hit => hit.city)).toEqual(book.stations.map(s => s.city))
      for (const { x, y } of hits) expect(x > 0 && x < 390 && y > 0 && y < 250).toBe(true)
    }
    expect(surface.fillRect).toHaveBeenCalledTimes(1)
  })

  it('全国长路线和未知站点不会产生越界或虚构的点击目标', () => {
    for (const cities of [['喀什地区', '大兴安岭地区', '三沙'], ['未知站点']]) {
      const book = createBook({
        stations: cities.map(city => ({ city, date: '2026-05-01', kind: 'PUBLISH', reader: '一苇' })),
      })
      const hits = drawHarborMap({
        ctx: createMockCanvas2d(), width: 320, height: 200, book, allCities: ['未录入'],
        selectedTown: '', selectedStation: -1, progress: .5,
        camera: { zoom: 1, panX: 0, panY: 0 }, nowMs: 0, reducedMotion: true,
      })
      expect(hits.map(hit => hit.city)).toEqual(cities.length === 1 ? [] : cities)
      for (const { x, y } of hits) {
        expect(x > 0 && x < 320 && y > 0 && y < 200).toBe(true)
      }
    }
  })

  it('全景密集站点省略文字时保留点位并恢复画布状态', () => {
    const ctx = createMockCanvas2d()
    const cities = ['深圳', '香港', '珠海', '澳门', '广州', '东莞', '中山', '佛山']
    const book = createBook({
      stations: cities.map(city => ({ city, date: '2026-05-01', kind: 'RECEIVE', reader: '一苇' })),
    })
    const hits = drawHarborMap({
      ctx, width: 320, height: 200, book, allCities: [], selectedTown: '', selectedStation: -1,
      camera: { overview: true, zoom: 1, panX: 0, panY: 0 }, progress: 0, nowMs: 0, reducedMotion: true,
    })
    expect(hits.map(hit => hit.city)).toEqual(cities)
    expect(vi.mocked(ctx.fillText).mock.calls.length).toBeLessThan(cities.length)
    expect(ctx.restore).toHaveBeenCalledTimes(vi.mocked(ctx.save).mock.calls.length)
  })

  it('单城、苏杭短程与借阅返程均正常绘制并产出可命中站点', () => {
    const ctx = createMockCanvas2d()
    const singleCity = createBook({
      stations: [{ city: '南京', date: '2026-05-01', kind: 'PUBLISH', reader: '一苇' }],
    })
    const singleHits = drawHarborMap({
      ctx,
      width: 390,
      height: 250,
      book: singleCity,
      allCities: ['南京', '杭州', '苏州'],
      selectedTown: '',
      selectedStation: -1,
      progress: 0.4,
      camera: { zoom: 1, panX: 0, panY: 0 },
      nowMs: 1200,
      reducedMotion: false,
    })
    expect(singleHits.some(h => h.city === '南京' && h.kind === 'station')).toBe(true)

    const suHangLoan = createBook({
      mode: 'LOAN',
      stations: [
        { city: '苏州', date: '2026-05-01', kind: 'PUBLISH', reader: '海盐' },
        { city: '杭州', date: '2026-05-04', kind: 'RECEIVE', reader: '木棉' },
        { city: '苏州', date: '2026-05-12', kind: 'RETURN', reader: '海盐' },
      ],
    })
    const loanHits = drawHarborMap({
      ctx,
      width: 360,
      height: 220,
      book: suHangLoan,
      allCities: ['苏州', '杭州', '上海'],
      selectedTown: '',
      selectedStation: -1,
      progress: 0.65,
      camera: { zoom: 1.2, panX: 0, panY: 0 },
      nowMs: 2400,
      reducedMotion: false,
    })
    const hz = loanHits.find(h => h.city === '杭州')!
    expect(hz).toBeDefined()
    expect(hitTestMap(loanHits, hz.x + 2, hz.y - 2)?.city).toBe('杭州')

    const vp = computeViewportTransform(390, 250, ['苏州', '杭州'], { zoom: 1, panX: 0, panY: 0 })
    expect(vp.scale).toBeGreaterThan(0.2)
  })
})

describe('MP0-A/2/3 会话代次隔离、放书草稿与补书意图分离', () => {
  beforeEach(() => {
    resetSessionForTests()
    clearDraft()
    clearSupplementIntent()
    resetPlatformAdapter()
  })

  it('账号切换/退出递增 epoch 并立即清空草稿、补书意图、待选地址与私有缓存', () => {
    applyAuthenticatedSession({
      token: 'tok-a',
      expiresAt: '2026-12-22T00:00:00Z',
      user: { publicId: 'r_a', name: '甲', avatar: 1, unread: 0 },
      wechatBound: true,
      serverTime: '2026-12-21T00:00:00Z',
    })
    const epochA = getEpoch()
    const draft = updateDraft({ title: '测试草稿', author: '作者' })
    const stableRequestId = draft.requestId
    setSupplementIntent({ action: 'join', targetBookNo: 'B00003821', source: 'detail' })
    setAddressPickResult('addr-1')
    setPrivateCache('me', { ok: true })
    const gate = new SequenceGate(true)
    const stillValid = gate.begin()

    // Normal publish entry clears supplement intent while keeping the same account's draft & requestId (Q05)
    clearSupplementIntent()
    expect(peekSupplementIntent()).toBeNull()
    expect(getOrCreateDraft().title).toBe('测试草稿')
    expect(getOrCreateDraft().requestId).toBe(stableRequestId)

    // Re-add intent, then switch to account B -> everything private from A must vanish
    setSupplementIntent({ action: 'join', targetBookNo: 'B00003821', source: 'detail' })
    applyAuthenticatedSession({
      token: 'tok-b',
      expiresAt: '2026-12-22T00:00:00Z',
      user: { publicId: 'r_b', name: '乙', avatar: 2, unread: 0 },
      wechatBound: false,
      serverTime: '2026-12-21T00:00:00Z',
    })
    expect(getEpoch()).toBeGreaterThan(epochA)
    expect(stillValid()).toBe(false)
    expect(consumeSupplementIntent()).toBeNull()
    expect(consumeAddressPickResult()).toBeNull()
    expect(getPrivateCache('me')).toBeNull()
    expect(getOrCreateDraft().title).toBe('')
    expect(getOrCreateDraft().requestId).not.toBe(stableRequestId)
  })

  it('请求层按 epoch 丢弃旧账号响应，并在 401 时清理失效令牌', async () => {
    applyAuthenticatedSession({
      token: 'tok-valid',
      expiresAt: '2026-12-22T00:00:00Z',
      user: { publicId: 'r_1', name: '甲', avatar: 0, unread: 0 },
      wechatBound: false,
      serverTime: '2026-12-21T00:00:00Z',
    })

    let capturedHeader: Record<string, string> | undefined
    const mockAdapter = {
      request: vi.fn(async (opts) => {
        capturedHeader = opts.header
        if (opts.url.endsWith('/mp/v1/me')) {
          return {
            statusCode: 401,
            data: { code: 'SESSION_INVALID', message: '登录状态已失效', requestId: 'req-1', fieldErrors: {} },
          }
        }
        // Simulate account logout mid-flight before response settles
        if (opts.url.endsWith('/mp/v1/books/B00003821/queue/me')) {
          clearSession()
          return { statusCode: 200, data: { position: 1 } }
        }
        return { statusCode: 200, data: { items: [] } }
      }),
    } as unknown as PlatformAdapter
    setPlatformAdapter(mockAdapter)

    // Public read never sends Authorization even when logged in
    await mpGet('/home', true)
    expect(capturedHeader?.Authorization).toBeUndefined()

    // Mid-flight account change rejects as staleAccount
    await expect(mpPost('/books/B00003821/queue/me')).rejects.toMatchObject({
      code: 'ACCOUNT_CHANGED',
      staleAccount: true,
    })

    // Re-login and hit 401 -> clears local token automatically
    applyAuthenticatedSession({
      token: 'tok-expired',
      expiresAt: '2026-12-22T00:00:00Z',
      user: { publicId: 'r_1', name: '甲', avatar: 0, unread: 0 },
      wechatBound: false,
      serverTime: '2026-12-21T00:00:00Z',
    })
    await expect(mpGet('/me')).rejects.toBeInstanceOf(ApiError)
    expect(getEpoch()).toBeGreaterThan(2)
  })
})

describe('MP1 换号隔离、旧令牌撤销与资料会话同步', () => {
  beforeEach(() => {
    resetSessionForTests()
    clearDraft()
    clearSupplementIntent()
    resetPlatformAdapter()
  })

  it('V17 换号输错密码保留原身份；换号成功后撤销旧令牌且不携带旧令牌阻塞新登录', async () => {
    applyAuthenticatedSession({
      token: 'tok-alpha',
      expiresAt: '2026-12-22T00:00:00Z',
      user: { publicId: 'r_alpha', name: '甲读者', avatar: 1, unread: 2 },
      wechatBound: true,
      serverTime: '2026-12-21T00:00:00Z',
    })
    const calls: Array<{ url: string; auth?: string }> = []
    const mockAdapter = {
      request: vi.fn(async (opts) => {
        calls.push({ url: opts.url, auth: opts.header?.Authorization })
        if (opts.url.endsWith('/mp/v1/auth/login')) {
          const body = opts.data as { email: string; password: string }
          if (body.password === 'wrong') {
            return {
              statusCode: 401,
              data: { code: 'BAD_CREDENTIALS', message: '邮箱或密码错误，是否忘记密码？', fieldErrors: {} },
            }
          }
          return {
            statusCode: 200,
            data: {
              token: 'tok-beta',
              expiresAt: '2026-12-22T00:00:00Z',
              user: { publicId: 'r_beta', name: '乙读者', avatar: 6, unread: 0 },
              wechatBound: false,
              serverTime: '2026-12-21T00:00:00Z',
            },
          }
        }
        return { statusCode: 204, data: undefined }
      }),
    } as unknown as PlatformAdapter
    setPlatformAdapter(mockAdapter)

    // Wrong password during account switch must keep Alpha intact and NOT send stale Bearer to /auth/login
    const epochBefore = getEpoch()
    await expect(switchAccountByEmail({ email: 'beta@test.shuyu', password: 'wrong' })).rejects.toBeInstanceOf(ApiError)
    expect(getAuthToken()).toBe('tok-alpha')
    expect(getSessionState().user?.publicId).toBe('r_alpha')
    expect(getEpoch()).toBe(epochBefore)
    expect(calls[0]?.auth).toBeUndefined()

    // Valid switch rotates to Beta, bumps epoch, and revokes Alpha's previous token in background
    await switchAccountByEmail({ email: 'beta@test.shuyu', password: 'right' })
    expect(getAuthToken()).toBe('tok-beta')
    expect(getSessionState().user?.publicId).toBe('r_beta')
    expect(getEpoch()).toBeGreaterThan(epochBefore)
    expect(calls.some(c => c.url.endsWith('/mp/v1/auth/logout') && c.auth === 'Bearer tok-alpha')).toBe(true)

    // Profile edit updates session user immediately without bumping epoch
    const epochBeta = getEpoch()
    updateSessionUser({ publicId: 'r_beta', name: '乙新昵称', avatar: 11 })
    expect(getSessionState().user?.name).toBe('乙新昵称')
    expect(getSessionState().user?.avatar).toBe(11)
    expect(getEpoch()).toBe(epochBeta)

    // Standard email login with stale token in memory does not attach old Bearer
    await loginByEmail({ email: 'beta@test.shuyu', password: 'right' })
    const loginCalls = calls.filter(c => c.url.endsWith('/mp/v1/auth/login'))
    expect(loginCalls.every(c => c.auth === undefined)).toBe(true)
  })
})

describe('MP2 阅读上下文与视图偏好跨页同步', () => {
  beforeEach(() => {
    resetReadingContext()
  })

  it('网格/列表视图偏好与书库同条件翻册上下文可稳定读写并防御外部变更', () => {
    expect(getPreferredView()).toBe('grid')
    setPreferredView('list')
    expect(getPreferredView()).toBe('list')

    setReadingContext({
      source: 'library',
      backLabel: '书库',
      libraryQuery: { q: '地坛', mode: 'DRIFT', status: 'NO_QUEUE', city: '杭州', sort: 'TRIPS' },
    })
    const snap = getReadingContext()
    expect(snap.source).toBe('library')
    expect(snap.backLabel).toBe('书库')
    expect(snap.libraryQuery).toEqual({
      q: '地坛',
      mode: 'DRIFT',
      status: 'NO_QUEUE',
      city: '杭州',
      sort: 'TRIPS',
    })

    // Mutating returned snapshot must not corrupt stored reading context
    snap.libraryQuery.city = '篡改城市'
    expect(getReadingContext().libraryQuery.city).toBe('杭州')
  })
})

describe('MP3 发布草稿内容感知与孤儿图收集', () => {
  beforeEach(() => {
    resetSessionForTests()
    clearDraft()
  })

  it('空草稿返回无内容，填写后感知改动并准确收集已上传待清理的孤儿图片 ID', () => {
    expect(hasDraftContent()).toBe(false)
    expect(collectUploadedDraftAssetIds()).toEqual([])

    updateDraft({
      title: '围城',
      photos: [
        { localId: '1', tempFilePath: '/tmp/1.jpg', assetId: 'asset-ready-1', status: 'ready', error: '' },
        { localId: '2', tempFilePath: '/tmp/2.jpg', assetId: '', status: 'failed', error: 'err' },
      ],
    })
    expect(hasDraftContent()).toBe(true)
    expect(collectUploadedDraftAssetIds()).toEqual(['asset-ready-1'])

    clearDraft()
    expect(hasDraftContent()).toBe(false)
    expect(collectUploadedDraftAssetIds()).toEqual([])
  })
})
