# 书屿（Shuyu）微信小程序 MP0 阶段验收报告

> **阶段定位**：MP0 —— 工程建设及关键技术验证（依据《04_书屿微信小程序开发技术方案.md》第 10 章）  
> **验收日期**：2026-12-21  
> **技术路线**：方案 A —— 微信原生小程序（WXML / WXSS / TypeScript Strict / 原生组件 / Canvas 2D / 原生分包），零 WebView 套壳，接入现有 pnpm workspace 与 Spring Boot 后端服务  
> **阶段验收分级结论**：**本机研发、静态门禁、Java 后端全栈集成、跨端业务一致性及桌面浏览器视觉/Canvas 2D 性能验证已全部通过；因当前本机缺少微信开发者工具、真实微信 AppID/AppSecret、独立 HTTPS 预发域名及 iOS/Android 真机，真实微信平台登录与双平台真机实测尚未执行，列为 MP0 最终签收与进入真机验收的外部阻断项。**

---

## 一、实际完成的功能清单

### 1. MP0-A 工程基础与后端隔离
- **原生小程序工程落地**：在 `shuyu/frontend/miniprogram/` 建立微信原生小程序工程，正式接入根目录 `pnpm-workspace.yaml`，严格遵守《04_书屿微信小程序开发技术方案.md》方案 A（不引入 uni-app / Taro / Flutter，不使用 WebView 套壳）。
- **构建、检查与包体审计链**：
  - `scripts/gen-tokens.mjs`：直接从 `packages/design/tokens.json` 单一真源生成 `src/styles/tokens.wxss`，并与 Web 共享色板与语义变量。
  - `scripts/build.mjs`：使用 `esbuild` 将 TypeScript 编译为微信小程序 CommonJS 产物输出至 `dist/`，将 `@shuyu/client-core` 单次打包为 `dist/shared/client-core.js` 并自动重写各页面/分包相对路径引用；校验页面四件套（`.js/.json/.wxml/.wxss`）完整性；输出分包体积报告 `dist/bundle-report.json`（主包警戒线 1.6 MiB、单分包 2 MiB，支持 `--release` 发布模式）。
  - `scripts/check.mjs`：串行执行契约一致性、Token 同步校验、V43 原型体验工具禁入扫描、生产源码隐私硬编码扫描、分包互引与外部包引用扫描、`tsc --noEmit` 严格类型检查、Vitest 单元测试与完整 `build`。
  - `scripts/OptimizeAssets.java`：将 Web 端 2.03 MiB 视觉资源压缩优化为 **337 KiB**（含 `relief.jpg`、`lake.jpg`、`covers1.jpg`、`portraits.jpg` 及 8 张 72×72 PNG TabBar 图标）。
- **后端 `/mp/v1` 独立入口与双安全链**：
  - 新增 Flyway 迁移 `V015__miniprogram_auth.sql` 并同步校验摘要至 `ops/release/migrations.json`（15 个迁移全部通过 `ops/release/check.mjs`）。
  - 新增 `@Order(1)` 无状态 Bearer 安全链（仅允许白名单方法与路径，拒绝 Cookie / Basic / PATCH，失效令牌显式返回 `401 SESSION_INVALID`）；原有 Web `/api/v1`（Cookie `SHUYU` + CSRF）标为 `@Order(2)` 原样保留。
  - 抽取 `AccountService` 供 Web 与小程序共同复用注册、登录、密码策略与频率限制；新增微信身份解析器 `WechatIdentityResolver`、无状态会话与绑定轮换服务 `MpSessionService`、认证控制器 `MpAuthController` 与小程序兼容层 `MpCompatController`。
  - 将 11 个既有业务 Controller 挂载扩展至 `{"/api/v1", "/mp/v1"}`，100% 复用既有 Spring Boot 领域服务与数据库。
  - 修正 `Deadlines.java`（超时扫描覆盖 `/mp/v1/`）与 `ApiProblem.java`（请求追踪日志与 `413 IMAGE_TOO_LARGE` 统一映射）。
  - 新增小程序独立网关白名单配置模板 `ops/release/gateway-mp.conf`。

### 2. MP0-1 首页技术样板（`pages/home/`）
- **原生 Canvas 2D 漂流海图引擎**（`src/pages/home/map-engine.ts`）：
  - 原生绘制水彩地形底图（`relief.jpg`）、全国背景城市节点、二次贝塞尔弧线航路（与 Web `@shuyu/client-core` 公式统一，去程/返程双向分拱）、虚线未航段与实线已航段、动态纸船航行位置与朝向、城市气泡胶囊及点击命中热区（`HitTarget`）。
  - 完整处理单城市原地波纹动画、苏杭等短路线弧线与标签防重、借阅模式返程（`kind === 'RETURN'`）独立航段与方向标识。
- **自动轮播与交互控制**：
  - `PlaybackController` 实现自动沿航线航行，单册航程结束后自动切换下一本并同步底部漂流动态条；支持切后台、弹窗、拖图、缩放、手动暂停等阻塞源独立管理（拖图停船、松手恢复且不覆盖手动暂停态）。
  - 实现单指拖图、双指捏合缩放、按钮放大/缩小/复位全景、点击站点定位旅程、点击城市展开城市书单、故事卡片手势上拉/下拉收展、四主题切换（漂流现场 / 新书出发 / 等你接力 / 漂流足迹）与「随风漂流」。

