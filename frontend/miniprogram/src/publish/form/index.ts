import {
  BOOK_CATEGORIES,
  bookCategory,
  BOOK_CONDITIONS,
  MAX_BOOK_PHOTOS,
  codePointLength,
  describeCoverPreview,
  isbn13,
  isLiveStatus,
  normalizeBookTitle,
  validatePublishDraft,
  type Region,
} from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError, firstFieldError } from '../../services/api'
import { fetchBook, fetchRegions } from '../../services/books'
import { fetchTransfer } from '../../services/flow'
import {
  discardUploadedPhoto,
  lookupEdition,
  publishBook,
  uploadBookPhoto,
} from '../../services/publish'
import {
  clearDraft,
  collectUploadedDraftAssetIds,
  generateUuidV4,
  getOrCreateDraft,
  hasDraftContent,
  updateDraft,
  type DraftPhotoItem,
} from '../../state/draft'
import {
  clearSupplementIntent,
  consumeSupplementIntent,
  peekSupplementIntent,
  setAuthReturnIntent,
} from '../../state/intent'
import { SequenceGate } from '../../state/query'
import { isLoggedIn } from '../../state/session'

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  home: '首页',
  library: '书库',
  shelf: '书架',
  me: '我的',
  detail: '书籍详情',
  supplement: '书籍详情',
}

