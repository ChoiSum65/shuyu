import type { Book } from '@shuyu/client-core'
import { getPlatform } from '../../platform/runtime'
import { ApiError, firstFieldError } from '../../services/api'
import {
  bindWechatAccount,
  exchangeWechatCode,
  loginByEmail,
  refreshSession,
  registerByEmail,
  switchAccountByEmail,
} from '../../services/auth'
import { fetchBook, fetchMe, saveBookmark } from '../../services/books'
import { fetchTransfer } from '../../services/flow'
import {
  clearAuthReturnIntent,
  consumeAuthReturnIntent,
  setTabIntent,
  type AuthReturnIntent,
} from '../../state/intent'
import {
  clearPendingBindingTicket,
  getSessionState,
  isLoggedIn,
} from '../../state/session'

function buildIntentSubtitle(
  mode: 'login' | 'register',
  switching: boolean,
  bindingFlow: boolean,
  intent: AuthReturnIntent | null,
): string {
  if (switching) return '使用其他账号的邮箱和密码登录。切换成功后将清空上一账号的私密页面。'
  if (bindingFlow) return '验证已有邮箱账号或注册新账号后，可选择关联当前微信，避免产生重复书架。'
  if (intent?.action === 'join') {
    return mode === 'register' ? '注册后，先放一本书即可排队。' : '登录后继续申请阅读这本书。'
  }
  if (intent?.action === 'save') {
    return mode === 'register' ? '注册并收藏这本书。' : '登录后收藏这本书。'
  }
  if (intent?.action === 'shelf') return '登录后，查看你的书架和排队进度。'
  if (intent?.action === 'publish') return '登录后，就可以放出你的书。'
  if (intent?.action === 'addresses') return '登录后，管理你的收件地址。'
  if (intent?.action === 'messages') return '登录后，查看你的消息。'
  if (intent?.action === 'me') return '登录后，查看和编辑你的个人主页。'
  if (intent?.action === 'flow') return '请登录参与本次传递的账号。'
  return mode === 'register' ? '用邮箱注册，开启你的第一段图书漂流。' : '继续你和一本书的旅程。'
}

