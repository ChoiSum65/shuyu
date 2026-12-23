# 主机与首次部署

## 现有实例

以实时核验为准。2026-12-21 首次上线的提交为 `1bd48fd6b2ff04548d5909fb47c9705b88f0e553`。当时为 Ubuntu 22.04 x86_64，2 核、约 1.7 GiB 内存，加了 3 GiB 交换空间。首次无上一版本。Web 与 API 由 systemd 分用户运行，PostgreSQL 17 使用系统服务。常规更新只走 [生产发布](deploy.md)。

| 位置 | 用途 |
| --- | --- |
| `/srv/shuyu/README.md` | 云机维护说明，本机副本可在 `.local/ops/云端维护.md` 查阅 |
| `/srv/shuyu/build/git`、`/srv/shuyu/tools` | `shuyu-build` 的工作树，Node 24、pnpm 11.25.0 工具目录。JDK 21 由系统提供 |
| `/srv/shuyu/releases/<UTC时间>-<提交前12位>`、`/srv/shuyu/current` | root 管理的独立版本与运行链接。包含 `api.jar`、`web/`、`build.env`、`SOURCE`、`SHA256SUMS`、`manifest.json` |
| `/usr/local/lib/shuyu/` | 云机独有 `stage`、`build`、`package`、`gateway`、`backup`、`domain`。主机重建时需从可信存档恢复或按职责重建并验证，Git 克隆不会安装它们 |
| `/etc/shuyu/` | root 管理的 `web.env` 和 `api.env`，严格限制读权限。每版的 `SHUYU_BUILD_ID` 来自版本目录 |
| `/etc/systemd/system/` | `shuyu-web`、`shuyu-api`、`shuyu-backup.service` 与定时器。按服务查 journal，安装构建记录在 `/var/log/shuyu/` |
| `/var/lib/shuyu/media`、`/var/lib/shuyu/backup/complete` | 私有媒体和备份完成时间标记。与代码、数据库、备份归档分开 |
| `/var/backups/shuyu/` | 同机数据库和媒体备份，仅限受控访问，独立恢复流程见 [备份与回退](recovery.md) |

## 首次搭建或重建顺序

1. 核验 SSH 指纹与主机用途。确认资源、现有服务、端口占用、磁盘、域名、已有数据和备份。新建专用目录，避免覆盖已有站点。核对 GitHub、npm、Maven 与 ACME 连通。按实际内存决定是否增加交换空间。
2. 安装 Git、JDK 21、Node 24、锁定的 pnpm、PostgreSQL 17、Nginx、Certbot。创建 `shuyu-build`、`shuyu-api`、`shuyu-web` 三个受限账户。构建账户仅写其工作区和缓存，运行账户只读版本，API 仅对媒体等必要目录有写权限。主机管理与构建脚本分权。
3. 创建独立数据库 `shuyu_prod` 和专用非超级用户 `shuyu_app`，集群 `postgresql@17-main` 只在回环监听。按 [API 模板](../../../../ops/release/api.env.example) 生成生产配置，使用 production、真实独立库、严格口令、禁用微信模拟、私有媒体根目录与独立备份标记。未配联络信息时关闭外部书目。Web 使用 [Web 模板](../../../../ops/release/web.env.example)，只注入 API 内网来源和运行参数。新站使用空库，不导入本地样本。
4. 按 [生产发布](deploy.md) 锁定远端完整提交并在云端构建。首次没有 `current` 时跳过原版比对，确认目标不存在已有部署。`stage` 内部由受限账户执行 Maven Wrapper、`pnpm install --frozen-lockfile`、`pnpm check` 和 `pnpm build`。归档仅含 JAR、Nuxt 的 `.output` 及校验材料，检查来源、路径、链接、敏感文件和哈希。首次验包后创建 `current`。不要在旧站按首次部署跳过备份。
5. 两个服务的工作目录分别为 `current` 和 `current/web`。API 用 Java 21 启动 `api.jar`，Web 用 Node 24 启动 `server/index.mjs`，只监听回环 18080 和 3000。配置自动启动、失败重启、只读系统目录及必要写权限。按授权让 Flyway 初始化。先内部验收并验证同批备份，再对外开放。
6. 部署 Nginx、证书与备份定时器。保留上次配置，`nginx -t` 成功才重载。检查 `systemctl is-enabled` 与 `is-active`，执行隔离写入、恢复演练、[公网验收](deploy.md)。记录发布版本、备份及恢复结果。

## HTTPS 与网关

- 核对根域和 www 的权威、公共 DNS、主机解析及 AAAA，确认所有记录都指向预期服务。仅需公网 TCP 80、443，SSH 限管理来源。验证 HTTP-01 路径 `/.well-known/acme-challenge/` 能从外部读到 `/var/www/shuyu-acme` 下对应的临时验证文件。DNS 未就绪时不重复申请，避免频繁失败。
- 首次使用 Certbot webroot，证书名 `yushuyu.top`，覆盖 `yushuyu.top` 与 `www.yushuyu.top`。当时先签已解析的 www，根域生效后以同一证书名和两个 `-d` 参数执行 `--expand`。首次使用的 `shuyu-domain.timer` 已停用，常规部署不重新启用、不重签。证书续期由 `certbot.timer` 负责，`/etc/letsencrypt/renewal-hooks/deploy/30-shuyu-nginx` 检查配置并重载。
- 站点位于 `/etc/nginx/sites-available/shuyu`，由 `gateway` 生成。正式入口为 `https://yushuyu.top`，www 和 HTTP 跳转保留路径与查询参数，验证路径例外。`gateway maintenance` 返回 503，`gateway` 恢复转发。Nginx 只到 Nuxt，同源代理再连 API；剥离 Authorization，屏蔽管理接口、隐藏文件和微信入口，不记录原始请求与凭据。不要将源码目录挂到公网。
- 查证书用 `openssl x509 -in /etc/letsencrypt/live/yushuyu.top/fullchain.pem -noout -issuer -dates -ext subjectAltName`，查定时器用 `systemctl list-timers --all certbot.timer`。仅在证书部署或续期验证任务中运行 `certbot renew --cert-name yushuyu.top --dry-run`，同时核实重载钩子。普通巡检不执行签发。

## 隔离验收

首版使用独立临时数据库、专用受限角色、独立媒体目录和 staging 配置，在空闲回环端口启动同一候选的临时 API、Web。确保临时 Web 的 `NUXT_API_ORIGIN` 指向临时 API，验证匿名会话落在临时库后才写入。禁用微信模拟，保持严格密码。验证注册、登录、资料修改、放书、退出和未登录拦截。按变更补双方权限、失败重试和重新进入。结束时仅停止本次临时单元，清理已核实归属的临时库、角色、媒体和配置。生产只做不填充业务样本的检查。首版实测没有覆盖真实微信和压力测试。
