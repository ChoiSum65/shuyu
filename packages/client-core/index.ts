export { drawCeladon, type ChartContext, type MapView } from './celadon'
import { CITY_ALIASES, CITY_CENTERS } from './city-centers'
import type { components } from '@shuyu/contracts'
import type { components as mpComponents } from '@shuyu/contracts/miniprogram'

export type Book = components['schemas']['Book']
export type Station = components['schemas']['Station']
export type Context = components['schemas']['Context']
export const statusLabel: Record<Book['publicStatus'], string> = {
  DRIFT_READY:'可排队', DRIFT_TRANSIT:'传递中', DRIFT_READING:'阅读中',
  LOAN_READY:'可借阅', LOAN_OUT:'借出中', UNLISTED:'已下架', TREASURED:'已珍藏'
}
export function isLiveStatus(status: Book['publicStatus']) {
  return status !== 'UNLISTED' && status !== 'TREASURED'
}
export function activeStories(books: Book[]) {
  return books.filter(b => b.stations.length && !['UNLISTED','TREASURED'].includes(b.publicStatus))
}
export function cycle(index:number, delta:number, length:number) {
  return length ? ((index + delta) % length + length) % length : 0
}
export function advance(progress:number, elapsed:number, segments:number) {
  const duration = segments ? 2400 * segments + 1500 : 4500
  const next = progress + Math.max(elapsed,0) / duration
  return { progress: next >= 1 ? 0 : next, finished:next >= 1 }
}
export function received(book:Book) {
  return book.stations.filter(s => s.kind === 'RECEIVE').length
}
export type Session = components['schemas']['Session']
export type User = components['schemas']['User']
export type Credentials = components['schemas']['Credentials']
export type Registration = components['schemas']['Registration']
export type Ticket = components['schemas']['Ticket']
export type Identity = components['schemas']['Identity']
export type ProfileEdit = components['schemas']['ProfileEdit']
export type Entry = components['schemas']['Entry']
export type Peer = components['schemas']['Peer']
export type Profile = components['schemas']['Profile']
export type Mine = components['schemas']['Mine']
export type Footprints = components['schemas']['Footprints']
export type Region = components['schemas']['Region']
export type Regions = components['schemas']['Regions']
export type AddressInput = components['schemas']['AddressInput']
export type Address = components['schemas']['Address']
export type Addresses = components['schemas']['Addresses']
export type Problem = components['schemas']['Problem']
export type Draft = components['schemas']['Draft']
export type BookEdit = components['schemas']['BookEdit']
export type Created = components['schemas']['Created']
export type Match = components['schemas']['Match']
export type Lookup = components['schemas']['Lookup']
export type Asset = components['schemas']['Asset']
export type BookPage = components['schemas']['BookPage']
export type Estimate = components['schemas']['Estimate']
export type Stats = components['schemas']['Stats']
export type Home = components['schemas']['Home']
export type Selection = components['schemas']['Selection']
export type Neighbors = components['schemas']['Neighbors']
export type Visit = components['schemas']['Visit']
export type PublicReader = components['schemas']['PublicReader']
export type Line = components['schemas']['Line']
export type Journey = components['schemas']['Journey']
export type Relationship = components['schemas']['Relationship']
export type Relations = components['schemas']['Relations']
export type DeliveryInput = components['schemas']['DeliveryInput']
export type Confirmation = components['schemas']['Confirmation']
export type Receipt = components['schemas']['Receipt']
export type Delivery = components['schemas']['Delivery']

export type MpSession = mpComponents['schemas']['MpSessionResponse']
export type WechatExchangeRequest = mpComponents['schemas']['WechatExchangeRequest']
export type WechatExchangeResponse = mpComponents['schemas']['WechatExchangeResponse']
export type MpAuthResponse = mpComponents['schemas']['MpAuthResponse']
export type WechatBindRequest = mpComponents['schemas']['WechatBindRequest']

