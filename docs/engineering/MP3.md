# 书屿（Shuyu）微信小程序 MP3 阶段验收报告

> **阶段定位**：MP3 —— 放书、补书、编辑与排队（依据《04_书屿微信小程序开发技术方案.md》第 10 章及 PRD V12–V13、V24–V26、Q05、Q10–Q13）  
> **验收日期**：2026-12-21  
> **技术路线**：方案 A —— 微信原生小程序（WXML / WXSS / TypeScript Strict / 原生组件 / 原生分包），零 WebView 套壳，复用 Spring Boot `/mp/v1` 业务服务与 PostgreSQL 数据库  
> **阶段验收分级结论**：**MP3 全部研发、跨端业务联调、静态门禁、单元/集成测试、跨端 E2E 及 5 组核心视图原型视觉对照均已在本机通过验证；因本机仍缺少微信开发者工具、真实微信 AppID/AppSecret、独立 HTTPS 预发域名及 iOS/Android 真机，真实微信扫码（`wx.scanCode`）、相机/相册选图压缩与双平台真机实测继续作为阶段最终签收与上线阻断项明确保留。**

---

## 一、实际完成的功能清单（对齐技术方案与 PRD）

### 1. 共享校验、封面优先级与草稿孤儿图治理（`packages/client-core` & `state/draft.ts`）
- 扩展 `packages/client-core/index.ts`（零运行时依赖纯函数）：
  - `MAX_BOOK_PHOTOS = 3`（与后端 `Publishing.java` 及 PRD V24 严格保持 3 张实物照上限一致）；
  - `codePointLength(raw)`：按 Unicode 码点计数（等价 Java `String.codePointCount`），确保放书寄语 `5–500` 字与「其他书况说明」`1–50` 字边界精确一致（V24-11）；
  - `validateBookPublicText` & `validatePublishDraft`：严格按 PRD V24 字段顺序逐项校验（上传中/失败图片 → ISBN 10/13 位校验 → 书名剥离《》非空与公开词 → 作者非空与公开词 → 出版社公开词 → 四位出版年份 → 分类 → 地区加载完成与省市必填 → 流转方式 → 书况互斥与隐藏说明隔离 → 寄语字数与联系方式/违规词拦截）；
  - `describeCoverPreview`（严格落实 V25 封面优先级说明：首张实拍 > 匹配书目图 > 书名排版封面 > 缺省自动生成）与 `blockTitle`（统一 `FIRST_BOOK` / `PAUSED` / `NEGATIVE` / `FULL` 四类排队阻塞标题）。
- 增强 `frontend/miniprogram/src/state/draft.ts`：新增 `hasDraftContent()` 与 `collectUploadedDraftAssetIds()`，支撑放书取消时自动调用 `DELETE /mp/v1/media/{assetId}` 清理未提交的孤儿上传图片，同时保持账号代次 `epoch` 变化即刻清草稿。

### 2. 独立放书页与 ISBN / 多图 / 补书全流程（`publish/form/` — V24 / V25 / V13 / Q05）
- **来源承接与草稿保留策略（V24 / Q05）**：
  - 顶部导航 `components/shuyu-nav/index.ts` 按当前入口透传 `?source=home|library|shelf|me`；独立放书页动态展示返回来源名称，页头不重复显示放书按钮。
  - 常规入口进入自动清理残留的旧补书目标，但保留同账号本次会话草稿；页首返回与底部「返回 `<来源>`，保留本次填写」保留草稿；底部「取消」经确认后丢弃草稿、批量清理未提交的已传孤儿图片并清除补书意图。
- **V25 ISBN 提取与迟到结果防覆盖**：
  - 空白时禁用「查询并填入」，支持 ISBN 输入框回车触发查询与扫码入口（识别失败/拒权均保留已填表单并给出行内引导）；
  - 查询中（`lookingUp`）若用户开始手填书名、作者、出版信息或分类，立即作废在途 `lookupGate` 并播报「已保留手填内容，需要时可重新查询。」（V25-03）；
  - 精准区分完整命中（松绿提示「已填入书目信息，请核对后上架。」）、仅书名缺作者（琥珀提示「已填入书名，请补充作者并核对其他信息。」且不清空已手填作者）、合法号无结果、查询超时/失败四态反馈；换号自动清理旧匹配封面与未手改自动填入字段；
  - 顶部实时封面预览卡随实拍、书目 `coverKey` 与书名实时更新状态与文案。
