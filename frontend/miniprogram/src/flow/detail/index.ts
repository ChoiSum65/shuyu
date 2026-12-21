import {
  blockMessage,
  chinaTime,
  formatAddressSnapshot,
  type Address,
  type Book,
  type Transfer,
} from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError } from '../../services/api'
import { fetchAddresses, fetchBook } from '../../services/books'
import {
  acceptTransfer,
  acknowledgeMessage,
  confirmLegReceipt,
  declineTransfer,
  exitOverdue,
  fetchTransfer,
  startReturn,
  updateReturnAddress,
  waitOverdue,
  withdrawTransfer,
} from '../../services/flow'
import { consumeAddressPickResult, setAuthReturnIntent, setSupplementIntent } from '../../state/intent'
import { SequenceGate } from '../../state/query'
import { isLoggedIn } from '../../state/session'

interface StepView {
  label: string
  num: string
  done: boolean
  here: boolean
}

Page({
  data: {
    cycleId: '',
    bookNo: '',
    loading: true,
    privacyMasked: true,
    forbiddenOrClosed: false,
    errorTitle: '',
    errorDesc: '',
    book: null as Book | null,
    holderCity: '',
    transfer: null as Transfer | null,
    steps: [] as StepView[],
    isLoan: false,
    isReturning: false,
    calloutTitle: '',
    calloutBody: '',
    calloutWarn: false,
    outboundText: '',
    returnAddressText: '',
    deliveryMethodText: '',
    deliveryTracking: '',
    deliveredAtText: '',
    manualAtText: '',
    autoAtText: '',
    canManualConfirm: false,
    isOverdueDispatch: false,
    acceptBlockText: '',
    acceptCanSupplement: false,
    selectedAddress: null as Address | null,
    submitting: false,
    changingReturnAddr: false,
  },

  addresses: [] as Address[],
  gate: new SequenceGate(true),

  onLoad(query: Record<string, string | undefined>) {
    this.setData({
      cycleId: (query.cycleId || '').trim(),
      bookNo: (query.bookNo || '').trim(),
    })
  },

  onShow() {
    if (!isLoggedIn()) {
      setAuthReturnIntent({
        action: 'flow',
        cycleId: this.data.cycleId,
        bookNo: this.data.bookNo,
        fromLabel: '返回',
      })
      void getPlatform().redirectTo('/account/auth/index?mode=login')
      return
    }
    // Mask address & tracking immediately on foreground return until server authority re-verifies.
    this.setData({ privacyMasked: true, outboundText: '', returnAddressText: '', deliveryTracking: '' })
    const pickedAddrId = consumeAddressPickResult()
    if (pickedAddrId && this.data.changingReturnAddr) {
      this.setData({ changingReturnAddr: false })
      void this.applyReturnAddressChange(pickedAddrId)
      return
    }
    void this.loadAll(pickedAddrId)
  },

  async loadAll(pickedAddrId: string | null) {
    if (!this.data.cycleId) {
      this.setData({ loading: false, forbiddenOrClosed: true, errorTitle: '交接链接无效', errorDesc: '请回到书籍详情查看最新状态。' })
      return
    }
    const valid = this.gate.begin()
    this.setData({ loading: true, forbiddenOrClosed: false })

    try {
      const transfer = await fetchTransfer(this.data.cycleId)
      if (!valid()) return
      const bookNo = transfer.bookNo || this.data.bookNo
      const [book, addrRes] = await Promise.all([
        fetchBook(bookNo),
        !transfer.sending && transfer.phase === 'INVITED'
          ? fetchAddresses().catch(() => ({ items: [] as Address[] }))
          : Promise.resolve({ items: [] as Address[] }),
      ])
      if (!valid()) return

      this.addresses = addrRes.items
      const preferredId = pickedAddrId || this.data.selectedAddress?.id || ''
      const selectedAddress =
        this.addresses.find(a => a.id === preferredId) ||
        this.addresses.find(a => a.primary) ||
        this.addresses[0] ||
        null

      const view = this.buildViewState(book, transfer)
      this.setData({
        loading: false,
        privacyMasked: false,
        bookNo: book.bookNo,
        book,
        holderCity: book.stations[book.stations.length - 1]?.city || '',
        transfer,
        selectedAddress,
        ...view,
      })
    } catch (err) {
      if (!valid()) return
      const isDenied = err instanceof ApiError && (err.status === 403 || err.status === 404 || err.status === 409)
      this.setData({
        loading: false,
        privacyMasked: true,
        forbiddenOrClosed: true,
        transfer: null,
        outboundText: '',
        returnAddressText: '',
        deliveryTracking: '',
        errorTitle: err instanceof ApiError && err.status === 403 ? '无权查看本次交接' : '本次交接已结束',
        errorDesc:
          err instanceof ApiError
            ? err.message
            : isDenied
              ? '本次交接仅参与双方可见，或已完成流转。'
              : '网络暂时不可用，请点击刷新重试。',
      })
    }
  },

  buildViewState(book: Book, t: Transfer) {
    const isLoan = book.mode === 'LOAN'
    const isReturning = t.phase === 'AWAITING_RETURN' || t.phase === 'RETURN_IN_TRANSIT'
    const labels = isReturning ? ['归还', '待寄回', '待收回', '已归还'] : ['选读者', '待回应', '待寄出', '待签收', '已签收']
    const activeIdx =
      t.phase === 'INVITED'
        ? 1
        : t.phase === 'AWAITING_DISPATCH'
          ? 2
          : t.phase === 'IN_TRANSIT'
            ? 3
            : t.phase === 'ON_LOAN'
              ? 4
              : t.phase === 'AWAITING_RETURN'
                ? 1
                : 2

    const steps: StepView[] = labels.map((label, i) => ({
      label,
      num: i < activeIdx ? '✓' : String(i + 1),
      done: i < activeIdx,
      here: i === activeIdx,
    }))

    const serverMs = Date.parse(t.serverTime)
    const isOverdueDispatch = Boolean(
      t.phase === 'AWAITING_DISPATCH' && t.dispatchBy && Number.isFinite(serverMs) && serverMs >= Date.parse(t.dispatchBy),
    )
    const canManualConfirm = Boolean(
      t.delivery &&
        Number.isFinite(serverMs) &&
        serverMs >= Date.parse(t.delivery.manualAt) &&
        serverMs < Date.parse(t.delivery.autoAt),
    )

    let calloutTitle = ''
    let calloutBody = ''
    let calloutWarn = false

    if (t.phase === 'INVITED') {
      calloutTitle = t.sending
        ? `等待 ${t.recipient.name} 回应`
        : `${t.sender.name} 邀请你${isLoan ? '借阅' : '接书'}`
      calloutBody = t.respondBy
        ? `请在 ${chinaTime(t.respondBy)} 前回应。超时将退出本次排队。`
        : '请在 48 小时内回应。'
    } else if (t.phase === 'AWAITING_DISPATCH') {
      calloutTitle = t.sending ? '等待你寄出' : `等待 ${t.sender.name} 寄出`
      if (isOverdueDispatch) {
        calloutWarn = true
        calloutBody = t.waiting
          ? '已超过 5 天寄出期。你已选择继续等待，实际交付前仍可反悔退出。'
          : '已超过 5 天寄出期，收书人可以选择继续等待或退出本次传递。'
      } else {
        calloutBody = t.dispatchBy ? `请在 ${chinaTime(t.dispatchBy)} 前完成交付。` : '请尽快完成交付。'
      }
    } else if (t.phase === 'IN_TRANSIT' || t.phase === 'RETURN_IN_TRANSIT') {
      calloutTitle = t.sending
        ? `等待 ${t.recipient.name} ${isReturning ? '收回确认' : '签收'}`
        : `请在收到书后${isReturning ? '确认收回' : '确认签收'}`
      calloutBody = canManualConfirm
        ? '已可手动确认签收。确认后将关闭本程收件资料与单号展示。'
        : t.delivery
          ? `快递填单满 24 小时后开放手动签收，最早 ${chinaTime(t.delivery.manualAt)}。`
          : '等待签收。'
    } else if (t.phase === 'ON_LOAN') {
      calloutTitle = t.owner ? `等待 ${t.recipient.name} 归还` : '借阅中 · 读完后请归还原主'
      calloutBody = t.owner
        ? '借阅者正在阅读本书，归还地址已向对方开放。'
        : '发起归还后请按最新归还地址寄回，发起归还不可撤回。'
    } else if (t.phase === 'AWAITING_RETURN') {
      calloutTitle = t.sending ? '请将书寄回原主' : '等待借阅者寄回'
      calloutBody = '本次为借阅归还，不再重新发起邀请，归还寄出前请核对最新归还地址。'
    }

    const acceptBlockText = !t.sending && t.phase === 'INVITED' && t.block ? blockMessage(t.block, t.graceUntil) : ''
    const acceptCanSupplement = t.block === 'FIRST_BOOK' || t.block === 'PAUSED'

    return {
      steps,
      isLoan,
      isReturning,
      calloutTitle,
      calloutBody,
      calloutWarn,
      outboundText: formatAddressSnapshot(t.outbound),
      returnAddressText: formatAddressSnapshot(t.returnAddress),
      deliveryMethodText: t.delivery ? (t.delivery.method === 'EXPRESS' ? '快递寄送' : '当面交付') : '',
      deliveryTracking: t.delivery?.tracking || '',
      deliveredAtText: t.delivery ? chinaTime(t.delivery.deliveredAt) : '',
      manualAtText: t.delivery ? chinaTime(t.delivery.manualAt) : '',
      autoAtText: t.delivery ? chinaTime(t.delivery.autoAt) : '',
      canManualConfirm,
      isOverdueDispatch,
      acceptBlockText,
      acceptCanSupplement,
    }
  },

  onRefresh() {
    void this.loadAll(null)
  },

  onChooseAddress() {
    const id = this.data.selectedAddress?.id || ''
    void getPlatform().navigateTo(`/account/addresses/index?choose=1&chosen=${encodeURIComponent(id)}`)
  },

  onGoSupplementForAccept() {
    const t = this.data.transfer
    if (!t) return
    setSupplementIntent({
      action: 'respond',
      targetBookNo: t.bookNo,
      cycleId: t.cycleId,
      source: 'handoff',
    })
    void getPlatform().navigateTo('/publish/form/index?source=supplement')
  },

  async onAccept() {
    const t = this.data.transfer
    const addr = this.data.selectedAddress
    if (!t || this.data.submitting) return
    if (!addr) {
      getPlatform().toast('请先选择收件地址（面交也需选择）')
      return
    }
    const ok = await getPlatform().confirm(
      '接受这次邀请？',
      '确认后本次收件资料将对寄出人可见，修改地址簿不影响已确认的交接快照。',
      '确认接受',
    )
    if (!ok) return
    this.setData({ submitting: true })
    try {
      await acceptTransfer(t.cycleId, { addressId: addr.id })
      getPlatform().toast('已接受，等待寄出')
      await this.loadAll(null)
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '接受失败，请刷新核对')
      await this.loadAll(null)
    } finally {
      this.setData({ submitting: false })
    }
  },

  async onDecline() {
    const t = this.data.transfer
    if (!t || this.data.submitting) return
    const ok = await getPlatform().confirm('放弃并退出排队？', '放弃后将释放一个想读名额，再次排队需从队尾开始。', '确认放弃')
    if (!ok) return
    this.setData({ submitting: true })
    try {
      await declineTransfer(t.cycleId)
      getPlatform().toast('已放弃并退出排队')
      this.goBackToBook()
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '状态已变化，请刷新')
      await this.loadAll(null)
    } finally {
      this.setData({ submitting: false })
    }
  },

  async onWithdraw() {
    const t = this.data.transfer
    if (!t || this.data.submitting) return
    const ok = await getPlatform().confirm('撤回本次交接？', '撤回将保留对方原有排位，已开放的收件资料立即关闭。', '确认撤回')
    if (!ok) return
    this.setData({ submitting: true })
    try {
      await withdrawTransfer(t.cycleId)
      getPlatform().toast('已撤回，保留对方排位')
      this.goBackToBook()
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '状态已变化，请刷新')
      await this.loadAll(null)
    } finally {
      this.setData({ submitting: false })
    }
  },

  async onKeepWaiting() {
    const t = this.data.transfer
    if (!t || this.data.submitting) return
    const ok = await getPlatform().confirm('继续等待寄出？', '对方将收到一次提醒。在实际交付前，你仍可随时反悔退出。', '继续等待')
    if (!ok) return
    this.setData({ submitting: true })
    try {
      await waitOverdue(t.cycleId)
      getPlatform().toast('已提醒寄出人，交付前仍可退出')
      await this.loadAll(null)
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '状态已变化，请刷新')
      await this.loadAll(null)
    } finally {
      this.setData({ submitting: false })
    }
  },

  async onExitOverdue() {
    const t = this.data.transfer
    if (!t || this.data.submitting) return
    const ok = await getPlatform().confirm('退出本次传递？', '退出后将释放名额并关闭收件资料，重新排队从队尾开始。', '确认退出')
    if (!ok) return
    this.setData({ submitting: true })
    try {
      await exitOverdue(t.cycleId)
      getPlatform().toast('已退出本次传递')
      this.goBackToBook()
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '对方可能已完成交付，正在刷新')
      await this.loadAll(null)
    } finally {
      this.setData({ submitting: false })
    }
  },

  onGoDispatch() {
    const t = this.data.transfer
    if (!t || !t.legId) return
    const editFlag = t.delivery ? '1' : '0'
    void getPlatform().navigateTo(
      `/flow/delivery/index?cycleId=${encodeURIComponent(t.cycleId)}&legId=${encodeURIComponent(t.legId)}&bookNo=${encodeURIComponent(t.bookNo)}&edit=${editFlag}`,
    )
  },

  async onConfirmReceipt() {
    const t = this.data.transfer
    if (!t || !t.legId || !t.delivery || this.data.submitting) return
    const ok = await getPlatform().confirm(
      this.data.isReturning ? '确认已收回图书？' : '确认已收到图书？',
      '请先核对实物无误。确认签收后将立即结束本程交接，并关闭收件地址与运单号展示。',
      this.data.isReturning ? '确认收回' : '确认签收',
    )
    if (!ok) return
    this.setData({ submitting: true })
    try {
      await confirmLegReceipt(t.legId, { revision: t.delivery.revision })
      getPlatform().toast(this.data.isReturning ? '已确认收回图书' : '已签收，本书已移入你的书架')
      this.goBackToBook()
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '交付进度已更新，请重新核对')
      await this.loadAll(null)
    } finally {
      this.setData({ submitting: false })
    }
  },

  async onStartReturn() {
    const t = this.data.transfer
    if (!t || this.data.submitting) return
    const ok = await getPlatform().confirm('发起归还？', '发起后不可撤回，请核对原主最新归还地址并寄回。', '确认发起归还')
    if (!ok) return
    this.setData({ submitting: true })
    try {
      await startReturn(t.cycleId)
      getPlatform().toast('已发起归还，请办理寄回')
      await this.loadAll(null)
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '发起归还失败')
      await this.loadAll(null)
    } finally {
      this.setData({ submitting: false })
    }
  },

  onStartChangeReturnAddr() {
    this.setData({ changingReturnAddr: true })
    void getPlatform().navigateTo('/account/addresses/index?choose=1')
  },

  async applyReturnAddressChange(addressId: string) {
    if (!this.data.cycleId) return
    try {
      await updateReturnAddress(this.data.cycleId, { addressId })
      getPlatform().toast('已更新本次归还地址')
      await this.loadAll(null)
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '更新归还地址失败')
      await this.loadAll(null)
    }
  },

  async onAckChange(e: WechatMiniprogram.BaseEvent) {
    const id = String(e.currentTarget.dataset.id || '')
    if (!id) return
    try {
      await acknowledgeMessage(id)
      getPlatform().toast('已知悉本次地址变更')
      await this.loadAll(null)
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '操作失败')
    }
  },

  goBackToBook() {
    const no = this.data.bookNo || this.data.transfer?.bookNo
    if (no) {
      void getPlatform().redirectTo(`/pages/book/index?bookNo=${encodeURIComponent(no)}`)
    } else {
      void getPlatform().navigateBack()
    }
  },
})
