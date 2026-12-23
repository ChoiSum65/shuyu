import { getEpoch, onAccountEpochChange } from './session'

export interface DraftPhotoItem {
  localId: string
  tempFilePath: string
  assetId: string
  status: 'uploading' | 'ready' | 'failed'
  error: string
}

export interface PublishDraft {
  epoch: number
  requestId: string
  isbn: string
  matchedIsbn: string
  coverKey: string
  title: string
  author: string
  publisher: string
  year: string
  category: string
  province: string
  city: string
  mode: 'DRIFT' | 'LOAN'
  conditions: string[]
  conditionNote: string
  note: string
  photos: DraftPhotoItem[]
  autoFilled: Partial<Record<'title' | 'author' | 'publisher' | 'year' | 'category', string>>
}

let activeDraft: PublishDraft | null = null

export function generateUuidV4(): string {
  const hex = '0123456789abcdef'
  let out = ''
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      out += '-'
    } else if (i === 14) {
      out += '4'
    } else if (i === 19) {
      out += hex[(Math.floor(Math.random() * 4) + 8)]
    } else {
      out += hex[Math.floor(Math.random() * 16)]
    }
  }
  return out
}

export function createEmptyDraft(): PublishDraft {
  return {
    epoch: getEpoch(),
    requestId: generateUuidV4(),
    isbn: '',
    matchedIsbn: '',
    coverKey: '',
    title: '',
    author: '',
    publisher: '',
    year: '',
    category: '',
    province: '',
    city: '',
    mode: 'DRIFT',
    conditions: ['无问题'],
    conditionNote: '',
    note: '',
    photos: [],
    autoFilled: {},
  }
}

export function getOrCreateDraft(): PublishDraft {
  if (!activeDraft || activeDraft.epoch !== getEpoch()) {
    activeDraft = createEmptyDraft()
  }
  return activeDraft
}

export function updateDraft(patch: Partial<Omit<PublishDraft, 'epoch' | 'requestId'>>): PublishDraft {
  const draft = getOrCreateDraft()
  Object.assign(draft, patch)
  return draft
}

export function rotateDraftRequestId(): string {
  const draft = getOrCreateDraft()
  draft.requestId = generateUuidV4()
  return draft.requestId
}

export function hasDraftContent(draft: PublishDraft = getOrCreateDraft()): boolean {
  return Boolean(
    draft.isbn.trim() ||
      draft.title.trim() ||
      draft.author.trim() ||
      draft.publisher.trim() ||
      draft.year.trim() ||
      draft.category ||
      draft.province ||
      draft.city ||
      draft.conditionNote.trim() ||
      draft.note.trim() ||
      draft.photos.length > 0,
  )
}

export function collectUploadedDraftAssetIds(): string[] {
  if (!activeDraft) return []
  return activeDraft.photos.filter(p => p.status === 'ready' && p.assetId).map(p => p.assetId)
}

export function clearDraft(): void {
  activeDraft = null
}

onAccountEpochChange(() => {
  clearDraft()
})
