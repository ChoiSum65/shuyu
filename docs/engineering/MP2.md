# 书屿（Shuyu）微信小程序 MP2 阶段验收报告

> **阶段定位**：MP2 —— 发现与详情（依据《04_书屿微信小程序开发技术方案.md》第 10 章及 PRD V03–V11、V31、R10、Q04/Q06/Q07/Q08/Q14/Q15）  
> **验收日期**：2026-12-21  
> **技术路线**：方案 A —— 微信原生小程序（WXML / WXSS / TypeScript Strict / Canvas 2D / 原生分包），零 WebView 套壳，复用 Spring Boot `/mp/v1` 业务服务与 PostgreSQL 数据库  
> **阶段验收分级结论**：**MP2 全部研发、跨端业务联调、静态门禁、单元/集成测试、跨端 E2E 及 5 组核心页面原型视觉对照均已在本机通过验证；因本机仍缺少微信开发者工具、真实微信 AppID/AppSecret、独立 HTTPS 预发域名及 iOS/Android 真机，真实微信分享卡片冷启与双平台真机手势/渲染验收继续作为阶段最终签收与上线阻断项明确保留。**

---

## 一、实际完成的功能清单（对齐技术方案与 PRD）

### 1. 共享核心与跨页阅读上下文（`packages/client-core` & `state/reading.ts`）
- 扩展 `packages/client-core/index.ts`（纯函数零运行时依赖，Web/小程序共享）：
  - `LIBRARY_SORTS`、`validLibraryStatuses(mode, noQueueEnabled)`、`normalizeDraftStatusForMode(mode, status, noQueueEnabled)`、`libraryStatusOptionLabel`、`libraryModeOptionLabel`：严格对齐后端 `PublicCatalog.java` 枚举与 R10 规则（「无人排队」紧跟「流转中」之后并随 `noQueue` 开关显隐；切换漂流/借阅自动清理不兼容状态并回退 `ACTIVE`，涵盖 `DRIFT_TRANSIT`、`DRIFT_READING`、`LOAN_OUT`、`UNLISTED`、`TREASURED`）。
  - `buildJourneyLog(book)`：严格对齐 PRD V11 与 Web `JourneyLog.vue`——丝带渲染全站（含借阅返程 `RETURN` 节点并标注 `↩`），点击返程节点自动映射高亮对应的借阅段落；时间线跳过独立返程行并将归还日期、收回人与收回城市合并附注到对应借阅记录中，保持阅读次数不被返程重复计数；完整区分匿名读者（`!readerId` -> `anonymous: true, avatar: -1`）与已下架/已珍藏终态区间（显示 `已下架` / `已珍藏` 而非 `至今`）。
- 新增 `frontend/miniprogram/src/state/reading.ts`：统一管理跨页网格/列表视图偏好（`preferredView`）及书籍详情返回来源与同条件书库查询上下文（`readingContext`），并同步接入首页、书库、书架及公开读者主页进入详情的来源传递。
- 完善 `account/auth/index.ts` 访客书库收藏回跳逻辑：访客在书库点击书卡收藏登录后，自动收藏该实体册并 `switchTab('/pages/library/index')` 返回书库保留原筛选与视图状态（V07-02 / V14-02）。

### 2. 首页完整化与城市探索（`pages/home/` — V03–V06、Q06）
- **全场景真实手绘头像（含匿名保护）**：故事卡引言区、漂流动态横条、漂流动态抽屉与「值得遇见的书」全面接入 `<reader-avatar>`；点击具名读者头像/昵称直达 `/account/reader/index?id=...`，匿名「某位读者」不可点击；点击引言城市直接切入该城市书单。
- **四主题与已登录操作保护**：覆盖「漂流现场（`live`）/ 新书出发（`fresh`）/ 等你接力（`next`，已登录调 `/mp/v1/me/home`）/ 漂流足迹（`trail`）」四主题；已登录态下当前书 `context` 尚未返回时主按钮进入禁用态「核对中…」，避免闪现「我想读」误操作；邀请态按钮「查看邀请」严格直达交接页，不自动接受（Q06）。
- **城市探索抽屉与城市书单增强**：
  - 接入 `fetchBookRelations().city`，已登录且配置了默认地址时，在城市探索抽屉顶部醒目展示「我的城市 · `<城市>`」一键入口；全部城市按中文 `zh-CN` 排序。
  - 城市书单区分「正在此地」与「曾经路过」，可排队且 0 人排队时友好标注「无人排队」；支持满 60 条的分页加载更多；修复 `.town-scroll` 容器溢出保护防止按钮遮挡条目。