- **出发城市地区恢复、3 张实拍与幂等提交（V24 / V13）**：
  - 地区表加载失败时明确提示、锁定提交并提供「重新加载地区」按钮；选省清旧市、唯一市（直辖市等）自动选中（V24-04）；
  - 实物照片最多 3 张，上传中禁用选图/删图/设封面/提交，单张失败支持点击原地重试或移除，支持点击全屏预览与首张设封面；
  - 校验出错时高亮对应输入框边框（若年份/出版社在折叠区则自动展开）；同一表单保持稳定 `requestId`，超时点击「核对并重试」不产生重复实体书；
  - **V13 补书精准落点**：想读补书上架新书 B 后实时核查目标书 A，仍在流转则带 `autoAction=join` 回到 A 重新走 V12 实时核对（绝不自动占位），已退出则留在 B 并解释；受邀补书通过 `fetchTransfer(cycleId)` 校验原邀请是否仍在 `INVITED` 态，仍有效则回到原交接页（绝不自动接受、不重置 48 小时），已失效则留在 B 并提示。

### 3. 单册编辑页与原放书人权限守卫（`publish/edit/` — V26）
- **原放书人未抹除权限守卫**：页面加载并发核对 `fetchBook` 与 `fetchBookRelations`，仅 `published === true` 且首站 `readerId === selfId` 允许编辑；非原放书人或已匿名抹除访问展示清晰无权态，服务端同步守卫 `403 EDIT_FORBIDDEN`。
- **锁定书目只读呈现**：展示实时封面预览、永久单册编号、模式及「已锁定书目信息」（出发城市、上架书况、ISBN 与锁定说明），杜绝误以为可改书况或模式。
- **寄语与实拍编辑及孤儿图清理**：最多 3 张实拍支持新增、预览、设封面、移除、上传锁定与失败重试；寄语按码点实时计数并走共享 `validateBookPublicText`；无实质改动时直接提示「内容未发生变化」返回；取消或未保存离页自动调用 `discardUploadedPhoto` 清理本次新上传的孤儿图片，绝不误删原图。

### 4. 排队实时资格复核、四类阻塞与防绕过退出（`pages/book/` — V12 / V13）
- 新增 `openFreshQueueSheet('join' | 'leave')`：点击「我想读」、队列抽屉动作或补书回跳 `autoAction=join` 时，**先实时拉取最新 `fetchBook` 与 `fetchBookContext`**，消除停留期间状态漂移（V12-03/05/07）。
- 完整支持四类服务端阻塞态：
  - `FIRST_BOOK`（「先放一本书」）与 `PAUSED`（「排队资格已暂停」，含北京时间宽限截止时间）引导「去放一本书」走补书分支；
  - `NEGATIVE`（「珍藏资格不足」）引导前往书架「我的书」亲自传出自己上架的漂流书；
  - `FULL`（「想读名额已满」）引导前往书架「我想读的」管理占额；
  - 彻底覆盖 V12-03 场景（主动下架最后一册且珍藏余额为负，补书回跳后重新核对出 `NEGATIVE` 阻断，不误弹邮费确认框）。
- **V12-07 防邀请绕过**：执行退出排队前先实时复核 `action === 'POSITION'`；若读者已被持有人选中邀请，立即拦截普通退出、提示前往交接页处理并刷新详情。
- 详情页「编辑寄语与实拍」入口同步按 V26 核验首站 `readerId === selfId`，原放书人抹除痕迹后自动隐藏编辑入口。

---

## 二、新增及修改的项目文件清单

> 严格保护项目红线：**未修改 `PRD/`、`原型/`、`技术方案/`、`frontend/web/` 下的任何文件**；P0 根目录保持整洁，PG 临时测试 schema 零残留。

