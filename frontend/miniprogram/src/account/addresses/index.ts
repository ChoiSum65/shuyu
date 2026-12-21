import { formatAddressRegion, type Address } from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError } from '../../services/api'
import { deleteAddress, fetchAddresses, setDefaultAddress } from '../../services/books'
import { setAddressPickResult, setAuthReturnIntent } from '../../state/intent'
import { SequenceGate } from '../../state/query'
import { getEpoch, getSessionState, isLoggedIn } from '../../state/session'

interface AddressView extends Address {
  regionLine: string
}

Page({
  data: {
    chooseMode: false,
    chosenId: '',
    ownerName: '',
    loading: true,
    loadError: false,
    items: [] as AddressView[],
    busyId: '',
  },

  lastEpoch: 0,
  gate: new SequenceGate(true),

  onLoad(query: Record<string, string | undefined>) {
    this.setData({
      chooseMode: query.choose === '1',
      chosenId: query.chosen || '',
    })
  },

  onShow() {
    const epoch = getEpoch()
    if (!isLoggedIn()) {
      this.setData({ items: [], ownerName: '', loading: false, loadError: false })
      setAuthReturnIntent({ action: 'addresses', fromLabel: '返回首页' })
      void getPlatform().redirectTo('/account/auth/index?mode=login')
      return
    }
    if (this.lastEpoch !== epoch) {
      // Clear any previous account's address cards immediately on account switch (V21-05).
      this.setData({ items: [], loadError: false })
      this.lastEpoch = epoch
    }
    this.setData({ ownerName: getSessionState().user?.name || '我' })
    void this.loadList()
  },

  async loadList() {
    const valid = this.gate.begin()
    this.setData({ loading: true, loadError: false })
    try {
      const res = await fetchAddresses()
      if (!valid()) return
      const sorted = [...res.items].sort((a, b) => Number(b.primary) - Number(a.primary))
      this.setData({
        items: sorted.map(a => ({ ...a, regionLine: formatAddressRegion(a) })),
        loading: false,
        loadError: false,
      })
    } catch (err) {
      if (!valid()) return
      this.setData({ loading: false, loadError: true })
      getPlatform().toast(err instanceof ApiError ? err.message : '加载地址失败，请重试')
    }
  },

  onPickAddress(e: WechatMiniprogram.BaseEvent) {
    if (!this.data.chooseMode) return
    const id = String(e.currentTarget.dataset.id || '')
    if (!id) return
    // V22: Picking only fills the handoff selection; never modifies default address or submits handoff.
    setAddressPickResult(id)
    void getPlatform().navigateBack()
  },

  onAddAddress() {
    const suffix = this.data.chooseMode ? '?picking=1' : ''
    void getPlatform().navigateTo(`/account/address-edit/index${suffix}`)
  },

  onEditAddress(e: WechatMiniprogram.BaseEvent) {
    const id = String(e.currentTarget.dataset.id || '')
    const suffix = this.data.chooseMode ? '&picking=1' : ''
    void getPlatform().navigateTo(`/account/address-edit/index?id=${encodeURIComponent(id)}${suffix}`)
  },

  async onSetDefault(e: WechatMiniprogram.BaseEvent) {
    const id = String(e.currentTarget.dataset.id || '')
    if (!id || this.data.busyId) return
    this.setData({ busyId: id })
    try {
      await setDefaultAddress(id)
      getPlatform().toast('已设为默认地址')
      await this.loadList()
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '设置默认失败，请重试')
    } finally {
      this.setData({ busyId: '' })
    }
  },

  async onDeleteAddress(e: WechatMiniprogram.BaseEvent) {
    const id = String(e.currentTarget.dataset.id || '')
    if (!id || this.data.busyId) return
    const target = this.data.items.find(a => a.id === id)
    const msg =
      target?.primary && this.data.items.length > 1
        ? '删除后不影响已确认的收件信息。最早添加的其他地址将成为默认地址。'
        : '删除后不影响已确认的收件信息。'
    const ok = await getPlatform().confirm('删除这个地址？', msg, '确认删除')
    if (!ok) return
    this.setData({ busyId: id })
    try {
      await deleteAddress(id)
      getPlatform().toast('地址已删除')
      await this.loadList()
    } catch (err) {
      getPlatform().toast(err instanceof ApiError ? err.message : '删除失败，请重试')
    } finally {
      this.setData({ busyId: '' })
    }
  },

  onRetry() {
    void this.loadList()
  },
})