### 3. MP0-2 书籍详情技术样板（`pages/book/` + `account/auth/`）
- 单册详情页完整接入 `/mp/v1/books/{bookNo}` 与登录态 `/mp/v1/me/books/{bookNo}/context`，支持 `onShareAppMessage` 公开分享卡片进入与冷启动 `scene` / query 解析。
- 验证已有 Web 账号绑定微信身份：通过 `POST /mp/v1/auth/wechat/exchange` 换取 5 分钟一次性绑定票据，经账号密码校验后调用 `POST /mp/v1/auth/wechat/bind` 原子写入 `wechat_identity` 并轮换会话令牌（旧令牌立即作废）；双唯一键 `(app_id, open_id)` 与 `(app_id, reader_id)` 分别拦下 `409 WECHAT_ALREADY_BOUND` 与 `409 READER_ALREADY_BOUND`，防止账号与书架分裂。
- 完整支持同名同 ISBN 不同实体册独立编号（`bookNo`）隔离、队列查看、收藏切换、想读排队、首次排队缺书引导补书及补书完成后自动回跳原册（不自动占座，仍需确认）。

### 4. MP0-3 放书技术样板（`publish/form/` + `publish/edit/`）
- 独立放书页：ISBN 手填与扫码（`wx.scanCode` 适配与失败降级手填）及 `/mp/v1/editions/lookup` 书目提取（书名/作者始终可手动修改）。
- 省市二级联动（真实读取 `/mp/v1/regions`）、流转方式单选（漂流 / 借阅，上架后不可切换）、书况多选与说明、寄语输入。
- 图片选择（最多 3 张）、`wx.compressImage` 客户端压缩、支持原始二进制 `POST /mp/v1/media` 与 `wx.uploadFile` multipart `POST /mp/v1/media/upload` 双通道上传；保留本地 `tempFilePath` 预览未绑定图片、单张失败原位重试、设为封面调序与删除清理。
- 持久化表单草稿与固定 `requestId` 幂等提交：重复提交同一 `requestId` 返回同一 `bookNo` 不产生重复实体册；支持 `POST /mp/v1/books/{bookNo}/edit` 编辑寄语与图片顺序；严格区分普通放书（成功后进入新册详情）与补书放书（成功后返回原目标册详情）。

### 5. MP0-4 交接技术样板（`flow/select/` + `flow/detail/` + `flow/delivery/`）
- 完整实现选读者发邀、受邀回应（选收件地址 / 放弃退出）、持有人交付登记（快递单号校验 / 当面交付）及更正交付方式（`POST /mp/v1/legs/{leg}/delivery/edit`）、收书人签收（面交立即可签、快递 24h 后手动签收、15 天自动签收）、超 5 天等待与反悔退出、读完再传、借阅返程与归还地址变更及逐条知悉。
- 严格隐私防护：`flow/detail` 在 `onShow` 立即遮罩旧地址与运单号，仅在服务端复验当前用户仍为本程参与方且交接未关闭后重新渲染；第三人访问返回 `403 NOT_PARTICIPANT`，已结单回访返回 `409` 且地址关闭；旧交付 `revision` 签收返回 `409`。
- 已跨 Web 端与小程序端完成双向全流程闭环实测，确认双方看到的实体书编号、交接编号、交付记录、地址权限、名额与珍藏资格结算完全一致。

### 6. 提前就位的原生工程基础页面与组件
除 MP0-1~4 核心样板外，已在主包及分包中搭建 4 个公共原生组件（`shuyu-nav`、`book-cover`、`status-badge`、`empty-state`）与其余 5 个基础壳/联调页面（`pages/library`、`pages/shelf`、`pages/me`、`account/addresses`、`account/address-edit`、`account/guide`），共 **14 个页面、4 个组件**，为 MP1–MP6 持续演进提供统一框架。

---

## 二、新增及修改的项目文件清单

> 严守项目交接纪律：**未修改 `PRD/`、`原型/`、`技术方案/`、`frontend/web/` 下的任何文件**；所有代码与工程文件统一归入 `shuyu/`，保持 P0 根目录整洁。

