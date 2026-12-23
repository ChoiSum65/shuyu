import { readFileSync } from 'node:fs'
import { CITY_CENTERS } from './city-centers'
import { describe, expect, it } from 'vitest'
import {
  activeStories,
  advance,
  AVATAR_NAMES,
  avatarSpritePosition,
  blockMessage,
  blockTitle,
  boatLegProgress,
  bookJacket,
  bookTint,
  buildJourneyLog,
  buildRouteLegs,
  chinaTime,
  cityCoordinate,
  fitMap,
  MAP_WORLD_WIDTH,
  MAP_WORLD_HEIGHT,
  codePointLength,
  cycle,
  describeCoverPreview,
  formatAddressRegion,
  formatAddressSnapshot,
  formatUnreadCount,
  hasProhibitedPublicContact,
  isbn13,
  LIBRARY_SORTS,
  libraryModeOptionLabel,
  libraryStatusOptionLabel,
  MAX_BOOK_PHOTOS,
  normalizeBookTitle,
  normalizeDraftStatusForMode,
  pickStoryStation,
  received,
  sampleBoatPoint,
  updateTime,
  validateAddressDraft,
  validateBookPublicText,
  validateProfileDraft,
  BOOK_CATEGORIES,
  bookCategory,
  libraryShortcuts,
  validatePublishDraft,
  validLibraryStatuses,
  type Book,
} from './index'

const sample: Book = {
  bookNo: 'B00003821',
  title: '我与地坛',
  author: '史铁生',
  mode: 'LOAN',
  publicStatus: 'LOAN_READY',
  note: '',
  queueSize: 0,
  coverKey: null,
  photos: [],
  category: '文学',
  publisher: '',
  year: '',
  isbn: null,
  conditions: [],
  conditionNote: '',
  publishedAt: '',
  updatedAt: '',
  stayDays: 0,
  exitReason: '',
  stations: [{ city: '南京', date: '2026-05-04', kind: 'PUBLISH', reader: '一苇' }],
}

describe('连续航行', () => {
  it('空集合及退出流转', () => {
    expect(activeStories([])).toEqual([])
    expect(activeStories([{ ...sample, publicStatus: 'UNLISTED' }, sample, { ...sample, publicStatus: 'TREASURED' }])).toEqual([sample])
    expect(cycle(0, 1, 0)).toBe(0)
  })
  it('单城也可自动切换', () => expect(advance(0, 4500, 0)).toEqual({ progress: 0, finished: true }))
  it('完成整条航线后才换书', () => {
    expect(advance(0, 8699, 3).finished).toBe(false)
    expect(advance(0, 8700, 3).finished).toBe(true)
    expect(cycle(3, 1, 4)).toBe(0)
    expect(cycle(0, -1, 4)).toBe(3)
  })
  it('借阅返程不增加阅读次数', () => {
    const s = sample.stations[0]!
    expect(received({ ...sample, stations: [s, { ...s, kind: 'RECEIVE' }, { ...s, kind: 'RETURN' }] })).toBe(1)
  })
})

describe('放书和书库', () => {
  it('识别十位和十三位书号，拒绝校验码错误', () => {
    expect(isbn13('ISBN-10: 0-8044-2957-x')).toBe('9780804429573')
    expect(isbn13('978 0804429573')).toBe('9780804429573')
    expect(isbn13('978 0804429574')).toBeNull()
    expect(isbn13('978 080442957')).toBeNull()
  })
  it('相对时间及跨年展示按北京时间计算', () => {
    const t = '2026-12-31T16:00:00Z'
    expect(chinaTime(t)).toBe('2027-01-01 00:00')
    expect(updateTime(t, Date.parse(t) + 3600000)).toBe('1 小时前更新')
    expect(updateTime(t, Date.parse('2028-01-01T00:00:00Z'))).toContain('2027-01-01')
  })
})