Page({
  data: {
    mode: 'login' as 'login' | 'register',
    switching: false,
    bindingFlow: false,
    backLabel: '先逛逛',
    subtitle: '继续你和一本书的旅程。',
    resumeBook: null as {
      bookNo: string
      title: string
      author: string
      coverKey: string
      photoId: string
      hint: string
    } | null,
    email: '',
    password: '',
    confirm: '',
    showPassword: false,
    showConfirm: false,
    agreed: false,
    strictPassword: false,
    agreementVersion: 'preview-2026-12',
    submitting: false,
    fieldError: '',
    errorText: '',
    showBindConfirm: false,
    verifiedPublicId: '',
    verifiedName: '',
    verifiedAvatar: 0,
    showUnboundGuide: false,
    showForgotModal: false,
  },

  submitSeq: 0,
  unloaded: false,
  intentSnapshot: null as AuthReturnIntent | null,

  onLoad(query: Record<string, string | undefined>) {
    const switching = query.switch === '1'
    if (isLoggedIn() && !switching) {
      // V14-07: already signed-in user opening standard login/register returns to home.
      void getPlatform().switchTab('/pages/home/index')
      return
    }
    const mode = !switching && query.mode === 'register' ? 'register' : 'login'
    const state = getSessionState()
    const bindingFlow = !switching && Boolean(state.pendingBindingTicket)
    const peeked = consumeAuthReturnIntent()
    // Re-store intent in instance so cancellation can clear it cleanly without losing on mode switch.
    this.intentSnapshot = peeked

    const backLabel = switching
      ? '取消切换'
      : peeked?.fromLabel
        ? peeked.fromLabel
        : peeked?.bookNo
          ? '返回书籍详情'
          : '先逛一逛'

    this.setData({
      mode,
      switching,
      bindingFlow,
      backLabel,
      strictPassword: state.strictPassword,
      agreementVersion: state.agreementVersion,
      subtitle: buildIntentSubtitle(mode, switching, bindingFlow, peeked),
    })

    if (peeked?.bookNo && (peeked.action === 'join' || peeked.action === 'save')) {
      void this.loadResumeBook(peeked.bookNo, peeked.action, mode)
    }

    void refreshSession()
      .then(s => {
        if (this.unloaded) return
        this.setData({ strictPassword: s.strictPassword, agreementVersion: s.agreementVersion })
      })
      .catch(() => {})
  },

  onUnload() {
    this.unloaded = true
    this.submitSeq += 1
  },

  async loadResumeBook(bookNo: string, action: 'join' | 'save', mode: 'login' | 'register') {
    try {
      const b: Book = await fetchBook(bookNo)
      if (this.unloaded) return
      const hint =
        action === 'join'
          ? mode === 'register'
            ? '注册后，先放一本书即可排队'
            : '登录后继续申请阅读'
          : mode === 'register'
            ? '注册并收藏这本书'
            : '登录后收藏这本书'
      this.setData({
        resumeBook: {
          bookNo: b.bookNo,
          title: b.title,
          author: b.author,
          coverKey: b.coverKey || '',
          photoId: b.photos[0] || '',
          hint,
        },
      })
    } catch {
      // Book may have been deleted; keep generic auth form cleanly.
    }
  },

  onInputEmail(e: WechatMiniprogram.Input) {
    this.submitSeq += 1
    this.setData({
      email: e.detail.value,
      fieldError: this.data.fieldError === 'email' ? '' : this.data.fieldError,
      errorText: this.data.fieldError === 'email' ? '' : this.data.errorText,
    })
  },

  onInputPassword(e: WechatMiniprogram.Input) {
    this.submitSeq += 1
    const clearErr = this.data.fieldError === 'password' || this.data.fieldError === 'confirm'
    this.setData({
      password: e.detail.value,
      fieldError: clearErr ? '' : this.data.fieldError,
      errorText: clearErr ? '' : this.data.errorText,
    })
  },

  onInputConfirm(e: WechatMiniprogram.Input) {
    this.submitSeq += 1
    const clearErr = this.data.fieldError === 'confirm'
    this.setData({
      confirm: e.detail.value,
      fieldError: clearErr ? '' : this.data.fieldError,
      errorText: clearErr ? '' : this.data.errorText,
    })
  },

  onTogglePasswordVisible() {
    this.setData({ showPassword: !this.data.showPassword })
  },

  onToggleConfirmVisible() {
    this.setData({ showConfirm: !this.data.showConfirm })
  },

  onToggleAgree() {
    this.setData({
      agreed: !this.data.agreed,
      fieldError: this.data.fieldError === 'agreement' ? '' : this.data.fieldError,
      errorText: this.data.fieldError === 'agreement' ? '' : this.data.errorText,
    })
  },

  onSwitchMode() {
    if (this.data.switching) return
    this.submitSeq += 1
    const next = this.data.mode === 'login' ? 'register' : 'login'
    const intent = this.intentSnapshot
    const nextResume = this.data.resumeBook
      ? {
          ...this.data.resumeBook,
          hint:
            intent?.action === 'join'
              ? next === 'register'
                ? '注册后，先放一本书即可排队'
                : '登录后继续申请阅读'
              : next === 'register'
                ? '注册并收藏这本书'
                : '登录后收藏这本书',
        }
      : null
    // V14/V15 rule: keep normalized email and intent, clear both passwords & agreement checkbox.
    this.setData({
      mode: next,
      password: '',
      confirm: '',
      showPassword: false,
      showConfirm: false,
      agreed: false,
      fieldError: '',
      errorText: '',
      subtitle: buildIntentSubtitle(next, false, this.data.bindingFlow, intent),
      resumeBook: nextResume,
    })
  },

  onOpenForgot() {
    this.setData({ showForgotModal: true })
  },

  onCloseForgot() {
    this.setData({ showForgotModal: false })
  },

  async onWechatLogin() {
    if (this.data.submitting || this.data.switching) return
    const seq = ++this.submitSeq
    this.setData({ submitting: true, fieldError: '', errorText: '' })
    try {
      const res = await exchangeWechatCode()
      if (this.unloaded || seq !== this.submitSeq) return
      if (res.bound && res.user) {
        getPlatform().toast(`已登录 · ${res.user.name}`)
        await this.finishAndReturn(res.user.name)
        return
      }
      this.setData({
        bindingFlow: true,
        showUnboundGuide: true,
        subtitle: buildIntentSubtitle(this.data.mode, false, true, this.intentSnapshot),
      })
    } catch (err) {
      if (this.unloaded || seq !== this.submitSeq) return
      this.setData({
        errorText: err instanceof ApiError ? err.message : '微信登录暂不可用，可使用邮箱继续',
      })
    } finally {
      if (!this.unloaded) this.setData({ submitting: false })
    }
  },

  onChooseBindExisting() {
    this.setData({
      showUnboundGuide: false,
      mode: 'login',
      bindingFlow: true,
      password: '',
      confirm: '',
      fieldError: '',
      errorText: '',
      subtitle: buildIntentSubtitle('login', false, true, this.intentSnapshot),
    })
  },

  onChooseBindRegister() {
    this.setData({
      showUnboundGuide: false,
      mode: 'register',
      bindingFlow: true,
      password: '',
      confirm: '',
      agreed: false,
      fieldError: '',
      errorText: '',
      subtitle: buildIntentSubtitle('register', false, true, this.intentSnapshot),
    })
  },

  onCancelUnboundGuide() {
    clearPendingBindingTicket()
    this.setData({
      showUnboundGuide: false,
      bindingFlow: false,
      subtitle: buildIntentSubtitle(this.data.mode, false, false, this.intentSnapshot),
    })
  },

  async onSubmitEmail() {
    if (this.data.submitting) return
    const email = this.data.email.trim().toLowerCase()
    const { password, confirm, mode, agreed, agreementVersion, switching } = this.data

    if (!email || email.length > 254 || !/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(email)) {
      this.setData({ fieldError: 'email', errorText: '请输入有效的邮箱地址' })
      return
    }
    if (!password) {
      this.setData({ fieldError: 'password', errorText: '请输入密码' })
      return
    }
    if (mode === 'register') {
      if (password !== confirm) {
        this.setData({ fieldError: 'confirm', errorText: '两次输入的密码不一致，请重新输入' })
        return
      }
      if (!agreed) {
        this.setData({ fieldError: 'agreement', errorText: '请阅读并同意用户协议和隐私政策' })
        return
      }
    }

    const seq = ++this.submitSeq
    this.setData({ submitting: true, fieldError: '', errorText: '' })
    try {
      const auth = switching
        ? await switchAccountByEmail({ email, password })
        : mode === 'register'
          ? await registerByEmail({ email, password, confirm, agreementVersion })
          : await loginByEmail({ email, password })

      // V14-06: discard late response if user edited form, switched mode, or left the page.
      if (this.unloaded || seq !== this.submitSeq) return

      const pendingTicket = getSessionState().pendingBindingTicket
      if (!switching && this.data.bindingFlow && pendingTicket && !auth.wechatBound) {
        this.setData({
          showBindConfirm: true,
          verifiedPublicId: auth.user.publicId,
          verifiedName: auth.user.name,
          verifiedAvatar: auth.user.avatar,
        })
        return
      }

      await this.finishAndReturn(auth.user.name, mode === 'register')
    } catch (err) {
      if (this.unloaded || seq !== this.submitSeq) return
      const parsed = firstFieldError(err)
      this.setData({ fieldError: parsed.field || 'password', errorText: parsed.message })
    } finally {
      if (!this.unloaded) this.setData({ submitting: false })
    }
  },

  async onConfirmWechatBind() {
    if (this.data.submitting) return
    const seq = ++this.submitSeq
    this.setData({ submitting: true, errorText: '' })
    try {
      await bindWechatAccount(undefined, this.data.verifiedPublicId)
      if (this.unloaded || seq !== this.submitSeq) return
      this.setData({ showBindConfirm: false })
      getPlatform().toast('微信身份已绑定，书架已连通')
      await this.finishAndReturn(this.data.verifiedName)
    } catch (err) {
      if (this.unloaded || seq !== this.submitSeq) return
      clearPendingBindingTicket()
      this.setData({
        showBindConfirm: false,
        bindingFlow: false,
        errorText: err instanceof ApiError ? err.message : '微信绑定未完成，当前邮箱账号已登录',
      })
      getPlatform().toast('未覆盖原绑定，已登录当前邮箱账号')
      await this.finishAndReturn(this.data.verifiedName)
    } finally {
      if (!this.unloaded) this.setData({ submitting: false })
    }
  },

  async onSkipWechatBind() {
    clearPendingBindingTicket()
    this.setData({ showBindConfirm: false, bindingFlow: false })
    getPlatform().toast('已登录，暂未绑定微信')
    await this.finishAndReturn(this.data.verifiedName)
  },

  async finishAndReturn(displayName: string, isNewRegister = false) {
    const intent = this.intentSnapshot
    this.intentSnapshot = null
    clearAuthReturnIntent()

    // V17 switch-account landing rules: clear old private stack completely via reLaunch.
    if (this.data.switching) {
      getPlatform().toast(`已切换账号 · ${displayName}`)
      if (intent?.cycleId && intent.bookNo) {
        try {
          await fetchTransfer(intent.cycleId)
          await getPlatform().reLaunch(
            `/flow/detail/index?cycleId=${encodeURIComponent(intent.cycleId)}&bookNo=${encodeURIComponent(intent.bookNo)}`,
          )
          return
        } catch {
          await getPlatform().reLaunch(`/pages/book/index?bookNo=${encodeURIComponent(intent.bookNo)}`)
          return
        }
      }
      if (intent?.bookNo) {
        await getPlatform().reLaunch(`/pages/book/index?bookNo=${encodeURIComponent(intent.bookNo)}`)
        return
      }
      await getPlatform().reLaunch('/pages/me/index')
      return
    }

    // V14-02 bookmark auto-resume: save once if not already saved; never unbookmark if already saved.
    if (intent?.action === 'save' && intent.bookNo) {
      let msg = isNewRegister ? '注册成功，已收藏这本书' : '已收藏这本书'
      try {
        const mine = await fetchMe()
        if (mine.saved.includes(intent.bookNo)) {
          msg = '已在你的收藏中'
        } else {
          await saveBookmark(intent.bookNo)
        }
      } catch {
        msg = '收藏未成功，请在书页重试'
      }
      getPlatform().toast(msg)
      if (intent.returnUrl === '/pages/library/index') {
        await getPlatform().switchTab('/pages/library/index')
        return
      }
      await getPlatform().redirectTo(`/pages/book/index?bookNo=${encodeURIComponent(intent.bookNo)}`)
      return
    }

    getPlatform().toast(isNewRegister ? '注册成功，欢迎加入书屿' : `已登录 · ${displayName}`)

    if (intent?.action === 'publish') {
      await getPlatform().redirectTo('/publish/form/index?source=auth')
      return
    }
    if (intent?.action === 'addresses') {
      await getPlatform().redirectTo('/account/addresses/index')
      return
    }
    if (intent?.action === 'flow' && intent.cycleId && intent.bookNo) {
      try {
        await fetchTransfer(intent.cycleId)
        await getPlatform().redirectTo(
          `/flow/detail/index?cycleId=${encodeURIComponent(intent.cycleId)}&bookNo=${encodeURIComponent(intent.bookNo)}`,
        )
      } catch {
        await getPlatform().redirectTo(`/pages/book/index?bookNo=${encodeURIComponent(intent.bookNo)}`)
      }
      return
    }
    if (intent?.action === 'join' && intent.bookNo) {
      await getPlatform().redirectTo(
        `/pages/book/index?bookNo=${encodeURIComponent(intent.bookNo)}&autoAction=join`,
      )
      return
    }
    if (intent?.action === 'shelf') {
      setTabIntent({ tab: 'shelf', shelfTab: intent.shelfTab || 'mine' })
      await getPlatform().switchTab('/pages/shelf/index')
      return
    }
    if (intent?.action === 'me') {
      await getPlatform().switchTab('/pages/me/index')
      return
    }
    await getPlatform().navigateBack()
  },

  onOpenLegal(e: WechatMiniprogram.BaseEvent) {
    const kind = e.currentTarget.dataset.kind === 'privacy' ? 'privacy' : 'terms'
    void getPlatform().navigateTo(`/account/terms/index?kind=${kind}`)
  },

  onCancelAuth() {
    this.submitSeq += 1
    this.intentSnapshot = null
    clearAuthReturnIntent()
    if (!this.data.switching) {
      clearPendingBindingTicket()
    }
    void getPlatform().navigateBack()
  },
})
