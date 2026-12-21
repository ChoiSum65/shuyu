import {
  blockMessage,
  blockTitle,
  bookTint,
  buildJourneyLog,
  chinaTime,
  isLiveStatus,
  statusLabel,
  updateTime,
  type Book,
  type Context,
  type JourneyRibbonStop,
  type JourneySegment,
  type PublicReader,
} from '@shuyu/client-core'
import { mediaUrl } from '../../platform/env'
import { getPlatform } from '../../platform/runtime'
import { ApiError } from '../../services/api'
import {
  fetchBook,
  fetchBookContext,
  fetchBookNeighbors,
  fetchBookQueue,
  fetchBookRelations,
  removeBookmark,
  saveBookmark,
  type LibraryQuery,
} from '../../services/books'
import { finishReading, joinQueue, leaveQueue } from '../../services/flow'
import {
  consumeAuthReturnIntent,
  setAuthReturnIntent,
  setSupplementIntent,
  setTabIntent,
} from '../../state/intent'
import { SequenceGate } from '../../state/query'
import { getReadingContext } from '../../state/reading'
import { getSessionState, isLoggedIn } from '../../state/session'

interface NeighborNav {
  bookNo: string
  title: string
}

interface RibbonView extends JourneyRibbonStop {
  active: boolean
}

interface SegmentView extends JourneySegment {
  highlighted: boolean
}

interface QueueRowView extends PublicReader {
  isSelf: boolean
}

