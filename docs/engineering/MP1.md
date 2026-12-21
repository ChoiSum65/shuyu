# 书屿（Shuyu）微信小程序 MP1 阶段验收报告

> **阶段定位**：MP1 —— 账号体系与基础界面（依据《04_书屿微信小程序开发技术方案.md》第 03、05、08、10 章及 PRD V01–V02、V14–V22、E10 身份段）  
> **验收日期**：2026-12-21  
> **技术路线**：方案 A —— 微信原生小程序（WXML / WXSS / TypeScript Strict / 原生组件 / 原生分包），零 WebView 套壳，复用 Spring Boot 业务服务与 PostgreSQL 数据库  
> **阶段验收分级结论**：**MP1 全部研发、跨端业务联调、静态门禁、单元/集成测试、跨端 E2E 及 5 大页面原型视觉对照均已在本机通过验证；因本机仍缺少微信开发者工具、真实微信 AppID/AppSecret、独立 HTTPS 预发域名及 iOS/Android 真机，真实微信授权与双平台真机实测继续作为阶段最终签收与上线阻断项明确保留。**

---

## 一、实际完成的功能清单（对齐技术方案与 PRD）

### 1. 全局导航、公共头像组件与漂流指南（V01–V02）
- 新增原生公共头像组件 `components/reader-avatar/`：基于已压缩的 `assets/portraits.jpg` 4×4 雪碧图精准呈现 16 个预设手绘头像，并支持匿名态（`avatar < 0` 或 `anonymous=true` 渲染「匿」且不可点击），在本人主页、编辑资料、公开读者主页、关联读者、微信绑定确认及书籍详情（持有人/放书人/日志/队列）全端统一使用。
- 升级 `components/shuyu-nav/` 与 `platform/runtime.ts`：
  - 新增 `interceptBack` 支持返回前清理登录/认证意图；栈深 `<= 1` 时 `navigateBack` 自动安全兜底至首页；新增 `reLaunch` 原生封装供换号清栈防后退残留。
  - 本人主页 `pages/me` 已登录态导航栏开启「＋放书」入口。
- `account/guide/`：访客未登录即可随时浏览 5 节阅读公约，关闭返回原来源。

### 2. 登录、注册、协议隐私、微信绑定与换号体系（V14–V17）
- **新增独立协议与隐私页 `account/terms/`**（V16）：
  - 完整呈现用户协议与隐私政策正文章节，支持 `?kind=terms|privacy` 直达与页内切换、底部「知道了」返回原注册表单，**不改变已填输入与原勾选状态**。
- **全面升级 `account/auth/`**（V14 / V15 / V17）：
  - **进入来意识别**：已登录非换号访问普通登录/注册自动回首页（V14-07）；从单册「我想读 / 收藏」跳入时展示目标书封、书名和来意提示；从书架/放书/主页/地址/交接进入时展示对应来意副标题与动态返回文案。
  - **表单交互与防竞态**：密码框与确认密码框各自独立「显示/隐藏」切换按钮；「忘记密码？」抽屉明确说明「暂不支持自助找回」；引入 `submitSeq` 请求序号，改输入、切模式或离页后自动丢弃迟到认证响应（V14-06）；按顺序定位首个字段错误并在修改对应字段时即时清错；登录/注册互切保留规范化邮箱与来意，清空两次密码，不代勾协议。
  - **微信快捷登录与绑定防分裂**：未绑定微信优先引导「登录已有账号」连通 Web 书架，其次「注册新账号」；二次确认抽屉展示真实 `reader-avatar`、昵称与公开编号，支持「暂不绑定」或「确认绑定」，遇到 409 冲突绝不覆盖原绑定。
  - **关键缺陷修复与换号清栈（V17）**：修正 `loginByEmail` / `registerByEmail` / `exchangeWechatCode` 为 `publicOnly: true`（避免内存中旧失效令牌被后端 `bearerFilter` 401 拦住造成登录死锁）；新增 `switchAccountByEmail`——换号输错密码保留原账号不变，换号成功自动递增账号代次 `epoch`、清私有缓存/草稿/意图、静默撤销上一账号服务端令牌，并通过 `reLaunch` 清空历史私人页面栈，彻底满足「换号后退无残留」与 V17 落点规则（交接页验权后进交接或降级公开详情）。

