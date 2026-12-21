import type { Asset, BookEdit, Created, Draft, Lookup } from '@shuyu/client-core'
import { getPlatform } from '../platform/runtime'
import { buildQuery, mpDelete, mpGet, mpPost, mpUploadBinary, mpUploadMultipart } from './api'

export function lookupEdition(isbn: string): Promise<Lookup> {
  return mpGet<Lookup>(`/editions/lookup${buildQuery({ isbn })}`)
}

export async function uploadBookPhoto(tempFilePath: string, preferMultipart = false): Promise<Asset> {
  const platform = getPlatform()
  const compressed = await platform.compressImage(tempFilePath, 82)
  if (!preferMultipart) {
    try {
      const bytes = await platform.readFileAsArrayBuffer(compressed)
      return await mpUploadBinary('/media', bytes, 'image/jpeg')
    } catch {
      // Fallback to multipart wx.uploadFile path on low-memory or filesystem read issues.
      return await mpUploadMultipart('/media/upload', compressed)
    }
  }
  return mpUploadMultipart('/media/upload', compressed)
}

export function discardUploadedPhoto(assetId: string): Promise<void> {
  return mpDelete<void>(`/media/${encodeURIComponent(assetId)}`)
}

export function publishBook(draft: Draft): Promise<Created> {
  return mpPost<Created>('/books', draft)
}

export function editBook(bookNo: string, input: BookEdit): Promise<Created> {
  return mpPost<Created>(`/books/${encodeURIComponent(bookNo)}/edit`, input)
}