describe('跨端共享地图、装帧与规则函数', () => {
  it('装帧配色与 Web BookCover 算法完全稳定一致', () => {
    expect(bookJacket('')).toBe('ivory')
    const first = bookJacket('山茶文具店')
    expect(['ivory', 'pine', 'clay', 'mist', 'indigo']).toContain(first)
    expect(bookJacket('  山茶文具店 ')).toBe(first)
    expect(bookTint('B00003821')).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('航段构建跳过同城段并支持借阅返程与单城空航段', () => {
    expect(buildRouteLegs(sample.stations)).toEqual([])
    const suHangReturn = buildRouteLegs([
      { city: '苏州', date: '2026-05-01', kind: 'PUBLISH', reader: '甲' },
      { city: '杭州', date: '2026-05-05', kind: 'RECEIVE', reader: '乙' },
      { city: '杭州', date: '2026-05-06', kind: 'RECEIVE', reader: '丙' },
      { city: '苏州', date: '2026-05-12', kind: 'RETURN', reader: '甲' },
    ])
    expect(suHangReturn).toHaveLength(2)
    expect(suHangReturn[0]!.returning).toBe(false)
    expect(suHangReturn[1]!.returning).toBe(true)
    // Returning leg bends to the opposite side of outbound leg
    expect(suHangReturn[0]!.cx).not.toBe(suHangReturn[1]!.cx)
    const mid = sampleBoatPoint(suHangReturn, 0.5)
    expect(mid).not.toBeNull()
    expect(Number.isFinite(mid!.x)).toBe(true)
    expect(Number.isFinite(mid!.y)).toBe(true)
  })

  it('小船过站与返程时平滑减速，进度不跳变或倒退', () => {
    const sample = (t: number) => boatLegProgress(2, t / 2.16)
    let previous = 0
    for (let step = 0; step <= 2000; step++) {
      const value = sample(step / 1000)
      expect(value).toBeGreaterThanOrEqual(previous)
      expect(value - previous).toBeLessThan(.0011)
      previous = value
    }
    expect(sample(1)).toBe(1)
    expect(sample(1.001) - sample(.999)).toBeLessThan(.00002)
    expect(boatLegProgress(2, 1)).toBe(2)
    expect(boatLegProgress(0, .6)).toBe(0)
  })

  it('覆盖地区表的每个城市，城市中心投影互不重复并位于全国全景内', () => {
    const sql = readFileSync(new URL('../../backend/api/src/main/resources/db/migration/V004__regions_and_addresses.sql', import.meta.url), 'utf8')
    const cities = Array.from(sql.matchAll(/^\('[^']+','([^']+)',/gm), row => row[1]!)
    expect(cities.length).toBeGreaterThan(390)
    expect(cities.filter(name => !cityCoordinate(name))).toEqual([])
    expect(new Set(cities.map(cityCoordinate).map(p => p?.join(','))).size).toBe(cities.length)
    const { cx, cy, scale } = fitMap([], 260, 130)
    for (const name of cities) {
      const [x, y] = cityCoordinate(name)!
      expect(x).toBeGreaterThan(0)
      expect(x).toBeLessThan(MAP_WORLD_WIDTH)
      expect(y).toBeGreaterThan(0)
      expect(y).toBeLessThan(MAP_WORLD_HEIGHT)
      expect(Math.abs(x-cx)*scale).toBeLessThan(130)
      expect(Math.abs(y-cy)*scale).toBeLessThan(65)
    }
    expect(CITY_CENTERS['杭州']![0]).toBeCloseTo(120.2, 0)
    expect(cityCoordinate('喀什')![0]).toBeLessThan(cityCoordinate('拉萨')![0])
    expect(cityCoordinate('哈尔滨')![1]).toBeLessThan(cityCoordinate('三沙')![1])
    expect(cityCoordinate('大理')).toEqual(cityCoordinate('大理白族自治州'))
    expect(cityCoordinate(' 杭州市 ')).toEqual(cityCoordinate('杭州'))
  })

  it('缺失坐标不补点，不跨过未知站连线，同地别名不画零长航段', () => {
    for (const name of ['', '海南', '未录入', '__proto__', 'constructor']) expect(cityCoordinate(name)).toBeUndefined()
    const stations = ['喀什地区', '未录入', '杭州', '杭州市', '厦门'].map(city => ({ ...sample.stations[0]!, city }))
    expect(buildRouteLegs(stations).map(l => [l.fromCity,l.toCity])).toEqual([['杭州市','厦门']])
  })

  it('故事选站优先最近一条带留言的接书站，否则回退首站', () => {
    const withMsg: Book = {
      ...sample,
      note: '放书寄语',
      stations: [
        { city: '南京', date: '2026-05-01', kind: 'PUBLISH', reader: '甲' },
        { city: '苏州', date: '2026-05-03', kind: 'RECEIVE', reader: '乙', message: '很喜欢这一章' },
        { city: '杭州', date: '2026-05-05', kind: 'RECEIVE', reader: '丙', message: '' },
      ],
    }
    expect(pickStoryStation(withMsg).index).toBe(1)
    expect(pickStoryStation(withMsg).quote).toBe('很喜欢这一章')
    expect(pickStoryStation(withMsg, 0).quote).toBe('放书寄语')
  })

  it('书名规范化、地址格式化、阻塞文案与联系方式检测一致', () => {
    expect(normalizeBookTitle(' 《山茶文具店》 ')).toBe('山茶文具店')
    expect(formatAddressSnapshot({
      name: '晓舟', phone: '13800001221', province: '北京市', city: '北京', district: '朝阳区', detail: '示例路 1 号',
    })).toBe('晓舟 13800001221 北京市 朝阳区 示例路 1 号')
    expect(blockMessage('FIRST_BOOK')).toContain('先放出一本书')
    expect(blockMessage('PAUSED', '2026-12-28T00:00:00Z')).toContain('2026-12-28 08:00')
    expect(hasProhibitedPublicContact('加微:abc123')).toBe(true)
    expect(hasProhibitedPublicContact('希望你喜欢这本关于江南春雨的书。')).toBe(false)
  })
})

describe('MP1 头像、未读数、资料校验与地址表单校验', () => {
  it('16 预设头像名称、雪碧图坐标、未读 99+ 上限及直辖市地址去重', () => {
    expect(AVATAR_NAMES).toHaveLength(16)
    expect(avatarSpritePosition(0)).toBe('0.0000% 0.0000%')
    expect(avatarSpritePosition(15)).toBe('100.0000% 100.0000%')
    expect(formatUnreadCount(0)).toBe('')
    expect(formatUnreadCount(99)).toBe('99')
    expect(formatUnreadCount(100)).toBe('99+')
    expect(formatAddressRegion({ province: '北京市', city: '北京', district: '朝阳区', detail: '建国路 8 号' }))
      .toBe('北京市 朝阳区 建国路 8 号')
    expect(formatAddressRegion({ province: '浙江省', city: '杭州', district: '西湖区', detail: '西溪路 1 号' }))
      .toBe('浙江省 杭州 西湖区 西溪路 1 号')
  })

  it('V19 资料边界校验与后端规则完全对齐', () => {
    expect(validateProfileDraft({ avatar: -1, name: '晓舟', bio: '' })?.field).toBe('avatar')
    expect(validateProfileDraft({ avatar: 16, name: '晓舟', bio: '' })?.field).toBe('avatar')
    expect(validateProfileDraft({ avatar: 0, name: '单', bio: '' })?.field).toBe('name')
    expect(validateProfileDraft({ avatar: 0, name: '一二三四五六七八九十甲乙丙', bio: '' })?.field).toBe('name')
    expect(validateProfileDraft({ avatar: 0, name: '晓舟😊', bio: '' })?.message).toContain('表情')
    expect(validateProfileDraft({ avatar: 0, name: '晓\u200b舟', bio: '' })?.message).toContain('不可见')
    expect(validateProfileDraft({ avatar: 0, name: '加微abc', bio: '' })?.field).toBe('name')
    expect(validateProfileDraft({ avatar: 3, name: '晓舟', bio: 'a'.repeat(61) })?.field).toBe('bio')
    expect(validateProfileDraft({ avatar: 3, name: '晓舟', bio: 'https://example.com' })?.field).toBe('bio')
    expect(validateProfileDraft({ avatar: 3, name: '晓舟', bio: '喜欢慢读散文与地方志' })).toBeNull()
    expect(validateProfileDraft({ avatar: 3, name: '一二三四五六七八九十甲乙', bio: '' })).toBeNull()
  })

  it('V22 地址表单按字段顺序定位首错，区分地区失败与无下级', () => {
    const base = {
      name: '晓舟', phone: '13800001221', province: '浙江省', city: '杭州',
      district: '西湖区', detail: '西溪书屿路 88 号', tag: '',
    }
    expect(validateAddressDraft({ ...base, name: '甲' }, { regionsLoaded: true, hasDistrictOptions: true })?.field).toBe('name')
    expect(validateAddressDraft({ ...base, phone: '1380000122' }, { regionsLoaded: true, hasDistrictOptions: true })?.field).toBe('phone')
    // Region load failure MUST block submission even if district looks empty
    expect(validateAddressDraft({ ...base, district: '' }, { regionsLoaded: false, hasDistrictOptions: false })?.field).toBe('province')
    // Confirmed no sub-districts allows blank district
    expect(validateAddressDraft({ ...base, district: '' }, { regionsLoaded: true, hasDistrictOptions: false })).toBeNull()
    // Has sub-districts requires selecting district
    expect(validateAddressDraft({ ...base, district: '' }, { regionsLoaded: true, hasDistrictOptions: true })?.field).toBe('district')
    expect(validateAddressDraft({ ...base, detail: '太短了' }, { regionsLoaded: true, hasDistrictOptions: true })?.field).toBe('detail')
    expect(validateAddressDraft(base, { regionsLoaded: true, hasDistrictOptions: true })).toBeNull()
  })
})

describe('MP2 书库 R10 筛选状态兼容与 V11 阅读日志构筑', () => {
  it('R10 开关控制无人排队顺位，切换流转方式自动剔除不兼容状态', () => {
    expect(LIBRARY_SORTS.map(s => s.key)).toEqual(['NEWEST', 'UPDATED', 'QUEUE', 'TRIPS'])

    const allEnabled = validLibraryStatuses('', true).map(o => o.key)
    expect(allEnabled.slice(0, 3)).toEqual(['ACTIVE', 'NO_QUEUE', 'ALL'])
    expect(allEnabled).toContain('DRIFT_TRANSIT')
    expect(allEnabled).toContain('LOAN_OUT')
    expect(allEnabled).toContain('TREASURED')

    const r10Disabled = validLibraryStatuses('', false).map(o => o.key)
    expect(r10Disabled).not.toContain('NO_QUEUE')
    expect(r10Disabled.slice(0, 2)).toEqual(['ACTIVE', 'ALL'])

    const driftOnly = validLibraryStatuses('DRIFT', true).map(o => o.key)
    expect(driftOnly).toContain('DRIFT_READY')
    expect(driftOnly).toContain('TREASURED')
    expect(driftOnly).not.toContain('LOAN_READY')
    expect(driftOnly).not.toContain('LOAN_OUT')

    const loanOnly = validLibraryStatuses('LOAN', true).map(o => o.key)
    expect(loanOnly).toContain('LOAN_READY')
    expect(loanOnly).toContain('LOAN_OUT')
    expect(loanOnly).toContain('UNLISTED')
    expect(loanOnly).not.toContain('DRIFT_READY')
    expect(loanOnly).not.toContain('TREASURED')

    // V08-05 mode-status auto normalization
    expect(normalizeDraftStatusForMode('LOAN', 'DRIFT_READING', true)).toBe('ACTIVE')
    expect(normalizeDraftStatusForMode('LOAN', 'TREASURED', true)).toBe('ACTIVE')
    expect(normalizeDraftStatusForMode('DRIFT', 'LOAN_OUT', true)).toBe('ACTIVE')
    expect(normalizeDraftStatusForMode('DRIFT', 'NO_QUEUE', false)).toBe('ACTIVE')
    expect(normalizeDraftStatusForMode('DRIFT', 'NO_QUEUE', true)).toBe('NO_QUEUE')

    expect(libraryStatusOptionLabel('NO_QUEUE')).toBe('无人排队')
    expect(libraryStatusOptionLabel('DRIFT_TRANSIT')).toBe('传递中')
    expect(libraryModeOptionLabel('LOAN')).toBe('借阅')
  })

  it('V11 日志合并借阅返程站、保持阅读次数不增、正确识别匿名站与已下架终点', () => {
    const loanBook: Book = {
      ...sample,
      mode: 'LOAN',
      publicStatus: 'LOAN_READY',
      note: '愿这本书陪你度过安静的周末',
      stations: [
        { city: '南京', date: '2026-05-01', kind: 'PUBLISH', reader: '一苇', readerId: 'r_owner', avatar: 3 },
        { city: '杭州', date: '2026-05-05', kind: 'RECEIVE', reader: '某位读者', readerId: null, avatar: 0, message: '很温暖的散文' },
        { city: '南京', date: '2026-05-12', kind: 'RETURN', reader: '一苇', readerId: 'r_owner', avatar: 3 },
      ],
    }
    const built = buildJourneyLog(loanBook)
    expect(built.tripsCount).toBe(1)
    expect(built.uniqueCitiesCount).toBe(2)
    // Ribbon contains all 3 stops, RETURN stop points back to stationIndex 1 (borrow segment)
    expect(built.ribbonStops).toHaveLength(3)
    expect(built.ribbonStops[2]).toMatchObject({ city: '南京', returning: true, targetStationIndex: 1 })
    // Timeline has 2 reading segments; borrow segment merges return date & note
    expect(built.segments).toHaveLength(2)
    expect(built.segments[0]).toMatchObject({
      badge: '上架',
      period: '2026.05.01 — 2026.05.05',
      message: '愿这本书陪你度过安静的周末',
      anonymous: false,
    })
    expect(built.segments[1]).toMatchObject({
      badge: '已归还',
      period: '2026.05.05 — 2026.05.12',
      message: '很温暖的散文',
      returnNote: '2026-05-12 已归还给 一苇 · 南京',
      anonymous: true,
      avatar: -1,
    })

    // Unlisted copy shows 已下架 rather than 至今 on the final segment
    const unlistedBook: Book = {
      ...sample,
      mode: 'DRIFT',
      publicStatus: 'UNLISTED',
      stations: [
        { city: '苏州', date: '2026-05-01', kind: 'PUBLISH', reader: '甲', readerId: 'r_a', avatar: 1 },
      ],
    }
    const builtUnlisted = buildJourneyLog(unlistedBook)
    expect(builtUnlisted.segments[0]?.period).toBe('2026.05.01 — 已下架')
  })
})

describe('MP3 放书与编辑校验、封面优先级与四类排队阻塞标题', () => {
  it('V24/V25 封面优先级、四类阻塞标题与 3 张实拍上限准确一致', () => {
    expect(MAX_BOOK_PHOTOS).toBe(3)
    expect(blockTitle('FIRST_BOOK')).toBe('先放一本书')
    expect(blockTitle('PAUSED')).toBe('排队资格已暂停')
    expect(blockTitle('NEGATIVE')).toBe('珍藏资格不足')
    expect(blockTitle('FULL')).toBe('想读名额已满')

    expect(describeCoverPreview({ hasPhoto: true, hasMatchedCover: true, title: '围城' })).toBe('首张实拍用作封面')
    expect(describeCoverPreview({ hasPhoto: false, hasMatchedCover: true, title: '围城' })).toBe('已匹配书目封面')
    expect(describeCoverPreview({ hasPhoto: false, hasMatchedCover: false, title: '《围城》' })).toBe('已根据书名生成封面')
    expect(describeCoverPreview({ hasPhoto: false, hasMatchedCover: false, title: '《》' })).toBe('未上传时，自动生成封面')
  })

  it('V24-11 顺序校验与公开文本边界（4/5/500/501 字、地区失败、互斥书况与联系方式拦截）', () => {
    const validInput = {
      isbn: '9780804429573',
      title: '《围城》',
      author: '钱锺书',
      publisher: '人民文学出版社',
      year: '1991',
      category: '文学',
      province: '浙江省',
      city: '杭州',
      mode: 'DRIFT',
      conditions: ['磨损', '其他'],
      conditionNote: '扉页有折痕',
      note: '五个字正好',
    }
    const okOpts = { regionsLoaded: true, uploadingCount: 0, hasFailedPhoto: false }
    expect(validatePublishDraft(validInput, okOpts)).toBeNull()
    expect(new Set(BOOK_CATEGORIES).size).toBe(12)
    for (const category of BOOK_CATEGORIES) {
      expect(validatePublishDraft({ ...validInput, category }, okOpts)).toBeNull()
    }
    for (const category of ['', '全部', '未分类']) {
      expect(validatePublishDraft({ ...validInput, category }, okOpts)?.field).toBe('category')
    }
    expect(bookCategory('生活')).toBe('生活休闲')
    expect(bookCategory('社科')).toBe('人文社科')
    expect(bookCategory('未知')).toBe('')
    expect(libraryShortcuts('全部')).toEqual(['小说','文学','历史传记'])
    expect(libraryShortcuts('社科')).toEqual(['小说','文学','人文社科'])
    for (const count of [3, 6] as const) {
      for (const name of BOOK_CATEGORIES) {
        const shortcuts = libraryShortcuts(name, count)
        expect(new Set(shortcuts).size).toBe(count)
        expect(shortcuts).toContain(name)
      }
    }

    // Photo busy / failed
    expect(validatePublishDraft(validInput, { ...okOpts, uploadingCount: 1 })?.field).toBe('photos')
    expect(validatePublishDraft(validInput, { ...okOpts, hasFailedPhoto: true })?.field).toBe('photos')

    // Bad ISBN, blank title after stripping 《》, bad year, region load failure
    expect(validatePublishDraft({ ...validInput, isbn: '9780804429574' }, okOpts)?.field).toBe('isbn')
    expect(validatePublishDraft({ ...validInput, title: '《  》' }, okOpts)?.field).toBe('title')
    expect(validatePublishDraft({ ...validInput, author: '   ' }, okOpts)?.field).toBe('author')
    expect(validatePublishDraft({ ...validInput, year: '24' }, okOpts)?.field).toBe('year')
    expect(validatePublishDraft(validInput, { ...okOpts, regionsLoaded: false })?.field).toBe('province')

    // Mutually exclusive conditions & contact info in other condition note
    expect(validatePublishDraft({ ...validInput, conditions: ['无问题', '磨损'] }, okOpts)?.field).toBe('conditions')
    expect(validatePublishDraft({ ...validInput, conditionNote: '加微:abc123' }, okOpts)?.field).toBe('conditionNote')
    // Hidden conditionNote when '其他' is unchecked must NOT block submission (V24-05)
    expect(validatePublishDraft({ ...validInput, conditions: [], conditionNote: '加微:abc123' }, okOpts)).toBeNull()

    // Note 4 / 5 / 500 / 501 Unicode codepoints & contact filtering (V24-11)
    expect(codePointLength('四个字呀')).toBe(4)
    expect(validateBookPublicText('四个字呀', 'note')?.field).toBe('note')
    expect(validateBookPublicText('五个字正好', 'note')).toBeNull()
    expect(validateBookPublicText('书'.repeat(500), 'note')).toBeNull()
    expect(validateBookPublicText('书'.repeat(501), 'note')?.field).toBe('note')
    expect(validateBookPublicText('联系我 13800138000', 'note')?.field).toBe('note')
    expect(validateBookPublicText('', 'note')).toBeNull()
  })
})