### 3. 本人个人主页、资料编辑与公开读者主页（V18–V20）
- **全面升级 `pages/me/`**（V18 / V19 / V40）：
  - 水彩地形底纹英雄卡：真实 `reader-avatar`、昵称、「编辑资料」按钮、简介（空简介时展示「写一句话，介绍自己的阅读喜好」且可点击编辑）与「放出书籍 / 接过书籍 / 途经城市」三项公开统计。
  - **资格限制独立提示**：`quota.graceUntil` 触发暂停宽限警告卡（有在排队时显示北京时间截止时间与保留范围 + 「去放一本书」）；`credits < 0` 独立展示负余额警告卡（两项限制可同时并存）。
  - **个人管理与待办**：展示「想读名额 `used / 2`」与「珍藏资格 `credits 次`」（点击珍藏资格弹出 V40 规则说明抽屉，区分收藏与珍藏及 −1 恢复路径）；展示我的书架/我想读的/我的收藏/消息中心（未读超 99 显示 `99+`）/地址管理入口；展示「我的待办」直达当次交接页；提供「预览公开主页」、关联微信、切换账号、漂流指南、退出登录。
  - **漂流足迹（V19）**：支持「全部 / 放出的 / 接过的 / 留言」四栏筛选、真实封面足迹卡（标注历史城市、日期、当前状态、现居城市、接力次数及快捷待办入口）与 V19 四种空状态动作。
- **新增独立资料编辑页 `account/edit/`**（V19）：
  - 4×4 网格展示 16 个预设头像（与 Web `ProfileEdit.vue` 名称一一对应，带选中勾标与当前头像名）、昵称实时字数 `x / 12`、个人简介实时字数 `x / 60`（可清空）、公开提示文案。
  - 集成与后端 `ProfileController.validate` 完全同步的 `validateProfileDraft` 前端校验（长度、表情、不可见字符、联系方式/网址、违规词），对接 `POST /mp/v1/me/profile/edit` 并立即调用 `updateSessionUser` 同步会话头像与昵称。
- **新增独立公开读者主页 `account/reader/`**（V20 / E10）：
  - 访客及所有登录用户均可公开浏览 `/account/reader/index?id=<publicId>`，**严格仅请求 `GET /mp/v1/readers/{publicId}`**，绝不加载或展示邮箱、地址、运单、待办、名额、珍藏资格、消息或编辑/抹除入口。
  - 展示头像、昵称、已填简介（空白省略）、三项统计、4 栏公开足迹与 V19 公开空态、「读过同一本书」最多 6 位共同读者（支持连续跳转对方的公开页，无结果隐藏）；本人外部进入时顶部提供「我的主页」跳转；不存在读者 ID（404）展示「找不到这位读者 + 去逛书库」。
  - 同步打通 `pages/book/` 中当前持有人、放书人、阅读日志与公开队列的具名读者头像与点击跳转（匿名「某位读者」不可点击）。

### 4. 地址管理与填写选择（V21–V22）
- **全面升级 `account/addresses/`**（V21）：顶部固定显示「`<昵称>的地址簿 · N 个地址`」（空态同样显示 `0 个地址`）；默认地址置顶并显式标注「默认」标签与「默认地址」状态（不可直接取消）；删除默认地址且有其他地址时确认弹窗精确提示「最早添加的其他地址将成为默认地址。」；加载失败提供重试；换号/退出按 `epoch` 即时清列表防残留；未登录访问记录 `authReturnIntent: { action: 'addresses' }` 登录后自动回跳。
- **全面升级 `account/address-edit/`**（V22）：
  - 首条地址或当前正在编辑的默认地址：「设为默认地址」勾选且锁定禁用（`primaryLocked: true`）。
  - 地区联动区分三态：地区表加载失败时明确报错、**锁定禁用保存按钮**并提供「重新加载地区」按钮（V22-04）；唯一城市/唯一区县自动选定；标准地区表明确无下级时禁用区县框并显示「无需选择」，允许留空提交。
  - 通过共享 `validateAddressDraft` 严格按 V22 表单顺序逐字段校验并高亮定位首错（收件人 2–20 字 → 手机号 11 位数字 → 省 → 市 → 区县 → 详细地址 5–60 字）；新建默认无标签（支持「家 / 学校 / 公司 / 其他」单选与再次点击取消）；交接内进入时按钮文案为「保存并使用」并说明回填后不自动提交交接。

