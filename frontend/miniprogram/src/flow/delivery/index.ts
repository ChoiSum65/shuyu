import {
  chinaTime,
  formatAddressSnapshot,
  type Book,
  type Transfer,
} from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError, firstFieldError } from '../../services/api'
import { fetchBook } from '../../services/books'
import { dispatchLeg, editLegDelivery, fetchTransfer } from '../../services/flow'

Page({
  data: {
    cycleId: '',
    legId: '',
    bookNo: '',
    isEdit: false,
    isReturning: false,
    book: null as Book | null,
    transfer: null as Transfer | null,
    addressText: '',
    method: 'EXPRESS' as 'EXPRESS' | 'IN_PERSON',
    tracking: '',
    autoAtText: '',
    submitting: false,
    errorText: '',
  },

  async onLoad(query: Record<string, string | undefined>) {
    const cycleId = (query.cycleId || '').trim()
    const legId = (query.legId || '').trim()
    const bookNo = (query.bookNo || '').trim()
    const isEdit = query.edit === '1'
    this.setData({ cycleId, legId, bookNo, isEdit })
    if (!cycleId) return
    try {
      const [transfer, book] = await Promise.all([fetchTransfer(cycleId), fetchBook(bookNo)])
      const isReturning = transfer.phase === 'AWAITING_RETURN' || transfer.phase === 'RETURN_IN_TRANSIT'
      const addrSnap = isReturning ? transfer.returnAddress : transfer.outbound
      this.setData({
        transfer,
        book,
        legId: transfer.legId || legId,
        isReturning,
        isEdit: Boolean(transfer.delivery),
        addressText: formatAddressSnapshot(addrSnap),
        method: transfer.delivery?.method || 'EXPRESS',
        tracking: transfer.delivery?.tracking || '',
        autoAtText: transfer.delivery ? chinaTime(transfer.delivery.autoAt) : '',
      })
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '交接信息已变化，请返回刷新')
      void getPlatform().navigateBack()
    }
  },

  onPickMethod(e: WechatMiniprogram.BaseEvent) {
    const method = e.currentTarget.dataset.method === 'IN_PERSON' ? 'IN_PERSON' : 'EXPRESS'
    this.setData({ method, errorText: '' })
  },

  onInputTracking(e: WechatMiniprogram.Input) {
    this.setData({ tracking: e.detail.value.toUpperCase(), errorText: '' })
  },

  async onSubmit() {
    const t = this.data.transfer
    if (!t || !this.data.legId || this.data.submitting) return
    const isExpress = this.data.method === 'EXPRESS'
    const code = isExpress ? this.data.tracking.trim().toUpperCase() : ''
    if (isExpress && !/^[A-Z0-9]{8,22}$/.test(code)) {
      this.setData({ errorText: '请填写 8–22 位英文字母或数字组成的快递单号' })
      return
    }

    const ok = await getPlatform().confirm(
      this.data.isEdit ? '确认更正交付信息？' : '确认已经交付图书？',
      isExpress
        ? `快递单号：${code}。请确认已完成寄出，勿在书中夹带现金或证件。`
        : `确认已当面交付给 ${t.recipient.name}？对方将可立即签收。`,
      '确认提交',
    )
    if (!ok) return

    this.setData({ submitting: true, errorText: '' })
    try {
      const payload = {
        method: this.data.method,
        tracking: isExpress ? code : undefined,
        revision: this.data.isEdit ? t.delivery?.revision : undefined,
        addressVersion: this.data.isReturning ? t.addressVersion : null,
      }
      if (this.data.isEdit) {
        await editLegDelivery(this.data.legId, payload)
        getPlatform().toast('已更正交付信息')
      } else {
        await dispatchLeg(this.data.legId, payload)
        getPlatform().toast('已确认交付，等待对方签收')
      }
      await getPlatform().navigateBack()
    } catch (err) {
      const parsed = firstFieldError(err)
      this.setData({ errorText: parsed.message })
      if (err instanceof ApiError && err.status === 409) {
        getPlatform().toast(parsed.message)
      }
    } finally {
      this.setData({ submitting: false })
    }
  },
})
