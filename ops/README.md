# 书屿运维与生产发布

**Web 和 API 已在云端完成首次部署。** 正式入口为 [书屿](https://yushuyu.top)。用户要求“部署最新版本”时，按 [生产发布流程](../.agents/skills/shuyu-ops/references/deploy.md) 锁定 GitHub main 提交，在服务器构建、核验并切换。日常备份、恢复验证和应用回退见 [恢复手册](../.agents/skills/shuyu-ops/references/recovery.md)，主机布局及证书维护见 [首次部署记录](../.agents/skills/shuyu-ops/references/host.md)。

[项目启动](../README.md) · [运维技能与本机连接记录说明](../.agents/skills/shuyu-ops/SKILL.md) · [历史发布演练](../docs/engineering/release.md) · [迁移验收](../docs/engineering/迁移验收.md)

## 01　运行拓扑

```text
浏览器 → HTTPS Web 域名 → 网关 → 127.0.0.1:3000 Nuxt
                                    └─ /api/v1 → 127.0.0.1:18080 Spring Boot
微信端 → HTTPS API 域名 → 网关 → /mp/v1/ ────────────┘
                                                   ├─ PostgreSQL
                                                   └─ 私有媒体目录
```

当前由 Nginx、systemd 和独立服务账号运行 Web、API，PostgreSQL 17 使用系统服务。三者仅在回环监听，公网请求经过 Nginx。Web 只持有服务端 API 地址，数据库、微信密钥和媒体目录只交给 API。测试端口 55438 不用于生产。图中微信网关为后续独立发布方案，当前 Web 域名屏蔽微信入口。

| 组件 | 配置入口 | 部署与检查 |
| --- | --- | --- |
| Web | [web.env.example](release/web.env.example) · [gateway.conf](release/gateway.conf) | Node 24 启动 `node web/server/index.mjs`，只向 API 转发同源请求，清除客户端 Authorization |
| API | [api.env.example](release/api.env.example) | Java 21 启动 `java -jar api.jar`。选择单一 staging 或 production，健康探针在回环地址，Flyway 启动时升级 |
| 微信端 | [mp-gateway.conf.example](release/mp-gateway.conf.example) | 单独 TLS 虚拟主机，仅转发 `/mp/v1/`，保留 Authorization，剥离 Cookie。此样例需在真实 Nginx 验证 |
| 本机 | [local-db.ps1](local-db.ps1) · [run-web.ps1](run-web.ps1) | 只用于开发测试。样本在 [fixtures](fixtures/)，不进发布包 |

如使用 [API 镜像](release/api.Dockerfile) 和 [Web 镜像](release/web.Dockerfile)，指定固定摘要的运行时，分别构建。普通容器各自持有独立回环地址，当前配置要求共享网络命名空间或同机运行。不要通过公开 18080 消除网络问题。

## 02　连接与配置

- 运维技能下 `references/server.local.md` 保存本机主机、端口、指纹和凭据引用，密码密文限定当前 Windows 用户。首次连接须用云控制台独立核对指纹。SSH 只向管理来源开放，规划独立部署用户、密钥登录和备用控制台通路。完成验证后再调整 root 访问。
- 80 用于跳转或证书验证，443 用于 HTTPS。TCP 可达只说明能建立连接。核查域名解析、证书链、续签、云安全组与系统防火墙。分别验证 Web 和微信网关，拒绝公开访问管理接口、应用监听端口及数据库。
- 从示例生成环境专属配置，在服务器受限目录或密钥服务注入。每个环境独立数据库、账号、媒体、日志和备份。`SHUYU_MEDIA_ROOT` 为可写绝对路径。`SHUYU_BACKUP_MARKER` 位于媒体目录外，只在备份成功后更新时间。使用唯一 `SHUYU_BUILD_ID`。发布启用严格口令策略。开启外部书目时配置联络信息。
- 微信发布需真实 AppID、服务端 AppSecret、合法 HTTPS 域名和平台配置。核对 `WechatIdentityResolver` 中 `shuyu.mp.wechat.app-id`、`app-secret` 和 `stub-enabled` 的实际注入，预发与生产关闭模拟。构建时设 `SHUYU_MP_RELEASE=1` 和 `SHUYU_MP_API_ORIGIN` 后运行 `pnpm mp:build`。确认开发者工具已切换真实 AppID。小程序不装进 Web 发布包。
- VCS 中只放示例、脚本和校验规则。检查 `git check-ignore -v .agents/skills/shuyu-ops/references/server.local.md .local/ops/server.clixml`。不要打包整个项目目录。

## 03　本机候选包演练

仅在要求本机打包演练时从仓库根用 PowerShell 7 执行。生产发布使用云机的 `/usr/local/lib/shuyu/stage`，跳过本节。先跑受影响的微信联调。以下命令中的本机样本及浏览器数据均使用隔离库结构。

```powershell
. .\ops\dev-env.ps1
.\ops\run-web.ps1 -Build -Test
pnpm mp:check
.\ops\release\package.ps1
.\ops\release\verify-package.ps1
```

候选目录为 `.local/releases/<构建号>/`。`SOURCE` 为源文件摘要，`SHA256SUMS` 为产物清单，`manifest.json` 包含环境版本与迁移信息。本地生成的 `api.jar` 和 `web/` 不上传生产。

本机可验证未提交候选包。用 `.\ops\release\verify-package.ps1 -RequireClean` 可演练干净提交校验。生产版本在云端独立核验，发布记录写明源提交、构建号、哈希、变更、授权范围及前一可用版本。

## 04　上线门槛

| 关口 | 核对内容 | 首版记录与待核项 |
| --- | --- | --- |
| 工程 | 干净提交、锁文件、迁移、各端测试及候选包校验 | 首版 `1bd48fd`，共享测试 18 项、迁移 15 项通过，后续按实际版本核验 |
| 主机 | 可信指纹、资源余量、最小权限账户、网络和日志策略 | 首版已核验，更新时复查 |
| 预发 | 独立域名、证书、密钥、数据库、媒体与真实网关验证 | 首版使用临时隔离服务，未建立常驻预发站 |
| 数据 | 同批备份、独立恢复、恢复耗时与可接受数据损失 | 首版空库及空媒体已恢复演练，同机保留 7 批，尚无异地副本 |
| Web | 首页、书库、登录、放书、排队、发邀、交付、权限、跨浏览器及移动设备 | 公网首页与书库、隔离注册登录和放书通过，完整流程按变更补验 |
| 小程序 | 真实微信登录与绑定、上传、扫码、iOS 与 Android、弱网、审核及回退版本 | 待实测，MP3 不能代替完整上线验收 |
| 变更审批 | 明确目标、时间窗、回退版本、负责人和停止条件 | 以本次用户请求为准，生产数据迁移、覆盖及恢复核对对应授权 |

Web 可按独立发布范围评审。未就绪的微信入口保持关闭。微信端发布前验证现网 API 兼容仍在使用的旧小程序版本。

## 05　切流、监控与回退

1. **切流前**　记录现网构建号和配置版本，保存可回退产物。检查磁盘、迁移耗时、数据库连接、证书和备份时间。需要一致性快照时暂停写入，备份数据库与媒体并在独立位置恢复抽验。
2. **预发**　先验证向后兼容的数据库升级和 API，再启动 Web，检查本机健康、同源 Cookie 与 CSRF、微信令牌、权限错误、媒体上传与查看。检查 Nginx 配置和公开路径。未经验证不切换 DNS 或流量。
3. **切流后**　观察错误率、响应时间、数据库连接池、备份年龄、磁盘、登录和交接失败。日志按请求 ID 追踪，不记录地址、令牌或正文。发生越权、重复入账、写入不一致或健康失败立即停止放量。
4. **回退**　先隔离写入和保留故障现场。兼容时切回已验证的旧应用和配置，再查健康与关键读写。若旧应用无法读取新结构，优先前向修复。需要恢复数据时先核对切换后新增写入与可接受损失，取得明确授权，在独立位置同批恢复数据库和媒体，核对后再接管。
5. **演练限制**　[rehearse.ps1](release/rehearse.ps1) 是 M6/M7 历史本机演练，需要真实的前后版本。新工程没有旧 M6 包。禁止把当前包重新标成 M6 充当回退证据。