| 分类 | 文件路径 | 说明 |
|---|---|---|
| 共享核心 | `packages/client-core/index.ts`, `packages/client-core/index.test.ts` | 新增 `MAX_BOOK_PHOTOS`、`codePointLength`、`blockTitle`、`describeCoverPreview`、`validateBookPublicText`、`validatePublishDraft` 及 2 组 MP3 核心单测 |
| 状态与导航 | `frontend/miniprogram/src/state/draft.ts`, `frontend/miniprogram/src/components/shuyu-nav/index.ts` | 新增 `hasDraftContent` / `collectUploadedDraftAssetIds`、导航栏放书入口来源透传 |
| 升级放书页 | `frontend/miniprogram/src/publish/form/index.{ts,wxml,wxss}` | V24/V25/V13 ISBN 三态与手填作废、实时封面优先级提示、地区失败锁提交重试、3 实拍上传锁定与失败重试、字段高亮顺序校验、补书与受邀复核回跳 |
| 升级编辑页 | `frontend/miniprogram/src/publish/edit/index.{json,ts,wxml,wxss}` | V26 原放书人未抹除守卫、锁定书目只读区、3 实拍失败重试、空改动检测、取消/离页清理未保存孤儿图 |
| 升级详情排队 | `frontend/miniprogram/src/pages/book/index.{ts,wxml}` | V12/V13 打开前实时核对、四类阻塞精准标题与书架落点、V12-07 受邀防绕过拦截、V26 编辑入口首站署名校验 |
| 自动化测试 | `frontend/miniprogram/tests/miniprogram.test.ts`, `backend/api/src/test/java/cn/shuyu/mp/Mp3PublishEditAndQueueIntegrationTest.java`, `tests/miniprogram/run-mp3-e2e.mjs`, `package.json`, `frontend/miniprogram/package.json` | MP3 草稿单测、Java MP3 全栈集成测试、MP3 跨端 E2E 与 5 组原型对照套件（`pnpm mp3:e2e`） |
| 验收证据 | `docs/engineering/MP3.md`, `docs/engineering/evidence/mp3/*` | 本验收报告、5 组原型对照总图与 JSON 实测摘要 |

---

## 三、与原型的实际页面截图对照

> 说明：MP3 实测截图由 `tests/miniprogram/run-mp3-e2e.mjs` 驱动，连接**真实 Java 后端 `/mp/v1` + 隔离 PostgreSQL 真实放书/编辑/排队数据**，使用编译后的 `dist/` 真实 WXSS 在无头 Chrome 360 / 390 / 430 视口中渲染，并与离线原型 `原型/微信小程序/index.html` 实操截图 1:1 并排对照。

### 1. 五大核心视图总览对照（390×844）
![MP3 五视图原型与实现对照](evidence/mp3/mp3-visual-comparison.png)

### 2. 分项对照与多宽度适配结果
| 视图 | 原型基准（390px） | MP3 实现（390px） | 360 / 430 适配 | 核对结论 |
|---|---|---|---|---|
| **1. 独立放书页（初始表单）** | [proto-publish-new-390.png](evidence/mp3/proto-publish-new-390.png) | [mp-publish-new-390.png](evidence/mp3/mp-publish-new-390.png) | [mp-publish-new-360.png](evidence/mp3/mp-publish-new-360.png) / [mp-publish-new-430.png](evidence/mp3/mp-publish-new-430.png) | 水彩地形顶卡、实时封套预览、ISBN 扫码与禁用查询态、书名/作者/分类及底部固定双按钮层次一致，零溢出 |
| **2. 独立放书页（V13 补书态）** | [proto-publish-supplement-390.png](evidence/mp3/proto-publish-supplement-390.png) | [mp-publish-supplement-390.png](evidence/mp3/mp-publish-supplement-390.png) | 390 实测零溢出 | 实时生成《冬牧场》排版封面、浅绿补书提示条（不自动占位）、ISBN 回填松绿提示清晰协调 |
| **3. 单册编辑页（V26）** | [proto-edit-book-390.png](evidence/mp3/proto-edit-book-390.png) | [mp-edit-book-390.png](evidence/mp3/mp-edit-book-390.png) | [mp-edit-book-360.png](evidence/mp3/mp-edit-book-360.png) | 实拍首图预览、永久编号、只读锁定信息卡、3 格实物照（封面/设为封面/计数）与寄语字数清晰无溢出 |
| **4. 详情「加入想读队列」抽屉** | [proto-book-join-sheet-390.png](evidence/mp3/proto-book-join-sheet-390.png) | [mp-book-join-sheet-390.png](evidence/mp3/mp-book-join-sheet-390.png) | 390 实测零溢出 | 目标书封与编号卡、顺位与占额浅绿提示框、邮费协商说明及取消/确认加入双按钮与原型高度一致 |
| **5. 详情「先放一本书」阻塞抽屉** | [proto-book-block-sheet-390.png](evidence/mp3/proto-book-block-sheet-390.png) | [mp-book-block-sheet-390.png](evidence/mp3/mp-book-block-sheet-390.png) | [mp-book-block-sheet-360.png](evidence/mp3/mp-book-block-sheet-360.png) | 暖黄资格说明卡、补书后仍需确认提示及「去放一本书」主按钮触控清晰，零溢出 |

