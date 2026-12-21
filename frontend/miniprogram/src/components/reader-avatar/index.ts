import { AVATAR_NAMES, avatarSpritePosition } from '@shuyu/client-core'

Component({
  properties: {
    avatar: { type: Number, value: 0 },
    size: { type: Number, value: 72 },
    anonymous: { type: Boolean, value: false },
  },

  data: {
    pos: '0.0000% 0.0000%',
    isAnon: false,
    ariaName: '读书的女孩',
  },

  observers: {
    'avatar, anonymous'(avatar: number, anonymous: boolean) {
      const isAnon = Boolean(anonymous || avatar < 0)
      const idx = typeof avatar === 'number' && avatar >= 0 && avatar <= 15 ? avatar : 0
      this.setData({
        isAnon,
        pos: avatarSpritePosition(idx),
        ariaName: isAnon ? '某位读者' : (AVATAR_NAMES[idx] || '书屿读者'),
      })
    },
  },
})
