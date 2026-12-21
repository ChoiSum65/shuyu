import {
  chinaTime,
  formatUnreadCount,
  statusLabel,
  type Entry,
  type Mine,
  type Task,
} from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError } from '../../services/api'
import { bindWechatAccount, exchangeWechatCode, logoutAccount } from '../../services/auth'
import { fetchMe } from '../../services/books'
import { clearSupplementIntent, setAuthReturnIntent, setTabIntent } from '../../state/intent'
import { SequenceGate } from '../../state/query'
import { getEpoch, getSessionState, isLoggedIn } from '../../state/session'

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
  taskCycleId: string
  taskLabel: string
}

const FOOT_TABS: ReadonlyArray<{ key: FootTab; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'sent', label: '放出的' },
  { key: 'received', label: '接过的' },
  { key: 'notes', label: '留言' },
]

Page({
  data: {
    loggedIn: false,
    loading: false,
    loadError: false,
    name: '',
    publicId: '',
    avatar: 0,
    bio: '',
    wechatBound: false,
    sent: 0,
    received: 0,
    places: 0,
    used: 0,
    credits: 0,
    shelfCount: 0,
    waitingCount: 0,
    savedCount: 0,
    unread: 0,
    unreadBadge: '',
    paused: false,
    graceDeadlineText: '',
    negativeCredits: false,
    tasks: [] as Task[],
    footTabs: FOOT_TABS,
    activeFootTab: 'all' as FootTab,
    footprints: [] as FootprintView[],
    footEmptyTitle: '从放出第一本书开始',
    footEmptyAction: '放一本书',
    showCreditModal: false,
  },

  rawEntries: [] as Entry[],
  taskMap: new Map<string, Task>(),
  lastEpoch: 0,
  gate: new SequenceGate(true),

  onShow() {
    const logged = isLoggedIn()
    const state = getSessionState()
    const epoch = getEpoch()

    if (!logged) {
      this.rawEntries = []
      this.taskMap = new Map()
      this.lastEpoch = epoch
      this.setData({
        loggedIn: false,
        loading: false,
        loadError: false,
        wechatBound: false,
        name: '',
        publicId: '',
        avatar: 0,
        bio: '',
        sent: 0,
        received: 0,
        places: 0,
        used: 0,
        credits: 0,
        shelfCount: 0,
        waitingCount: 0,
        savedCount: 0,
        unread: 0,
        unreadBadge: '',
        paused: false,
        graceDeadlineText: '',
        negativeCredits: false,
        tasks: [],
        footprints: [],
        showCreditModal: false,
      })
      return
    }

    if (this.lastEpoch !== epoch) {
      // Account switched: reset tab & prior private data immediately before reloading.
      this.rawEntries = []
      this.taskMap = new Map()
      this.setData({ activeFootTab: 'all', tasks: [], footprints: [], showCreditModal: false })
    }
    this.lastEpoch = epoch

    this.setData({
      loggedIn: true,
      wechatBound: state.wechatBound,
      name: state.user?.name || '',
      publicId: state.user?.publicId || '',
      avatar: state.user?.avatar ?? 0,
    })
    void this.loadMe()
  },

  async loadMe() {
    const valid = this.gate.begin()
    this.setData({ loading: true, loadError: false })
    try {
      const mine: Mine = await fetchMe()
      if (!valid()) return
      this.rawEntries = mine.profile.entries
      this.taskMap = new Map(mine.tasks.map(t => [t.bookNo, t]))
      const quota = mine.quota
      const paused = Boolean(quota && quota.graceUntil)
      const graceDeadlineText =
        mine.waiting.length > 0 && quota?.graceUntil ? chinaTime(quota.graceUntil) : ''
      this.setData({
        loading: false,
        loadError: false,
        name: mine.profile.reader.name,
        publicId: mine.profile.reader.publicId,
        avatar: mine.profile.reader.avatar,
        bio: mine.profile.reader.bio || '',
        sent: mine.profile.sent,
        received: mine.profile.received,
        places: mine.profile.places,
        used: mine.used,
        credits: mine.credits,
        shelfCount: mine.shelf.length,
        waitingCount: mine.waiting.length,
        savedCount: mine.saved.length,
        unread: mine.unread,
        unreadBadge: formatUnreadCount(mine.unread),
        paused,
        graceDeadlineText,
        negativeCredits: mine.credits < 0,
        tasks: mine.tasks,
        wechatBound: getSessionState().wechatBound,
      })
      this.applyFootTab(this.data.activeFootTab)
    } catch {
      if (!valid()) return
      this.setData({ loading: false, loadError: true })
    }
  },

  applyFootTab(tab: FootTab) {
    const filtered = this.rawEntries.filter(e => {
      if (tab === 'all') return true
      if (tab === 'sent') return e.kind === 'PUBLISH'
      if (tab === 'received') return e.kind === 'RECEIVE'
      return Boolean(e.note)
    })
    const mapped: FootprintView[] = filtered.map((e, idx) => {
      const task = this.taskMap.get(e.bookNo)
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
        taskCycleId: task?.cycleId || '',
        taskLabel: task?.label || '',
      }
    })
    const footEmptyTitle =
      tab === 'all'
        ? '从放出第一本书开始'
        : tab === 'sent'
          ? '还没有放出过书'
          : tab === 'received'
            ? '还没有接过书'
            : '暂时没有公开留言'
    const footEmptyAction =
      tab === 'all' || tab === 'sent'
        ? '放一本书'
        : tab === 'received'
          ? '去逛书库'
          : '查看全部足迹'
    this.setData({
      activeFootTab: tab,
      footprints: mapped,
      footEmptyTitle,
      footEmptyAction,
    })
  },

  onSelectFootTab(e: WechatMiniprogram.BaseEvent) {
    const tab = (e.currentTarget.dataset.tab || 'all') as FootTab
    this.applyFootTab(tab)
  },

  onFootEmptyAction() {
    const tab = this.data.activeFootTab
    if (tab === 'all' || tab === 'sent') {
      this.onGoPublish()
      return
    }
    if (tab === 'received') {
      void getPlatform().switchTab('/pages/library/index')
      return
    }
    this.applyFootTab('all')
  },

  onLogin() {
    setAuthReturnIntent({ action: 'me', fromLabel: '返回我的' })
    void getPlatform().navigateTo('/account/auth/index?mode=login')
  },

  onRegister() {
    setAuthReturnIntent({ action: 'me', fromLabel: '返回我的' })
    void getPlatform().navigateTo('/account/auth/index?mode=register')
  },

  onEditProfile() {
    void getPlatform().navigateTo('/account/edit/index')
  },

  onPreviewPublicProfile() {
    if (!this.data.publicId) return
    void getPlatform().navigateTo(`/account/reader/index?id=${encodeURIComponent(this.data.publicId)}&from=me`)
  },

  onSwitchAccount() {
    void getPlatform().navigateTo('/account/auth/index?mode=login&switch=1')
  },

  onGoPublish() {
    clearSupplementIntent()
    void getPlatform().navigateTo('/publish/form/index?source=me')
  },

  onOpenShelfTab(e: WechatMiniprogram.BaseEvent) {
    const tab = (e.currentTarget.dataset.tab || 'mine') as 'mine' | 'waiting' | 'past' | 'saved'
    setTabIntent({ tab: 'shelf', shelfTab: tab })
    void getPlatform().switchTab('/pages/shelf/index')
  },

  onOpenAddresses() {
    void getPlatform().navigateTo('/account/addresses/index')
  },

  onOpenMessages() {
    // Messages full UI lands in MP5; present clear current count notice without dead tap.
    if (this.data.unread > 0) {
      getPlatform().toast(`你有 ${this.data.unreadBadge} 条未读提醒，可在对应待办交接页查看`)
    } else {
      getPlatform().toast('当前没有未读消息')
    }
  },

  onOpenCreditHelp() {
    this.setData({ showCreditModal: true })
  },

  onCloseCreditHelp() {
    this.setData({ showCreditModal: false })
  },

  onOpenGuide() {
    void getPlatform().navigateTo('/account/guide/index')
  },

  onOpenBook(e: WechatMiniprogram.BaseEvent) {
    const bookNo = String(e.currentTarget.dataset.bookNo || '')
    if (!bookNo) return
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

  async onBindWechat() {
    if (this.data.wechatBound) {
      getPlatform().toast('当前账号已绑定微信')
      return
    }
    const ok = await getPlatform().confirm(
      '关联当前微信？',
      `确认将当前微信与书屿账号「${this.data.name}」关联？绑定后不可自动改绑。`,
      '确认绑定',
    )
    if (!ok) return
    try {
      const ex = await exchangeWechatCode()
      if (ex.bound) {
        getPlatform().toast('当前微信已绑定其他书屿账号，为保护书架不会覆盖原绑定')
        return
      }
      if (ex.bindingTicket) {
        await bindWechatAccount(ex.bindingTicket, this.data.publicId)
        this.setData({ wechatBound: true })
        getPlatform().toast('微信身份已绑定')
      }
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '微信绑定失败，请稍后重试')
    }
  },

  async onLogout() {
    const ok = await getPlatform().confirm(
      '退出登录？',
      '退出后将清空未提交的表单与本地会话，已办理的交接不受影响。',
      '退出登录',
    )
    if (!ok) return
    const res = await logoutAccount()
    this.rawEntries = []
    this.taskMap = new Map()
    this.setData({ loggedIn: false, tasks: [], footprints: [], wechatBound: false, name: '', publicId: '' })
    getPlatform().toast(res.remoteConfirmed ? '已退出登录' : '已清理本地登录态（远端待确认）')
  },

  onRetry() {
    void this.loadMe()
  },
})
