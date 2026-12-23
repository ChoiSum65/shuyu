import {
  BOOK_CATEGORIES,
  LIBRARY_SORTS,
  libraryShortcuts,
  bookTint,
  isLiveStatus,
  libraryModeOptionLabel,
  libraryStatusOptionLabel,
  normalizeDraftStatusForMode,
  received,
  updateTime,
  validLibraryStatuses,
  type Book,
  type LibraryStatusOption,
} from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError } from '../../services/api'
import {
  fetchBookRelations,
  fetchBooks,
  fetchBooksCount,
  fetchMe,
  removeBookmark,
  saveBookmark,
  type LibraryQuery,
} from '../../services/books'
import { fetchPersonalRandom, fetchRandomBooks } from '../../services/home'
import { consumeTabIntent, setAuthReturnIntent } from '../../state/intent'
import { SequenceGate } from '../../state/query'
import { getPreferredView, setPreferredView, setReadingContext } from '../../state/reading'
import { isLoggedIn } from '../../state/session'

interface LibraryCard {
  bookNo: string
  title: string
  author: string
  mode: 'DRIFT' | 'LOAN'
  modeText: string
  publicStatus: Book['publicStatus']
  isLive: boolean
  coverKey: string
  photoId: string
  tint: string
  city: string
  queueSize: number
  trips: number
  updatedText: string
  summary: string
  saved: boolean
  personalHint: string
}

interface FilterChip {
  key: 'q' | 'category' | 'mode' | 'status' | 'city'
  label: string
}

const CATEGORIES = ['全部', ...BOOK_CATEGORIES]