---

## 四、自动化测试与包体积验收结果

### 1. 测试执行总表
| 验证项 | 命令 | 结果 | 覆盖内容与指标 |
|---|---|---|---|
| **小程序静态门禁与单测** | `pnpm.cmd mp:check` | **通过** | Token/契约/隐私/V43 扫描 0 违规、`tsc --noEmit`（strict）0 错误、Vitest **25/25 通过**（18 `client-core` + 7 `miniprogram`） |
| **Web 与契约回归检查** | `pnpm.cmd check` | **通过** | 15 迁移校验、OpenAPI 双契约零漂移、Web `nuxt typecheck` 0 错误、`client-core` 18/18 通过 |
| **Java 后端全量单测与集成测试** | `mvnw.cmd -s ..\..\ops\maven-settings.xml -o -Dmaven.repo.local=..\..\.local\m2 verify` | **通过（22/22）** | 既有 18 项单测 + MP0/MP1/MP2 + 新增 `Mp3PublishEditAndQueueIntegrationTest`（V24 边界 4 字/联系方式/4 图拒绝、孤儿图清理、《》剥离、`requestId` 幂等、同 ISBN 独立编号、V26 编辑权限 403 与跨 Web 同步、V12 `FIRST_BOOK`/`FULL`/`PAUSED` 阻塞与补书恢复、幂等入队、退队顺位重排与 V12-07 受邀防绕过 409）全绿通过 |
| **MP3 跨端 E2E + 视觉验证** | `pnpm.cmd mp3:e2e` | **通过** | 真实隔离 PG + API + Nuxt Web + 编译后 `dist/` 全链路联调（`FIRST_BOOK` 拦截 → 上传真实 JPEG 并补书 → `requestId` 幂等重放 → 回到原书入队 → Web 同步验证新书、编辑与排位 → 第三方编辑 403 → 退出排队同步 Web）；9 个 360/390/430 视口全零溢出（详见 [mp3-e2e-summary.json](evidence/mp3/mp3-e2e-summary.json)） |
| **MP0 / MP1 / MP2 跨端回归** | `pnpm.cmd mp2:e2e` & `mp1:e2e` & `mp:e2e` | **通过** | 全部零回归通过（390px Canvas P50=16.7ms / P95=16.8ms） |
| **数据库与工作区洁净度** | `psql` & `Get-ChildItem` | **通过** | PG `test_mp%` 临时 schema 为 **0**；P0 根目录整洁，`PRD/`、`原型/`、`技术方案/`、`frontend/web/` 均未改动 |