### 1. 后端新增与修改（`shuyu/backend/api/`）
| 分类 | 文件路径 | 说明 |
|---|---|---|
| 新增迁移 | `backend/api/src/main/resources/db/migration/V015__miniprogram_auth.sql` | 建表 `wechat_identity`、`mp_session`、`mp_binding_ticket` 及双唯一索引 |
| 新增服务 | `backend/api/src/main/java/cn/shuyu/identity/AccountService.java` | 从 Web 认证抽离的共享账号注册/登录/频率限制服务 |
| 新增模块 | `backend/api/src/main/java/cn/shuyu/mp/WechatIdentityResolver.java` | 微信 `jscode2session` 解析器 + 仅限 `local` 的显式 `wx_stub:` 测试替身 |
| 新增模块 | `backend/api/src/main/java/cn/shuyu/mp/MpSessionService.java` | 256-bit 随机令牌 SHA-256 存库、24h 会话、5m 绑定票据与原子绑定轮换 |
| 新增模块 | `backend/api/src/main/java/cn/shuyu/mp/MpAuthController.java` | `/mp/v1/session` 与 `/mp/v1/auth/*`（exchange/login/register/bind/logout） |
| 新增模块 | `backend/api/src/main/java/cn/shuyu/mp/MpCompatController.java` | 4 个 `POST .../edit` 别名 + `POST /mp/v1/media/upload` multipart 上传 |
| 新增测试 | `backend/api/src/test/java/cn/shuyu/mp/MpCrossClientIntegrationTest.java` | 真实 Tomcat + 隔离 PostgreSQL schema 跨端全栈集成测试 |
| 修改安全/Filter | `backend/api/src/main/java/cn/shuyu/WebSecurity.java` | 新增 `@Order(1) miniprogramSecurity` Bearer 无状态安全链 |
| 修改安全/Filter | `backend/api/src/main/java/cn/shuyu/ApiProblem.java` | 扩展 `/mp/v1/` 日志与指标、`reject` 公开、`MaxUploadSizeExceededException` 413 映射 |
| 修改 Filter | `backend/api/src/main/java/cn/shuyu/circulation/Deadlines.java` | `DeadlineCheck` 路由正则覆盖 `/(api\|mp)/v1/...` |
| 修改认证 | `backend/api/src/main/java/cn/shuyu/identity/AuthController.java` | 委托 `AccountService`，保持 Web `/api/v1` 行为零变化 |
| 扩展路由复用 | `BookController`, `DiscoveryController`, `BookmarkController`, `AddressController`, `ProfileController`, `Publishing`, `MediaController`, `Editions`, `FlowController`, `TrailController`, `ArchiveController` | `@RequestMapping({"/api/v1", "/mp/v1"})` 共享全部业务控制器；`MediaController` 抽离 `storeBytes` |
| 修改配置 | `backend/api/src/main/resources/application.yml` | 配置 `spring.servlet.multipart`（6MB 上限）与 `shuyu.mp.wechat.*` 配置项 |