// Equivalent ISBN-10 and ISBN-13 values must address the same edition.
export function isbn13(input:string){
  const value=input.trim().replace(/^ISBN(?:-1[03])?\s*[:：]?/i,'').replace(/[\s-]/g,'').toUpperCase()
  let base=value.slice(0,12)
  const ten=/^\d{9}[\dX]$/.test(value)
  if(ten){
    if([...value].reduce((v,c,i)=>v+(c==='X'?10:Number(c))*(10-i),0)%11)return null
    base='978'+value.slice(0,9)
  }else if(!/^97[89]\d{10}$/.test(value))return null
  const sum=[...base].reduce((v,c,i)=>v+Number(c)*(i%2?3:1),0)
  const normalized=base+String((10-sum%10)%10)
  return ten||normalized===value?normalized:null
}

export function updateTime(iso:string,now:number) {
  const minutes=Math.floor((now-Date.parse(iso))/60000)
  if(minutes<1)return '刚刚更新'
  if(minutes<60)return minutes+' 分钟前更新'
  if(minutes<1440)return Math.floor(minutes/60)+' 小时前更新'
  if(minutes<11520)return Math.floor(minutes/1440)+' 天前更新'
  const day=chinaTime(iso).slice(0,10)
  return (day.slice(0,4)===chinaTime(new Date(now).toISOString()).slice(0,4)?day.slice(5):day)+' 更新'
}
export function chinaTime(iso:string){
  return new Date(Date.parse(iso)+8*3600000).toISOString().slice(0,16).replace('T',' ')
}

export type Quota = components['schemas']['Quota']
export type Task = components['schemas']['Task']
export type Position = components['schemas']['Position']
export type Candidate = components['schemas']['Candidate']
export type Preview = components['schemas']['Preview']
export type Invite = components['schemas']['Invite']
export type Choice = components['schemas']['Choice']
export type Snapshot = components['schemas']['Snapshot']
export type Transfer = components['schemas']['Transfer']
export type Past = components['schemas']['Past']
export type Inbox = components['schemas']['Inbox']
export type ArchiveAction = components['schemas']['ArchiveAction']
export type ArchiveImpact = components['schemas']['ArchiveImpact']

// Shared cross-client constants and pure helpers (no DOM/browser/WeChat runtime APIs).
export const BOOK_CATEGORIES = [
  '小说', '文学', '历史传记', '人文社科', '心理成长', '艺术漫画',
  '科普科技', '经管职场', '生活休闲', '少儿绘本', '学习教育', '其他',
] as const

const legacyCategories = new Map([
  ['社科', '人文社科'], ['艺术', '艺术漫画'], ['生活', '生活休闲'],
  ['心理', '心理成长'], ['科普', '科普科技'],
])

export function bookCategory(value: string): string {
  const name = legacyCategories.get(value) ?? value
  return (BOOK_CATEGORIES as readonly string[]).includes(name) ? name : ''
}

// Keep the selected category visible without displacing the More control.
export function libraryShortcuts(value: string, count: 3 | 6 = 3): string[] {
  const names: string[] = BOOK_CATEGORIES.slice(0, count)
  const selected = bookCategory(value)
  if (selected && !names.includes(selected)) names[count - 1] = selected
  return names
}
export const BOOK_CONDITIONS = ['无问题', '泛黄', '磨损', '书写痕迹', '其他'] as const

export type JacketTheme = 'ivory' | 'pine' | 'clay' | 'mist' | 'indigo'
const JACKET_THEMES: readonly JacketTheme[] = ['ivory', 'pine', 'clay', 'mist', 'indigo']

// Matches Web BookCover.vue Q15 algorithm so every client renders the same fallback jacket.
export function bookJacket(title: string): JacketTheme {
  const normalized = title.trim().normalize('NFC')
  if (!normalized) return 'ivory'
  let seed = 0
  for (const c of normalized) seed = (Math.imul(seed, 31) + c.codePointAt(0)!) >>> 0
  return JACKET_THEMES[seed % JACKET_THEMES.length]!
}