---

## 二、新增及修改的项目文件清单

> 严格保护项目红线：**未修改 `PRD/`、`原型/`、`技术方案/`、`frontend/web/` 下的任何文件**；PG 临时测试 schema 零残留。

| 分类 | 文件路径 | 说明 |
|---|---|---|
| 新增组件 | `frontend/miniprogram/src/components/reader-avatar/index.{json,ts,wxml,wxss}` | 16 预设手绘头像雪碧图 + 匿名态原生组件 |
| 新增页面 | `frontend/miniprogram/src/account/terms/index.{json,ts,wxml,wxss}` | V16 用户协议与隐私政策独立页 |
| 新增页面 | `frontend/miniprogram/src/account/edit/index.{json,ts,wxml,wxss}` | V19 个人资料编辑独立页 |
| 新增页面 | `frontend/miniprogram/src/account/reader/index.{json,ts,wxml,wxss}` | V20 公开读者主页独立页（严格零私密信息） |
| 升级页面 | `frontend/miniprogram/src/account/auth/index.{json,ts,wxml,wxss}` | V14/V15/V17 来意承接、显隐密码、忘记密码、防竞态、换号清栈 |
| 升级页面 | `frontend/miniprogram/src/pages/me/index.{json,ts,wxml,wxss}` | V18/V19/V40 本人主页、宽限与负余额提示、名额/资格、漂流足迹 |
| 升级页面 | `frontend/miniprogram/src/account/addresses/index.{ts,wxml,wxss}` | V21 地址簿计数、默认置顶与删除顺延提示、跨号隔离 |
| 升级页面 | `frontend/miniprogram/src/account/address-edit/index.{ts,wxml,wxss}` | V22 地区失败锁提交与重试、默认锁定、逐字段顺序校验 |
| 升级公共层 | `frontend/miniprogram/src/app.json`, `components/shuyu-nav/index.ts`, `platform/runtime.ts`, `state/{session,intent}.ts`, `services/{auth,books}.ts` | 注册 3 个新页面、新增 `reLaunch` / `updateSessionUser` / `switchAccountByEmail` / `fetchAddress`、修复登录不带旧 Bearer |
| 联调联动 | `frontend/miniprogram/src/pages/book/index.{json,ts,wxml}`, `frontend/miniprogram/src/flow/detail/index.ts` | 接入 `reader-avatar` 与具名读者跳公开主页、补全跳登录来意 |
| 共享核心 | `packages/client-core/index.ts`, `packages/client-core/index.test.ts` | 新增 `AVATAR_NAMES`、`avatarSpritePosition`、`formatUnreadCount`、`formatAddressRegion`、`validateProfileDraft`、`validateAddressDraft` 及 3 组新单测 |
| 自动化测试 | `frontend/miniprogram/tests/miniprogram.test.ts`, `backend/api/src/test/java/cn/shuyu/mp/Mp1AccountAndAddressIntegrationTest.java`, `tests/miniprogram/run-mp1-e2e.mjs`, `package.json`, `frontend/miniprogram/package.json` | 前端换号/会话单测、Java MP1 全栈集成测试、MP1 跨端 E2E 与 5 页面视觉对照套件（`pnpm mp1:e2e`） |
| 验收证据 | `docs/engineering/MP1.md`, `docs/engineering/evidence/mp1/*` | 本验收报告、原型对照拼图与 JSON 实测摘要 |

---

## 三、与原型的实际页面截图对照

> 说明：MP1 实测截图由 `tests/miniprogram/run-mp1-e2e.mjs` 驱动，在连接**真实 Java 后端 `/mp/v1` + 隔离 PostgreSQL 真实账号/地址/足迹数据**前提下，使用编译后的 `dist/` 真实 WXSS（含 `reader-avatar`、`book-cover`、`shuyu-nav`）在无头 Chrome 360 / 390 / 430 视口中渲染，并与离线原型 `原型/微信小程序/index.html` 实操截图 1:1 并排对照。

### 1. 五大核心界面总览对照（390×844）
![MP1 五页面原型与实现对照](evidence/mp1/mp1-visual-comparison.png)

