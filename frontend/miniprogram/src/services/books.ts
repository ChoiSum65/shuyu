import type {
  Address,
  AddressInput,
  Addresses,
  Book,
  BookPage,
  Context,
  Estimate,
  Identity,
  Journey,
  Line,
  Mine,
  Neighbors,
  Profile,
  ProfileEdit,
  Regions,
  Relations,
} from '@shuyu/client-core'
import { buildQuery, mpDelete, mpGet, mpPost, mpPut } from './api'

export interface LibraryQuery {
  q?: string
  mode?: string
  status?: string
  city?: string
  category?: string
  sort?: string
  page?: number
  pageSize?: number
}

export function fetchBooks(query: LibraryQuery = {}): Promise<BookPage> {
  return mpGet<BookPage>(`/books${buildQuery(query as Record<string, string | number | undefined>)}`, true)
}

export function fetchBooksCount(query: LibraryQuery = {}): Promise<Estimate> {
  return mpGet<Estimate>(`/books/count${buildQuery(query as Record<string, string | number | undefined>)}`, true)
}

export function fetchBook(bookNo: string): Promise<Book> {
  return mpGet<Book>(`/books/${encodeURIComponent(bookNo)}`, true)
}

export function fetchBookContext(bookNo: string): Promise<Context> {
  return mpGet<Context>(`/me/books/${encodeURIComponent(bookNo)}/context`)
}

export function fetchBookQueue(bookNo: string): Promise<Line> {
  return mpGet<Line>(`/books/${encodeURIComponent(bookNo)}/queue`, true)
}

export function fetchBookJourney(bookNo: string): Promise<Journey> {
  return mpGet<Journey>(`/books/${encodeURIComponent(bookNo)}/journey`, true)
}

export function fetchBookNeighbors(bookNo: string, query: LibraryQuery = {}): Promise<Neighbors> {
  return mpGet<Neighbors>(
    `/books/${encodeURIComponent(bookNo)}/neighbors${buildQuery(query as Record<string, string | number | undefined>)}`,
    true,
  )
}

export function fetchBookRelations(): Promise<Relations> {
  return mpGet<Relations>('/me/book-contexts')
}

export function saveBookmark(bookNo: string): Promise<void> {
  return mpPut<void>(`/me/bookmarks/${encodeURIComponent(bookNo)}`)
}

export function removeBookmark(bookNo: string): Promise<void> {
  return mpDelete<void>(`/me/bookmarks/${encodeURIComponent(bookNo)}`)
}

export function fetchMe(): Promise<Mine> {
  return mpGet<Mine>('/me')
}

export function editProfile(input: ProfileEdit): Promise<Identity> {
  return mpPost<Identity>('/me/profile/edit', input)
}

export function fetchReaderProfile(publicId: string): Promise<Profile> {
  return mpGet<Profile>(`/readers/${encodeURIComponent(publicId)}`, true)
}

export function fetchRegions(): Promise<Regions> {
  return mpGet<Regions>('/regions', true)
}

export function fetchAddresses(): Promise<Addresses> {
  return mpGet<Addresses>('/me/addresses')
}

export function fetchAddress(id: string): Promise<Address> {
  return mpGet<Address>(`/me/addresses/${encodeURIComponent(id)}`)
}

export function createAddress(input: AddressInput): Promise<Address> {
  return mpPost<Address>('/me/addresses', input)
}

export function editAddress(id: string, input: AddressInput): Promise<Address> {
  return mpPost<Address>(`/me/addresses/${encodeURIComponent(id)}/edit`, input)
}

export function setDefaultAddress(id: string): Promise<Address> {
  return mpPut<Address>(`/me/addresses/${encodeURIComponent(id)}/default`)
}

export function deleteAddress(id: string): Promise<void> {
  return mpDelete<void>(`/me/addresses/${encodeURIComponent(id)}`)
}