const TINT_COLORS = ['#e9efea', '#f3ebe2', '#e6eff3', '#f3e9e8', '#eeeae1', '#e4eee9'] as const
export function bookTint(bookNo: string): string {
  const tail = Number(bookNo.slice(-4))
  const idx = Number.isFinite(tail) ? Math.abs(tail) % TINT_COLORS.length : 0
  return TINT_COLORS[idx]!
}

export type MapPoint = readonly [number, number]
// Terrain grid: 45°E–165°E, 72°N–3°S. Keep both clients in these world units.
export const MAP_WORLD_WIDTH = 2400
export const MAP_WORLD_HEIGHT = 1800
function projectCity(lon: number, lat: number): MapPoint {
  return [(lon - 45) * MAP_WORLD_WIDTH / 120, (72 - lat) * MAP_WORLD_HEIGHT / 75]
}

const cityPoints = new Map<string, MapPoint>()
for (const [name, center] of Object.entries(CITY_CENTERS)) {
  const point = projectCity(...center)
  cityPoints.set(name, point)
  if (name.endsWith('地区')) cityPoints.set(name.slice(0, -2), point)
}
for (const [full, short] of Object.entries(CITY_ALIASES)) {
  const point = cityPoints.get(short)!
  cityPoints.set(full, point)
  if (full.endsWith('自治州') && short !== '海南州') cityPoints.set(short.slice(0, -1), point)
}

export function cityCoordinate(city: string): MapPoint | undefined {
  const name = city.trim()
  return cityPoints.get(name) ?? cityPoints.get(name.replace(/市$/, ''))
}

// A playlist shares one frame, independent of which voyage is playing.
export function storyCities(books: readonly Book[]): string[] {
  return [...new Set(books.flatMap(book => book.stations.map(station => station.city)))]
}

// The viewport is the unobstructed rectangle after reserving the story panel and controls.
export function fitMap(cities: readonly string[], width: number, height: number) {
  const points = cities.map(cityCoordinate).filter((p): p is MapPoint => p !== undefined)
  if (!points.length) {
    // Full extent already includes the islands and margins beyond the outermost stops.
    const [west, north] = projectCity(73, 54)
    const [east, south] = projectCity(136, 3)
    return { cx: (west + east) / 2, cy: (north + south) / 2,
      scale: Math.min(Math.max(1, width) / (east - west), Math.max(1, height) / (south - north)) }
  }
  const xs = points.map(p => p[0]), ys = points.map(p => p[1])
  const left = Math.min(...xs), top = Math.min(...ys)
  const right = Math.max(...xs), bottom = Math.max(...ys)
  const w = right - left, h = bottom - top
  // A quadratic bow extends at most half of the perpendicular control offset.
  const scale = Math.min(3, Math.max(1, width) / Math.max(175, w + h * .23),
    Math.max(1, height) / Math.max(110, h + w * .28))
  return { cx: (left + right) / 2, cy: (top + bottom) / 2, scale }
}

export interface RouteLeg {
  readonly fromCity: string
  readonly toCity: string
  readonly returning: boolean
  readonly x1: number
  readonly y1: number
  readonly cx: number
  readonly cy: number
  readonly x2: number
  readonly y2: number
}

export function buildRouteLegs(stations: readonly Station[]): RouteLeg[] {
  const legs: RouteLeg[] = []
  for (let i = 1; i < stations.length; i++) {
    const prev = stations[i - 1]!
    const curr = stations[i]!
    const start = cityCoordinate(prev.city), end = cityCoordinate(curr.city)
    if (!start || !end || start === end) continue
    const [x1, y1] = start
    const [x2, y2] = end
    const returning = curr.kind === 'RETURN'
    const cx = (x1 + x2) / 2 + (y2 - y1) * 0.23
    const cy = (y1 + y2) / 2 - (x2 - x1) * 0.28
    legs.push({ fromCity: prev.city, toCity: curr.city, returning, x1, y1, cx, cy, x2, y2 })
  }
  return legs
}

