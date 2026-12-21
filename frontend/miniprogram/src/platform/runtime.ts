export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

export interface HttpRequestOptions {
  url: string
  method: HttpMethod
  header?: Record<string, string>
  data?: unknown
  timeout?: number
}

export interface HttpResponse<T = unknown> {
  statusCode: number
  data: T
  header?: Record<string, string>
}

export interface UploadMultipartOptions {
  url: string
  filePath: string
  name: string
  header?: Record<string, string>
  timeout?: number
}

export interface ChosenPhoto {
  tempFilePath: string
  size: number
}

export interface PlatformAdapter {
  request<T = unknown>(options: HttpRequestOptions): Promise<HttpResponse<T>>
  uploadFile(options: UploadMultipartOptions): Promise<HttpResponse<string>>
  readFileAsArrayBuffer(filePath: string): Promise<ArrayBuffer>
  login(): Promise<{ code: string }>
  choosePhotos(maxCount: number): Promise<ChosenPhoto[]>
  compressImage(filePath: string, quality: number): Promise<string>
  scanBarcode(): Promise<{ result: string }>
  toast(title: string, duration?: number): void
  confirm(title: string, content: string, confirmText?: string, cancelText?: string): Promise<boolean>
  navigateTo(url: string): Promise<void>
  redirectTo(url: string): Promise<void>
  reLaunch(url: string): Promise<void>
  switchTab(url: string): Promise<void>
  navigateBack(delta?: number): Promise<void>
  previewImage(urls: string[], current?: string): void
}

const wxAdapter: PlatformAdapter = {
  request<T>(options: HttpRequestOptions): Promise<HttpResponse<T>> {
    return new Promise((resolve, reject) => {
      wx.request({
        url: options.url,
        method: options.method,
        header: options.header,
        data: options.data as WechatMiniprogram.IAnyObject | string | ArrayBuffer | undefined,
        timeout: options.timeout ?? 12000,
        success(res) {
          resolve({
            statusCode: res.statusCode,
            data: res.data as T,
            header: res.header as Record<string, string>,
          })
        },
        fail(err) {
          reject(new Error(err.errMsg || 'NETWORK_ERROR'))
        },
      })
    })
  },

  uploadFile(options: UploadMultipartOptions): Promise<HttpResponse<string>> {
    return new Promise((resolve, reject) => {
      wx.uploadFile({
        url: options.url,
        filePath: options.filePath,
        name: options.name,
        header: options.header,
        timeout: options.timeout ?? 25000,
        success(res) {
          resolve({ statusCode: res.statusCode, data: res.data })
        },
        fail(err) {
          reject(new Error(err.errMsg || 'UPLOAD_ERROR'))
        },
      })
    })
  },

  readFileAsArrayBuffer(filePath: string): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const fs = wx.getFileSystemManager()
      fs.readFile({
        filePath,
        success(res) {
          if (res.data instanceof ArrayBuffer) resolve(res.data)
          else reject(new Error('BINARY_READ_FAILED'))
        },
        fail(err) {
          reject(new Error(err.errMsg || 'BINARY_READ_FAILED'))
        },
      })
    })
  },

  login(): Promise<{ code: string }> {
    return new Promise((resolve, reject) => {
      wx.login({
        timeout: 8000,
        success(res) {
          if (res.code) resolve({ code: res.code })
          else reject(new Error(res.errMsg || 'WX_LOGIN_NO_CODE'))
        },
        fail(err) {
          reject(new Error(err.errMsg || 'WX_LOGIN_FAILED'))
        },
      })
    })
  },

  choosePhotos(maxCount: number): Promise<ChosenPhoto[]> {
    return new Promise((resolve, reject) => {
      wx.chooseMedia({
        count: maxCount,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['compressed', 'original'],
        success(res) {
          resolve(
            res.tempFiles.map(f => ({
              tempFilePath: f.tempFilePath,
              size: f.size,
            })),
          )
        },
        fail(err) {
          if (err.errMsg && err.errMsg.includes('cancel')) {
            resolve([])
            return
          }
          reject(new Error(err.errMsg || 'CHOOSE_MEDIA_FAILED'))
        },
      })
    })
  },

  compressImage(filePath: string, quality: number): Promise<string> {
    return new Promise((resolve) => {
      wx.compressImage({
        src: filePath,
        quality,
        success(res) {
          resolve(res.tempFilePath || filePath)
        },
        fail() {
          resolve(filePath)
        },
      })
    })
  },

  scanBarcode(): Promise<{ result: string }> {
    return new Promise((resolve, reject) => {
      wx.scanCode({
        onlyFromCamera: false,
        scanType: ['barCode'],
        success(res) {
          resolve({ result: res.result || '' })
        },
        fail(err) {
          reject(new Error(err.errMsg || 'SCAN_FAILED'))
        },
      })
    })
  },

  toast(title: string, duration = 2200) {
    if (typeof wx === 'undefined') return
    wx.showToast({ title, icon: 'none', duration })
  },

  confirm(title: string, content: string, confirmText = '确认', cancelText = '取消'): Promise<boolean> {
    return new Promise((resolve) => {
      wx.showModal({
        title,
        content,
        confirmText,
        cancelText,
        confirmColor: '#106451',
        success(res) {
          resolve(Boolean(res.confirm))
        },
        fail() {
          resolve(false)
        },
      })
    })
  },

  navigateTo(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const stack = typeof getCurrentPages === 'function' ? getCurrentPages() : []
      if (stack.length >= 9) {
        wx.redirectTo({ url, success: () => resolve(), fail: err => reject(new Error(err.errMsg)) })
        return
      }
      wx.navigateTo({ url, success: () => resolve(), fail: err => reject(new Error(err.errMsg)) })
    })
  },

  redirectTo(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      wx.redirectTo({ url, success: () => resolve(), fail: err => reject(new Error(err.errMsg)) })
    })
  },

  reLaunch(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      wx.reLaunch({ url, success: () => resolve(), fail: err => reject(new Error(err.errMsg)) })
    })
  },

  switchTab(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      wx.switchTab({ url, success: () => resolve(), fail: err => reject(new Error(err.errMsg)) })
    })
  },

  navigateBack(delta = 1): Promise<void> {
    return new Promise((resolve) => {
      const stack = typeof getCurrentPages === 'function' ? getCurrentPages() : []
      if (stack.length <= 1) {
        wx.switchTab({ url: '/pages/home/index', complete: () => resolve() })
        return
      }
      wx.navigateBack({ delta, complete: () => resolve() })
    })
  },

  previewImage(urls: string[], current?: string) {
    if (!urls.length) return
    wx.previewImage({ urls, current: current || urls[0] })
  },
}

let activeAdapter: PlatformAdapter = wxAdapter

export function getPlatform(): PlatformAdapter {
  return activeAdapter
}

export function setPlatformAdapter(adapter: PlatformAdapter): void {
  activeAdapter = adapter
}

export function resetPlatformAdapter(): void {
  activeAdapter = wxAdapter
}
