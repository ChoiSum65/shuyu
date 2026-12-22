import { bookJacket, type JacketTheme } from '@shuyu/client-core'
import { mediaUrl } from '../../platform/env'

const PRESET_OFFSET: Record<string, string> = {
  camellia: '0% 0%',
  siddhartha: '50% 0%',
  ditan: '100% 0%',
}

Component({
  properties: {
    title: { type: String, value: '' },
    author: { type: String, value: '' },
    coverKey: { type: String, value: '' },
    photoId: { type: String, value: '' },
    localUrl: { type: String, value: '' },
    widthRpx: { type: Number, value: 132 },
    large: { type: Boolean, value: false },
  },

  data: {
    imageSrc: '',
    presetPos: '',
    jacket: 'ivory' as JacketTheme,
    heightRpx: 198,
    imageFailed: false,
  },

  observers: {
    'title, coverKey, photoId, localUrl, widthRpx, large'() {
      this.syncCover()
    },
  },

  lifetimes: {
    attached() {
      this.syncCover()
    },
  },

  methods: {
    syncCover() {
      const { title, coverKey, photoId, localUrl, widthRpx, large } = this.properties
      const heightRpx = Math.round(widthRpx * 1.5)
      const presetPos = PRESET_OFFSET[coverKey] || ''
      const jacket = bookJacket(title || '')
      let imageSrc = ''
      if (localUrl) {
        imageSrc = localUrl
      } else if (photoId) {
        imageSrc = mediaUrl(photoId, !large)
      } else if (
        coverKey &&
        /^https:\/\/(covers\.openlibrary\.org|static\d*\.(tanshuapi|showapi)\.com)\//.test(coverKey)
      ) {
        imageSrc = coverKey
      }
      this.setData({
        heightRpx,
        presetPos,
        jacket,
        imageSrc,
        imageFailed: false,
      })
    },
    onImageError() {
      this.setData({ imageFailed: true, imageSrc: '' })
    },
  },
})