export interface BoatSample {
  readonly x: number
  readonly y: number
  readonly legIndex: number
  readonly t: number
  readonly angleRad: number
}

// Ramp speed up and down at each stop so turns and returns have no velocity jump.
export function boatLegProgress(count: number, progress: number): number {
  const position = Math.max(0, Math.min(1, progress * 1.08)) * count
  const leg = Math.floor(position)
  const t = position - leg
  const ramp = 0.09
  const speed = 1 / (1 - ramp)
  if (t < ramp) return leg + speed * t * t / (2 * ramp)
  if (t > 1 - ramp) return leg + 1 - speed * (1 - t) ** 2 / (2 * ramp)
  return leg + speed * (t - ramp / 2)
}

export function sampleBoatPoint(legs: readonly RouteLeg[], progress: number): BoatSample | null {
  if (!legs.length) return null
  const scaled = boatLegProgress(legs.length, progress)
  const legIndex = Math.min(Math.floor(scaled), legs.length - 1)
  const leg = legs[legIndex]!
  const t = Math.max(0, Math.min(1, scaled - legIndex))
  const u = 1 - t
  const x = u * u * leg.x1 + 2 * t * u * leg.cx + t * t * leg.x2
  const y = u * u * leg.y1 + 2 * t * u * leg.cy + t * t * leg.y2
  const dx = 2 * u * (leg.cx - leg.x1) + 2 * t * (leg.x2 - leg.cx)
  const dy = 2 * u * (leg.cy - leg.y1) + 2 * t * (leg.y2 - leg.cy)
  return { x, y, legIndex, t, angleRad: Math.atan2(dy, dx) }
}

export function pickStoryStation(book: Book, stationIndex = -1) {
  const chosen = stationIndex >= 0
    ? book.stations[stationIndex]
    : [...book.stations].reverse().find(s => s.kind !== 'PUBLISH' && s.message)
  const station = chosen || book.stations[0]!
  const index = book.stations.indexOf(station)
  const quote = station.kind === 'PUBLISH' ? book.note : (station.message || '')
  return { station, index: index < 0 ? 0 : index, quote }
}

export function blockMessage(reason?: string, graceUntil?: string | null): string {
  if (reason === 'FIRST_BOOK') return '先放出一本书，就能加入想读队列。漂流和借阅都可以。'
  if (reason === 'PAUSED') {
    return '你主动下架或珍藏了最后一本在架书。放一本书或恢复流转，即可恢复资格。' +
      (graceUntil ? '已有排位的宽限截止至 ' + chinaTime(graceUntil) + '，期满保留队首和已选中的交接。' : '')
  }
  if (reason === 'NEGATIVE') return '珍藏资格为负，暂时不能新增排队或接受新书。亲自传出自己上架的漂流书，待对方签收后可恢复 1 次。'
  if (reason === 'FULL') return '排队和手里待传的书已占满两个名额。可以退出其他排队，或将手里的书传出、归还，等对方签收后再来。'
  return ''
}

export function formatAddressSnapshot(a?: Snapshot | null): string {
  if (!a) return ''
  return [a.name, a.phone, a.province, a.province.startsWith(a.city) ? '' : a.city, a.district, a.detail]
    .filter(Boolean).join(' ')
}

export function normalizeBookTitle(raw: string): string {
  let title = raw.trim()
  if (title.startsWith('《') && title.endsWith('》')) {
    title = title.slice(1, -1).trim()
  }
  return title
}

export function hasProhibitedPublicContact(raw: string): boolean {
  const compact = raw.normalize('NFKC').replace(/[\s\u200b-\u200f\ufeff]/g, '')
  if (/(@|https?:|www\.|[a-z0-9-]+\.[a-z]{2,}|(?:[0-9][-._]?){7}|(?:微信号?|扣扣|[+加]微|[+加]v|vx|wx|qq|wechat)[:0-9_a-z-])/i.test(compact)) {
    return true
  }
  return /(招嫖|代开发票|刷单返利|出售假证|博彩平台|办假证)/.test(compact)
}

