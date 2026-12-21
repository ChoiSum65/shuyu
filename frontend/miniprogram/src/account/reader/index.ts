import { statusLabel, type Entry, type Peer, type Profile } from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError } from '../../services/api'
import { fetchReaderProfile } from '../../services/books'
import { SequenceGate } from '../../state/query'
import { setReadingContext } from '../../state/reading'
import { getSessionState } from '../../state/session'

type FootTab = 'all' | 'sent' | 'received' | 'notes'

interface FootprintView {
  key: string
  bookNo: string
  title: string
  author: string
  modeLabel: string
  isLoan: boolean
  coverKey: string
  photoId: string
  eventLabel: string
  city: string
  dayText: string
  note: string
  statusText: string
  currentCity: string
  trips: number
}

const FOOT_TABS: ReadonlyArray<{ key: FootTab; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'sent', label: '放出的' },
  { key: 'received', label: '接过的' },
  { key: 'notes', label: '留言' },
]

function mapEntry(e: Entry, idx: number): FootprintView {
  return {
    key: `${e.bookNo}-${idx}`,
    bookNo: e.bookNo,
    title: e.title,
    author: e.author,
    modeLabel: e.mode === 'LOAN' ? '借阅' : '漂流',
    isLoan: e.mode === 'LOAN',
    coverKey: e.coverKey || '',
    photoId: e.photo || '',
    eventLabel: e.kind === 'PUBLISH' ? '放出一本书' : '接过一本书',
    city: e.city,
    dayText: e.day.replace(/-/g, '.'),
    note: e.note || '',
    statusText: statusLabel[e.publicStatus] || e.publicStatus,
    currentCity: e.currentCity,
    trips: e.trips,
  }
}

Page({
  data: {
    publicId: '',
    fromMe: false,
    isSelfExternal: false,
    loading: true,
    notFound: false,
    loadError: false,
    readerName: '',
    readerAvatar: 0,
    readerBio: '',
    sent: 0,
    received: 0,
    places: 0,
    tabs: FOOT_TABS,
    activeTab: 'all' as FootTab,
    entries: [] as FootprintView[],
    emptyTitle: '暂时没有公开足迹',
    emptyAction: '去逛书库',
    peers: [] as Peer[],
  },

  rawEntries: [] as Entry[],
  gate: new SequenceGate(false),

  onLoad(query: Record<string, string | undefined>) {
    const publicId = (query.id || '').trim()
    const fromMe = query.from === 'me'
    this.setData({ publicId, fromMe })
    void this.loadProfile()
  },

  onShow() {
    const selfId = getSessionState().user?.publicId || ''
    this.setData({
      isSelfExternal: Boolean(selfId && selfId === this.data.publicId && !this.data.fromMe),
    })
  },

  async loadProfile() {
    if (!this.data.publicId) {
      this.setData({ loading: false, notFound: true, loadError: false })
      return
    }
    const valid = this.gate.begin()
    this.setData({ loading: true, notFound: false, loadError: false })
    try {
      // V20: strictly read public profile endpoint only; never fetch private /me data here.
      const profile: Profile = await fetchReaderProfile(this.data.publicId)
      if (!valid()) return
      this.rawEntries = profile.entries
      const selfId = getSessionState().user?.publicId || ''
      this.setData({
        loading: false,
        readerName: profile.reader.name,
        readerAvatar: profile.reader.avatar,
        readerBio: profile.reader.bio || '',
        sent: profile.sent,
        received: profile.received,
        places: profile.places,
        peers: profile.peers.slice(0, 6),
        isSelfExternal: Boolean(selfId && selfId === profile.reader.publicId && !this.data.fromMe),
      })
      this.applyTab(this.data.activeTab)
    } catch (err) {
      if (!valid()) return
      if (err instanceof ApiError && err.status === 404) {
        this.setData({ loading: false, notFound: true, loadError: false })
      } else {
        this.setData({ loading: false, notFound: false, loadError: true })
      }
    }
  },

  applyTab(tab: FootTab) {
    const filtered = this.rawEntries.filter(e => {
      if (tab === 'all') return true
      if (tab === 'sent') return e.kind === 'PUBLISH'
      if (tab === 'received') return e.kind === 'RECEIVE'
      return Boolean(e.note)
    })
    const emptyTitle =
      tab === 'all'
        ? '暂时没有公开足迹'
        : tab === 'sent'
          ? '还没有放出过书'
          : tab === 'received'
            ? '还没有接过书'
            : '暂时没有公开留言'
    const emptyAction = tab === 'all' ? '去逛书库' : '查看全部足迹'
    this.setData({
      activeTab: tab,
      entries: filtered.map(mapEntry),
      emptyTitle,
      emptyAction,
    })
  },

  onSelectTab(e: WechatMiniprogram.BaseEvent) {
    const tab = (e.currentTarget.dataset.tab || 'all') as FootTab
    this.applyTab(tab)
  },

  onEmptyAction() {
    if (this.data.activeTab === 'all') {
      void getPlatform().switchTab('/pages/library/index')
      return
    }
    this.applyTab('all')
  },

  onOpenBook(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (!bookNo) return
    setReadingContext({ source: 'reader', backLabel: '读者' })
    void getPlatform().navigateTo(`/pages/book/index?bookNo=${encodeURIComponent(bookNo)}`)
  },

  onOpenPeer(e: WechatMiniprogram.BaseEvent) {
    const id = String(e.currentTarget.dataset.publicId || '')
    if (!id || id === this.data.publicId) return
    void getPlatform().navigateTo(`/account/reader/index?id=${encodeURIComponent(id)}`)
  },

  onGoMyHome() {
    void getPlatform().switchTab('/pages/me/index')
  },

  onGoLibrary() {
    void getPlatform().switchTab('/pages/library/index')
  },

  onRetry() {
    void this.loadProfile()
  },
})
