# 书屿 · 图书漂流平台

从这里打开项目进行开发。一个独立 Git 仓库管理 Web、微信小程序、API 和运维配置，三端分别构建。Web 与 API 分进程运行。需求、原型、竞品分析、技术方案继续保存在 [P0 产品工作区](../../图书漂流平台/PRD细化/P0/)。

[开发约定](AGENTS.md) · [操作技能](SKILLS.md) · [前端功能](frontend/功能说明.md) · [后端功能](backend/功能说明.md) · [云端部署与运维](ops/README.md) · [迁移验收](docs/engineering/迁移验收.md)

## 从任务找到目录

| 任务 | 入口 | 产物或责任 |
| --- | --- | --- |
| Web 页面、同源代理 | [frontend/web](frontend/web/) | Nuxt SSR，构建到 `.output/` |
| 微信原生端 | [frontend/miniprogram](frontend/miniprogram/) | WXML、WXSS、TypeScript，构建到 `dist/` |
| 服务与数据 | [backend/api](backend/api/) | Spring Boot，生成 `target/api-0.1.0.jar`，含 Flyway 迁移 |
| 本机运行、网关、打包与回退 | [ops](ops/) | 开发数据库、测试样本、发布准备分开管理 |
| 跨端共享 | [packages](packages/) | `contracts` 定义接口，`client-core` 放共享逻辑，`design` 放设计变量 |
| 联调与证据 | [tests](tests/) · [工程记录](docs/engineering/) | 浏览器、跨端与发布验证，M0–M7、MP0–MP3 历史留档 |
| 本机私有数据 | `.local/` | 开发库、媒体、密文、缓存、日志和候选包，禁止整体上传 |

## 在这台电脑上运行

在 PowerShell 7 执行。首次需要 Node 24、pnpm 11.25.0、JDK 21、PostgreSQL 17 命令行工具。此机已准备项目级工具目录。其他机器优先配置 `JAVA21_HOME` 和 PATH，Maven 使用仓库内 Wrapper。

```powershell
Set-Location -LiteralPath 'D:\Projects\code\shuyu'
. .\ops\dev-env.ps1
.\ops\run-web.ps1 -Build
```

访问 [首页](http://127.0.0.1:3000/) 和 [本机健康检查](http://127.0.0.1:18080/actuator/health)。后续未改代码可直接运行 `.\ops\run-web.ps1`。Ctrl+C 关闭这次启动的服务，数据库单独用 `.\ops\local-db.ps1 stop` 关闭。

**新库默认空白**。如果希望首轮预览带样本，在空库首次启动时使用 `.\ops\run-web.ps1 -Build -Seed`。不要对已有数据重复执行。旧 P0 的 55437 数据、用户和图片未迁入。新工程使用 55438，数据目录为 `.local/pg17`。浏览器 Cookie 按主机共享，旧站和新站同时体验时请分别使用独立浏览器配置。

## 独立开发与验收

以下命令均从根目录执行。保留根目录统一锁文件，前端、后端各有独立入口。

| 目标 | 命令 | 说明 |
| --- | --- | --- |
| 安装前端依赖 | `pnpm install --frozen-lockfile` | 首次或锁文件更新后 |
| Web | `pnpm check` 然后 `pnpm build` | 迁移校验、契约、类型、单测与 SSR |
| API | `.\ops\verify-api.ps1` | 独立准备新库、测试并打包，无需安装 Node 依赖 |
| 微信端 | `pnpm mp:check` | 类型、测试、构建和包检查。开发者工具导入 `frontend/miniprogram` |
| Web 回归 | `.\ops\run-web.ps1 -Test` | 先构建双端并释放 3000、18080。隔离测试数据 |
| 微信跨端 | `pnpm mp:e2e`、`pnpm mp1:e2e`、`pnpm mp2:e2e`、`pnpm mp3:e2e` | 本地库运行、三端已构建。原型位置可设 `SHUYU_P0_ROOT` |

[更多启动与调试方法](docs/engineering/本地开发参考.md) · [Web 阶段验收](docs/engineering/M7.md) · [小程序阶段验收](docs/engineering/MP3.md)

## 产品资料

[PRD 索引](../../图书漂流平台/PRD细化/P0/PRD/README.md) · [Web 原型](../../图书漂流平台/PRD细化/P0/原型/index.html) · [小程序原型](../../图书漂流平台/PRD细化/P0/原型/微信小程序/index.html) · [Web 技术方案](../../图书漂流平台/PRD细化/P0/技术方案/02_书屿Web开发技术方案.md) · [小程序技术方案](../../图书漂流平台/PRD细化/P0/技术方案/04_书屿微信小程序开发技术方案.md)

这些链接按本机两个工作区的相对位置提供。产品资料不会进入构建与部署。更换电脑后，只有查阅资料及小程序截图对照需要额外取得 P0 目录。
