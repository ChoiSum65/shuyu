# 更新生产 Web 与 API

目标为 GitHub 上的 `ChoiSum65/shuyu`。本机未提交、未推送的代码不在发布范围。开工时告知本次选用的提交和预计有短暂维护。以下命令在核验过的云机上用有权限的 Bash 执行。各段共用变量和函数，按分支判断后逐段执行。不要把整个文件当脚本运行。

## 1. 先读现场

```bash
set -euo pipefail
BASE=/srv/shuyu
OPS=/usr/local/lib/shuyu
REMOTE=https://github.com/ChoiSum65/shuyu.git
main_sha() {
  runuser -u shuyu-build -- git ls-remote --exit-code "$REMOTE" refs/heads/main | cut -f1
}
REV=$(main_sha)
[[ "$REV" =~ ^[0-9a-f]{40}$ ]]
test -L "$BASE/current"
PREV=$(readlink -e "$BASE/current")
BEFORE=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["commit"])' "$PREV/manifest.json")
[[ "$BEFORE" =~ ^[0-9a-f]{40}$ ]]
printf 'current=%s commit=%s target=%s\n' "$PREV" "$BEFORE" "$REV"
df -h /srv/shuyu /var/backups/shuyu
free -m
nginx -t
for unit in nginx postgresql@17-main shuyu-api shuyu-web certbot.timer shuyu-backup.timer; do
  systemctl is-active "$unit"
done
systemctl list-timers --all --no-pager | grep -E 'shuyu|certbot'
systemctl show shuyu-web shuyu-api -p Id -p User -p NRestarts -p ActiveEnterTimestamp
ss -Hlt '( sport = :3000 or sport = :18080 or sport = :5432 )'
```

核对云机 `/srv/shuyu/README.md`、`stage`、`build`、`package`、`backup`、`gateway` 和服务路径与 [主机基线](host.md) 一致。检查当前证书、最近备份、预留磁盘与内存。内存小，构建串行。确认 3000、18080、5432 只在回环监听，含 IPv4 映射的 IPv6 回环。现场不符先查差异，服务故障按 [故障处置](recovery.md) 处理。

## 2. 验证版本，决定是否构建

```bash
verify_release() (
  set -euo pipefail
  local path=$1 sha=$2
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]]
  test "$(realpath -e -- "$path")" = "$path"
  test "$(dirname -- "$path")" = "$BASE/releases"
  [[ "$(basename -- "$path")" =~ ^[0-9]{8}T[0-9]{6}Z-${sha:0:12}$ ]]
  cd "$path"
  test -s web/server/index.mjs && test -s api.jar || exit 1
  python3 - "$sha" <<'PY'
import hashlib, json, pathlib, sys
P = pathlib.Path
m = json.loads(P("manifest.json").read_text())
if (m["commit"] != sys.argv[1] or m["dirty"] is not False
    or m["build"] != P.cwd().name or not m["migrations"]
    or P("build.env").read_text().strip() != "SHUYU_BUILD_ID=" + m["build"]):
    sys.exit("release identity mismatch")
for field, name in [("sourceSha256","SOURCE"), ("bundleSha256","SHA256SUMS"), ("apiSha256","api.jar")]:
    if hashlib.sha256(P(name).read_bytes()).hexdigest() != m[field]:
        sys.exit("release digest mismatch: " + name)
print(m["build"], m["bundleSha256"], len(m["migrations"]))
PY
  sha256sum --quiet --check SHA256SUMS
)
verify_release "$PREV" "$BEFORE"
```

核对 `systemctl show -p MainPID --value shuyu-api` 和 Web 对应进程的 `/proc/<PID>/cwd` 实际指向 `PREV` 与 `PREV/web`。若 `REV` 等于 `BEFORE`，只做第 5 节的只读检查，报告结果后结束。此分支没有发布锁和 `RUN`，不执行网关切换、发布记录写入或自动回退。清单损坏、进程与链接不一致、服务异常或上次切换未完成先排障，不自动重建掩盖现场。

## 3. 构建并审核候选

```bash
exec 8>/run/lock/shuyu-deploy.lock
flock -n 8
test "$(readlink -e "$BASE/current")" = "$PREV"
test "$(main_sha)" = "$REV"
umask 077
RUN=$(mktemp -d /var/log/shuyu/deploy.XXXXXXXX)
printf '%s\n' "$PREV" "$BEFORE" "$REV" >"$RUN/before"
echo "$RUN"
"$OPS/stage" "$REV" >"$RUN/stage.log" 2>&1
NEXT=$(tail -n 1 "$RUN/stage.log")
verify_release "$NEXT" "$REV"
echo "$NEXT" >"$RUN/candidate"
repo_git() { runuser -u shuyu-build -- git -C "$BASE/build/git" "$@"; }
test "$(repo_git rev-parse HEAD)" = "$REV"
test -z "$(repo_git status --porcelain)"
repo_git merge-base --is-ancestor "$BEFORE" "$REV"
repo_git diff --stat "$BEFORE" "$REV"
repo_git diff --name-status "$BEFORE" "$REV" -- backend/api/src/main/resources/db/migration ops/release/migrations.json
(cd / && runuser -u postgres -- psql -XAt -v ON_ERROR_STOP=1 -d shuyu_prod \
  -c 'SELECT script,success FROM flyway_schema_history ORDER BY installed_rank')
```

