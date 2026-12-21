import { getPlatform } from '../../platform/runtime'
import { getSessionState } from '../../state/session'

interface LegalClause {
  title: string
  body: string
}

const TERMS_CLAUSES: LegalClause[] = [
  {
    title: '一、公开浏览与参与条件',
    body: '访客无需登录即可浏览首页漂流地图、书库、单册详情、公开阅读日志与公开读者主页。完成首次上架任一模式（漂流或借阅）的实体书后，即可取得申请排队想读的资格。',
  },
  {
    title: '二、想读名额与排队规则',
    body: '每位读者同时排队中的书与已经接过但尚未完成传出或归还的他人图书，按实体书编号去重后合计最多占 2 个名额。收藏仅作书签，不占用名额。持有人可选择排队读者传递，跳过不会改变原顺位。',
  },
  {
    title: '三、邀请回应、寄出与签收',
    body: '持有人发起邀请后，受邀读者须在 48 小时内确认接受并选定收件地址，超时移除受邀人且不自动转邀。接受后满 5 天未寄出，收书人可选择继续等待或退出，选择继续等待后在实际交付前仍可反悔退出。邮费由双方协商，平台不经手资金。',
  },
  {
    title: '四、确认收到与流转模式',
    body: '当面交付支持立即手动签收，快递填单满 24 小时后开放手动签收；自首次交付起满 15 天系统自动签收。漂流书读完后继续传给下一位读者；借阅书读完后须按本轮有效归还地址寄回原放书人。',
  },
  {
    title: '五、如实描述与合规使用',
    body: '放书人应如实描述书况并妥善保管、传递实体书；请勿在昵称、简介、寄语、书况说明或下架原因等公开文本中填写手机号、微信号、QQ、邮箱、网址等联系方式或违规内容。',
  },
]

const PRIVACY_CLAUSES: LegalClause[] = [
  {
    title: '一、公开展示范围',
    body: '你的头像、昵称、个人简介、公开漂流足迹、排队顺位、图书所在城市与公开寄语对其他读者可见。修改昵称后，过往未匿名的阅读日志将同步显示新昵称，但不改变公开链接与归属关系。',
  },
  {
    title: '二、私密资料与最小权限',
    body: '你的登录邮箱、内部账号标识、私人地址簿、想读名额、珍藏余额、本人待办与站内消息均仅本人可见，不会向访客或公开读者主页展示。微信小程序端使用独立无状态令牌，不读取你的微信通讯录或定位。',
  },
  {
    title: '三、收件快照、运单与归还地址窗口',
    body: '收件地址快照在受邀人确认接受时生成，仅在「已接受至去程签收前」对本轮寄收双方可见，撤回、退出或签收后立即关闭。借阅归还地址在借阅者签收后至原主收回前对双方可见，原主每次改址独立记录并逐条提醒，收回后关闭展示。',
  },
  {
    title: '四、记录留存与匿名抹除',
    body: '已完成交接的收件快照在页面关闭展示后，仍按业务规范在服务端留存以备纠纷核验，授权处理脱敏信息时仅保留姓氏、掩码手机号与省市。对于已结束流转的书册，你可按规则申请匿名抹除个人公开署名或永久删除从未传出的书册。',
  },
]

Page({
  data: {
    kind: 'terms' as 'terms' | 'privacy',
    agreementVersion: 'preview-2026-12',
    clauses: TERMS_CLAUSES,
  },

  onLoad(query: Record<string, string | undefined>) {
    const kind = query.kind === 'privacy' ? 'privacy' : 'terms'
    const version = getSessionState().agreementVersion
    this.setData({
      kind,
      agreementVersion: version,
      clauses: kind === 'privacy' ? PRIVACY_CLAUSES : TERMS_CLAUSES,
    })
  },

  onSwitchKind(e: WechatMiniprogram.BaseEvent) {
    const kind = e.currentTarget.dataset.kind === 'privacy' ? 'privacy' : 'terms'
    this.setData({
      kind,
      clauses: kind === 'privacy' ? PRIVACY_CLAUSES : TERMS_CLAUSES,
    })
  },

  onAcknowledge() {
    // Reading terms never alters checkbox state or submits registration (V16).
    void getPlatform().navigateBack()
  },
})