### 2. 分项对照与多宽度适配结果
| 页面 | 原型基准（390px） | MP1 实现（390px） | 360 / 430 适配 | 核对结论 |
|---|---|---|---|---|
| **V14 登录与微信入口** | [proto-auth-390.png](evidence/mp1/proto-auth-390.png) | [mp-auth-390.png](evidence/mp1/mp-auth-390.png) | [mp-auth-360.png](evidence/mp1/mp-auth-360.png) | 水彩地形顶卡、微信快捷主按钮、分隔线、邮箱/密码显隐框、忘记密码与底部链接比例协调，零溢出 |
| **V18 本人个人主页** | [proto-me-390.png](evidence/mp1/proto-me-390.png) | [mp-me-390.png](evidence/mp1/mp-me-390.png) | [mp-me-360.png](evidence/mp1/mp-me-360.png) / [mp-me-430.png](evidence/mp1/mp-me-430.png) | 顶部「＋放书」、手绘头像、编辑资料胶囊、三项统计、想读名额/珍藏资格双格、管理列表与足迹层次清晰 |
| **V19 编辑资料与 16 头像** | [proto-edit-390.png](evidence/mp1/proto-edit-390.png) | [mp-edit-390.png](evidence/mp1/mp-edit-390.png) | 390 实测零溢出 | 4×4 16 预设手绘头像精准切片、右上当前头像名称、选中态边框与勾标、实时字数统计及底部双栏操作一致 |
| **V20 公开读者主页与足迹** | [proto-reader-390.png](evidence/mp1/proto-reader-390.png) | [mp-reader-390.png](evidence/mp1/mp-reader-390.png) | 390 实测零溢出 | 公开资料卡 + 4 栏足迹筛选 + 真实书封卡片 + 「读过同一本书」关联读者完整呈现，严格零私密入口 |
| **V21 地址管理与默认排序** | [proto-addresses-390.png](evidence/mp1/proto-addresses-390.png) | [mp-addresses-390.png](evidence/mp1/mp-addresses-390.png) | [mp-addresses-360.png](evidence/mp1/mp-addresses-360.png) | 顶部「林间慢读的地址簿 · 3 个地址」、默认地址置顶、直辖市去重展示、底部说明与新增按钮清晰一致 |

---

## 四、自动化测试与包体积验收结果

### 1. 测试执行总表
| 验证项 | 命令 | 结果 | 覆盖内容与指标 |
|---|---|---|---|
| **小程序全套静态门禁与单测** | `pnpm.cmd mp:check` | **通过** | Token/契约/隐私/V43 扫描 0 违规、`tsc --noEmit`（strict）0 错误、Vitest **19/19 通过**（14 `client-core` + 5 `miniprogram`） |
| **Web 与契约回归检查** | `pnpm.cmd check` | **通过** | 15 迁移校验通过、OpenAPI 双契约零漂移、Web `nuxt typecheck` 0 错误、`client-core` 14/14 通过 |
| **Java 后端全量单测与集成测试** | `mvnw.cmd ... verify` | **通过（20/20）** | 既有 18 项单测 + MP0 集成测试 + 新增 `Mp1AccountAndAddressIntegrationTest`（协议版本/邮箱归一冲突/V19 资料边界与跨端同步/V20 公开隔离与 404/V21-22 地址默认顺延与跨账号 404/退出注销）全部通过 |
| **MP1 跨端 E2E + 视觉验证** | `pnpm.cmd mp1:e2e` | **通过** | 访客公开主页与 404、Web 注册→小程序绑定→小程序改头像昵称简介→Web 公开页实时同步且零隐私泄露、3 地址默认补位、换号失败保原号/换号成功撤旧令牌 401/跨号查址 404、9 张 360/390/430 截图全零横向溢出（详见 [mp1-e2e-summary.json](evidence/mp1/mp1-e2e-summary.json)） |
| **MP0 跨端 E2E 回归验证** | `pnpm.cmd mp:e2e` | **通过** | MP0-A/1/2/3/4 双向跨端交接与 Canvas 2D 性能（390px P50=16.7ms / P95=16.9ms）全部零回归通过 |