- **单册聚焦态与「值得遇见的书」**：单册旅程聚焦态新增「从 `<当前站城市>` 发现另一本书 →」分支入口；「值得遇见的书」换一批优先剔除上一批已展示书号，且平台在架书 `<= 3` 时自动隐藏换一批按钮。

### 3. 书库检索、R10 双状态筛选与书卡收藏（`pages/library/` — V07–V08、R10、V31、Q04/Q08）
- **仅搜书名或作者 + Q04 水彩引导横幅**：搜索框带 180ms 防抖与键盘确认，严格按后端规范化逻辑仅检索书名与作者（不命中 ISBN）；无关键词时展示水彩湖面书舟引导横幅与「随机遇见一本 ›」（登录走 `/mp/v1/me/home/random` 严格排除本人上架/在手/排队，访客走 `/mp/v1/books/random?size=1`，无候选原地 toast 不跳页）；输入非空关键词立即收起引导横幅，清空关键词恢复横幅且保留分类与排序。
- **7 分类一屏排布 + 完整 R10 双状态筛选面板（V08）**：
  - 打开筛选面板维护独立草稿态（`draftMode`/`draftStatus`/`draftCity`），关闭放弃草稿不改列表，「重置」仅还原草稿；应用后才生效并重置页码为 1。
  - 选中「无人排队（`NO_QUEUE`）」时展示专属说明「仍在流转且当前队列为零，可能正在阅读或借出。」；切换流转方式自动剔除不兼容具体状态（V08-05）；若后端关闭 R10（`fallback: true`）自动 toast 提示并回退「流转中」。
  - 实时估数（`/mp/v1/books/count`）采用独立 `estimateGate = new SequenceGate(false)` 后发优先防乱序：计算中禁用主按钮显示「正在计算…」，成功显示「查看 N 本书」（允许查看 0 本），失败降级可点「查看结果」。
- **已生效条件标签条与清空保护（V08-06 / Q08）**：筛选按钮展示非默认筛选计数角标；有关键词、分类或非默认筛选时展示横向 chips 条，支持逐项点击 `✕` 移除，点击「清空条件」还原默认范围并**保留当前排序与网格/列表视图**。
- **书卡独立收藏书签与个人关系（V31 / V07）**：
  - 网格与列表书卡右上角均配独立书签按钮（`catchtap` 防冒泡进入详情），同名不同册按 `bookNo` 独立收藏并实时同步 Web 端；访客点击携带书目来意与 `returnUrl: '/pages/library/index'` 跳登录。
  - 卡片展示登录读者个人待办/排队/在手/我的书提示标；已下架/已珍藏书册明确展示「已结束」而非「0 人排队」；加载失败提供清晰空态重试入口。

### 4. 书籍详情、同条件翻册与精准阅读日志（`pages/book/` — V09–V11、V31、Q07、Q14、Q15）
- **同条件「上一本 / 下一本」翻册条（V09-07）**：从 `state/reading.ts` 读取来源标签与当前书库筛选/排序条件，调用 `fetchBookNeighbors(bookNo, query)`，有前后册时展示 `‹ 上一本 · 下一本 ›`，使用 `redirectTo` 平滑替换避免页面栈膨胀。
- **封面多图角标与无实拍放大抽屉（V10-01 / Q15）**：封面右下角常驻多图数量或放大角标；有实拍走 `wx.previewImage` 浏览全组高清图，无实拍打开大号封面预览抽屉。
- **Q14 简介排版、书况只读说明与长寄语定位（V09-04 / V10-01）**：有简介时自然呈现在书况上方，无简介不留空白；点击「书况 ⓘ」弹出只读说明抽屉（含放书人署名与可能变化提示）；放书人寄语超过 92 字在信纸卡内截断并提供「读完整寄语 ↓」，点击自动定位高亮日志第 1 条上架记录。
- **当前状态、已退出展示与排队头像预览（V10-02/03）**：持有人区明确区分「当前持有人 / 下架人 / 珍藏人」，已退出书册展示退出日期与下架原因/珍藏提示；排队入口展示前 4 位排队读者叠放手绘头像与 `+N` 溢出角标；完整队列抽屉显示总数、本人顺位、队首与本人「我」标，并按身份提供「我想读 / 退出排队（含 V12 二次确认）/ 查看邀请或进度 / 知道了」底部动作。
- **V11 精准阅读日志与 Q07 404 双出口**：接入共享 `buildJourneyLog` 渲染湖面丝带（含返程 `↩`）与精准起止日期时间线；缺失或非法单册号（404）同时提供「回到首页」与「去逛书库」双出口。

