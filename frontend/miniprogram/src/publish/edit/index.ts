import {
  MAX_BOOK_PHOTOS,
  codePointLength,
  describeCoverPreview,
  validateBookPublicText,
  type Book,
} from '@shuyu/client-core'
import { mediaUrl } from '../../platform/env'
import { getPlatform } from '../../platform/runtime'
import { ApiError, firstFieldError } from '../../services/api'
import { fetchBook, fetchBookRelations } from '../../services/books'
import { discardUploadedPhoto, editBook, uploadBookPhoto } from '../../services/publish'
import { generateUuidV4 } from '../../state/draft'
import { setAuthReturnIntent } from '../../state/intent'
import { getSessionState, isLoggedIn } from '../../state/session'

interface EditPhotoSlot {
  localId: string
  previewUrl: string
  assetId: string
  status: 'uploading' | 'ready' | 'failed'
  tempFilePath: string
  isNew: boolean
}

Page({
  data: {
    bookNo: '',
    maxPhotos: MAX_BOOK_PHOTOS,
    loading: true,
    forbidden: false,
    loadError: '',
    book: null as Book | null,
    originCity: '',
    conditionText: '未标注',
    coverPreviewHint: '未上传时，自动生成封面',
    note: '',
    noteCount: 0,
    photos: [] as EditPhotoSlot[],
    uploadingCount: 0,
    submitting: false,
    errorText: '',
  },

  initialNote: '',
  initialPhotoIds: [] as string[],
  savedSuccessfully: false,

  async onLoad(query: Record<string, string | undefined>) {
    const bookNo = (query.bookNo || '').trim()
    this.setData({ bookNo })
    if (!/^B\d{8}$/.test(bookNo)) {
      this.setData({ loading: false, loadError: '无效的单册编号' })
      return
    }
    if (!isLoggedIn()) {
      setAuthReturnIntent({ action: 'browse', bookNo, fromLabel: '返回书籍详情' })
      void getPlatform().redirectTo('/account/auth/index?mode=login')
      return
    }
    await this.loadBookForEdit(bookNo)
  },

  onUnload() {
    if (!this.savedSuccessfully) {
      this.discardUnsavedPhotos()
    }
  },

  async loadBookForEdit(bookNo: string) {
    this.setData({ loading: true, loadError: '', forbidden: false })
    try {
      const [book, rels] = await Promise.all([
        fetchBook(bookNo),
        fetchBookRelations(),
      ])
      const selfId = getSessionState().user?.publicId || ''
      const mineRel = rels.items.find(i => i.bookNo === bookNo)
      const firstStation = book.stations[0]
      // V26: strictly original publisher with non-anonymized first station can edit.
      const allowed = Boolean(selfId && mineRel?.published && firstStation?.readerId === selfId)
      if (!allowed) {
        this.setData({ loading: false, forbidden: true, book: null })
        return
      }

      const photos: EditPhotoSlot[] = book.photos.map(id => ({
        localId: id,
        previewUrl: mediaUrl(id, true),
        assetId: id,
        status: 'ready',
        tempFilePath: '',
        isNew: false,
      }))
      const conditionText = book.conditions.length
        ? book.conditions
            .map(c => (c === '其他' && book.conditionNote ? `其他：${book.conditionNote}` : c))
            .join(' · ')
        : '未标注'

      this.initialNote = (book.note || '').trim()
      this.initialPhotoIds = book.photos.slice()
      this.setData({
        loading: false,
        book,
        originCity: firstStation?.city || '',
        conditionText,
        note: book.note || '',
        noteCount: codePointLength(book.note || ''),
        photos,
        coverPreviewHint: describeCoverPreview({
          hasPhoto: photos.length > 0,
          hasMatchedCover: Boolean(book.coverKey),
          title: book.title,
        }),
      })
    } catch (err) {
      this.setData({
        loading: false,
        loadError: err instanceof ApiError ? err.message : '加载单册信息失败，请稍后重试',
      })
    }
  },

  onRetryLoad() {
    if (this.data.bookNo) void this.loadBookForEdit(this.data.bookNo)
  },

  discardUnsavedPhotos() {
    for (const slot of this.data.photos) {
      if (slot.isNew && slot.assetId) {
        void discardUploadedPhoto(slot.assetId).catch(() => {})
      }
    }
  },

  updateCoverHint(photos: EditPhotoSlot[]) {
    const b = this.data.book
    if (!b) return ''
    return describeCoverPreview({
      hasPhoto: photos.length > 0,
      hasMatchedCover: Boolean(b.coverKey),
      title: b.title,
    })
  },

  onInputNote(e: WechatMiniprogram.Input) {
    const value = e.detail.value
    this.setData({ note: value, noteCount: codePointLength(value), errorText: '' })
  },

  async onChoosePhotos() {
    const remaining = MAX_BOOK_PHOTOS - this.data.photos.length
    if (remaining <= 0 || this.data.uploadingCount > 0 || this.data.submitting) return
    try {
      const chosen = await getPlatform().choosePhotos(remaining)
      if (!chosen.length) return
      const slots: EditPhotoSlot[] = chosen.map(c => ({
        localId: generateUuidV4(),
        previewUrl: c.tempFilePath,
        assetId: '',
        status: 'uploading',
        tempFilePath: c.tempFilePath,
        isNew: true,
      }))
      const next = this.data.photos.concat(slots)
      this.setData({
        photos: next,
        uploadingCount: this.data.uploadingCount + slots.length,
        coverPreviewHint: this.updateCoverHint(next),
        errorText: '',
      })
      for (const s of slots) {
        await this.uploadSlot(s.localId)
      }
    } catch {
      getPlatform().toast('无法读取所选照片，请换一张 JPG、PNG 或 WebP 图片')
    }
  },

  async uploadSlot(localId: string) {
    const slot = this.data.photos.find(p => p.localId === localId)
    if (!slot) return
    try {
      const asset = await uploadBookPhoto(slot.tempFilePath)
      const next = this.data.photos.map(p =>
        p.localId === localId ? { ...p, assetId: asset.id, status: 'ready' as const } : p,
      )
      this.setData({
        photos: next,
        uploadingCount: Math.max(0, this.data.uploadingCount - 1),
        coverPreviewHint: this.updateCoverHint(next),
      })
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : '图片上传失败，请点图重试或移除'
      this.setData({
        photos: this.data.photos.map(p =>
          p.localId === localId ? { ...p, status: 'failed' as const } : p,
        ),
        uploadingCount: Math.max(0, this.data.uploadingCount - 1),
        errorText: msg,
      })
    }
  },

  async onRetryPhoto(e: WechatMiniprogram.BaseEvent) {
    const localId = String(e.currentTarget.dataset.localId || '')
    const slot = this.data.photos.find(p => p.localId === localId)
    if (!slot || slot.status === 'uploading' || this.data.submitting) return
    this.setData({
      photos: this.data.photos.map(p =>
        p.localId === localId ? { ...p, status: 'uploading' as const } : p,
      ),
      uploadingCount: this.data.uploadingCount + 1,
      errorText: '',
    })
    await this.uploadSlot(localId)
  },

  onPreviewPhoto(e: WechatMiniprogram.BaseEvent) {
    const idx = Number(e.currentTarget.dataset.index)
    const urls = this.data.photos.map(p => (p.isNew ? p.tempFilePath : mediaUrl(p.assetId, false))).filter(Boolean)
    if (!urls.length) return
    getPlatform().previewImage(urls, urls[idx] || urls[0])
  },

  onMakeCover(e: WechatMiniprogram.BaseEvent) {
    if (this.data.uploadingCount > 0 || this.data.submitting) return
    const idx = Number(e.currentTarget.dataset.index)
    if (!Number.isFinite(idx) || idx <= 0 || idx >= this.data.photos.length) return
    const list = this.data.photos.slice()
    const [item] = list.splice(idx, 1)
    list.unshift(item!)
    this.setData({
      photos: list,
      coverPreviewHint: this.updateCoverHint(list),
    })
  },

  onRemovePhoto(e: WechatMiniprogram.BaseEvent) {
    if (this.data.uploadingCount > 0 || this.data.submitting) return
    const idx = Number(e.currentTarget.dataset.index)
    if (!Number.isFinite(idx) || idx < 0 || idx >= this.data.photos.length) return
    const list = this.data.photos.slice()
    const [removed] = list.splice(idx, 1)
    this.setData({
      photos: list,
      coverPreviewHint: this.updateCoverHint(list),
      errorText: '',
    })
    if (removed?.isNew && removed.assetId) {
      void discardUploadedPhoto(removed.assetId).catch(() => {})
    }
  },

  async onSave() {
    if (this.data.submitting || this.data.uploadingCount > 0) return
    if (this.data.photos.some(p => p.status === 'failed')) {
      this.setData({ errorText: '有照片上传失败，请先重试或移除' })
      return
    }
    const note = this.data.note.trim()
    const issue = validateBookPublicText(note, 'note')
    if (issue) {
      this.setData({ errorText: issue.message })
      return
    }
    const nextPhotoIds = this.data.photos.filter(p => p.status === 'ready' && p.assetId).map(p => p.assetId)
    const unchanged =
      note === this.initialNote &&
      nextPhotoIds.length === this.initialPhotoIds.length &&
      nextPhotoIds.every((id, i) => id === this.initialPhotoIds[i])
    if (unchanged) {
      getPlatform().toast('内容未发生变化')
      await getPlatform().navigateBack()
      return
    }

    this.setData({ submitting: true, errorText: '' })
    try {
      await editBook(this.data.bookNo, { note, photos: nextPhotoIds })
      this.savedSuccessfully = true
      getPlatform().toast('修改已保存')
      await getPlatform().navigateBack()
    } catch (err) {
      const parsed = firstFieldError(err)
      this.setData({ errorText: parsed.message })
    } finally {
      this.setData({ submitting: false })
    }
  },

  onCancel() {
    if (this.data.submitting || this.data.uploadingCount > 0) return
    this.discardUnsavedPhotos()
    this.savedSuccessfully = true
    void getPlatform().navigateBack()
  },

  onBack() {
    void getPlatform().navigateBack()
  },
})
