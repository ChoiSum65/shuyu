import type { Problem } from '@shuyu/client-core'
import { getApiOrigin } from '../platform/env'
import { getPlatform, type HttpMethod } from '../platform/runtime'
import { clearSession, getAuthToken, getEpoch } from '../state/session'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly requestId: string
  readonly fieldErrors: Record<string, string>
  readonly staleAccount: boolean

  constructor(
    status: number,
    code: string,
    message: string,
    fieldErrors: Record<string, string> = {},
    requestId = '',
    staleAccount = false,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.requestId = requestId
    this.fieldErrors = fieldErrors
    this.staleAccount = staleAccount
  }
}

export function normalizeProblem(status: number, payload: unknown): ApiError {
  if (payload && typeof payload === 'object') {
    const p = payload as Partial<Problem> & { error?: string }
    const code = typeof p.code === 'string' && p.code ? p.code : `HTTP_${status}`
    const message =
      typeof p.message === 'string' && p.message
        ? p.message
        : status === 401
          ? '登录状态已失效，请重新登录'
          : status === 403
            ? '当前账号无权执行此操作'
            : status === 404
              ? '请求的内容不存在或已移除'
              : status === 409
                ? '状态已变化，请刷新后重试'
                : status === 413
                  ? '上传的图片超过 5 MB 上限'
                  : '暂时无法完成请求，请稍后再试'
    const fieldErrors =
      p.fieldErrors && typeof p.fieldErrors === 'object' ? (p.fieldErrors as Record<string, string>) : {}
    const requestId = typeof p.requestId === 'string' ? p.requestId : ''
    return new ApiError(status, code, message, fieldErrors, requestId)
  }
  return new ApiError(status, `HTTP_${status}`, '暂时无法连接服务，请稍后再试')
}

export interface RequestConfig {
  method?: HttpMethod
  body?: unknown
  contentType?: string
  timeout?: number
  skipUnauthorizedReset?: boolean
  publicOnly?: boolean
}

export async function mpRequest<T>(path: string, config: RequestConfig = {}): Promise<T> {
  const startEpoch = getEpoch()
  const method = config.method ?? 'GET'
  const token = config.publicOnly ? '' : getAuthToken()
  const header: Record<string, string> = {
    Accept: 'application/json',
  }
  if (token) {
    header.Authorization = `Bearer ${token}`
  }
  if (config.contentType) {
    header['Content-Type'] = config.contentType
  } else if (config.body !== undefined && !(config.body instanceof ArrayBuffer)) {
    header['Content-Type'] = 'application/json'
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const url = `${getApiOrigin()}/mp/v1${normalizedPath}`

  let res
  try {
    res = await getPlatform().request<T>({
      url,
      method,
      header,
      data: config.body,
      timeout: config.timeout ?? 12000,
    })
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', '网络暂时不可用，请检查连接后重试')
  }

  if (!config.publicOnly && startEpoch !== getEpoch()) {
    throw new ApiError(409, 'ACCOUNT_CHANGED', '账号已切换，已取消旧请求', {}, '', true)
  }

  if (res.statusCode >= 200 && res.statusCode < 300) {
    return res.data
  }

  const error = normalizeProblem(res.statusCode, res.data)
  if (res.statusCode === 401 && !config.skipUnauthorizedReset && token) {
    clearSession()
  }
  throw error
}

export function mpGet<T>(path: string, publicOnly = false): Promise<T> {
  return mpRequest<T>(path, { method: 'GET', publicOnly })
}

export function mpPost<T>(path: string, body?: unknown, skipUnauthorizedReset = false): Promise<T> {
  return mpRequest<T>(path, { method: 'POST', body, skipUnauthorizedReset })
}

export function mpPut<T>(path: string, body?: unknown): Promise<T> {
  return mpRequest<T>(path, { method: 'PUT', body })
}

export function mpDelete<T>(path: string): Promise<T> {
  return mpRequest<T>(path, { method: 'DELETE' })
}

export async function mpUploadBinary(path: string, bytes: ArrayBuffer, contentType = 'image/jpeg'): Promise<{ id: string }> {
  return mpRequest<{ id: string }>(path, {
    method: 'POST',
    body: bytes,
    contentType,
    timeout: 25000,
  })
}

export async function mpUploadMultipart(path: string, filePath: string): Promise<{ id: string }> {
  const startEpoch = getEpoch()
  const token = getAuthToken()
  const header: Record<string, string> = { Accept: 'application/json' }
  if (token) header.Authorization = `Bearer ${token}`
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const url = `${getApiOrigin()}/mp/v1${normalizedPath}`

  let res
  try {
    res = await getPlatform().uploadFile({ url, filePath, name: 'file', header, timeout: 25000 })
  } catch {
    throw new ApiError(0, 'UPLOAD_ERROR', '图片上传中断，请重试')
  }

  if (startEpoch !== getEpoch()) {
    throw new ApiError(409, 'ACCOUNT_CHANGED', '账号已切换，已取消上传', {}, '', true)
  }

  let parsed: unknown = null
  try {
    parsed = res.data ? JSON.parse(res.data) : null
  } catch {
    parsed = null
  }
  if (res.statusCode >= 200 && res.statusCode < 300 && parsed && typeof parsed === 'object' && 'id' in parsed) {
    return parsed as { id: string }
  }
  const error = normalizeProblem(res.statusCode, parsed)
  if (res.statusCode === 401 && token) clearSession()
  throw error
}

export function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const pairs: string[] = []
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
  }
  return pairs.length ? `?${pairs.join('&')}` : ''
}

export function firstFieldError(err: unknown): { field: string; message: string } {
  if (err instanceof ApiError) {
    const field = Object.keys(err.fieldErrors)[0] || ''
    return { field, message: (field && err.fieldErrors[field]) || err.message }
  }
  return { field: '', message: err instanceof Error ? err.message : '操作失败，请稍后重试' }
}
