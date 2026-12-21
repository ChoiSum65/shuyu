import { getNavMetrics } from '../../platform/env'
import { getPlatform } from '../../platform/runtime'
import { clearSupplementIntent, setAuthReturnIntent } from '../../state/intent'
import { isLoggedIn } from '../../state/session'

Component({
  properties: {
    mode: { type: String, value: 'sub' }, // 'home' | 'tab' | 'sub'
    title: { type: String, value: '书屿' },
    backLabel: { type: String, value: '返回' },
    interceptBack: { type: Boolean, value: false },
    showPublish: { type: Boolean, value: false },
    showSearch: { type: Boolean, value: false },
    transparent: { type: Boolean, value: false },
  },

  data: {
    statusBarHeight: 44,
    navBarHeight: 44,
    totalHeight: 88,
    capsuleRightInset: 98,
  },

  lifetimes: {
    attached() {
      const m = getNavMetrics()
      this.setData({
        statusBarHeight: m.statusBarHeight,
        navBarHeight: m.navBarHeight,
        totalHeight: m.totalHeight,
        capsuleRightInset: m.capsuleRightInset,
      })
      this.triggerEvent('metrics', m)
    },
  },

  methods: {
    onBack() {
      this.triggerEvent('back')
      if (this.properties.interceptBack) return
      if (!this.properties.mode || this.properties.mode === 'sub') {
        void getPlatform().navigateBack()
      }
    },
    onSearch() {
      this.triggerEvent('search')
    },
    onPublish() {
      // Standard publish entry always clears any leftover supplement target (Q05).
      clearSupplementIntent()
      const src =
        this.properties.mode === 'home'
          ? 'home'
          : this.properties.title === '书库'
            ? 'library'
            : this.properties.title === '书架'
              ? 'shelf'
              : this.properties.title === '我的'
                ? 'me'
                : 'nav'
      if (!isLoggedIn()) {
        setAuthReturnIntent({ action: 'publish', fromLabel: '返回放书' })
        void getPlatform().navigateTo('/account/auth/index?mode=login')
        return
      }
      void getPlatform().navigateTo(`/publish/form/index?source=${src}`)
    },
  },
})