---

## 二、新增及修改的项目文件清单

> 严格保护项目红线：**未修改 `PRD/`、`原型/`、`技术方案/`、`frontend/web/` 下的任何文件**；P0 根目录保持整洁，PG 临时测试 schema 零残留。

| 分类 | 文件路径 | 说明 |
|---|---|---|
| 共享核心 | `packages/client-core/index.ts`, `packages/client-core/index.test.ts` | 新增 `LIBRARY_SORTS`、`validLibraryStatuses`、`normalizeDraftStatusForMode`、`libraryStatusOptionLabel`、`libraryModeOptionLabel`、`buildJourneyLog` 及 2 组 MP2 核心单测 |
| 新增状态 | `frontend/miniprogram/src/state/reading.ts` | 跨页网格/列表视图偏好与书库同条件阅读上下文状态管理 |
| 升级首页 | `frontend/miniprogram/src/pages/home/index.{json,ts,wxml,wxss}` | 接入 `reader-avatar`、我的城市、城市书单分页与防溢出、单册聚焦分支入口、换一批去重、登录态主按钮防误触 |
| 升级书库 | `frontend/miniprogram/src/pages/library/index.{ts,wxml,wxss}` | 水彩引导与随机选书、R10 双状态草稿/应用筛选面板、防乱序估数、条件 chips、书卡独立收藏与个人提示、7 分类一屏排布 |
| 升级详情 | `frontend/miniprogram/src/pages/book/index.{ts,wxml,wxss}` | 同条件上下翻册、大封面抽屉、Q14 简介与长寄语定位、书况说明抽屉、队列头像叠放、V11 精准起止与返程归并日志、404 双出口 |
| 联调衔接 | `frontend/miniprogram/src/account/auth/index.ts`, `pages/shelf/index.ts`, `account/reader/index.ts` | 书库访客收藏登录后回书库、书架与公开读者页进入详情写入来源上下文 |
| 自动化测试 | `frontend/miniprogram/tests/miniprogram.test.ts`, `backend/api/src/test/java/cn/shuyu/mp/Mp2DiscoveryAndR10IntegrationTest.java`, `backend/api/src/test/java/cn/shuyu/mp/MpCrossClientIntegrationTest.java`, `backend/api/src/test/java/cn/shuyu/mp/Mp1AccountAndAddressIntegrationTest.java`, `tests/miniprogram/run-mp2-e2e.mjs`, `tests/miniprogram/run-mp-e2e.mjs`, `package.json`, `frontend/miniprogram/package.json` | 新增 MP2 前端单测、Java MP2 全栈集成测试（并加固三组集成测试 `@DirtiesContext` + `maximum-pool-size=3` 连接池回收）、MP2 跨端 E2E + 5 组原型对照套件（`pnpm mp2:e2e`）、MP0 E2E 动态空闲端口分配 |
| 验收证据 | `docs/engineering/MP2.md`, `docs/engineering/evidence/mp2/*` | 本验收报告、5 组原型对照总图与 JSON 实测摘要 |

---

## 三、与原型的实际页面截图对照

> 说明：MP2 实测截图由 `tests/miniprogram/run-mp2-e2e.mjs` 驱动，连接**真实 Java 后端 `/mp/v1` + 隔离 PostgreSQL 真实数据**，使用编译后的 `dist/` 真实 WXSS（含 `shuyu-nav`、`book-cover`、`reader-avatar`、`status-badge` 及 Canvas 2D `map-engine.js`）在无头 Chrome 360 / 390 / 430 视口中渲染，并与离线原型 `原型/微信小程序/index.html` 实操截图 1:1 并排对照。

### 1. 五大核心视图总览对照（390×844）
![MP2 五视图原型与实现对照](evidence/mp2/mp2-visual-comparison.png)