export const AVATAR_NAMES = [
  '读书的女孩', '橘猫', '戴眼镜的男孩', '丸子头女孩',
  '棒球帽男孩', '微笑的女孩', '白色小狗', '戴帽子与眼镜的男孩',
  '读书的男孩', '黄衣女孩', '黑猫', '双辫女孩',
  '红衣女孩', '圆眼镜女孩', '胡须男子', '白兔',
] as const

export function avatarSpritePosition(index?: number | null): string {
  const i = typeof index === 'number' && Number.isInteger(index) && index >= 0 && index <= 15 ? index : 0
  const col = i % 4
  const row = Math.floor(i / 4)
  return `${((col * 100) / 3).toFixed(4)}% ${((row * 100) / 3).toFixed(4)}%`
}

export function formatUnreadCount(unread: number): string {
  if (!unread || unread <= 0) return ''
  return unread > 99 ? '99+' : String(unread)
}

export function formatAddressRegion(a: { province?: string; city?: string; district?: string; detail?: string }): string {
  const p = (a.province || '').trim()
  const c = (a.city || '').trim()
  const showCity = c && !p.startsWith(c) ? c : ''
  return [p, showCity, (a.district || '').trim(), (a.detail || '').trim()].filter(Boolean).join(' ')
}

export interface ValidationIssue {
  readonly field: string
  readonly message: string
}

function hasEmojiOrPictographic(text: string): boolean {
  if (/[\p{Extended_Pictographic}]/u.test(text)) return true
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    if ((cp >= 0x1f1e6 && cp <= 0x1f1ff) || (cp >= 0x1f3fb && cp <= 0x1f3ff) || cp === 0x20e3 || cp === 0xfe0f) {
      return true
    }
  }
  return false
}

function hasInvisibleControl(text: string): boolean {
  return /[\p{Cf}\p{Cc}]/u.test(text)
}

function checkPublicWords(raw: string, field: string): ValidationIssue | null {
  const compact = raw.normalize('NFKC').replace(/[\s\p{Cf}]/gu, '')
  if (/(@|https?:|www\.|[a-z0-9-]+\.[a-z]{2,}|(?:[0-9][-._]?){7}|(?:微信号?|扣扣|[+加]微|[+加]v|vx|wx|qq|wechat)[:0-9_a-z-])/i.test(compact)) {
    return { field, message: '请勿填写联系方式或网址' }
  }
  if (/(招嫖|代开发票|刷单返利|出售假证|博彩平台|办假证)/.test(compact)) {
    return { field, message: '请换个说法' }
  }
  return null
}

/**
 * Mirrors backend ProfileController.validate for instant field-level feedback (V19).
 */
export function validateProfileDraft(input: { name: string; bio: string; avatar: number }): ValidationIssue | null {
  if (!Number.isInteger(input.avatar) || input.avatar < 0 || input.avatar > 15) {
    return { field: 'avatar', message: '请选择头像' }
  }
  const name = input.name.trim()
  const nameLen = Array.from(name).length
  if (nameLen < 2 || nameLen > 12) {
    return { field: 'name', message: '昵称需要 2–12 个字' }
  }
  const normName = name.normalize('NFKC')
  if (hasEmojiOrPictographic(normName)) {
    return { field: 'name', message: '昵称不能含有表情符号' }
  }
  if (hasInvisibleControl(normName)) {
    return { field: 'name', message: '昵称中不能包含不可见字符' }
  }
  const nameWordIssue = checkPublicWords(normName, 'name')
  if (nameWordIssue) return nameWordIssue

  const bio = input.bio.trim()
  const bioLen = Array.from(bio).length
  if (bioLen > 60) {
    return { field: 'bio', message: '个人简介最多 60 个字' }
  }
  const bioWordIssue = checkPublicWords(bio.normalize('NFKC'), 'bio')
  if (bioWordIssue) return bioWordIssue
  return null
}