### 2. 分包体积审计（来源：`frontend/miniprogram/dist/bundle-report.json`）
| 分包 | 实测体积 | 限额 / 预警线 | 状态 |
|---|---|---|---|
| **主包（`main`）** | **577.61 KiB（0.564 MiB）** | 限额 2 MiB / 预警线 1.6 MiB | **通过**（较 MP0 仅增 26.9 KiB，含新组件 `reader-avatar` 与升级后的 `pages/me`） |
| 分包 `account` | 87.92 KiB（0.086 MiB） | 限额 2 MiB | **通过**（含 7 个完整账号相关页：`auth`/`terms`/`edit`/`reader`/`addresses`/`address-edit`/`guide`） |
| 分包 `publish` | 39.37 KiB（0.038 MiB） | 限额 2 MiB | **通过** |
| 分包 `flow` | 47.08 KiB（0.046 MiB） | 限额 2 MiB | **通过** |
| **全包总计** | **751.98 KiB（0.734 MiB）** | 远低于 20 MiB | **通过**（17 页面、5 组件） |

---

## 五、已发现及修复的问题清单

1. **旧失效 Bearer 令牌阻断重新登录/切换账号的潜在死锁**：代码审查发现 MP0 `services/auth.ts` 的 `loginByEmail` / `registerByEmail` / `exchangeWechatCode` 未设置 `publicOnly: true`，会附带内存中可能已过期的旧 Bearer 导致后端 `bearerFilter` 提前返回 401。已统一改为 `publicOnly: true`，并新增 `switchAccountByEmail` 实现「失败保原账号、成功静默撤销旧令牌」。
2. **TypeScript 严格类型核出 `Mine.quota` 字段差异**：将 `pages/me` 宽限判断与 Web `QueueNotice.vue` 完全对齐（`Boolean(mine.quota.graceUntil)`，仅 `mine.waiting.length > 0` 展示宽限截止时间），并将可空 `coverKey` 安全归一。
3. **审图精修 2 处视觉细节**：为 `account/auth/index.wxss` 的 `.pass-input` 显式清除边框与背景消除密码内框线；优化 `account/reader` 与 `pages/me` 的 `.foot-book-note` 行高与 `max-height` 精确裁切，消除两行截断底部半像素露头。

---

## 六、未完成阻断项与下一阶段 MP2 建议

### 1. 模拟范围与外部阻断项（延续至真机与预发环境就绪）
- 本阶段本地联调继续使用隔离 `local` profile 的 `wx_stub` 替身和 Chrome 视觉渲染适配器连接真实 `/mp/v1`；**真实微信开发者工具导入预览、真实微信 AppID `jscode2session` 授权、独立 HTTPS 预发域名以及 iOS/Android 真机手势/键盘弹出/安全区适配**仍为最终阶段签收与上线阻断项。

### 2. 下一阶段 MP2（发现与详情）开发建议
对照《04_书屿微信小程序开发技术方案.md》§10，MP2 将聚焦 **V03–V11、V31 及 R10 五组筛选**：
1. **首页（`pages/home`）完整化**：接入 `reader-avatar` 与点击故事卡/动态读者跳转公开主页；补齐四主题（「漂流现场 / 新书出发 / 等你接力 / 漂流足迹」）无结果保留原故事提示、空平台引导放书、城市搜索器「我的城市」快捷定位、首页已登录关系（Q06「查看邀请」直达 `cycleId`、副按钮进书架）与「值得遇见的书」换一批去重。
2. **书库检索（`pages/library`）深度对齐**：落地 V08 两份筛选状态（编辑中与已应用，取消丢弃修改）、R10「当前状态」中将「无人排队（`NO_QUEUE`）」排在「流转中」之后并完整处理 `noQueue`/`fallback` 降级、筛选实时估数（`/mp/v1/books/count`）、网格/列表视图与排序浮层（窗口变化自动关闭）、关键词生效收起横幅（Q04）及空结果一键清条件（Q08）、点击书卡进入详情后按同筛选条件支持「上一本 / 下一本」翻册（`neighbors`）且返回恢复筛选与位置。
3. **书籍详情（`pages/book`）补齐**：补全同筛选条件上下翻册导航栏、Q14 无简介时寄语紧随书况、分享冷启无来源回首页/逛书库、失效册按来源原位刷新与解释（Q07）、单册多图预览与收藏同步。