### 2. 分项对照与多宽度适配结果
| 视图 | 原型基准（390px） | MP2 实现（390px） | 360 / 430 适配 | 核对结论 |
|---|---|---|---|---|
| **1. 书库默认网格** | [proto-library-grid-390.png](evidence/mp2/proto-library-grid-390.png) | [mp-library-grid-390.png](evidence/mp2/mp-library-grid-390.png) | [mp-library-grid-360.png](evidence/mp2/mp-library-grid-360.png) / [mp-library-grid-430.png](evidence/mp2/mp-library-grid-430.png) | 水彩湖面引导横幅 + 随机遇见按钮、7 分类一屏完整铺开、书卡立体书脊/独立书签/状态圆点与原型一致，零溢出 |
| **2. 书库搜索与列表视图** | [proto-library-list-390.png](evidence/mp2/proto-library-list-390.png) | [mp-library-list-390.png](evidence/mp2/mp-library-list-390.png) | 390 实测零溢出 | 输入「山茶」隐藏引导横幅（Q04）、条件 chips + 清空条件清晰、同名不同册独立展示与 2 行精准摘要无露头 |
| **3. R10 双状态筛选抽屉** | [proto-library-filter-390.png](evidence/mp2/proto-library-filter-390.png) | [mp-library-filter-390.png](evidence/mp2/mp-library-filter-390.png) | [mp-library-filter-360.png](evidence/mp2/mp-library-filter-360.png) | 「无人排队」紧随「流转中」之后并配专属说明文案、全量细分状态与实时估数按钮准确一致 |
| **4. 书籍详情与 V11 日志** | [proto-book-detail-390.png](evidence/mp2/proto-book-detail-390.png) | [mp-book-detail-390.png](evidence/mp2/mp-book-detail-390.png) | [mp-book-detail-360.png](evidence/mp2/mp-book-detail-360.png) / [mp-book-detail-430.png](evidence/mp2/mp-book-detail-430.png) | 封面角标、同条件上下翻册条、彩色光晕状态徽章、持有人与排队叠放头像、书况 ⓘ、邮戳信纸与湖面丝带日志层次一致 |
| **5. 首页城市书单态** | [proto-home-city-390.png](evidence/mp2/proto-home-city-390.png) | [mp-home-city-390.png](evidence/mp2/mp-home-city-390.png) | 390 实测零溢出 | 双叶品牌导航栏一行对齐、Canvas 2D 地形地图聚焦「杭州」、正在此地/曾经路过滚动区与底部按钮零遮挡 |

---

## 四、自动化测试与包体积验收结果

### 1. 测试执行总表
| 验证项 | 命令 | 结果 | 覆盖内容与指标 |
|---|---|---|---|
| **小程序静态门禁与单测** | `pnpm.cmd mp:check` | **通过** | Token/契约/隐私/V43 扫描 0 违规、`tsc --noEmit`（strict）0 错误、Vitest **22/22 通过**（16 `client-core` + 6 `miniprogram`） |
| **Web 与契约回归检查** | `pnpm.cmd check` | **通过** | 15 迁移校验通过、OpenAPI 双契约零漂移、Web `nuxt typecheck` 0 错误、`client-core` 16/16 通过 |
| **Java 后端全量单测与集成测试** | `mvnw.cmd -s ..\..\ops\maven-settings.xml -o -Dmaven.repo.local=..\..\.local\m2 verify` | **通过（21/21）** | 既有 18 项单测 + MP0/MP1 集成测试 + 新增 `Mp2DiscoveryAndR10IntegrationTest`（四主题/动态/个人 `/me/home`/城市书单/R10 五组筛选与估数一致性/4 排序/规范化搜名拒 ISBN/同条件 `neighbors` 与去重 `related`/严格随机/同名不同册独立收藏跨 Web 实时同步/404 `BOOK_NOT_FOUND`）全绿通过 |
| **MP2 跨端 E2E + 视觉验证** | `pnpm.cmd mp2:e2e` | **通过** | 隔离 PG + 真实 API + Nuxt Web + 编译后 `dist/` 全链路联调通过；5 组原型对照 + 10 组 360/390/430 视口全零横向溢出（详见 [mp2-e2e-summary.json](evidence/mp2/mp2-e2e-summary.json)） |
| **MP1 跨端 E2E 回归验证** | `pnpm.cmd mp1:e2e` | **通过** | 账号体系、个人资料跨端同步、地址管理默认顺延与 E10 换号隔离零回归通过 |
| **MP0 跨端 E2E 回归验证** | `pnpm.cmd mp:e2e` | **通过** | MP0-A/1/2/3/4 双向跨端交接与 Canvas 2D 性能（390px P50=16.7ms / P95=16.8ms）全部零回归通过 |
| **数据库与工作区洁净度** | `psql` & `git status` | **通过** | PG `test_mp%` 临时 schema 为 **0**；`PRD/`、`原型/`、`技术方案/`、`frontend/web/` 零改动 |