/**
 * Mirrors PRD V22 field order and AddressController validation rules.
 */
export function validateAddressDraft(
  input: {
    name: string
    phone: string
    province: string
    city: string
    district: string
    detail: string
    tag: string
  },
  options: { regionsLoaded: boolean; hasDistrictOptions: boolean },
): ValidationIssue | null {
  const name = input.name.trim()
  const nameLen = Array.from(name).length
  if (nameLen < 2 || nameLen > 20) {
    return { field: 'name', message: '请填写 2–20 字的收件人姓名' }
  }
  const phone = input.phone.trim()
  if (!/^\d{11}$/.test(phone)) {
    return { field: 'phone', message: '请输入正确的 11 位手机号' }
  }
  if (!options.regionsLoaded) {
    return { field: 'province', message: '地区数据加载失败，请先重试加载后再提交' }
  }
  if (!input.province.trim()) {
    return { field: 'province', message: '请选择所在省份' }
  }
  if (!input.city.trim()) {
    return { field: 'city', message: '请选择所在城市' }
  }
  if (options.hasDistrictOptions && !input.district.trim()) {
    return { field: 'district', message: '请选择所在区县' }
  }
  const detail = input.detail.trim()
  const detailLen = Array.from(detail).length
  if (detailLen < 5 || detailLen > 60) {
    return { field: 'detail', message: '请填写 5–60 字的详细地址' }
  }
  if (input.tag && !['家', '学校', '公司', '其他'].includes(input.tag)) {
    return { field: 'tag', message: '请选择地址标签' }
  }
  return null
}

// MP2 shared library filter, status compatibility (R10 / V08), and journey log (V11) helpers.
export const LIBRARY_SORTS = [
  { key: 'NEWEST', label: '最新上架' },
  { key: 'UPDATED', label: '最近更新' },
  { key: 'QUEUE', label: '排队最少' },
  { key: 'TRIPS', label: '漂流最多' },
] as const

export type LibrarySortKey = (typeof LIBRARY_SORTS)[number]['key']

export interface LibraryStatusOption {
  readonly key: string
  readonly label: string
}

/**
 * Mirrors PublicCatalog.java & V08 mode/status compatibility rules.
 * NO_QUEUE is placed right after ACTIVE when shuyu.r10.enabled is true.
 */
export function validLibraryStatuses(mode: string, noQueueEnabled: boolean): LibraryStatusOption[] {
  const options: LibraryStatusOption[] = [{ key: 'ACTIVE', label: '流转中' }]
  if (noQueueEnabled) {
    options.push({ key: 'NO_QUEUE', label: '无人排队' })
  }
  options.push({ key: 'ALL', label: '全部状态' })
  if (mode !== 'LOAN') {
    options.push(
      { key: 'DRIFT_READY', label: '可排队' },
      { key: 'DRIFT_TRANSIT', label: '传递中' },
      { key: 'DRIFT_READING', label: '阅读中' },
    )
  }
  if (mode !== 'DRIFT') {
    options.push(
      { key: 'LOAN_READY', label: '可借阅' },
      { key: 'LOAN_OUT', label: '借出中' },
    )
  }
  options.push({ key: 'UNLISTED', label: '已下架' })
  if (mode !== 'LOAN') {
    options.push({ key: 'TREASURED', label: '已珍藏' })
  }
  return options
}

export function normalizeDraftStatusForMode(mode: string, status: string, noQueueEnabled: boolean): string {
  const valid = validLibraryStatuses(mode, noQueueEnabled)
  return valid.some(item => item.key === status) ? status : 'ACTIVE'
}

export function libraryStatusOptionLabel(status: string): string {
  if (status === 'ACTIVE') return '流转中'
  if (status === 'NO_QUEUE') return '无人排队'
  if (status === 'ALL') return '全部状态'
  return statusLabel[status as Book['publicStatus']] || status
}