- `stage` 自带构建锁，按远端 main 完整提交号拉取，构建用户执行 Maven、冻结锁文件安装、`pnpm check`、`pnpm build`。打包生成独立版本和清单。只采用本次成功输出的路径。仓库分叉、远端前进、构建失败或 SSH 中断时先核实正在运行的任务和已留记录，禁止并发重跑或强制清理工作树。
- 对照新旧 `manifest.json` 中的 `migrations`、仓库清单和数据库实际历史。禁止修改历史 SQL。待执行迁移会在 API 启动时发生。存在新增迁移时先核对明确迁移授权、锁表影响、恢复演练和旧版兼容性，缺授权就在这里暂停，保持现网运行。迁移历史偏离或失败要先查清。比对配置、依赖和合约变化，勿直接用 Git 样例覆盖生产配置。
- `stage` 跳过 Maven 测试。对照变更核验受影响测试，必要时用隔离库和独立回环服务验证候选，见 [隔离验收](host.md)。仅准备候选的请求到此结束。准备完成或等待迁移授权时，记录版本、校验和与待办，执行 `exec 8>&-` 释放锁。续做先重新加锁并复核远端提交、当前链接、候选哈希和迁移历史。
- 切换前记录 `RUN` 路径和旧版配置依据。实际停服到恢复的命令使用可持续的受控会话或云机本地作业，保证断线能查到阶段和失败原因。以下 Bash 片段不包含自动回退。使用非交互 Bash，逐段检查退出码；不要将依赖 `set -e` 的函数放入 `if`、`!`、`&&` 或 `||` 条件。重新连接后需重新取得锁、核实 `current`、日志、服务和迁移状态。

## 4. 短暂维护并切换

切换前再次比对 main、运行版本和核验过的候选。若 main 已变化，在停服前重新审查目标差异，勿将未经验证的新提交直接切流。

```bash
test "$(main_sha)" = "$REV"
test "$(readlink -e "$BASE/current")" = "$PREV"
verify_release "$NEXT" "$REV"
"$OPS/gateway" maintenance
curl -sS --max-time 10 --resolve yushuyu.top:443:127.0.0.1 \
  -o /dev/null -w '%{http_code}\n' https://yushuyu.top/
```

确认已返回 503，等待在途写入结束，执行 `systemctl stop shuyu-web shuyu-api` 并确认两者均为 inactive。执行 [同批备份与独立恢复验证](recovery.md)，记录批次到 `$RUN/backup`。备份失败不得切换。**从进入维护开始，任何步骤失败都要主动执行故障处置**，Bash 遇错退出不会自动恢复服务。

```bash
switch_release() (
  set -euo pipefail
  local path=$1 sha=$2 expected=$3
  verify_release "$path" "$sha"
  test "$(readlink -e "$BASE/current")" = "$expected"
  ln -sT -- "$path" "$BASE/current.next"
  mv -Tf -- "$BASE/current.next" "$BASE/current"
  test "$(readlink -e "$BASE/current")" = "$path"
)
test -s "$RUN/backup"
switch_release "$NEXT" "$REV" "$PREV"
systemctl start shuyu-api shuyu-web
```

若 `current.next` 已存在先查中断现场，不能覆盖。启动后确认 Flyway 无失败且脚本与本次清单一致。保持维护直到内部检查通过。

## 5. 内部检查和公网验收

```bash
curl -fsS --retry 20 --retry-connrefused --retry-delay 2 --max-time 5 \
  http://127.0.0.1:18080/actuator/health | python3 -c 'import json,sys;sys.exit(json.load(sys.stdin)["status"]!="UP")'
for route in / /library /api/v1/home /api/v1/session; do
  test "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "http://127.0.0.1:3000$route")" = 200
done
test "$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/v1/me)" = 401
```

只有本次主动进入维护且内部验收通过，才运行 `"$OPS/gateway"` 恢复流量。检查 `nginx -t`、服务重启次数和实际运行目录。**从服务器外**按域名验证，保留正常 TLS 校验。用 `curl.exe -sS --max-time 15 -o NUL -w "%{http_code} %{redirect_url}" https://yushuyu.top/` 逐项更换 URL，避免首跳自动跟随。

| 请求 | 应得结果 |
| --- | --- |
| HTTPS 根域首页、书库、实际 Nuxt 资源、`/api/v1/home` | 200，页面有书屿内容且无加载错误 |
| HTTP 根域、HTTP 和 HTTPS 的 www 路径 | 308 到 HTTPS 根域，保留路径与查询参数 |
| 匿名 `/api/v1/me`、`/api/v1/auth/csrf` | 401、200。只检查 Cookie 的 Secure、HttpOnly、SameSite 属性 |
| `/actuator/health`、`/mp/v1/home`、`/.env`、`/.git/config` | 当前 Web 网关均为 404 |

确认两域证书有效、无异常重启、错误率和备份时间正常。实际发布或回退时在 `$RUN` 保存脱敏验收结论、实际提交、最终链接、迁移基线和时间。完成后关闭锁描述符 `exec 8>&-`。单点网络超时先交叉核实。若确认本次变更造成持续失败或越权，立即按 [回退流程](recovery.md) 处置。