Page({
  data: {
    loading: true,
    loadError: '',
    randomBusy: false,
    q: '',
    category: '全部',
    sort: 'NEWEST',
    sortLabel: '最新上架',
    listView: false,
    modeFilter: '',
    statusFilter: 'ACTIVE',
    cityFilter: '',
    activeFilterCount: 0,
    activeChips: [] as FilterChip[],
    noQueueEnabled: true,
    cities: [] as string[],
    total: 0,
    page: 1,
    hasMore: false,
    items: [] as LibraryCard[],
    categories: BOOK_CATEGORIES,
    categoriesOpen: false,
    shortcuts: libraryShortcuts('全部'),
    sorts: LIBRARY_SORTS,
    sheetMode: '' as '' | 'filter' | 'sort',
    draftMode: '',
    draftStatus: 'ACTIVE',
    draftCity: '',
    draftStatusOptions: validLibraryStatuses('', true) as LibraryStatusOption[],
    draftEstimate: 0,
    estimateLoading: false,
    estimateFailed: false,
  },

  gate: new SequenceGate(false),
  estimateGate: new SequenceGate(false),
  searchTimer: 0 as unknown as ReturnType<typeof setTimeout> | number,
  rawItems: [] as Book[],
  savedSet: new Set<string>(),
  personalHintByBook: {} as Record<string, string>,
  bookmarkBusy: new Set<string>(),

  onLoad() {
    this.setData({ listView: getPreferredView() === 'list' })
  },

  onShow() {
    const viewIsList = getPreferredView() === 'list'
    const intent = consumeTabIntent('library')
    const patch: Record<string, unknown> = {}
    if (viewIsList !== this.data.listView) {
      patch.listView = viewIsList
    }
    if (intent?.city) {
      patch.cityFilter = intent.city
      patch.statusFilter = 'ACTIVE'
      patch.page = 1
    }
    if (Object.keys(patch).length) {
      this.setData(patch)
    }
    this.syncConditionIndicators()
    void this.loadPage(1, false)
  },

  onUnload() {
    if (this.searchTimer) clearTimeout(this.searchTimer as ReturnType<typeof setTimeout>)
    this.gate.invalidate()
    this.estimateGate.invalidate()
  },

  currentQuery(page = 1, override?: { mode?: string; status?: string; city?: string }): LibraryQuery {
    return {
      q: this.data.q.trim() || undefined,
      category: this.data.category === '全部' ? undefined : this.data.category,
      sort: this.data.sort,
      mode: (override?.mode ?? this.data.modeFilter) || undefined,
      status: override?.status ?? this.data.statusFilter,
      city: (override?.city ?? this.data.cityFilter) || undefined,
      page,
      pageSize: 20,
    }
  },

  syncConditionIndicators() {
    const chips: FilterChip[] = []
    const q = this.data.q.trim()
    if (q) chips.push({ key: 'q', label: q })
    if (this.data.category !== '全部') chips.push({ key: 'category', label: this.data.category })

    let filterCount = 0
    if (this.data.modeFilter) {
      filterCount += 1
      chips.push({ key: 'mode', label: libraryModeOptionLabel(this.data.modeFilter) })
    }
    if (this.data.statusFilter !== 'ACTIVE') {
      filterCount += 1
      chips.push({ key: 'status', label: libraryStatusOptionLabel(this.data.statusFilter) })
    }
    if (this.data.cityFilter) {
      filterCount += 1
      chips.push({ key: 'city', label: this.data.cityFilter })
    }
    this.setData({ activeFilterCount: filterCount, activeChips: chips })
  },

  buildCards(books: Book[]): LibraryCard[] {
    const now = Date.now()
    return books.map(b => ({
      bookNo: b.bookNo,
      title: b.title,
      author: b.author,
      mode: b.mode,
      modeText: b.mode === 'LOAN' ? '借阅' : '漂流',
      publicStatus: b.publicStatus,
      isLive: isLiveStatus(b.publicStatus),
      coverKey: b.coverKey || '',
      photoId: b.photos[0] || '',
      tint: bookTint(b.bookNo),
      city: b.stations[b.stations.length - 1]?.city || '',
      queueSize: b.queueSize,
      trips: received(b),
      updatedText: updateTime(b.updatedAt, now),
      summary: b.note || b.synopsis || b.author,
      saved: this.savedSet.has(b.bookNo),
      personalHint: this.personalHintByBook[b.bookNo] || '',
    }))
  },

  async refreshPersonalOverlay(): Promise<void> {
    if (!isLoggedIn()) {
      this.savedSet = new Set()
      this.personalHintByBook = {}
      return
    }
    try {
      const [rel, mine] = await Promise.all([
        fetchBookRelations(),
        fetchMe().catch(() => null),
      ])
      const saved = new Set<string>()
      const hints: Record<string, string> = {}
      for (const item of rel.items) {
        if (item.saved) saved.add(item.bookNo)
        if (item.queued) hints[item.bookNo] = '已排队'
        else if (item.held) hints[item.bookNo] = '在手'
        else if (item.published) hints[item.bookNo] = '我的书'
      }
      if (mine) {
        for (const t of mine.tasks) {
          if (t.label) hints[t.bookNo] = t.label
        }
      }
      this.savedSet = saved
      this.personalHintByBook = hints
    } catch {
      // Public library remains usable if personal overlay fails.
    }
  },

  async loadPage(page: number, append: boolean) {
    const valid = this.gate.begin()
    this.setData({ loading: true, loadError: append ? this.data.loadError : '' })
    try {
      const personalPromise = !append ? this.refreshPersonalOverlay() : Promise.resolve()
      const [res] = await Promise.all([fetchBooks(this.currentQuery(page)), personalPromise])
      if (!valid()) return

      this.rawItems = append ? this.rawItems.concat(res.items) : res.items
      const items = this.buildCards(this.rawItems)
      const nextStatus = res.fallback ? 'ACTIVE' : this.data.statusFilter
      if (res.fallback) {
        getPlatform().toast('「无人排队」暂未开放，已恢复流转中')
      }
      this.setData({
        loading: false,
        loadError: '',
        items,
        total: res.total,
        page: res.page,
        hasMore: items.length < res.total,
        noQueueEnabled: res.noQueue,
        statusFilter: nextStatus,
        cities: [...res.cities].sort((a, b) => a.localeCompare(b, 'zh-CN')),
      })
      if (res.fallback) {
        this.syncConditionIndicators()
      }
    } catch (err) {
      if (!valid()) return
      const msg = err instanceof ApiError ? err.message : '加载书库失败，请检查网络后重试'
      if (!append && !this.data.items.length) {
        this.setData({ loading: false, loadError: msg })
      } else {
        this.setData({ loading: false })
        getPlatform().toast(msg)
      }
    }
  },

  onInputSearch(e: WechatMiniprogram.Input) {
    const value = e.detail.value
    this.setData({ q: value })
    this.syncConditionIndicators()
    if (this.searchTimer) clearTimeout(this.searchTimer as ReturnType<typeof setTimeout>)
    this.searchTimer = setTimeout(() => {
      void this.loadPage(1, false)
    }, 180)
  },

  onConfirmSearch() {
    if (this.searchTimer) clearTimeout(this.searchTimer as ReturnType<typeof setTimeout>)
    void this.loadPage(1, false)
  },

  onClearSearch() {
    if (this.searchTimer) clearTimeout(this.searchTimer as ReturnType<typeof setTimeout>)
    this.setData({ q: '' })
    this.syncConditionIndicators()
    void this.loadPage(1, false)
  },

  async onRandomBook() {
    if (this.data.randomBusy) return
    this.setData({ randomBusy: true })
    try {
      const sel = isLoggedIn() ? await fetchPersonalRandom('') : await fetchRandomBooks('', 1)
      const picked = sel.items[0]
      if (!picked) {
        getPlatform().toast('暂时没有其他在流转的书了')
        return
      }
      setReadingContext({
        source: 'library',
        backLabel: '书库',
        libraryQuery: this.currentQuery(1),
      })
      await getPlatform().navigateTo(`/pages/book/index?bookNo=${encodeURIComponent(picked.bookNo)}`)
    } catch {
      getPlatform().toast('随机选书暂不可用，请稍后再试')
    } finally {
      this.setData({ randomBusy: false })
    }
  },

  onToggleCategories() {
    this.setData({ categoriesOpen: !this.data.categoriesOpen })
  },

  onSelectCategory(e: WechatMiniprogram.BaseEvent) {
    const category = String(e.currentTarget.dataset.cat || '全部')
    if (!CATEGORIES.includes(category) || category === this.data.category) return
    this.setData({ category, shortcuts: libraryShortcuts(category) })
    this.syncConditionIndicators()
    void this.loadPage(1, false)
  },

  onToggleView(e: WechatMiniprogram.BaseEvent) {
    const listView = e.currentTarget.dataset.view === 'list'
    if (listView === this.data.listView) return
    setPreferredView(listView ? 'list' : 'grid')
    this.setData({ listView })
  },

  onOpenSort() {
    this.setData({ sheetMode: 'sort' })
  },

  onPickSort(e: WechatMiniprogram.BaseEvent) {
    const key = String(e.currentTarget.dataset.key || 'NEWEST')
    const found = LIBRARY_SORTS.find(s => s.key === key) || LIBRARY_SORTS[0]!
    this.setData({ sort: found.key, sortLabel: found.label, sheetMode: '' })
    void this.loadPage(1, false)
  },

  async onOpenFilter() {
    const draftMode = this.data.modeFilter
    const draftStatus = normalizeDraftStatusForMode(draftMode, this.data.statusFilter, this.data.noQueueEnabled)
    const draftCity = this.data.cityFilter
    this.setData({
      sheetMode: 'filter',
      draftMode,
      draftStatus,
      draftCity,
      draftStatusOptions: validLibraryStatuses(draftMode, this.data.noQueueEnabled),
      draftEstimate: this.data.total,
      estimateFailed: false,
    })
    await this.updateDraftEstimate()
  },

  async onPickDraftFilter(e: WechatMiniprogram.BaseEvent) {
    const field = String(e.currentTarget.dataset.field || '')
    const value = String(e.currentTarget.dataset.value ?? '')
    let nextMode = this.data.draftMode
    let nextStatus = this.data.draftStatus
    let nextCity = this.data.draftCity

    if (field === 'mode') {
      nextMode = value
      nextStatus = normalizeDraftStatusForMode(nextMode, nextStatus, this.data.noQueueEnabled)
    } else if (field === 'status') {
      nextStatus = value
    } else if (field === 'city') {
      nextCity = value
    }

    this.setData({
      draftMode: nextMode,
      draftStatus: nextStatus,
      draftCity: nextCity,
      draftStatusOptions: validLibraryStatuses(nextMode, this.data.noQueueEnabled),
    })
    await this.updateDraftEstimate()
  },

  async updateDraftEstimate() {
    const valid = this.estimateGate.begin()
    this.setData({ estimateLoading: true, estimateFailed: false })
    try {
      const est = await fetchBooksCount(
        this.currentQuery(1, {
          mode: this.data.draftMode,
          status: this.data.draftStatus,
          city: this.data.draftCity,
        }),
      )
      if (!valid()) return
      const nextStatus = normalizeDraftStatusForMode(this.data.draftMode, this.data.draftStatus, est.noQueue)
      this.setData({
        draftEstimate: est.total,
        noQueueEnabled: est.noQueue,
        draftStatus: nextStatus,
        draftStatusOptions: validLibraryStatuses(this.data.draftMode, est.noQueue),
        estimateLoading: false,
        estimateFailed: false,
      })
    } catch {
      if (!valid()) return
      this.setData({ estimateLoading: false, estimateFailed: true })
    }
  },

  async onResetDraftFilter() {
    this.setData({
      draftMode: '',
      draftStatus: 'ACTIVE',
      draftCity: '',
      draftStatusOptions: validLibraryStatuses('', this.data.noQueueEnabled),
    })
    await this.updateDraftEstimate()
  },

  onApplyFilter() {
    if (this.data.estimateLoading) return
    this.setData({
      modeFilter: this.data.draftMode,
      statusFilter: this.data.draftStatus,
      cityFilter: this.data.draftCity,
      sheetMode: '',
    })
    this.syncConditionIndicators()
    void this.loadPage(1, false)
  },

  onRemoveChip(e: WechatMiniprogram.BaseEvent) {
    const key = String(e.currentTarget.dataset.key || '')
    if (key === 'q') this.setData({ q: '' })
    else if (key === 'category') this.setData({ category: '全部', shortcuts: libraryShortcuts('全部') })
    else if (key === 'mode') this.setData({ modeFilter: '' })
    else if (key === 'status') this.setData({ statusFilter: 'ACTIVE' })
    else if (key === 'city') this.setData({ cityFilter: '' })
    else return
    this.syncConditionIndicators()
    void this.loadPage(1, false)
  },

  onClearAllConditions() {
    if (this.searchTimer) clearTimeout(this.searchTimer as ReturnType<typeof setTimeout>)
    // V08-06: reset search, category & filters while preserving current sort and grid/list view.
    this.setData({ q: '', category: '全部', shortcuts: libraryShortcuts('全部'), categoriesOpen: false, modeFilter: '', statusFilter: 'ACTIVE', cityFilter: '' })
    this.syncConditionIndicators()
    void this.loadPage(1, false)
  },

  onCloseSheet() {
    this.estimateGate.invalidate()
    this.setData({ sheetMode: '', estimateLoading: false })
  },

  async onToggleCardBookmark(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (!bookNo || this.bookmarkBusy.has(bookNo)) return
    const target = this.data.items.find(i => i.bookNo === bookNo)
    if (!target) return

    if (!isLoggedIn()) {
      setAuthReturnIntent({
        action: 'save',
        bookNo: target.bookNo,
        bookTitle: target.title,
        bookAuthor: target.author,
        bookCoverKey: target.coverKey,
        bookPhotoId: target.photoId,
        fromLabel: '返回书库',
        returnUrl: '/pages/library/index',
      })
      void getPlatform().navigateTo('/account/auth/index?mode=login')
      return
    }

    this.bookmarkBusy.add(bookNo)
    const nextSaved = !target.saved
    try {
      if (nextSaved) {
        await saveBookmark(bookNo)
        this.savedSet.add(bookNo)
      } else {
        await removeBookmark(bookNo)
        this.savedSet.delete(bookNo)
      }
      const nextItems = this.data.items.map(item =>
        item.bookNo === bookNo ? { ...item, saved: nextSaved } : item,
      )
      this.setData({ items: nextItems })
      getPlatform().toast(nextSaved ? '已收藏到书架' : '已取消收藏')
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '收藏操作失败，请稍后重试')
    } finally {
      this.bookmarkBusy.delete(bookNo)
    }
  },

  onLoadMore() {
    if (!this.data.hasMore || this.data.loading) return
    void this.loadPage(this.data.page + 1, true)
  },

  onRetry() {
    void this.loadPage(1, false)
  },

  onOpenBook(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (!bookNo) return
    setReadingContext({
      source: 'library',
      backLabel: '书库',
      libraryQuery: this.currentQuery(1),
    })
    void getPlatform().navigateTo(`/pages/book/index?bookNo=${encodeURIComponent(bookNo)}`)
  },
})