export function libraryModeOptionLabel(mode: string): string {
  if (mode === 'DRIFT') return '漂流'
  if (mode === 'LOAN') return '借阅'
  return '不限'
}

export interface JourneyRibbonStop {
  readonly stationIndex: number
  readonly targetStationIndex: number
  readonly city: string
  readonly returning: boolean
}

export interface JourneySegment {
  readonly stationIndex: number
  readonly city: string
  readonly reader: string
  readonly readerId: string
  readonly avatar: number
  readonly anonymous: boolean
  readonly kind: 'PUBLISH' | 'RECEIVE'
  readonly badge: string
  readonly period: string
  readonly message: string
  readonly returnNote: string
}

export interface BuiltJourneyLog {
  readonly ribbonStops: JourneyRibbonStop[]
  readonly segments: JourneySegment[]
  readonly uniqueCitiesCount: number
  readonly tripsCount: number
}

function dotDate(isoDay: string): string {
  return (isoDay || '').replace(/-/g, '.')
}

/**
 * Mirrors V11 & Web JourneyLog.vue:
 * - Ribbon renders every station (including RETURN with returning=true) and maps RETURN taps to the preceding borrow segment.
 * - Timeline omits standalone RETURN rows and merges return date/city/owner into the corresponding borrow segment.
 */
export function buildJourneyLog(book: Book): BuiltJourneyLog {
  const stops = book.stations || []
  const live = isLiveStatus(book.publicStatus)
  const ribbonStops: JourneyRibbonStop[] = []
  const segments: JourneySegment[] = []

  let lastSegmentStationIdx = 0
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i]!
    const returning = s.kind === 'RETURN'
    if (returning) {
      ribbonStops.push({
        stationIndex: i,
        targetStationIndex: lastSegmentStationIdx,
        city: s.city,
        returning: true,
      })
      continue
    }

    lastSegmentStationIdx = i
    ribbonStops.push({
      stationIndex: i,
      targetStationIndex: i,
      city: s.city,
      returning: false,
    })

    const next = stops[i + 1]
    const nextIsReturn = next?.kind === 'RETURN'
    const badge =
      i === 0
        ? '上架'
        : nextIsReturn
          ? '已归还'
          : next
            ? '已读完'
            : statusLabel[book.publicStatus] || book.publicStatus
    const endLabel = next
      ? dotDate(next.date)
      : live
        ? '至今'
        : statusLabel[book.publicStatus] || book.publicStatus
    const period = `${dotDate(s.date)} — ${endLabel}`
    const returnNote = nextIsReturn && next ? `${next.date} 已归还给 ${next.reader} · ${next.city}` : ''
    const hasReaderId = Boolean(s.readerId)

    segments.push({
      stationIndex: i,
      city: s.city,
      reader: s.reader,
      readerId: s.readerId || '',
      avatar: hasReaderId ? (s.avatar ?? 0) : -1,
      anonymous: !hasReaderId,
      kind: s.kind === 'PUBLISH' ? 'PUBLISH' : 'RECEIVE',
      badge,
      period,
      message: i === 0 ? book.note || '' : s.message || '',
      returnNote,
    })
  }

  const uniqueCities = new Set(stops.map(s => s.city))
  return {
    ribbonStops,
    segments,
    uniqueCitiesCount: uniqueCities.size,
    tripsCount: received(book),
  }
}

// MP3 shared publishing, editing, cover preview (V24–V26), and queue block (V12–V13) helpers.
export const MAX_BOOK_PHOTOS = 3

export function codePointLength(raw: string): number {
  return Array.from(raw.trim()).length
}

export function blockTitle(reason?: string): string {
  if (reason === 'FIRST_BOOK') return '先放一本书'
  if (reason === 'PAUSED') return '排队资格已暂停'
  if (reason === 'NEGATIVE') return '珍藏资格不足'
  if (reason === 'FULL') return '想读名额已满'
  return '暂时无法排队'
}

