import type { LibraryQuery } from '../services/books'

export type CollectionViewMode = 'grid' | 'list'
export type ReadingSource = 'home' | 'library' | 'shelf' | 'reader' | 'other'

export interface ReadingContext {
  source: ReadingSource
  backLabel: string
  libraryQuery: LibraryQuery
}

let preferredView: CollectionViewMode = 'grid'
let readingContext: ReadingContext = {
  source: 'library',
  backLabel: '返回',
  libraryQuery: { status: 'ACTIVE', sort: 'NEWEST' },
}

export function getPreferredView(): CollectionViewMode {
  return preferredView
}

export function setPreferredView(mode: CollectionViewMode): void {
  preferredView = mode === 'list' ? 'list' : 'grid'
}

export function setReadingContext(ctx: Partial<ReadingContext>): void {
  readingContext = {
    source: ctx.source ?? readingContext.source,
    backLabel: ctx.backLabel ?? readingContext.backLabel,
    libraryQuery: ctx.libraryQuery ? { ...ctx.libraryQuery } : { ...readingContext.libraryQuery },
  }
}

export function getReadingContext(): ReadingContext {
  return {
    source: readingContext.source,
    backLabel: readingContext.backLabel,
    libraryQuery: { ...readingContext.libraryQuery },
  }
}

export function resetReadingContext(): void {
  preferredView = 'grid'
  readingContext = {
    source: 'library',
    backLabel: '返回',
    libraryQuery: { status: 'ACTIVE', sort: 'NEWEST' },
  }
}