Page({
  data: {
    backLabel: '返回',
    sourceName: '上一页',
    maxPhotos: MAX_BOOK_PHOTOS,
    categories: BOOK_CATEGORIES,
    conditionsOptions: BOOK_CONDITIONS,
    supplementTargetNo: '',
    supplementTargetTitle: '',
    supplementIsRespond: false,
    isbn: '',
    isbnStatus: '',
    isbnTone: 'info' as 'info' | 'ok' | 'warn' | 'err',
    lookingUp: false,
    title: '',
    author: '',
    publisher: '',
    year: '',
    showMorePub: false,
    category: '',
    coverKey: '',
    coverPreviewHint: '未上传时，自动生成封面',
    province: '',
    city: '',
    provinces: [] as string[],
    cities: [] as string[],
    provinceIndex: 0,
    cityIndex: 0,
    regionsLoaded: false,
    regionsLoading: true,
    regionsError: '',
    mode: 'DRIFT' as 'DRIFT' | 'LOAN',
    conditions: ['无问题'] as string[],
    hasOtherCondition: false,
    conditionNote: '',
    conditionNoteCount: 0,
    note: '',
    noteCount: 0,
    photos: [] as DraftPhotoItem[],
    uploadingCount: 0,
    submitting: false,
    errorField: '',
    errorText: '',
    timeoutPending: false,
  },

  regions: [] as Region[],
  lookupGate: new SequenceGate(true),

  async onLoad(query: Record<string, string | undefined>) {
    if (!isLoggedIn()) {
      setAuthReturnIntent({ action: 'publish', fromLabel: '返回放书' })
      void getPlatform().redirectTo('/account/auth/index?mode=login')
      return
    }
    const source = (query.source || '').trim()
    const sourceName = SOURCE_LABELS[source] || '上一页'
    const backLabel = SOURCE_LABELS[source] || '返回'

    // Q05: Non-supplement entry clears leftover supplement intent while preserving form draft.
    if (source !== 'supplement') {
      clearSupplementIntent()
    }
    const sup = peekSupplementIntent()
    if (sup) {
      this.setData({
        backLabel: sup.action === 'respond' ? '交接详情' : '书籍详情',
        sourceName: sup.action === 'respond' ? '交接详情' : '书籍详情',
        supplementTargetNo: sup.targetBookNo,
        supplementIsRespond: sup.action === 'respond',
      })
      void fetchBook(sup.targetBookNo)
        .then(b => this.setData({ supplementTargetTitle: b.title }))
        .catch(() => {})
    } else {
      this.setData({ backLabel, sourceName })
    }

    const draft = getOrCreateDraft()
    this.setData({
      isbn: draft.isbn,
      title: draft.title,
      author: draft.author,
      publisher: draft.publisher,
      year: draft.year,
      showMorePub: Boolean(draft.publisher || draft.year),
      category: bookCategory(draft.category),
      coverKey: draft.coverKey,
      province: draft.province,
      city: draft.city,
      mode: draft.mode,
      conditions: draft.conditions.slice(),
      hasOtherCondition: draft.conditions.includes('其他'),
      conditionNote: draft.conditionNote,
      conditionNoteCount: codePointLength(draft.conditionNote),
      note: draft.note,
      noteCount: codePointLength(draft.note),
      photos: draft.photos.slice(),
      coverPreviewHint: describeCoverPreview({
        hasPhoto: draft.photos.length > 0,
        hasMatchedCover: Boolean(draft.coverKey),
        title: draft.title,
      }),
    })

    await this.loadRegions()
  },

  onUnload() {
    this.lookupGate.invalidate()
  },

  async loadRegions() {
    this.setData({ regionsLoading: true, regionsError: '' })
    try {
      const regRes = await fetchRegions()
      this.regions = regRes.items
      const provinces = Array.from(new Set(this.regions.map(r => r.province)))
      const curProv = this.data.province
      const pIdx = curProv ? Math.max(0, provinces.indexOf(curProv)) : 0
      const cities = curProv
        ? this.regions.filter(r => r.province === curProv).map(r => r.city)
        : []
      const cIdx = this.data.city ? Math.max(0, cities.indexOf(this.data.city)) : 0
      this.setData({
        provinces,
        cities,
        provinceIndex: pIdx,
        cityIndex: cIdx,
        regionsLoaded: provinces.length > 0,
        regionsLoading: false,
        regionsError: provinces.length > 0 ? '' : '地区列表为空，请重试',
      })
    } catch {
      this.setData({
        regionsLoaded: false,
        regionsLoading: false,
        regionsError: '地区列表加载失败，请重试后再提交',
      })
    }
  },

  onRetryRegions() {
    void this.loadRegions()
  },

  refreshCoverHint(overrides?: { photos?: DraftPhotoItem[]; coverKey?: string; title?: string }) {
    const photos = overrides?.photos ?? this.data.photos
    const coverKey = overrides?.coverKey ?? this.data.coverKey
    const title = overrides?.title ?? this.data.title
    return describeCoverPreview({
      hasPhoto: photos.length > 0,
      hasMatchedCover: Boolean(coverKey),
      title,
    })
  },

  syncToDraft() {
    updateDraft({
      isbn: this.data.isbn,
      title: this.data.title,
      author: this.data.author,
      publisher: this.data.publisher,
      year: this.data.year,
      category: this.data.category,
      coverKey: this.data.coverKey,
      province: this.data.province,
      city: this.data.city,
      mode: this.data.mode,
      conditions: this.data.conditions.slice(),
      conditionNote: this.data.conditionNote,
      note: this.data.note,
      photos: this.data.photos.slice(),
    })
  },

  interruptInFlightLookupIfNeeded() {
    if (!this.data.lookingUp) return
    // V25-03: manual typing during ISBN lookup cancels/ignores late lookup response immediately.
    this.lookupGate.invalidate()
    this.setData({
      lookingUp: false,
      isbnStatus: '已保留手填内容，需要时可重新查询。',
      isbnTone: 'info',
    })
  },

  onInputField(e: WechatMiniprogram.Input) {
    const field = String(e.currentTarget.dataset.field || '')
    const val = e.detail.value
    if (!field) return
    if (field === 'isbn') {
      const draft = getOrCreateDraft()
      const normalized = isbn13(val)
      this.lookupGate.invalidate()
      const patch: Record<string, unknown> = {
        isbn: val,
        lookingUp: false,
        isbnStatus: '',
        isbnTone: 'info',
      }
      if (this.data.errorField === 'isbn') {
        patch.errorField = ''
        patch.errorText = ''
      }
      if (draft.matchedIsbn && normalized !== draft.matchedIsbn) {
        // V25 switch ISBN boundary: remove old matched cover & untouched auto-filled metadata.
        patch.coverKey = ''
        for (const k of ['title', 'author', 'publisher', 'year', 'category'] as const) {
          if (draft.autoFilled[k] !== undefined && this.data[k] === draft.autoFilled[k]) {
            patch[k] = ''
          }
        }
        draft.matchedIsbn = ''
        draft.autoFilled = {}
        patch.coverPreviewHint = this.refreshCoverHint({
          coverKey: '',
          title: typeof patch.title === 'string' ? patch.title : this.data.title,
        })
      }
      this.setData(patch)
      this.syncToDraft()
      return
    }

    if (field === 'title' || field === 'author' || field === 'publisher' || field === 'year') {
      this.interruptInFlightLookupIfNeeded()
    }

    const patch: Record<string, unknown> = { [field]: val }
    if (this.data.errorField === field) {
      patch.errorField = ''
      patch.errorText = ''
    }
    if (field === 'title') {
      patch.coverPreviewHint = this.refreshCoverHint({ title: val })
    }
    if (field === 'note') {
      patch.noteCount = codePointLength(val)
    }
    if (field === 'conditionNote') {
      patch.conditionNoteCount = codePointLength(val)
    }
    this.setData(patch)
    this.syncToDraft()
  },

  onConfirmIsbn() {
    if (!this.data.isbn.trim()) return
    void this.onLookupIsbn()
  },

  onToggleMorePub() {
    this.setData({ showMorePub: !this.data.showMorePub })
  },

  async onScanIsbn() {
    try {
      const { result } = await getPlatform().scanBarcode()
      const normalized = isbn13(result)
      if (!normalized) {
        this.setData({
          isbnStatus: '未识别到有效书号，已保留填写内容，请手动输入 ISBN 或书名。',
          isbnTone: 'warn',
        })
        return
      }
      this.setData({ isbn: normalized, isbnStatus: '', isbnTone: 'info' })
      this.syncToDraft()
      await this.onLookupIsbn()
    } catch {
      this.setData({
        isbnStatus: '未开启相机权限或已取消扫码，已保留填写内容，可直接手填。',
        isbnTone: 'info',
      })
    }
  },

  async onLookupIsbn() {
    if (this.data.lookingUp || !this.data.isbn.trim()) return
    const normalized = isbn13(this.data.isbn)
    if (!normalized) {
      this.setData({
        errorField: 'isbn',
        errorText: 'ISBN 有误，请检查位数和校验码，或清空后手动填写。',
        isbnStatus: 'ISBN 有误，请检查位数和校验码，或清空后手动填写。',
        isbnTone: 'err',
      })
      return
    }
    const valid = this.lookupGate.begin()
    this.setData({
      lookingUp: true,
      isbn: normalized,
      isbnStatus: '查询中…',
      isbnTone: 'info',
      errorField: this.data.errorField === 'isbn' ? '' : this.data.errorField,
      errorText: this.data.errorField === 'isbn' ? '' : this.data.errorText,
    })
    this.syncToDraft()

    try {
      const res = await lookupEdition(normalized)
      if (!valid()) return
      if (!res.edition) {
        this.setData({
          lookingUp: false,
          isbnStatus: '没有找到这本书，核对书号或直接手动填写即可。',
          isbnTone: 'info',
        })
        return
      }
      const ed = res.edition
      const draft = getOrCreateDraft()
      const autoFilled: typeof draft.autoFilled = {}
      const nextCoverKey = ed.coverKey || ''
      const patch: Record<string, unknown> = {
        lookingUp: false,
        isbn: res.isbn,
        coverKey: nextCoverKey,
        showMorePub: Boolean(ed.publisher || ed.year || this.data.showMorePub),
      }
      // Never overwrite user-entered fields if already non-empty and not previously auto-filled.
      const fillIfEmpty = (k: 'title' | 'author' | 'publisher' | 'year' | 'category', next: string) => {
        if (!next) return
        const current = this.data[k]
        if (!current || current === draft.autoFilled[k]) {
          patch[k] = next
          autoFilled[k] = next
        }
      }
      fillIfEmpty('title', ed.title || '')
      fillIfEmpty('author', ed.author || '')
      fillIfEmpty('publisher', ed.publisher || '')
      fillIfEmpty('year', ed.year || '')
      fillIfEmpty('category', bookCategory(ed.category || ''))

      const finalTitle = typeof patch.title === 'string' ? patch.title : this.data.title
      const finalAuthor = typeof patch.author === 'string' ? patch.author : this.data.author
      if (ed.title && !ed.author && !finalAuthor.trim()) {
        patch.isbnStatus = '已填入书名，请补充作者并核对其他信息。'
        patch.isbnTone = 'warn'
      } else {
        patch.isbnStatus = '已填入书目信息，请核对后上架。'
        patch.isbnTone = 'ok'
      }
      patch.coverPreviewHint = this.refreshCoverHint({ coverKey: nextCoverKey, title: finalTitle })

      draft.matchedIsbn = res.isbn
      draft.autoFilled = autoFilled
      this.setData(patch)
      this.syncToDraft()
    } catch (err) {
      if (!valid()) return
      this.setData({
        lookingUp: false,
        isbnStatus: err instanceof ApiError ? err.message : '暂时无法查询，可以重试或手动填写。',
        isbnTone: 'err',
      })
    }
  },

  onPickCategory(e: WechatMiniprogram.BaseEvent) {
    const cat = bookCategory(String(e.currentTarget.dataset.cat || ''))
    if (!cat) return
    delete getOrCreateDraft().autoFilled.category
    this.interruptInFlightLookupIfNeeded()
    this.setData({
      category: cat,
      errorField: this.data.errorField === 'category' ? '' : this.data.errorField,
      errorText: this.data.errorField === 'category' ? '' : this.data.errorText,
    })
    this.syncToDraft()
  },

  onProvinceChange(e: WechatMiniprogram.PickerChange) {
    if (!this.data.regionsLoaded) return
    const idx = Number(e.detail.value)
    const province = this.data.provinces[idx] || ''
    const cities = this.regions.filter(r => r.province === province).map(r => r.city)
    // V24-04: changing province clears old city; single-city province auto-selects its city.
    const autoCity = cities.length === 1 ? cities[0]! : ''
    this.setData({
      province,
      provinceIndex: idx,
      cities,
      city: autoCity,
      cityIndex: 0,
      errorField: this.data.errorField === 'province' || this.data.errorField === 'city' ? '' : this.data.errorField,
      errorText: this.data.errorField === 'province' || this.data.errorField === 'city' ? '' : this.data.errorText,
    })
    this.syncToDraft()
  },

  onCityChange(e: WechatMiniprogram.PickerChange) {
    const idx = Number(e.detail.value)
    const city = this.data.cities[idx] || ''
    this.setData({
      city,
      cityIndex: idx,
      errorField: this.data.errorField === 'city' ? '' : this.data.errorField,
      errorText: this.data.errorField === 'city' ? '' : this.data.errorText,
    })
    this.syncToDraft()
  },

  onPickMode(e: WechatMiniprogram.BaseEvent) {
    const mode = e.currentTarget.dataset.mode === 'LOAN' ? 'LOAN' : 'DRIFT'
    this.setData({ mode })
    this.syncToDraft()
  },

  onToggleCondition(e: WechatMiniprogram.BaseEvent) {
    const item = String(e.currentTarget.dataset.cond || '')
    if (!item) return
    let next = this.data.conditions.slice()
    if (next.includes(item)) {
      next = next.filter(c => c !== item)
    } else if (item === '无问题') {
      next = ['无问题']
    } else {
      next = [...next.filter(c => c !== '无问题'), item]
    }
    this.setData({
      conditions: next,
      hasOtherCondition: next.includes('其他'),
      errorField: this.data.errorField === 'conditions' || this.data.errorField === 'conditionNote' ? '' : this.data.errorField,
      errorText: this.data.errorField === 'conditions' || this.data.errorField === 'conditionNote' ? '' : this.data.errorText,
    })
    this.syncToDraft()
  },

  async onChoosePhotos() {
    const remaining = MAX_BOOK_PHOTOS - this.data.photos.length
    if (remaining <= 0 || this.data.uploadingCount > 0 || this.data.submitting) return
    try {
      const chosen = await getPlatform().choosePhotos(remaining)
      if (!chosen.length) return
      const newItems: DraftPhotoItem[] = chosen.map(c => ({
        localId: generateUuidV4(),
        tempFilePath: c.tempFilePath,
        assetId: '',
        status: 'uploading',
        error: '',
      }))
      const nextPhotos = this.data.photos.concat(newItems)
      this.setData({
        photos: nextPhotos,
        uploadingCount: this.data.uploadingCount + newItems.length,
        coverPreviewHint: this.refreshCoverHint({ photos: nextPhotos }),
        errorField: this.data.errorField === 'photos' ? '' : this.data.errorField,
        errorText: this.data.errorField === 'photos' ? '' : this.data.errorText,
      })
      this.syncToDraft()

      // Upload sequentially to keep peak memory bounded on mobile devices.
      for (const item of newItems) {
        await this.uploadSinglePhoto(item.localId)
      }
    } catch {
      getPlatform().toast('无法读取所选照片，请换一张 JPG、PNG 或 WebP 图片')
    }
  },

  async uploadSinglePhoto(localId: string) {
    const target = this.data.photos.find(p => p.localId === localId)
    if (!target) return
    try {
      const asset = await uploadBookPhoto(target.tempFilePath)
      const updated = this.data.photos.map(p =>
        p.localId === localId ? { ...p, assetId: asset.id, status: 'ready' as const, error: '' } : p,
      )
      this.setData({
        photos: updated,
        uploadingCount: Math.max(0, this.data.uploadingCount - 1),
        coverPreviewHint: this.refreshCoverHint({ photos: updated }),
      })
      this.syncToDraft()
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : '无法读取这张图片，请重试或换一张'
      const updated = this.data.photos.map(p =>
        p.localId === localId ? { ...p, status: 'failed' as const, error: msg } : p,
      )
      this.setData({
        photos: updated,
        uploadingCount: Math.max(0, this.data.uploadingCount - 1),
        errorField: 'photos',
        errorText: msg,
      })
      this.syncToDraft()
    }
  },

  async onRetryPhoto(e: WechatMiniprogram.BaseEvent) {
    const localId = String(e.currentTarget.dataset.localId || '')
    const item = this.data.photos.find(p => p.localId === localId)
    if (!item || item.status === 'uploading' || this.data.submitting) return
    const updated = this.data.photos.map(p =>
      p.localId === localId ? { ...p, status: 'uploading' as const, error: '' } : p,
    )
    this.setData({
      photos: updated,
      uploadingCount: this.data.uploadingCount + 1,
      errorField: this.data.errorField === 'photos' ? '' : this.data.errorField,
      errorText: this.data.errorField === 'photos' ? '' : this.data.errorText,
    })
    await this.uploadSinglePhoto(localId)
  },

  onPreviewPhoto(e: WechatMiniprogram.BaseEvent) {
    const idx = Number(e.currentTarget.dataset.index)
    const urls = this.data.photos.map(p => p.tempFilePath).filter(Boolean)
    if (!urls.length) return
    getPlatform().previewImage(urls, urls[idx] || urls[0])
  },

  onMakeCover(e: WechatMiniprogram.BaseEvent) {
    if (this.data.uploadingCount > 0 || this.data.submitting) return
    const idx = Number(e.currentTarget.dataset.index)
    if (!Number.isFinite(idx) || idx <= 0 || idx >= this.data.photos.length) return
    const list = this.data.photos.slice()
    const [picked] = list.splice(idx, 1)
    list.unshift(picked!)
    this.setData({
      photos: list,
      coverPreviewHint: this.refreshCoverHint({ photos: list }),
    })
    this.syncToDraft()
  },

  onRemovePhoto(e: WechatMiniprogram.BaseEvent) {
    if (this.data.uploadingCount > 0 || this.data.submitting) return
    const idx = Number(e.currentTarget.dataset.index)
    if (!Number.isFinite(idx) || idx < 0 || idx >= this.data.photos.length) return
    const list = this.data.photos.slice()
    const [removed] = list.splice(idx, 1)
    this.setData({
      photos: list,
      coverPreviewHint: this.refreshCoverHint({ photos: list }),
      errorField: this.data.errorField === 'photos' ? '' : this.data.errorField,
      errorText: this.data.errorField === 'photos' ? '' : this.data.errorText,
    })
    this.syncToDraft()
    if (removed?.assetId) {
      void discardUploadedPhoto(removed.assetId).catch(() => {})
    }
  },

  async onSubmit() {
    if (this.data.submitting) return
    // V24: stop any in-flight ISBN lookup so it cannot overwrite user input during submit.
    if (this.data.lookingUp) {
      this.lookupGate.invalidate()
      this.setData({ lookingUp: false })
    }

    const issue = validatePublishDraft(
      {
        isbn: this.data.isbn,
        title: this.data.title,
        author: this.data.author,
        publisher: this.data.publisher,
        year: this.data.year,
        category: this.data.category,
        province: this.data.province,
        city: this.data.city,
        mode: this.data.mode,
        conditions: this.data.conditions,
        conditionNote: this.data.hasOtherCondition ? this.data.conditionNote : '',
        note: this.data.note,
      },
      {
        regionsLoaded: this.data.regionsLoaded,
        uploadingCount: this.data.uploadingCount,
        hasFailedPhoto: this.data.photos.some(p => p.status === 'failed'),
      },
    )
    if (issue) {
      const patch: Record<string, unknown> = { errorField: issue.field, errorText: issue.message }
      if (issue.field === 'year' || issue.field === 'publisher') {
        patch.showMorePub = true
      }
      this.setData(patch)
      getPlatform().toast(issue.message)
      return
    }

    this.syncToDraft()
    const draft = getOrCreateDraft()
    const cleanTitle = normalizeBookTitle(this.data.title)
    this.setData({ submitting: true, errorField: '', errorText: '', timeoutPending: false })

    try {
      const created = await publishBook({
        requestId: draft.requestId,
        isbn: this.data.isbn.trim() ? isbn13(this.data.isbn) || '' : '',
        title: cleanTitle,
        author: this.data.author.trim(),
        publisher: this.data.publisher.trim(),
        year: this.data.year.trim(),
        category: this.data.category,
        province: this.data.province,
        city: this.data.city,
        mode: this.data.mode,
        conditions: this.data.conditions,
        conditionNote: this.data.hasOtherCondition ? this.data.conditionNote.trim() : '',
        note: this.data.note.trim(),
        photos: this.data.photos.filter(p => p.status === 'ready' && p.assetId).map(p => p.assetId),
      })

      const supplement = consumeSupplementIntent()
      clearDraft()

      if (supplement && supplement.targetBookNo) {
        // V13: re-check original target book A before jumping back (never auto-join or auto-accept).
        try {
          const targetBook = await fetchBook(supplement.targetBookNo)
          if (isLiveStatus(targetBook.publicStatus)) {
            if (supplement.action === 'respond' && supplement.cycleId) {
              const transfer = await fetchTransfer(supplement.cycleId).catch(() => null)
              if (transfer && transfer.phase === 'INVITED') {
                getPlatform().toast(`已上架《${cleanTitle}》，请复核原邀请`)
                await getPlatform().redirectTo(
                  `/flow/detail/index?cycleId=${encodeURIComponent(supplement.cycleId)}&bookNo=${encodeURIComponent(targetBook.bookNo)}`,
                )
                return
              }
              getPlatform().toast(`已上架《${cleanTitle}》，原邀请已失效`)
              await getPlatform().redirectTo(`/pages/book/index?bookNo=${encodeURIComponent(created.bookNo)}`)
              return
            }
            getPlatform().toast(`已上架《${cleanTitle}》，请确认是否加入排队`)
            await getPlatform().redirectTo(
              `/pages/book/index?bookNo=${encodeURIComponent(targetBook.bookNo)}&autoAction=join`,
            )
            return
          }
        } catch {
          // Original target disappeared or unlisted -> stay on new book B with explanation
        }
        getPlatform().toast(`已上架《${cleanTitle}》，原目标已退出流转`)
        await getPlatform().redirectTo(`/pages/book/index?bookNo=${encodeURIComponent(created.bookNo)}`)
        return
      }

      getPlatform().toast('已放入书库，可在「我的书架」查看')
      await getPlatform().redirectTo(`/pages/book/index?bookNo=${encodeURIComponent(created.bookNo)}`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NETWORK_ERROR') {
        // Keep the EXACT same requestId so retrying confirms or completes idempotently without duplicates.
        this.setData({
          timeoutPending: true,
          errorField: '',
          errorText: '连接超时，已保留填写内容与同一提交序号。请点击「核对并重试」，不会生成重复实体书。',
        })
      } else {
        const parsed = firstFieldError(err)
        const patch: Record<string, unknown> = { errorField: parsed.field, errorText: parsed.message }
        if (parsed.field === 'year' || parsed.field === 'publisher') patch.showMorePub = true
        this.setData(patch)
      }
    } finally {
      this.setData({ submitting: false })
    }
  },

  onKeepAndBack() {
    this.syncToDraft()
    void getPlatform().navigateBack()
  },

  async onCancel() {
    if (this.data.submitting || this.data.uploadingCount > 0) return
    if (hasDraftContent()) {
      const ok = await getPlatform().confirm('取消放书？', '取消后将丢弃本次未提交的内容，不会发布图书。', '确认取消')
      if (!ok) return
    }
    const orphanIds = collectUploadedDraftAssetIds()
    clearDraft()
    clearSupplementIntent()
    for (const id of orphanIds) {
      void discardUploadedPhoto(id).catch(() => {})
    }
    await getPlatform().navigateBack()
  },
})