### 2. 分包体积审计（来源：`frontend/miniprogram/dist/bundle-report.json`）
| 分包 | 实测体积 | 限额 / 预警线 | 状态 |
|---|---|---|---|
| **主包（`main`）** | **621.89 KiB（0.607 MiB）** | 限额 2 MiB / 预警线 1.6 MiB | **通过**（占预警线 38%） |
| 分包 `account` | 88.22 KiB（0.086 MiB） | 限额 2 MiB | **通过** |
| 分包 `publish` | **58.69 KiB（0.057 MiB）** | 限额 2 MiB | **通过**（较 MP2 增 19.32 KiB，含完整放书与单册编辑页） |
| 分包 `flow` | 47.08 KiB（0.046 MiB） | 限额 2 MiB | **通过** |
| **全包总计** | **815.89 KiB（0.797 MiB）** | 远低于 20 MiB | **通过**（17 页面、5 组件） |

---

## 五、已发现及修复的问题清单

1. **实物照片上限核准为 3 张**：核查后端 `Publishing.java` 与 PRD V24 明确单册最多附 3 张实物照（第 4 张返回 422），已将共享常量 `MAX_BOOK_PHOTOS = 3` 与放书/编辑页完全统一，并补齐 4 图拒绝集成测试。
2. **放书/编辑页取消孤儿图片泄漏治理**：先前取消放书或编辑未清理已上传的临时图片，现已接入 `collectUploadedDraftAssetIds()` 与 `discardUnsavedPhotos()`，取消或未保存离页自动调用 `DELETE /mp/v1/media/{id}` 回收后端暂存且绝不误删原已发布照片。
3. **排队打开前实时复核与 V12-07 受邀防绕过**：补齐点击「我想读」「退出排队」及补书回跳前的实时 `fetchBook` + `fetchBookContext` 复核，彻底堵住停留期间状态变化与受邀后误走普通退出通道的问题。
4. **审图精修 `.isbn-status.isbn-tone-*` 样式权重**：首轮审图发现 `.isbn-status` 后置声明覆盖了 `.isbn-tone-ok` 的松绿色，已调整为 `.isbn-status.isbn-tone-ok` 精确生效并复测确认。

---

## 六、未完成阻断项与下一阶段 MP4 建议

### 1. 模拟范围与外部阻断项（延续至真机与预发环境就绪）
- 本阶段本地联调继续使用隔离 `local` profile 的 `wx_stub` 替身、本地 JPEG 字节上传及无头 Chrome 视觉渲染验证（真实连接 Spring Boot `/mp/v1` 和隔离 PostgreSQL）。
- **尚未验证项（阶段最终签收与上线阻断项）**：微信开发者工具编译预览、真实微信扫码（`wx.scanCode`）与系统相册/相机压缩上传（`wx.chooseMedia`/`wx.compressImage`）、真实 AppID `jscode2session`、独立 HTTPS 预发域名以及 iOS/Android 真机键盘遮挡与安全区实测。

### 2. 下一阶段 MP4（漂流交接、签收、再传及历史书架）开发建议
对照《04_书屿微信小程序开发技术方案.md》§10，MP4 将聚焦 **V27–V31、V33–V38、E04/E06/E07**：
1. **我的书架四栏完整化（`pages/shelf/` — V27–V31）**：落地「我的书 / 我想读的 / 曾经接过 / 我的收藏」四栏完整卡片信息、视图偏好同步（与书库共享 `preferredView`）、待办置顶与快捷动作、「我的书」珍藏资格与宽限/负余额提示、「我想读的」实时顺位与退出排队、「曾经接过」历史记录（含未读新进展标记 `unseen`、定位「我的一站 / 最新一站」及已读回写 `/mp/v1/me/history/{no}/seen`）、「我的收藏」取消收藏与空态引导。
2. **选人发起与漂流交接全链路（`flow/select/` & `flow/detail/` — V33–V37）**：完善跳过读者（保持原顺位）、48 小时邀请倒计时与接受/放弃/撤回、5 天未寄出超期收书人「继续等待 / 放弃退出」与反悔退出、快递填单（24 小时可手动签收、15 天自动签收、签收前改单号）与当面交付（立即签收）、签收成功触发珍藏资格精确结算（仅本人上架本人传出漂流书签收 +1，转传/借阅/归还不加）。
3. **读完再传闭环（V38）**：读完确认（`finishReading`）释放可传递状态、转传给下一位并验证原放书人与中转持有人各自的资格结算边界。