export function describeCoverPreview(input: {
  hasPhoto: boolean
  hasMatchedCover: boolean
  title: string
}): string {
  if (input.hasPhoto) return '首张实拍用作封面'
  if (input.hasMatchedCover) return '已匹配书目封面'
  return normalizeBookTitle(input.title) ? '已根据书名生成封面' : '未上传时，自动生成封面'
}

/**
 * Mirrors backend Publishing.publicText for both publish and edit pages (V24 / V26).
 */
export function validateBookPublicText(raw: string, field: 'note' | 'conditionNote'): ValidationIssue | null {
  const cleaned = raw.trim()
  const len = Array.from(cleaned).length
  if (field === 'note' && len !== 0 && (len < 5 || len > 500)) {
    return { field, message: '放书寄语请填写 5–500 字，或留空' }
  }
  if (field === 'conditionNote' && len > 50) {
    return { field, message: '其他书况说明最多 50 字' }
  }
  if (!len) return null
  return checkPublicWords(cleaned.normalize('NFKC'), field)
}

export interface PublishDraftValidationInput {
  isbn: string
  title: string
  author: string
  publisher: string
  year: string
  category: string
  province: string
  city: string
  mode: string
  conditions: readonly string[]
  conditionNote: string
  note: string
}

export interface PublishDraftValidationOptions {
  regionsLoaded: boolean
  uploadingCount: number
  hasFailedPhoto: boolean
}

/**
 * Mirrors PRD V24 field order and backend Publishing.publish validation rules.
 */
export function validatePublishDraft(
  input: PublishDraftValidationInput,
  options: PublishDraftValidationOptions,
): ValidationIssue | null {
  if (options.uploadingCount > 0) {
    return { field: 'photos', message: '照片上传中，请稍候' }
  }
  if (options.hasFailedPhoto) {
    return { field: 'photos', message: '有照片上传失败，请先重试或移除' }
  }
  if (input.isbn.trim() && !isbn13(input.isbn)) {
    return { field: 'isbn', message: 'ISBN 有误，请检查位数和校验码，或清空后手动填写。' }
  }
  const title = normalizeBookTitle(input.title)
  if (!title) {
    return { field: 'title', message: '请填写书名' }
  }
  const titleWords = checkPublicWords(title.normalize('NFKC'), 'title')
  if (titleWords) return titleWords

  const author = input.author.trim()
  if (!author) {
    return { field: 'author', message: '请填写作者' }
  }
  const authorWords = checkPublicWords(author.normalize('NFKC'), 'author')
  if (authorWords) return authorWords

  const publisher = input.publisher.trim()
  if (publisher) {
    const pubWords = checkPublicWords(publisher.normalize('NFKC'), 'publisher')
    if (pubWords) return pubWords
  }

  const year = input.year.trim()
  if (year && !/^\d{4}$/.test(year)) {
    return { field: 'year', message: '请输入四位出版年份' }
  }
  if (!(BOOK_CATEGORIES as readonly string[]).includes(input.category)) {
    return { field: 'category', message: '请选择分类' }
  }
  if (!options.regionsLoaded) {
    return { field: 'province', message: '地区列表加载失败，请先重试加载后再提交' }
  }
  if (!input.province.trim()) {
    return { field: 'province', message: '请选择所在省份' }
  }
  if (!input.city.trim()) {
    return { field: 'city', message: '请选择所在城市' }
  }
  if (input.mode !== 'DRIFT' && input.mode !== 'LOAN') {
    return { field: 'mode', message: '请选择流转方式' }
  }
  const conds = input.conditions || []
  const validConds = BOOK_CONDITIONS as readonly string[]
  if (
    conds.some(c => !validConds.includes(c)) ||
    (conds.includes('无问题') && conds.length > 1) ||
    new Set(conds).size !== conds.length
  ) {
    return { field: 'conditions', message: '请核对书况' }
  }
  if (conds.includes('其他')) {
    const condIssue = validateBookPublicText(input.conditionNote, 'conditionNote')
    if (condIssue) return condIssue
  }
  return validateBookPublicText(input.note, 'note')
}