### 2. 共享契约、纯函数包与基础设施（`shuyu/packages/` & `shuyu/ops/`）
| 分类 | 文件路径 | 说明 |
|---|---|---|
| 新增契约 | `packages/contracts/miniprogram.yaml` | `/mp/v1` OpenAPI 3.1 规范 |
| 新增生成类型 | `packages/contracts/generated/miniprogram.d.ts` | 由 `generate.mjs` 生成的严格 TS 契约类型 |
| 修改契约脚本 | `packages/contracts/generate.mjs`, `packages/contracts/package.json` | 双契约校验与 `"./miniprogram"` 导出 |
| 修改纯函数包 | `packages/client-core/index.ts`, `packages/client-core/index.test.ts` | 新增小程序类型导出及跨端地图投影/航线/小船/装帧/地址/敏感词校验纯函数（11 个测试全过） |
| 新增网关配置 | `ops/release/gateway-mp.conf` | 小程序 `/mp/v1` 独立反向代理白名单（不含 Cookie 透传、禁止 PATCH） |
| 修改发布校验 | `ops/release/migrations.json` | 登记 `V015__miniprogram_auth.sql` LF SHA-256 校验和 |
| 修改工作区配置 | `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, `.gitignore` | 注册 `frontend/miniprogram`、`mp:check`/`mp:build`/`mp:e2e` 脚本、忽略 `dist/` 与私有配置 |

### 3. 微信原生小程序工程（`shuyu/frontend/miniprogram/`）与测试证据
- 工程配置与工具：`package.json`、`tsconfig.json`、`project.config.json`、`scripts/{build.mjs,check.mjs,gen-tokens.mjs,OptimizeAssets.java}`、`tests/miniprogram.test.ts`。
- 源码目录 `src/`：全局配置 `app.{json,ts,wxss}`、`sitemap.json`、`styles/tokens.wxss`、优化静态资源 `assets/*`、平台适配 `platform/{env,runtime}.ts`、状态层 `state/{session,intent,draft,query}.ts`、服务层 `services/{api,auth,home,books,publish,flow}.ts`、4 个原生组件 `components/*`、主包 5 页 + 3 个分包 9 页。
- 跨端 E2E 与验收产物：`tests/miniprogram/run-mp-e2e.mjs`、`docs/engineering/MP0.md`、`docs/engineering/evidence/mp0/*`。

---

## 三、最终工程目录结构

```text
shuyu/
├── apps/
│   ├── api/                                # Java 21 + Spring Boot 4.2.0（共享业务核心）
│   │   └── src/
│   │       ├── main/java/cn/shuyu/
│   │       │   ├── identity/AccountService.java
│   │       │   ├── mp/                     # 新增：小程序独立认证与兼容层
│   │       │   │   ├── MpAuthController.java
│   │       │   │   ├── MpCompatController.java
│   │       │   │   ├── MpSessionService.java
│   │       │   │   └── WechatIdentityResolver.java
│   │       │   └── ...                     # 11 个既有业务 Controller 同步挂载 /mp/v1
│   │       ├── main/resources/db/migration/V015__miniprogram_auth.sql
│   │       └── test/java/cn/shuyu/mp/MpCrossClientIntegrationTest.java
│   ├── web/                                # 既有 Nuxt 4 / Vue 3 Web 端（保持原样，零侵入）
│   └── miniprogram/                        # 新增：微信原生小程序（方案 A）
│       ├── package.json
│       ├── project.config.json             # miniprogramRoot: "dist/"
│       ├── tsconfig.json                   # TypeScript strict 模式
│       ├── scripts/
│       │   ├── gen-tokens.mjs              # design tokens -> tokens.wxss
│       │   ├── build.mjs                   # esbuild 分包构建与包体审计
│       │   ├── check.mjs                   # 静态规范/隐私/V43/TS/单测/构建门禁
│       │   └── OptimizeAssets.java         # 图片资源压缩与 TabBar 图标生成
│       ├── tests/miniprogram.test.ts
│       ├── src/
│       │   ├── app.{json,ts,wxss}
│       │   ├── sitemap.json
│       │   ├── styles/tokens.wxss
│       │   ├── assets/                     # 337 KiB（relief/lake/covers1/portraits + tab/*.png）
│       │   ├── platform/{env,runtime}.ts   # 微信 API 抽象适配层（便于测试与未来多端扩展）
│       │   ├── state/{session,intent,draft,query}.ts
│       │   ├── services/{api,auth,home,books,publish,flow}.ts
│       │   ├── components/{shuyu-nav,book-cover,status-badge,empty-state}/
│       │   ├── pages/                      # 主包：home(+map-engine.ts), library, book, shelf, me
│       │   ├── account/                    # 分包 account：auth, addresses, address-edit, guide
│       │   ├── publish/                    # 分包 publish：form, edit
│       │   └── flow/                       # 分包 flow：select, detail, delivery
│       └── dist/                           # 构建产物（.gitignore 忽略，供微信开发者工具直接加载）
├── packages/
│   ├── contracts/                          # openapi.yaml + miniprogram.yaml -> generated/*.d.ts
│   ├── client-core/                        # 跨端共享纯函数与类型
│   └── design/tokens.json                  # Web 与小程序共享设计 Token 真源
├── ops/release/
│   ├── gateway.conf                        # Web 网关配置（未动）
│   ├── gateway-mp.conf                     # 新增：小程序独立网关配置
│   └── migrations.json                     # 已登记至 V015
├── tests/miniprogram/run-mp-e2e.mjs        # 跨端真实后端 E2E + 原型对照 + 视觉性能套件
└── docs/engineering/
    ├── MP0.md                              # 本验收报告
    └── evidence/mp0/                       # 截图对照与 JSON 实测数据
```

---

## 四、本地启动、构建、测试与微信开发者工具导入方式

### 1. 环境前提
- **JDK 21**：项目要求 Java 21（本机位于 `D:\IDEA\IntelliJ IDEA 2024.3.5\jbr`）。
- **Node 24 + pnpm 11.25.0**：本机已就位于 `shuyu\.local\node24\node_modules\node-win-x64\bin` 与 `shuyu\.local\pnpm\node_modules\.bin`。
- **PostgreSQL 17**：运行 `powershell -ExecutionPolicy Bypass -File ops\local-db.ps1` 自动拉起 `127.0.0.1:55437`。

### 2. 常用命令（均在 `shuyu/` 目录执行）
```powershell
# 统一配置工具链 PATH（PowerShell 5.1）
$env:JAVA_HOME = 'D:\IDEA\IntelliJ IDEA 2024.3.5\jbr'
$env:JAVA21_HOME = $env:JAVA_HOME
$env:PATH = "$PWD\.local\node24\node_modules\node-win-x64\bin;$PWD\.local\pnpm\node_modules\.bin;$env:PATH"

# 1. 原有 Web & 共享契约全套检查
pnpm.cmd check

# 2. 小程序全套静态门禁 + TS 严格检查 + 单测 + 构建产物 dist/
pnpm.cmd mp:check

# 3. 单独构建小程序（开发模式 / 发布模式）
pnpm.cmd mp:build
node frontend/miniprogram/scripts/build.mjs --release

# 4. Java 后端单测 + 真实 PG 跨端集成测试 + 打包 api-0.1.0.jar
powershell -ExecutionPolicy Bypass -File ops\local-db.ps1
.\backend\api\mvnw.cmd -s ops\maven-settings.xml "-Dmaven.repo.local=$PWD\.local\m2" -f backend\api\pom.xml -B -ntp verify

# 5. 启动本地 Web + API（同时监听 /api/v1 与 /mp/v1，端口 18080 / 3000）
powershell -ExecutionPolicy Bypass -File ops\run-web.ps1 -Seed

# 6. 运行 MP0 跨端真实 E2E + 原型交互 + 360/390/430 视觉与 Canvas 2D 性能采集
pnpm.cmd mp:e2e
```

### 3. 微信开发者工具导入指南
1. 先执行 `pnpm.cmd mp:build` 生成 `shuyu/frontend/miniprogram/dist/`。
2. 打开 **微信开发者工具** →「导入项目」：
   - **目录**：选择 `D:\Projects\图书漂流平台\PRD细化\P0\shuyu\frontend\miniprogram`（根目录 `project.config.json` 已声明 `"miniprogramRoot": "dist/"`，请勿直接选 `src/`）。
   - **AppID**：将 `project.config.json` 中的占位值 `wx0000000000000000` 替换为正式或测试小程序 AppID（本地私有覆盖可放 `project.private.config.json`，已加入 `.gitignore`）。
   - **基础库版本**：选择 `3.4.0` 及以上（确保支持 Canvas 2D、Skyline 兼容层及 `wx.getWindowInfo`）。
3. **联调本地后端**：
   - 本地开发阶段：在微信开发者工具「详情 → 本地设置」勾选「不校验合法域名、web-view、TLS 版本以及 HTTPS 证书」，并在小程序 `src/platform/env.ts` 中默认指向 `http://127.0.0.1:18080`（真机局域网调试改为本机局域网 IP 或独立 HTTPS 预发域名）。
   - 预发/正式环境：通过独立 HTTPS 域名部署 `ops/release/gateway-mp.conf`，配置后端环境变量 `SHUYU_MP_WECHAT_APP_ID` 与 `SHUYU_MP_WECHAT_APP_SECRET`（严禁在非 `local` profile 开启 `stub-enabled`），并在微信公众平台配置 `request` / `uploadFile` / `downloadFile` 合法域名白名单。

---

## 五、已实现的后端接口与共享能力

### 1. `/mp/v1` 新增认证与兼容接口
| 方法与路径 | 鉴权 | 职责与安全边界 |
|---|---|---|
| `GET /mp/v1/session` | 匿名或 Bearer | 返回当前登录读者、`wechatBound`、`agreementVersion`、`serverTime`；携带非法/过期 Bearer 时显式返回 `401 SESSION_INVALID` |
| `POST /mp/v1/auth/wechat/exchange` | 匿名 | 以 `wx.login` code 换取微信身份；已绑定直接签发 24h 会话令牌，未绑定签发 5m 一次性 `bindingTicket`（仅在 `local` 无密钥时返回 `simulated: true`） |
| `POST /mp/v1/auth/login` | 匿名 | 邮箱+密码登录既有书屿账号，返回 Bearer 会话令牌与 `wechatBound` |
| `POST /mp/v1/auth/register` | 匿名 | 邮箱注册新书屿账号（复用 `AccountService` 协议版本与密码规则） |
| `POST /mp/v1/auth/wechat/bind` | Bearer | 校验 `publicId` 确认值与一次性票据，原子写入 `wechat_identity`、撤销旧令牌并签发新令牌；防冲突码 `409 ACCOUNT_MISMATCH` / `BINDING_TICKET_EXPIRED` / `WECHAT_ALREADY_BOUND` / `READER_ALREADY_BOUND` |
| `POST /mp/v1/auth/logout` | Bearer | 撤销当前小程序令牌（不影响同一用户的 Web `SHUYU` Cookie 会话） |
| `POST /mp/v1/me/profile/edit` | Bearer | 替代 `PATCH /api/v1/me/profile`（微信 `wx.request` 兼容） |
| `POST /mp/v1/me/addresses/{id}/edit` | Bearer | 替代 `PATCH /api/v1/me/addresses/{id}` |
| `POST /mp/v1/books/{bookNo}/edit` | Bearer | 替代 `PATCH /api/v1/books/{bookNo}`（仅放书人可改寄语与照片） |
| `POST /mp/v1/legs/{leg}/delivery/edit` | Bearer | 替代 `PATCH /api/v1/legs/{leg}/delivery`（更正交付方式并递增 `revision`） |
| `POST /mp/v1/media/upload` | Bearer | 适配 `wx.uploadFile` multipart/form-data 上传，复用 `MediaController.storeBytes` 校验魔数、大小与转码 |

### 2. 复用的全部既有业务接口（同步挂载 `/mp/v1`）
`DiscoveryController`（首页/活动/城市/书库/搜索/随机）、`BookController`（单册详情/队列/旅程/邻近/关系/个人上下文/排队）、`Editions`（ISBN 查书目/地区表）、`Publishing`（放书/编辑）、`MediaController`（原始二进制上传/图片读取/删除）、`BookmarkController`（收藏）、`AddressController`（地址 CRUD 与默认设置）、`ProfileController`（个人主页/公开读者页/足迹）、`FlowController`（选人/发邀/接受/拒绝/撤回/等待/退出/交付/签收/返程/归还地址变更）、`TrailController`（消息中心/已读/知悉/历史书架）、`ArchiveController`（下架/恢复/删除/抹除痕迹）。

### 3. 共享包能力（`@shuyu/contracts` + `@shuyu/client-core` + `@shuyu/design`）
- **OpenAPI 双契约**：`packages/contracts/miniprogram.yaml` 与 `openapi.yaml` 并行生成，共享核心领域 Schema。
- **跨端纯业务与地图算法**（`packages/client-core/index.ts`）：`MAP_CITY_POINTS`、`cityCoordinate`、`buildRouteLegs`（与 Web 完全一致的二次贝塞尔弧线）、`sampleBoatPoint`、`pickStoryStation`、`activeStories`、`advance`、`received`、`bookJacket`、`bookTint`、`blockMessage`、`formatAddressSnapshot`、`normalizeBookTitle`、`hasProhibitedPublicContact`、`BOOK_CATEGORIES`、`BOOK_CONDITIONS`。
- **设计 Token 单一真源**：`packages/design/tokens.json` 经 `gen-tokens.mjs` 输出 `styles/tokens.wxss`，与 Web 保持一致的松绿（`#106451`）、纸白（`#fcfcf9`）、墨绿（`#193d33`）视觉体系。

---

## 六、与原型的实际页面截图对照

> 说明：以下 MP0 实现截图由 `tests/miniprogram/run-mp-e2e.mjs` 驱动，在连接**真实 Java 后端 `/mp/v1` + 隔离 PostgreSQL 数据**的前提下，加载编译后的 `dist/styles/tokens.wxss`、`dist/app.wxss`、各页面/组件真实 `.wxss` 与真实编译产物 `dist/pages/home/map-engine.js`（Canvas 2D）在无头 Chrome 360 / 390 / 430 视口中渲染采集，并与离线原型 `原型/微信小程序/index.html` 实操截图并排对照。

### 1. 核心四页面总览对照（390×844）
![MP0 四页面原型与实现对照](evidence/mp0/mp0-visual-comparison.png)

### 2. 分项对比明细与多宽度适配证据
| 页面 | 微信小程序原型（390px） | MP0 原生实现（390px） | 视觉与交互核对结论 |
|---|---|---|---|
| **MP0-1 首页海图与故事卡** | [proto-home-390.png](evidence/mp0/proto-home-390.png) | [mp-home-390.png](evidence/mp0/mp-home-390.png) | 顶部导航与胶囊留白、标题暖橘弧线下划线、四主题胶囊、Canvas 2D 水彩地形+弧线航路+折纸小船+杭州绿色气泡、故事卡及底部漂流动态条均在一屏完整呈现，零遮挡、零横向溢出 |
| **MP0-2 单册书籍详情** | [proto-book-390.png](evidence/mp0/proto-book-390.png) | [mp-book-390.png](evidence/mp0/mp-book-390.png) | 浅绿书韵渐变顶区、精装封面书脊阴影、独立实体编号 `B00003821`、状态条与当前持有人、书况标签、书屿邮戳信纸、水彩湖面小船底图+虚线丝带漂流日志高度一致 |
| **MP0-3 独立放书页** | [proto-publish-390.png](evidence/mp0/proto-publish-390.png) | [mp-publish-390.png](evidence/mp0/mp-publish-390.png) | 地形底纹「新的出发」预览卡、ISBN 输入+扫码按钮+查询填入、书名/作者/分类芯片及底部双操作栏结构一致 |
| **MP0-4 传递详情页** | [proto-handoff-390.png](evidence/mp0/proto-handoff-390.png) | [mp-handoff-390.png](evidence/mp0/mp-handoff-390.png) | 顶部书册卡、5 步虚线连接进度条、48h 回应提醒、真实后端拉取的收件地址卡、寄收双方与交接编号、底部确认/退出操作区高度还原 |
| **多屏宽响应适配** | 360×667 / 390×844 / 430×932 | [mp-home-360.png](evidence/mp0/mp-home-360.png) / [mp-home-430.png](evidence/mp0/mp-home-430.png) | 360 / 390 / 430 全部 `scrollWidth === clientWidth`（`overflowX: false`），胶囊安全区与按钮热区无挤压重叠 |

---

## 七、自动化测试、包体与性能验收结果

### 1. 自动化测试与静态检查总表
| 验证项 | 执行命令 | 结果 | 关键指标 / 说明 |
|---|---|---|---|
| **发布与迁移校验** | `pnpm.cmd check`（含 `ops/release/check.mjs`、`contracts:check`、`nuxt typecheck`、`vitest run packages`） | **通过** | 15 个 Flyway 迁移校验通过；OpenAPI 与 Miniprogram 契约零漂移；Web `nuxt typecheck` 0 错误；`client-core` 11/11 通过 |
| **小程序全量门禁与单测** | `pnpm.cmd mp:check` | **通过** | Token 同步通过；V43 原型工具/隐私扫描/分包隔离检查 0 违规；`tsc --noEmit`（strict）0 错误；Vitest 15/15 通过（含 4 项小程序播放/状态门控单测） |
| **Java 后端单测与全栈集成测试** | `mvnw.cmd ... clean verify` | **通过（19/19）** | 原有 18 项单测全部通过 + 新增 `MpCrossClientIntegrationTest`（真实 Tomcat + 隔离 PG schema）完整通过双安全链隔离、微信绑定/轮换/三种 409 冲突、4 处 `POST .../edit`、原始二进制+multipart 上传、同 `requestId` 幂等、同 ISBN 两册独立编号及双向跨端交接 |
| **MP0 跨端 E2E + 原型 + 视觉性能套件** | `pnpm.cmd mp:e2e` | **通过** | 详见下方跨端验证摘要与 `evidence/mp0/mp0-e2e-summary.json` |
| **既有 Web 端全量 E2E 回归** | `ops/run-web.ps1 -Test` | **64/65 通过（1 条既有手势用例未通过）** | M0–M7 全业务、Firefox/WebKit 跨浏览器测试、Q02–Q15 全部通过；唯一失败项为 `tests/e2e/harbor-review.spec.ts:36` 第 67 行（CDP 合成 touch 拖动 `.hp-handle` 展开后紧接 `handle.tap()` 未切换 `aria-expanded`）。本项目未改动 `frontend/web/` 任何代码，确认非本次小程序改动引入的回归（已独立复测确认原样复现，如实记录，未修改既有 Web 测试文件） |

### 2. 分包体积实测（来源：`frontend/miniprogram/dist/bundle-report.json`）
| 分包 | 实测体积 | 占比 / 限额 | 状态 |
|---|---|---|---|
| **主包（`main`）** | **550.69 KiB（0.538 MiB）** | 限额 2 MiB / 方案预警线 1.6 MiB | **通过**（充裕，含全部优化图片资源 337 KiB） |
| 分包 `account` | 34.83 KiB（0.034 MiB） | 限额 2 MiB | **通过** |
| 分包 `publish` | 39.37 KiB（0.038 MiB） | 限额 2 MiB | **通过** |
| 分包 `flow` | 46.90 KiB（0.046 MiB） | 限额 2 MiB | **通过** |
| **全包总计** | **671.79 KiB（0.656 MiB）** | 远低于 20 MiB 上限 | **通过**（14 页面、4 组件） |

### 3. 首页 Canvas 2D 帧间隔与内存实测（来源：`evidence/mp0/mp0-e2e-summary.json`）
| 视口宽度 | 采样帧数 | 帧间隔 P50 | 帧间隔 P95 | 平均帧间隔 | JS Heap 内存 | 边界路由命中（多城 / 单城 / 借阅返程） | 横向溢出 |
|---|---|---|---|---|---|---|---|
| 360×667 | 35 帧 | 16.7 ms | 33.3 ms | 17.63 ms | 2.80 MB | 5 / 5 / 2 | 无 |
| **390×844** | **35 帧** | **16.7 ms** | **16.8 ms** | **16.67 ms** | **2.14 MB** | **5 / 5 / 3** | **无** |
| 430×932 | 35 帧 | 16.7 ms | 16.8 ms | 16.67 ms | 2.34 MB | 5 / 5 / 3 | 无 |

> 注：以上为无头 Chrome 桌面环境下的 Canvas 2D 引擎实测基线，用于验证算法与渲染开销健康；真实 iOS/Android 低端机性能仍须在真机环境复测。

### 4. MP0-4 跨端一致性验证链路实录
在隔离临时 schema 中同时启动真实 Spring Boot API、真实 Nuxt Web（Playwright 真实 Chrome 会话）与编译后的小程序 CJS 业务服务层（禁用任何外部 require）：
1. **正向闭环（Web 发邀 → 小程序接受 → Web 交付 → 小程序签收）**：甲在 Web 浏览器注册 → 小程序通过 `wx_stub` 绑定甲账号验证同一 `publicId` → 小程序上传双图并幂等上架 `B00010000` / `B00010001`、编辑寄语后 Web 详情页立即可见 → 乙在小程序注册、补书并排队第 1 位，丙在 Web 注册、放书并排队第 2 位 → 甲在 Web 发起邀请 → 丙尝试读取交接返回 **`403 NOT_PARTICIPANT`** → 乙在小程序确认接受并提交苏州地址 → 甲在 Web 确认当面交付 → 乙在小程序签收推进至第 2 站，甲珍藏资格精确结算为 **`1`**。
2. **反向闭环（小程序发邀 → Web 接受 → 小程序交付与更正 → Web 签收）**：乙在小程序标记读完并向丙发邀 → 已非参与方的甲访问返回 **`403`** → 丙在 Web 接受邀请 → 乙在小程序登记快递单号后调用 `POST /mp/v1/legs/{leg}/delivery/edit` 更正为面交（`revision` 变更）→ 丙用旧 `revision` 签收被 **`409`** 拦截 → 丙用最新 `revision` 签收成功（第 3 站），转传人乙珍藏资格仍为 **`0`**、占用名额释放为 **`0`**、原放书人甲保持 **`1`**。

---

## 八、已发现及修复的问题清单

| # | 问题现象 | 根因分析 | 修复措施与复验结果 |
|---|---|---|---|
| 1 | 借阅返程弧线与去程重合 | `buildRouteLegs` 在返程已互换起终点，额外乘 `-1` 导致控制点抵消 | 移除重复取反系数，`client-core` 11/11 单测验证去程/返程控制点分居两侧 |
| 2 | `miniprogram-api-typings@5.3.2` 类型严格检查报错 | 声明中无 `CanvasRenderingContext2D` 且 `TouchDetail` 字段差异 | 在 `map-engine.ts` 定义精准结构接口 `MapCanvasContext2D`，在 `pages/home/index.ts` 兼容 `x/y` 与 `clientX - rect.left`，`tsc --noEmit` 0 错误 |
| 3 | `frontend/miniprogram` 含 `"type":"module"` 导致 Node 直接 `require(dist/*.js)` 报错 | 编译产物为微信原生 CommonJS，被 Node 误按 ESM 解析 | 在 `run-mp-e2e.mjs` 实现贴近微信运行时的 `vm` CommonJS 加载器，零侵入 `dist/` 并额外断言零非相对 `require` |
| 4 | 首页 390×844 首屏底部「漂流动态」条被 TabBar 裁切一半 | 首屏地图高度系数 `0.31` 与故事卡纵向内边距略大于原型 | 人工审图发现后将 `pages/home/index.ts` 地图高系数调至 `0.275` 并微收 `pages/home/index.wxss` 纵向间距；重拍截图验证首屏完整露出 |
| 5 | 详情页湖面丝带、放书顶卡底纹、交接 5 步虚线连接轨视觉细节缺失 | 首版 WXSS 仅用纯色渐变，未叠加已压缩好的 `lake.jpg` / `relief.jpg` 与步骤连线 | 补全三处 WXSS 视觉细节并修复 harness 地址列表 `addrs.items` 解包，复测截图与原型高度吻合 |
| 6 | Windows 打包 `api-0.1.0.jar` 时重命名失败 | 本地存在接手前遗留的旧 `java.exe -jar api-0.1.0.jar` 与旧 Nuxt 进程占用文件与端口 | 清理遗留本地开发进程后执行 `mvnw clean verify` 一次构建成功 |

---

## 九、模拟范围、尚未完成事项与阶段阻断项

严格遵循诚实验收原则，明确区分「已在本机真实后端验证」与「尚未验证的外部平台能力」：

### 1. 本次使用的隔离模拟替身（严禁进入生产）
- **微信登录替身**：仅在 `SPRING_PROFILES_ACTIVE=local` 且未配置 `app-secret`、并显式启用 `shuyu.mp.wechat.stub-enabled=true` 时生效，支持 `wx_stub:<subject>` 换取测试 OpenID（响应显式携带 `simulated: true`），非 `local` 环境绝不注册。
- **小程序端运行适配器**：`tests/miniprogram/run-mp-e2e.mjs` 在 Node + Chrome 中通过 `platform/runtime.ts` 注入真实 HTTP `fetch` 与 `FormData` 适配器直接调用真实 Spring Boot `/mp/v1`，并借助编译后的 WXSS 与 `dist/pages/home/map-engine.js` 验证视觉与 Canvas 2D，**不能等同于微信原生渲染引擎（WebView / Skyline）与真实 `wx.*` API 实测**。

### 2. MP0 最终签收与上线阻断项（待外部条件就绪后补测）
| 阻断项 | 当前缺口 | 补测验收要求 |
|---|---|---|
| **微信开发者工具真编译与预览** | 本机未安装微信开发者工具 | 导入 `shuyu/frontend/miniprogram` 验证编译 0 警告、模拟器交互、`wx.request` / `wx.uploadFile` / Canvas 2D / 导航栏胶囊对齐 |
| **真实微信 AppID 与 `jscode2session`** | 未提供正式/测试 AppID 与 AppSecret | 关闭 stub，配置真实密钥完成真 `wx.login()` 换绑与重复登录验收 |
| **独立 HTTPS 预发域名与网关** | 未提供已备案预发域名与 TLS 证书 | 按 `ops/release/gateway-mp.conf` 上线预发并配置小程序业务域名白名单 |
| **iOS & Android 真机双平台实测** | 无测试真机与真机预览通道 | 实测双指缩放拖图流畅度、Canvas 2D 切后台恢复、`wx.scanCode` 真扫码、`wx.chooseMedia` 相册/拍照压缩上传、键盘弹起遮挡、低端机内存与帧率 |
| **既有 Web 抽屉单测排查（非阻断小程序）** | `harbor-review.spec.ts:36` 在本机 Chrome 下 `handle.tap()` 未收起 | 可在后续迭代中确认是否因 Chrome 版本升级导致的 CDP 触控与动画时序问题 |

---

## 十、下一阶段 MP1 开发建议

鉴于 MP0 已经落地完整的 `/mp/v1` 双安全链后端、共享契约、`dist/` 分包构建管线以及 14 页 4 组件原生工程骨架，建议 MP1（账号体系与基础界面）按以下节奏推进：

1. **优先完成微信开发者工具与真机首轮冒烟**：在导入微信开发者工具后，第一时间实测 `shuyu-nav` 自定义导航栏在 iOS/Android 不同刘海与胶囊位置下的像素对齐、Canvas 2D `onReady` 初始化时序与真机触摸坐标换算，以及 `wx.uploadFile` 真机大图压缩链路。
2. **完善 MP1 账号全流程与个人中心**：
   - 补齐 `pages/me` 的个人资料编辑弹窗（头像选择、昵称、简介，对接 `POST /mp/v1/me/profile/edit`）、退出登录二次确认、以及公开读者主页（`account/reader/index` 或独立页，严格隔离本人私有信息，不暴露待办/地址/消息/编辑入口）。
   - 在 `account/auth` 中补全用户协议与隐私政策正文弹窗、找回密码说明、账号切换后的页面栈清理与草稿隔离。
   - 补齐 `account/addresses` 与 `account/address-edit` 的删除确认、默认地址切换、从交接页进入「保存并使用」不篡改默认地址的完整联动。
3. **补齐 MP1 自动化用例**：围绕账号切换、已绑定微信重复登录、地址权限隔离、协议未勾选拦截与公开主页隐私脱敏，扩充 `frontend/miniprogram/tests/` 与后端集成测试用例。
4. **保持 P0/P1 边界纪律**：严禁提前开发实际珍藏、取消珍藏及后续读者留言写入功能；严禁将原型体验工具带入生产源码（持续由 `pnpm mp:check` 硬门禁守护）。
