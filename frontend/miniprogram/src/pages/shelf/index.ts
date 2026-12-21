import { statusLabel, type Book, type Mine } from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { fetchBook, fetchMe } from '../../services/books'
import { clearSupplementIntent, consumeTabIntent, setAuthReturnIntent } from '../../state/intent'
import { SequenceGate } from '../../state/query'
import { setReadingContext } from '../../state/reading'
import { isLoggedIn } from '../../state/session'

type ShelfTabKey = 'mine' | 'waiting' | 'past' | 'saved'

interface ShelfBookRow {
  bookNo: string
  title: string
  author: string
  mode: 'DRIFT' | 'LOAN'
  publicStatus: Book['publicStatus']
  statusText: string
  coverKey: string
  photoId: string
  city: string
  cycleId: string
  taskLabel: string
}

Page({
  data: {
    loggedIn: false,
    loading: false,
    activeTab: 'mine' as ShelfTabKey,
    used: 0,
    credits: 0,
    graceNotice: '',
    rows: [] as ShelfBookRow[],
    tabs: [
      { key: 'mine', label: '我的书' },
      { key: 'waiting', label: '我想读的' },
      { key: 'past', label: '曾经接过' },
      { key: 'saved', label: '我的收藏' },
    ],
  },

  mineData: null as Mine | null,
  bookCache: {} as Record<string, Book>,
  gate: new SequenceGate(true),

  onShow() {
    const intent = consumeTabIntent('shelf')
    if (intent?.shelfTab) {
      this.setData({ activeTab: intent.shelfTab })
    }
    const logged = isLoggedIn()
    this.setData({ loggedIn: logged })
    if (!logged) {
      this.mineData = null
      this.bookCache = {}
      this.setData({ rows: [], used: 0, credits: 0 })
      return
    }
    void this.loadShelf()
  },

  async loadShelf() {
    const valid = this.gate.begin()
    this.setData({ loading: true })
    try {
      const mine = await fetchMe()
      if (!valid()) return
      this.mineData = mine
      this.setData({
        used: mine.used,
        credits: mine.credits,
        graceNotice: mine.quota.graceUntil ? '排队资格已暂停，放一本书或恢复流转即可恢复。' : mine.credits < 0 ? '珍藏余额为负，传出本人上架漂流书后恢复。' : '',
      })
      await this.renderActiveTab(valid)
    } catch {
      if (valid()) {
        this.setData({ loading: false })
        getPlatform().toast('加载书架失败，请稍后重试')
      }
    }
  },

  async renderActiveTab(valid: () => boolean) {
    const mine = this.mineData
    if (!mine) return
    const tab = this.data.activeTab
    const bookNos =
      tab === 'mine'
        ? mine.shelf
        : tab === 'waiting'
          ? mine.waiting
          : tab === 'past'
            ? mine.past.map(p => p.bookNo)
            : mine.saved

    // Load visible batch with deduplication (capped at first 20 items in MP0)
    const slice = bookNos.slice(0, 20)
    const missing = slice.filter(no => !this.bookCache[no])
    await Promise.all(
      missing.map(async no => {
        try {
          const b = await fetchBook(no)
          this.bookCache[no] = b
        } catch {
          // Ignore disappeared copies gracefully
        }
      }),
    )
    if (!valid()) return

    const taskMap = new Map(mine.tasks.map(t => [t.bookNo, t]))
    const rows: ShelfBookRow[] = []
    for (const no of slice) {
      const b = this.bookCache[no]
      if (!b) continue
      const t = taskMap.get(no)
      rows.push({
        bookNo: b.bookNo,
        title: b.title,
        author: b.author,
        mode: b.mode,
        publicStatus: b.publicStatus,
        statusText: t?.label || statusLabel[b.publicStatus] || b.publicStatus,
        coverKey: b.coverKey || '',
        photoId: b.photos[0] || '',
        city: b.stations[b.stations.length - 1]?.city || '',
        cycleId: t?.cycleId || '',
        taskLabel: t?.label || '',
      })
    }
    this.setData({ rows, loading: false })
  },

  onSwitchTab(e: WechatMiniprogram.BaseEvent) {
    const key = e.currentTarget.dataset.key as ShelfTabKey
    if (!key || key === this.data.activeTab) return
    this.setData({ activeTab: key })
    const valid = this.gate.begin()
    void this.renderActiveTab(valid)
  },

  onOpenRow(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (!bookNo) return
    setReadingContext({ source: 'shelf', backLabel: '书架' })
    void getPlatform().navigateTo(`/pages/book/index?bookNo=${encodeURIComponent(bookNo)}`)
  },

  onOpenTask(e: WechatMiniprogram.BaseEvent) {
    const cycleId = String(e.currentTarget.dataset.cycleId || '')
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (!cycleId) return
    void getPlatform().navigateTo(
      `/flow/detail/index?cycleId=${encodeURIComponent(cycleId)}&bookNo=${encodeURIComponent(bookNo)}`,
    )
  },

  onLogin() {
    setAuthReturnIntent({ action: 'shelf' })
    void getPlatform().navigateTo('/account/auth/index?mode=login')
  },

  onOpenGuide() {
    void getPlatform().navigateTo('/account/guide/index')
  },

  onEmptyAction() {
    if (this.data.activeTab === 'mine') {
      clearSupplementIntent()
      void getPlatform().navigateTo('/publish/form/index?source=shelf')
    } else {
      void getPlatform().switchTab('/pages/library/index')
    }
  },
})
