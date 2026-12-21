declare const __SHUYU_MP_RELEASE__: boolean | undefined
declare const __SHUYU_MP_DEFAULT_API_ORIGIN__: string | undefined

let runtimeApiOrigin =
  typeof __SHUYU_MP_DEFAULT_API_ORIGIN__ === 'string' && __SHUYU_MP_DEFAULT_API_ORIGIN__
    ? __SHUYU_MP_DEFAULT_API_ORIGIN__
    : 'http://127.0.0.1:18080'

export const IS_RELEASE_BUILD = typeof __SHUYU_MP_RELEASE__ === 'boolean' ? __SHUYU_MP_RELEASE__ : false

export function getApiOrigin(): string {
  return runtimeApiOrigin.replace(/\/+$/, '')
}

export function setApiOrigin(origin: string): void {
  runtimeApiOrigin = origin.replace(/\/+$/, '')
}

export function mediaUrl(assetId: string, thumb = false): string {
  if (!assetId) return ''
  return `${getApiOrigin()}/mp/v1/media/${encodeURIComponent(assetId)}${thumb ? '?thumb=true' : ''}`
}

export interface NavMetrics {
  statusBarHeight: number
  navBarHeight: number
  totalHeight: number
  capsuleTop: number
  capsuleHeight: number
  capsuleRightInset: number
  windowWidth: number
  windowHeight: number
  pixelRatio: number
  safeBottom: number
}

export function getNavMetrics(): NavMetrics {
  const fallback: NavMetrics = {
    statusBarHeight: 44,
    navBarHeight: 44,
    totalHeight: 88,
    capsuleTop: 50,
    capsuleHeight: 32,
    capsuleRightInset: 98,
    windowWidth: 390,
    windowHeight: 844,
    pixelRatio: 2,
    safeBottom: 22,
  }
  if (typeof wx === 'undefined') return fallback
  try {
    const info = wx.getWindowInfo()
    const menu = wx.getMenuButtonBoundingClientRect()
    const statusBarHeight = info.statusBarHeight || 44
    const gap = Math.max(4, menu.top - statusBarHeight)
    const navBarHeight = Math.max(40, menu.height + gap * 2)
    const safeBottom = info.safeArea ? Math.max(0, info.screenHeight - info.safeArea.bottom) : 0
    return {
      statusBarHeight,
      navBarHeight,
      totalHeight: statusBarHeight + navBarHeight,
      capsuleTop: menu.top,
      capsuleHeight: menu.height,
      capsuleRightInset: Math.max(94, info.windowWidth - menu.left + 8),
      windowWidth: info.windowWidth || 390,
      windowHeight: info.windowHeight || 844,
      pixelRatio: info.pixelRatio || 2,
      safeBottom,
    }
  } catch {
    return fallback
  }
}
