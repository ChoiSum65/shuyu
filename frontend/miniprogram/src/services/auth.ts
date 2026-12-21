import type {
  Credentials,
  MpAuthResponse,
  MpSession,
  Registration,
  WechatExchangeResponse,
} from '@shuyu/client-core'
import { getApiOrigin } from '../platform/env'
import { getPlatform } from '../platform/runtime'
import {
  applyAuthenticatedSession,
  applySessionProbe,
  clearPendingBindingTicket,
  clearSession,
  getAuthToken,
  getSessionState,
  setPendingBindingTicket,
} from '../state/session'
import { ApiError, mpGet, mpPost, mpRequest } from './api'

export async function refreshSession(): Promise<MpSession> {
  try {
    const probe = await mpGet<MpSession>('/session')
    applySessionProbe(probe)
    return probe
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      // Token expired or invalid: clear local token and reload anonymous public metadata.
      clearSession()
      const anon = await mpGet<MpSession>('/session', true)
      applySessionProbe(anon)
      return anon
    }
    throw err
  }
}

export async function exchangeWechatCode(overrideCode?: string): Promise<WechatExchangeResponse> {
  const code = overrideCode ?? (await getPlatform().login()).code
  const res = await mpRequest<WechatExchangeResponse>('/auth/wechat/exchange', {
    method: 'POST',
    body: { code },
    publicOnly: true,
    skipUnauthorizedReset: true,
  })
  if (res.bound && res.token && res.user && res.expiresAt) {
    applyAuthenticatedSession({
      token: res.token,
      expiresAt: res.expiresAt,
      user: res.user,
      wechatBound: true,
      serverTime: res.serverTime,
    })
  } else if (res.bindingTicket && res.bindingExpiresAt) {
    setPendingBindingTicket(res.bindingTicket, res.bindingExpiresAt)
  }
  return res
}

export async function loginByEmail(credentials: Credentials): Promise<MpAuthResponse> {
  const res = await mpRequest<MpAuthResponse>('/auth/login', {
    method: 'POST',
    body: credentials,
    publicOnly: true,
    skipUnauthorizedReset: true,
  })
  applyAuthenticatedSession(res)
  return res
}

/**
 * Switch to another account (V17): if credential check fails, the current account stays intact.
 * Only after the new account authenticates do we rotate session state and revoke the previous token.
 */
export async function switchAccountByEmail(credentials: Credentials): Promise<MpAuthResponse> {
  const previousToken = getAuthToken()
  const res = await mpRequest<MpAuthResponse>('/auth/login', {
    method: 'POST',
    body: credentials,
    publicOnly: true,
    skipUnauthorizedReset: true,
  })
  applyAuthenticatedSession(res)
  if (previousToken && previousToken !== res.token) {
    void getPlatform()
      .request({
        url: `${getApiOrigin()}/mp/v1/auth/logout`,
        method: 'POST',
        header: { Accept: 'application/json', Authorization: `Bearer ${previousToken}` },
        timeout: 6000,
      })
      .catch(() => {})
  }
  return res
}

export async function registerByEmail(registration: Registration): Promise<MpAuthResponse> {
  const res = await mpRequest<MpAuthResponse>('/auth/register', {
    method: 'POST',
    body: registration,
    publicOnly: true,
    skipUnauthorizedReset: true,
  })
  applyAuthenticatedSession(res)
  return res
}

export async function bindWechatAccount(bindingTicket?: string, publicId?: string): Promise<MpAuthResponse> {
  const state = getSessionState()
  const ticket = bindingTicket || state.pendingBindingTicket
  const targetPublicId = publicId || state.user?.publicId || ''
  const res = await mpPost<MpAuthResponse>('/auth/wechat/bind', {
    bindingTicket: ticket,
    publicId: targetPublicId,
  })
  clearPendingBindingTicket()
  applyAuthenticatedSession(res)
  return res
}

export async function logoutAccount(): Promise<{ remoteConfirmed: boolean }> {
  const hadToken = Boolean(getAuthToken())
  let remoteConfirmed = true
  if (hadToken) {
    try {
      await mpPost<void>('/auth/logout', undefined, true)
    } catch {
      remoteConfirmed = false
    }
  }
  // Always clear local memory immediately even when offline so prior account data cannot leak.
  clearSession()
  return { remoteConfirmed }
}
