import type { MpAuthResponse, MpSession, User } from '@shuyu/client-core'

export interface SessionState {
  epoch: number
  token: string
  expiresAt: string
  user: User | null
  wechatBound: boolean
  agreementVersion: string
  strictPassword: boolean
  serverTime: string
  pendingBindingTicket: string
  pendingBindingExpiresAt: string
}

type EpochListener = (epoch: number) => void

const listeners = new Set<EpochListener>()

const state: SessionState = {
  epoch: 1,
  token: '',
  expiresAt: '',
  user: null,
  wechatBound: false,
  agreementVersion: 'preview-2026-12',
  strictPassword: false,
  serverTime: '',
  pendingBindingTicket: '',
  pendingBindingExpiresAt: '',
}

export function getSessionState(): Readonly<SessionState> {
  return state
}

export function getEpoch(): number {
  return state.epoch
}

export function getAuthToken(): string {
  return state.token
}

export function isLoggedIn(): boolean {
  return Boolean(state.token && state.user)
}

export function onAccountEpochChange(listener: EpochListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function bumpEpoch(): void {
  state.epoch += 1
  for (const fn of listeners) {
    try {
      fn(state.epoch)
    } catch {
      // Listeners must not break session rotation.
    }
  }
}

export function applySessionProbe(probe: MpSession): void {
  const prevId = state.user?.publicId ?? null
  const nextId = probe.user?.publicId ?? null
  state.agreementVersion = probe.agreementVersion
  state.strictPassword = probe.strictPassword
  state.serverTime = probe.serverTime
  state.wechatBound = probe.wechatBound
  state.user = probe.user
  if (!probe.user) {
    state.token = ''
    state.expiresAt = ''
  }
  if (prevId !== nextId) {
    bumpEpoch()
  }
}

export function applyAuthenticatedSession(auth: MpAuthResponse): void {
  const prevId = state.user?.publicId ?? null
  state.token = auth.token
  state.expiresAt = auth.expiresAt
  state.user = auth.user
  state.wechatBound = auth.wechatBound
  state.serverTime = auth.serverTime
  if (auth.wechatBound) {
    state.pendingBindingTicket = ''
    state.pendingBindingExpiresAt = ''
  }
  if (prevId !== auth.user.publicId) {
    bumpEpoch()
  }
}

export function updateSessionUser(identity: { publicId: string; name: string; avatar: number; bio?: string }): void {
  if (!state.user || state.user.publicId !== identity.publicId) return
  state.user = {
    ...state.user,
    name: identity.name,
    avatar: identity.avatar,
  }
}

export function setPendingBindingTicket(ticket: string, expiresAt: string): void {
  state.pendingBindingTicket = ticket
  state.pendingBindingExpiresAt = expiresAt
}

export function clearPendingBindingTicket(): void {
  state.pendingBindingTicket = ''
  state.pendingBindingExpiresAt = ''
}

export function clearSession(): void {
  const hadUser = Boolean(state.token || state.user || state.pendingBindingTicket)
  state.token = ''
  state.expiresAt = ''
  state.user = null
  state.wechatBound = false
  state.pendingBindingTicket = ''
  state.pendingBindingExpiresAt = ''
  if (hadUser) {
    bumpEpoch()
  }
}

export function resetSessionForTests(): void {
  state.epoch = 1
  state.token = ''
  state.expiresAt = ''
  state.user = null
  state.wechatBound = false
  state.agreementVersion = 'preview-2026-12'
  state.strictPassword = false
  state.serverTime = ''
  state.pendingBindingTicket = ''
  state.pendingBindingExpiresAt = ''
}
