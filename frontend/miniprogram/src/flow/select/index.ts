import type { Address, Book, Candidate } from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError } from '../../services/api'
import { fetchAddresses, fetchBook } from '../../services/books'
import { fetchNextCandidate, inviteCandidate } from '../../services/flow'
import { consumeAddressPickResult } from '../../state/intent'
import { isLoggedIn } from '../../state/session'

Page({
  data: {
    bookNo: '',
    loading: true,
    errorText: '',
    book: null as Book | null,
    holderCity: '',
    isLoan: false,
    candidate: null as Candidate | null,
    selectedAddress: null as Address | null,
    submitting: false,
  },

  addresses: [] as Address[],

  onLoad(query: Record<string, string | undefined>) {
    const bookNo = (query.bookNo || '').trim()
    this.setData({ bookNo })
  },

  onShow() {
    if (!isLoggedIn()) {
      void getPlatform().redirectTo('/account/auth/index?mode=login')
      return
    }
    const pickedAddrId = consumeAddressPickResult()
    void this.loadAll(pickedAddrId)
  },

  async loadAll(pickedAddrId: string | null) {
    if (!this.data.bookNo) return
    this.setData({ loading: true, errorText: '' })
    try {
      const [book, preview, addrRes] = await Promise.all([
        fetchBook(this.data.bookNo),
        fetchNextCandidate(this.data.bookNo),
        fetchAddresses().catch(() => ({ items: [] as Address[] })),
      ])
      this.addresses = addrRes.items
      const preferredId = pickedAddrId || this.data.selectedAddress?.id || ''
      const selectedAddress =
        this.addresses.find(a => a.id === preferredId) ||
        this.addresses.find(a => a.primary) ||
        this.addresses[0] ||
        null

      this.setData({
        loading: false,
        book,
        holderCity: book.stations[book.stations.length - 1]?.city || '',
        isLoan: book.mode === 'LOAN',
        candidate: preview.candidate,
        selectedAddress,
      })
    } catch (err) {
      this.setData({
        loading: false,
        errorText: err instanceof ApiError ? err.message : '无法加载候选读者，请稍后重试',
      })
    }
  },

  async onSkipCandidate() {
    const cur = this.data.candidate
    if (!cur || !this.data.bookNo) return
    try {
      const next = await fetchNextCandidate(this.data.bookNo, cur.entryId, cur.position)
      if (!next.candidate) {
        getPlatform().toast('已是最后一位排队读者')
        return
      }
      this.setData({ candidate: next.candidate })
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '排队顺序已变，正在刷新队首')
      await this.loadAll(null)
    }
  },

  async onBackToFirst() {
    if (!this.data.bookNo) return
    try {
      const first = await fetchNextCandidate(this.data.bookNo)
      this.setData({ candidate: first.candidate })
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '刷新队首失败')
    }
  },

  onChooseReturnAddress() {
    const id = this.data.selectedAddress?.id || ''
    void getPlatform().navigateTo(`/account/addresses/index?choose=1&chosen=${encodeURIComponent(id)}`)
  },

  async onSendInvite() {
    const c = this.data.candidate
    const b = this.data.book
    if (!c || !b || this.data.submitting) return
    if (b.mode === 'LOAN' && !this.data.selectedAddress) {
      getPlatform().toast('借出前请先选择归还地址')
      return
    }
    const ok = await getPlatform().confirm(
      b.mode === 'LOAN' ? '确认发起借出邀请？' : '确认发出传递邀请？',
      `将邀请第 ${c.position} 位读者「${c.reader.name}」，其他排队读者的顺位保持不变。受邀者需在 48 小时内回应。`,
      '发出邀请',
    )
    if (!ok) return

    this.setData({ submitting: true })
    try {
      const transfer = await inviteCandidate(b.bookNo, {
        entryId: c.entryId,
        position: c.position,
        revision: c.revision,
        addressId: b.mode === 'LOAN' ? this.data.selectedAddress!.id : null,
      })
      getPlatform().toast('已发出邀请')
      await getPlatform().redirectTo(
        `/flow/detail/index?cycleId=${encodeURIComponent(transfer.cycleId)}&bookNo=${encodeURIComponent(b.bookNo)}`,
      )
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '排队顺序或状态已变化，请重新确认')
      await this.loadAll(null)
    } finally {
      this.setData({ submitting: false })
    }
  },

  onBackDetail() {
    void getPlatform().navigateBack()
  },
})