Page({
  data: {
    bookNo: '',
    backLabel: '返回',
    loading: true,
    notFound: false,
    loadError: '',
    contextFailed: false,
    tintColor: '#e9efea',
    book: null as Book | null,
    modeText: '漂流',
    statusText: '',
    updatedText: '',
    infoLine: '',
    synopsisText: '',
    paperNoteText: '',
    paperNoteTruncated: false,
    holderName: '',
    holderRoleLabel: '当前持有人',
    holderId: '',
    holderAvatar: 0,
    publisherName: '某位读者',
    publisherId: '',
    publisherAvatar: 0,
    holderCity: '',
    stayOrExitText: '',
    tripsCount: 0,
    citiesCount: 0,
    conditionsList: [] as string[],
    isLive: true,
    canEdit: false,
    saved: false,
    savingBookmark: false,
    submitting: false,
    checkingQueue: false,
    prevBook: null as NeighborNav | null,
    nextBook: null as NeighborNav | null,
    queueReaders: [] as QueueRowView[],
    queuePreview: [] as QueueRowView[],
    queueExtraCount: 0,
    ribbonStops: [] as RibbonView[],
    journeySegments: [] as SegmentView[],
    activeStationIndex: 0,
    relatedBooks: [] as Array<{
      bookNo: string
      title: string
      author: string
      coverKey: string
      photoId: string
      publicStatus: Book['publicStatus']
    }>,
    primaryLabel: '我想读',
    primaryDisabled: false,
    context: null as Context | null,
    sheetMode: '' as '' | 'intro' | 'condition' | 'cover' | 'queue' | 'join' | 'blocked',
    blockedReason: '',
    blockedTitle: '',
    blockedDesc: '',
    blockedCanSupplement: false,
    blockedActionLabel: '去我的书架',
  },

  gate: new SequenceGate(true),
  autoActionPending: '' as '' | 'intent' | 'join' | 'save',

  onLoad(query: Record<string, string | undefined>) {
    const ctx = getReadingContext()
    const bookNo = (query.bookNo || '').trim()
    if (!/^B\d{8}$/.test(bookNo)) {
      this.setData({ loading: false, notFound: true, bookNo, backLabel: ctx.backLabel || '返回' })
      return
    }
    this.autoActionPending =
      query.autoAction === 'join' || query.autoAction === 'intent' || query.autoAction === 'save'
        ? query.autoAction
        : ''
    this.setData({
      bookNo,
      backLabel: ctx.backLabel || '返回',
      tintColor: bookTint(bookNo),
    })
  },

  onShow() {
    if (!this.data.bookNo || this.data.notFound) return
    const authIntent = consumeAuthReturnIntent()
    if (authIntent && authIntent.bookNo === this.data.bookNo && isLoggedIn()) {
      if (authIntent.action === 'join') this.autoActionPending = 'join'
      if (authIntent.action === 'save') this.autoActionPending = 'save'
    }
    void this.loadAll()
  },

  onShareAppMessage() {
    const b = this.data.book
    const title = b ? `《${b.title}》 · 正在${this.data.holderCity}${this.data.statusText}` : '书屿 · 图书漂流'
    const imageUrl = b?.photos[0] ? mediaUrl(b.photos[0], false) : undefined
    return {
      title,
      path: `/pages/book/index?bookNo=${encodeURIComponent(this.data.bookNo)}`,
      imageUrl,
    }
  },

  neighborQuery(): LibraryQuery {
    const reading = getReadingContext()
    if (reading.source === 'library') {
      const q = reading.libraryQuery
      return {
        q: q.q,
        mode: q.mode,
        status: q.status,
        city: q.city,
        category: q.category,
        sort: q.sort,
      }
    }
    return { status: 'ACTIVE', sort: 'NEWEST' }
  },

  async loadAll() {
    const valid = this.gate.begin()
    this.setData({ loading: !this.data.book, loadError: '', notFound: false, contextFailed: false })

    try {
      const [book, queueRes, neighborsRes] = await Promise.all([
        fetchBook(this.data.bookNo),
        fetchBookQueue(this.data.bookNo).catch(() => ({ items: [] as PublicReader[] })),
        fetchBookNeighbors(this.data.bookNo, this.neighborQuery()).catch(() => ({
          items: [] as Book[],
          related: [] as Book[],
        })),
      ])
      if (!valid()) return

      const firstStation = book.stations[0]!
      const lastStation = book.stations[book.stations.length - 1] || firstStation
      const live = isLiveStatus(book.publicStatus)
      const built = buildJourneyLog(book)
      const defaultTargetIdx = built.segments.length
        ? built.segments[built.segments.length - 1]!.stationIndex
        : 0

      const ribbonStops: RibbonView[] = built.ribbonStops.map((stop, idx) => ({
        ...stop,
        active: idx === built.ribbonStops.length - 1,
      }))
      const journeySegments: SegmentView[] = built.segments.map(seg => ({
        ...seg,
        highlighted: seg.stationIndex === defaultTargetIdx,
      }))

      const conditions = book.conditions.length
        ? book.conditions.map(c => (c === '其他' && book.conditionNote ? `其他：${book.conditionNote}` : c))
        : ['未标注']
      const infoParts = [book.publisher, book.year ? `${book.year} 年` : ''].filter(Boolean)
      const rawNote = (book.note || '').trim()
      const paperNoteTruncated = Array.from(rawNote).length > 92
      const paperNoteText = paperNoteTruncated
        ? Array.from(rawNote).slice(0, 90).join('') + '…'
        : rawNote || '放书人没有留下寄语。'

      const selfId = getSessionState().user?.publicId || ''
      const queueReaders: QueueRowView[] = queueRes.items.map(r => ({
        ...r,
        isSelf: Boolean(selfId && r.publicId === selfId),
      }))
      const prevBook =
        neighborsRes.items.length >= 2 && neighborsRes.items[0]
          ? { bookNo: neighborsRes.items[0].bookNo, title: neighborsRes.items[0].title }
          : null
      const nextBook =
        neighborsRes.items.length >= 2 && neighborsRes.items[1]
          ? { bookNo: neighborsRes.items[1].bookNo, title: neighborsRes.items[1].title }
          : null

      const holderRoleLabel = live
        ? '当前持有人'
        : book.publicStatus === 'UNLISTED'
          ? '下架人'
          : '珍藏人'
      const exitedDate = chinaTime(book.exitedAt || book.updatedAt).slice(0, 10).replace(/-/g, '.')
      const stayOrExitText = live ? `已停留 ${book.stayDays} 天` : exitedDate

      this.setData({
        loading: false,
        book,
        tintColor: bookTint(book.bookNo),
        modeText: book.mode === 'LOAN' ? '借阅' : '漂流',
        statusText: statusLabel[book.publicStatus] || book.publicStatus,
        updatedText: updateTime(book.updatedAt, Date.now()),
        infoLine: infoParts.join(' · '),
        synopsisText: (book.synopsis || '').trim(),
        paperNoteText,
        paperNoteTruncated,
        holderName: lastStation.reader,
        holderRoleLabel,
        holderId: lastStation.readerId || '',
        holderAvatar: lastStation.readerId ? (lastStation.avatar ?? 0) : -1,
        publisherName: firstStation.reader || '某位读者',
        publisherId: firstStation.readerId || '',
        publisherAvatar: firstStation.readerId ? (firstStation.avatar ?? 0) : -1,
        holderCity: lastStation.city,
        stayOrExitText,
        tripsCount: built.tripsCount,
        citiesCount: built.uniqueCitiesCount,
        conditionsList: conditions,
        isLive: live,
        prevBook,
        nextBook,
        queueReaders,
        queuePreview: queueReaders.slice(0, 4),
        queueExtraCount: Math.max(0, book.queueSize - 4),
        ribbonStops,
        journeySegments,
        activeStationIndex: defaultTargetIdx,
        relatedBooks: neighborsRes.related.slice(0, 3).map(r => ({
          bookNo: r.bookNo,
          title: r.title,
          author: r.author,
          coverKey: r.coverKey || '',
          photoId: r.photos[0] || '',
          publicStatus: r.publicStatus,
        })),
      })

      await this.loadContextAndRelations(book, valid)
    } catch (err) {
      if (!valid()) return
      if (err instanceof ApiError && err.status === 404) {
        this.setData({ loading: false, notFound: true, book: null })
        return
      }
      this.setData({
        loading: false,
        loadError: err instanceof ApiError ? err.message : '暂时无法加载单册详情，请稍后再试',
      })
    }
  },

  async loadContextAndRelations(book: Book, valid: () => boolean) {
    try {
      const [ctx, rel] = await Promise.all([
        fetchBookContext(book.bookNo),
        isLoggedIn()
          ? fetchBookRelations().catch(() => ({ items: [], city: '' }))
          : Promise.resolve({ items: [], city: '' }),
      ])
      if (!valid()) return

      const mineRel = rel.items.find(i => i.bookNo === book.bookNo)
      const saved = Boolean(mineRel?.saved)
      const selfId = getSessionState().user?.publicId || ''
      // V26: only non-anonymized original publisher can edit.
      const canEdit = Boolean(isLoggedIn() && mineRel?.published && selfId && book.stations[0]?.readerId === selfId)
      const { label, disabled } = this.computePrimaryButton(book, ctx)

      this.setData({
        context: ctx,
        contextFailed: false,
        saved,
        canEdit,
        primaryLabel: label,
        primaryDisabled: disabled,
      })

      const auto = this.autoActionPending
      this.autoActionPending = ''
      if (auto === 'save' && isLoggedIn()) {
        if (saved) {
          getPlatform().toast('已在你的收藏中')
        } else {
          void this.onToggleBookmark()
        }
      } else if ((auto === 'join' || auto === 'intent') && isLoggedIn() && ctx.role !== 'GUEST') {
        void this.openFreshQueueSheet('join')
      }
    } catch {
      if (!valid()) return
      this.setData({
        contextFailed: true,
        context: null,
        primaryLabel: '操作信息加载失败，点击重试',
        primaryDisabled: false,
      })
    }
  },

  computePrimaryButton(book: Book, ctx: Context): { label: string; disabled: boolean } {
    if (!isLiveStatus(book.publicStatus)) {
      return { label: '查看日志', disabled: false }
    }
    switch (ctx.action) {
      case 'LOGIN':
      case 'VIEW':
      case 'EXPIRED':
        return { label: '我想读', disabled: false }
      case 'POSITION':
        return { label: `已排第 ${ctx.queuePosition || 1} 位`, disabled: false }
      case 'RESPOND':
        return { label: book.mode === 'LOAN' ? '接受借阅' : '接受传递', disabled: false }
      case 'PROGRESS':
        return { label: '查看传递详情', disabled: false }
      case 'DISPATCH':
        return { label: '填写寄出信息', disabled: false }
      case 'WAIT_DISPATCH':
        return { label: '查看寄送进度', disabled: false }
      case 'TRACK':
        return { label: '查看传递详情', disabled: false }
      case 'RECEIVE':
        return { label: '查看签收', disabled: false }
      case 'BORROWING':
        return { label: '归还图书', disabled: false }
      case 'LENDING':
        return { label: '查看借阅详情', disabled: false }
      case 'SEND_BACK':
        return { label: '寄回图书', disabled: false }
      case 'WAIT_RETURN':
        return { label: '查看借阅详情', disabled: false }
      case 'TRACK_RETURN':
        return { label: '查看归还进度', disabled: false }
      case 'RECEIVE_RETURN':
        return { label: '确认收回', disabled: false }
      case 'MANAGE':
        if (book.publicStatus === 'DRIFT_READING') return { label: '看完了', disabled: false }
        if (book.queueSize === 0) return { label: '等待读者', disabled: true }
        return { label: book.mode === 'LOAN' ? '发起借出' : '我要传递', disabled: false }
      default:
        return { label: '查看日志', disabled: false }
    }
  },

  onTapCover() {
    const b = this.data.book
    if (!b) return
    if (b.photos.length) {
      const urls = b.photos.map(id => mediaUrl(id, false))
      getPlatform().previewImage(urls, urls[0])
      return
    }
    this.setData({ sheetMode: 'cover' })
  },

  onOpenIntro() {
    this.setData({ sheetMode: 'intro' })
  },

  onOpenCondition() {
    this.setData({ sheetMode: 'condition' })
  },

  onOpenQueue() {
    if (!this.data.isLive) {
      getPlatform().toast('本册已结束流转')
      return
    }
    this.setData({ sheetMode: 'queue' })
  },

  onOpenReader(e: WechatMiniprogram.BaseEvent) {
    const id = String(e.currentTarget.dataset.readerId || '').trim()
    // V20: anonymous "某位读者" has no publicId and must not link anywhere.
    if (!id) return
    this.setData({ sheetMode: '' })
    void getPlatform().navigateTo(`/account/reader/index?id=${encodeURIComponent(id)}`)
  },

  onCloseSheet() {
    this.setData({ sheetMode: '' })
  },

  focusSegment(targetStationIndex: number, activeStopStationIndex = targetStationIndex) {
    const ribbonStops = this.data.ribbonStops.map(stop => ({
      ...stop,
      active: stop.stationIndex === activeStopStationIndex,
    }))
    const journeySegments = this.data.journeySegments.map(seg => ({
      ...seg,
      highlighted: seg.stationIndex === targetStationIndex,
    }))
    this.setData({
      activeStationIndex: targetStationIndex,
      ribbonStops,
      journeySegments,
    })
    if (typeof wx !== 'undefined' && typeof wx.pageScrollTo === 'function') {
      try {
        wx.pageScrollTo({ selector: `#log-seg-${targetStationIndex}`, duration: 240 })
      } catch {
        // Non-visual test runtime can ignore selector scroll.
      }
    }
  },

  onSelectRibbonStop(e: WechatMiniprogram.BaseEvent) {
    const stopIdx = Number(e.currentTarget.dataset.stopIndex)
    const targetIdx = Number(e.currentTarget.dataset.targetIndex)
    if (!Number.isFinite(targetIdx)) return
    this.focusSegment(targetIdx, Number.isFinite(stopIdx) ? stopIdx : targetIdx)
  },

  onReadFullNote() {
    this.focusSegment(0, 0)
  },

  onFlipBook(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (!bookNo) return
    void getPlatform().redirectTo(`/pages/book/index?bookNo=${encodeURIComponent(bookNo)}`)
  },

  onOpenRelated(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (!bookNo) return
    void getPlatform().redirectTo(`/pages/book/index?bookNo=${encodeURIComponent(bookNo)}`)
  },

  onEditBook() {
    if (!this.data.canEdit || !this.data.book) return
    void getPlatform().navigateTo(`/publish/edit/index?bookNo=${encodeURIComponent(this.data.book.bookNo)}`)
  },

  async onToggleBookmark() {
    const b = this.data.book
    if (!b || this.data.savingBookmark) return
    if (!isLoggedIn()) {
      setAuthReturnIntent({
        action: 'save',
        bookNo: b.bookNo,
        bookTitle: b.title,
        bookAuthor: b.author,
        bookCoverKey: b.coverKey || '',
        bookPhotoId: b.photos[0] || '',
        fromLabel: '返回书籍详情',
      })
      void getPlatform().navigateTo('/account/auth/index?mode=login')
      return
    }
    this.setData({ savingBookmark: true })
    const nextSaved = !this.data.saved
    try {
      if (nextSaved) await saveBookmark(b.bookNo)
      else await removeBookmark(b.bookNo)
      this.setData({ saved: nextSaved })
      getPlatform().toast(nextSaved ? '已收藏到书架' : '已取消收藏')
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '操作失败，请稍后再试')
    } finally {
      this.setData({ savingBookmark: false })
    }
  },

  onQueueWantTap() {
    const b = this.data.book
    const ctx = this.data.context
    if (!b || !ctx) return
    this.setData({ sheetMode: '' })
    if (!isLoggedIn() || ctx.role === 'GUEST') {
      setAuthReturnIntent({
        action: 'join',
        bookNo: b.bookNo,
        bookTitle: b.title,
        bookAuthor: b.author,
        bookCoverKey: b.coverKey || '',
        bookPhotoId: b.photos[0] || '',
        fromLabel: '返回书籍详情',
      })
      void getPlatform().navigateTo('/account/auth/index?mode=login')
      return
    }
    void this.openFreshQueueSheet('join')
  },

  onQueueFlowTap() {
    const b = this.data.book
    const ctx = this.data.context
    if (!b || !ctx?.cycleId) return
    this.setData({ sheetMode: '' })
    void getPlatform().navigateTo(
      `/flow/detail/index?cycleId=${encodeURIComponent(ctx.cycleId)}&bookNo=${encodeURIComponent(b.bookNo)}`,
    )
  },

  async onPrimaryTap() {
    const b = this.data.book
    if (!b) return
    if (this.data.contextFailed) {
      void this.loadAll()
      return
    }
    const ctx = this.data.context
    if (!ctx) return

    if (!isLiveStatus(b.publicStatus)) {
      const lastSeg = this.data.journeySegments[this.data.journeySegments.length - 1]
      if (lastSeg) this.focusSegment(lastSeg.stationIndex)
      return
    }

    if (!isLoggedIn() || ctx.role === 'GUEST') {
      setAuthReturnIntent({
        action: 'join',
        bookNo: b.bookNo,
        bookTitle: b.title,
        bookAuthor: b.author,
        bookCoverKey: b.coverKey || '',
        bookPhotoId: b.photos[0] || '',
        fromLabel: '返回书籍详情',
      })
      void getPlatform().navigateTo('/account/auth/index?mode=login')
      return
    }

    if (ctx.cycleId) {
      void getPlatform().navigateTo(
        `/flow/detail/index?cycleId=${encodeURIComponent(ctx.cycleId)}&bookNo=${encodeURIComponent(b.bookNo)}`,
      )
      return
    }

    if (ctx.action === 'MANAGE') {
      if (b.publicStatus === 'DRIFT_READING') {
        const ok = await getPlatform().confirm(
          '确认读完？',
          '确认后本书将恢复为可排队状态，你可以邀请下一位读者。下一位签收前仍占用一个想读名额。',
          '确认读完',
        )
        if (!ok) return
        this.setData({ submitting: true })
        try {
          await finishReading(b.bookNo, b.stations.length)
          getPlatform().toast('已标记读完，可以开始传递')
          void this.loadAll()
        } catch (err) {
          getPlatform().toast(err instanceof ApiError ? err.message : '操作失败，请刷新重试')
        } finally {
          this.setData({ submitting: false })
        }
        return
      }
      if (b.queueSize > 0) {
        void getPlatform().navigateTo(`/flow/select/index?bookNo=${encodeURIComponent(b.bookNo)}`)
      }
      return
    }

    if (ctx.role === 'QUEUED' || ctx.action === 'POSITION') {
      this.setData({ sheetMode: 'queue' })
      return
    }

    void this.openFreshQueueSheet('join')
  },

  async openFreshQueueSheet(mode: 'join' | 'leave') {
    const b = this.data.book
    if (!b || this.data.checkingQueue || this.data.submitting) return
    this.setData({ checkingQueue: true })
    try {
      // V12: re-fetch live book & eligibility context before opening join/leave dialog.
      const [freshBook, freshCtx] = await Promise.all([
        fetchBook(b.bookNo),
        fetchBookContext(b.bookNo),
      ])
      const { label, disabled } = this.computePrimaryButton(freshBook, freshCtx)
      this.setData({
        book: freshBook,
        context: freshCtx,
        isLive: isLiveStatus(freshBook.publicStatus),
        primaryLabel: label,
        primaryDisabled: disabled,
      })

      if (mode === 'leave') {
        if (freshCtx.action !== 'POSITION' || !freshCtx.entryId) {
          this.setData({ sheetMode: '' })
          const msg =
            freshCtx.action === 'RESPOND' || freshCtx.cycleId
              ? '你已收到交接邀请，请前往交接页处理'
              : '排队状态已更新，请查看最新进度'
          getPlatform().toast(msg)
          await this.loadAll()
          return
        }
        await this.executeLeaveQueue(freshBook, freshCtx)
        return
      }

      if (!isLiveStatus(freshBook.publicStatus) || freshCtx.ownCopy || freshCtx.action !== 'VIEW') {
        this.setData({ sheetMode: '' })
        getPlatform().toast(
          freshCtx.action === 'POSITION'
            ? `你已排在第 ${freshCtx.queuePosition || 1} 位`
            : '书籍状态已更新，请查看最新进度',
        )
        await this.loadAll()
        return
      }

      this.openJoinOrBlock(freshCtx)
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '核对排队信息失败，请重试')
    } finally {
      this.setData({ checkingQueue: false })
    }
  },

  openJoinOrBlock(ctx: Context) {
    if (ctx.block) {
      const canSupplement = ctx.block === 'FIRST_BOOK' || ctx.block === 'PAUSED'
      this.setData({
        sheetMode: 'blocked',
        blockedReason: ctx.block,
        blockedTitle: blockTitle(ctx.block),
        blockedDesc: blockMessage(ctx.block, ctx.graceUntil),
        blockedCanSupplement: canSupplement,
        blockedActionLabel: ctx.block === 'NEGATIVE' ? '去传我的漂流书' : '去管理我的书架',
      })
      return
    }
    this.setData({ sheetMode: 'join' })
  },

  onGoSupplement() {
    const b = this.data.book
    if (!b) return
    setSupplementIntent({
      action: 'join',
      targetBookNo: b.bookNo,
      source: 'detail',
    })
    this.setData({ sheetMode: '' })
    void getPlatform().navigateTo('/publish/form/index?source=supplement')
  },

  onGoShelfWaiting() {
    const tab = this.data.blockedReason === 'NEGATIVE' ? 'mine' : 'waiting'
    this.setData({ sheetMode: '' })
    setTabIntent({ tab: 'shelf', shelfTab: tab })
    void getPlatform().switchTab('/pages/shelf/index')
  },

  async onConfirmJoin() {
    const b = this.data.book
    if (!b || this.data.submitting) return
    this.setData({ submitting: true })
    try {
      const pos = await joinQueue(b.bookNo)
      this.setData({ sheetMode: '' })
      getPlatform().toast(`已加入想读队列，你排在第 ${pos.position} 位`)
      await this.loadAll()
    } catch (err) {
      this.setData({ sheetMode: '' })
      getPlatform().toast(err instanceof ApiError ? err.message : '当前状态无法加入排队')
      await this.loadAll()
    } finally {
      this.setData({ submitting: false })
    }
  },

  onLeaveQueue() {
    void this.openFreshQueueSheet('leave')
  },

  async executeLeaveQueue(b: Book, ctx: Context) {
    if (!ctx.entryId || this.data.submitting) return
    const ok = await getPlatform().confirm(
      '要退出排队吗？',
      `你在《${b.title}》排第 ${ctx.queuePosition || 1} 位。退出后将释放一个想读名额，再次申请需从队尾开始。`,
      '确认退出',
    )
    if (!ok) return
    this.setData({ submitting: true })
    try {
      await leaveQueue(b.bookNo, ctx.entryId)
      this.setData({ sheetMode: '' })
      getPlatform().toast('已退出排队，想读名额已释放')
      await this.loadAll()
    } catch (err) {
      this.setData({ sheetMode: '' })
      getPlatform().toast(err instanceof ApiError ? err.message : '交接已开始，暂不能退出')
      await this.loadAll()
    } finally {
      this.setData({ submitting: false })
    }
  },

  onGoHome() {
    void getPlatform().switchTab('/pages/home/index')
  },

  onGoLibrary() {
    void getPlatform().switchTab('/pages/library/index')
  },

  onRetry() {
    void this.loadAll()
  },
})