### 2. 分包体积审计（来源：`frontend/miniprogram/dist/bundle-report.json`）
| 分包 | 实测体积 | 限额 / 预警线 | 状态 |
|---|---|---|---|
| **主包（`main`）** | **614.07 KiB（0.600 MiB）** | 限额 2 MiB / 预警线 1.6 MiB | **通过**（较 MP1 增 36.46 KiB，仍在预警线 38% 以内） |
| 分包 `account` | 88.22 KiB（0.086 MiB） | 限额 2 MiB | **通过** |
| 分包 `publish` | 39.37 KiB（0.038 MiB） | 限额 2 MiB | **通过** |
| 分包 `flow` | 47.08 KiB（0.046 MiB） | 限额 2 MiB | **通过** |
| **全包总计** | **788.75 KiB（0.770 MiB）** | 远低于 20 MiB | **通过**（17 页面、5 组件） |

---

## 五、已发现及修复的问题清单

1. **匿名站点头像识别陷阱（`PublicCatalog.java`）**：源码核查发现匿名读者在 JDBC `getInt("avatar")` 下会返回 `0` 而非 `-1`，仅靠 `avatar < 0` 会误显示默认头像。已统一在 `buildJourneyLog`、首页及详情页中严格以 `!station.readerId` 判定匿名态（显式传 `anonymous: true` 与 `avatar: -1`）。
2. **访客在书库点收藏后的回跳落点**：修复 `account/auth/index.ts` 中 `action === 'save'` 固定跳书籍详情的问题——当 `returnUrl === '/pages/library/index'` 时，登录后自动收藏该册并 `switchTab` 返回书库保留原筛选状态。
3. **三组后端集成测试并发/连续运行连接池耗尽隐患**：在新增 `Mp2DiscoveryAndR10IntegrationTest` 后发现三组独立 `@DynamicPropertySource` 测试类默认各缓存 10 连接的 HikariCP 连接池，连续运行会耗尽本地 PG 连接槽。已为全部三组小程序集成测试统一补齐 `hikari.maximum-pool-size=3` 与 `@DirtiesContext(AFTER_CLASS)`，实现 21/21 稳定零泄露通过。
4. **人工审图捉住并修复的 2 处真实视觉问题**：
   - 首页城市书单 `.town-scroll` 补齐 `overflow-y: auto; overflow-x: hidden;`，消除条目溢出遮挡底部「查看全部图书 →」按钮的问题；
   - 书库分类条 `.cat-row` / `.cat-pill` 微调内边距与等分布局，使 7 个分类在 390px 屏幕一屏完整呈现无需横滑。
5. **MP0 回归脚本端口撞车加固**：将 `tests/miniprogram/run-mp-e2e.mjs` 改为动态分配本地空闲端口，避免与宿主机已有 18180/3100 常驻服务冲突。

---

## 六、未完成阻断项与下一阶段 MP3 建议

### 1. 模拟范围与外部阻断项（延续至真机与预发环境就绪）
- 本阶段本地联调继续采用 `local` profile 的 `wx_stub` 替身与无头 Chrome 视觉渲染适配器连接真实 `/mp/v1`；**微信开发者工具导入预览、真实微信分享卡片冷启（含参数校验与 404 回退）、真实微信 AppID `jscode2session` 授权、独立 HTTPS 预发域名以及 iOS/Android 真机手势/滚动/安全区实测**仍为最终阶段签收与上线阻断项。

### 2. 下一阶段 MP3（放书、补书、编辑与排队）开发建议
对照《04_书屿微信小程序开发技术方案.md》§10，MP3 将聚焦 **V12–V13、V23–V26、Q02、Q05、Q10–Q13**：
1. **独立放书页（`publish/form`）与书目提取全流程**：完善微信扫一扫 ISBN 识别与手填校验、三态结果（命中/部分命中/未查到，支持保留已填并清旧书目信息）、覆盖写确认与防覆盖策略（Q10/Q11）、省市两级联动（区分地区失败锁提交与直辖市）、多图上传（最多 5 张，独立压缩与单项失败可重试/删除、封面序位调整）及 `requestId` 幂等提交保护。
2. **普通放书与补书回跳隔离（Q05）**：严格隔离普通放书（成功后跳新书详情）与补书放书（仅从资格阻塞引导进入，成功后返回原目标书页且**仍需用户手动确认**才加入排队，离开补书流或切换账号自动清理补书意图但保留同账号未提交草稿）。
3. **单册编辑页（`publish/edit`）与权限守卫**：仅原放书人可见可编辑，锁定不可改字段（书名/作者/ISBN/模式/首站城市等），支持修改书况、寄语与实拍增删排序，校验空改动与联系词拦截。
4. **排队闭环与资格阻塞（V12–V13）**：完善名额占满（`FULL`）、首次放书（`FIRST_BOOK`）、主动下架宽限暂停（`PAUSED`）、珍藏负余额（`NEGATIVE`）四种服务端阻塞态引导与跨端 Web/小程序实时排位一致性验证。
