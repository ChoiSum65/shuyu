import { AVATAR_NAMES, validateProfileDraft } from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { firstFieldError } from '../../services/api'
import { editProfile, fetchMe } from '../../services/books'
import { setAuthReturnIntent } from '../../state/intent'
import { getEpoch, isLoggedIn, updateSessionUser } from '../../state/session'

interface AvatarOption {
  index: number
  label: string
}

const AVATAR_OPTIONS: AvatarOption[] = AVATAR_NAMES.map((label, index) => ({ index, label }))

Page({
  data: {
    loading: true,
    avatars: AVATAR_OPTIONS,
    avatar: 0,
    avatarName: AVATAR_NAMES[0] as string,
    name: '',
    bio: '',
    nameCount: 0,
    bioCount: 0,
    submitting: false,
    fieldError: '',
    errorText: '',
  },

  loadedEpoch: 0,

  onShow() {
    if (!isLoggedIn()) {
      setAuthReturnIntent({ action: 'me' })
      void getPlatform().redirectTo('/account/auth/index?mode=login')
      return
    }
    if (this.loadedEpoch !== getEpoch()) {
      void this.loadProfile()
    }
  },

  async loadProfile() {
    const startEpoch = getEpoch()
    this.setData({ loading: true, fieldError: '', errorText: '' })
    try {
      const mine = await fetchMe()
      if (startEpoch !== getEpoch()) return
      const reader = mine.profile.reader
      this.loadedEpoch = startEpoch
      this.setData({
        loading: false,
        avatar: reader.avatar,
        avatarName: AVATAR_NAMES[reader.avatar] || AVATAR_NAMES[0],
        name: reader.name,
        bio: reader.bio || '',
        nameCount: Array.from(reader.name.trim()).length,
        bioCount: Array.from((reader.bio || '').trim()).length,
      })
    } catch {
      if (startEpoch !== getEpoch()) return
      this.setData({ loading: false, errorText: '加载个人资料失败，请返回重试' })
    }
  },

  onPickAvatar(e: WechatMiniprogram.BaseEvent) {
    const idx = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(idx) || idx < 0 || idx > 15) return
    this.setData({
      avatar: idx,
      avatarName: AVATAR_NAMES[idx] || AVATAR_NAMES[0],
      fieldError: this.data.fieldError === 'avatar' ? '' : this.data.fieldError,
      errorText: this.data.fieldError === 'avatar' ? '' : this.data.errorText,
    })
  },

  onInputName(e: WechatMiniprogram.Input) {
    const value = e.detail.value
    this.setData({
      name: value,
      nameCount: Array.from(value.trim()).length,
      fieldError: this.data.fieldError === 'name' ? '' : this.data.fieldError,
      errorText: this.data.fieldError === 'name' ? '' : this.data.errorText,
    })
  },

  onInputBio(e: WechatMiniprogram.Input) {
    const value = e.detail.value
    this.setData({
      bio: value,
      bioCount: Array.from(value.trim()).length,
      fieldError: this.data.fieldError === 'bio' ? '' : this.data.fieldError,
      errorText: this.data.fieldError === 'bio' ? '' : this.data.errorText,
    })
  },

  onCancel() {
    void getPlatform().navigateBack()
  },

  async onSave() {
    if (this.data.submitting || this.data.loading) return
    const payload = {
      name: this.data.name.trim(),
      bio: this.data.bio.trim(),
      avatar: this.data.avatar,
    }
    const issue = validateProfileDraft(payload)
    if (issue) {
      this.setData({ fieldError: issue.field, errorText: issue.message })
      return
    }

    this.setData({ submitting: true, fieldError: '', errorText: '' })
    try {
      const updated = await editProfile(payload)
      updateSessionUser(updated)
      getPlatform().toast('个人资料已更新')
      await getPlatform().navigateBack()
    } catch (err) {
      const parsed = firstFieldError(err)
      this.setData({ fieldError: parsed.field || 'bio', errorText: parsed.message })
    } finally {
      this.setData({ submitting: false })
    }
  },
})
