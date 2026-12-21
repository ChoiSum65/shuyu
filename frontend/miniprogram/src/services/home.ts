import type { Home, Selection, Visit } from '@shuyu/client-core'
import { buildQuery, mpGet } from './api'

export type HomeTheme = 'live' | 'fresh' | 'next' | 'trail'

export function fetchHome(theme: HomeTheme = 'live'): Promise<Home> {
  return mpGet<Home>(`/home${buildQuery({ theme })}`, true)
}

export function fetchHomeActivity(): Promise<Selection> {
  return mpGet<Selection>('/home/activity', true)
}

export function fetchPersonalHome(): Promise<Selection> {
  return mpGet<Selection>('/me/home')
}

export function fetchCityBooks(city: string, page = 1): Promise<Visit> {
  return mpGet<Visit>(`/cities/${encodeURIComponent(city)}/books${buildQuery({ page })}`, true)
}

export function fetchRandomBooks(exclude = '', size = 12): Promise<Selection> {
  return mpGet<Selection>(`/books/random${buildQuery({ exclude, size })}`, true)
}

export function fetchPersonalRandom(exclude = ''): Promise<Selection> {
  return mpGet<Selection>(`/me/home/random${buildQuery({ exclude })}`)
}
