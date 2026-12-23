# 备份、恢复与应用回退

## 1. 创建并核验同批备份

云机 `shuyu-backup.timer` 每天服务器时间 03:15 调用 `shuyu-backup.service`。`/usr/local/lib/shuyu/backup` 通过数据库快照与媒体表锁协调备份。按成功批次保留最近 7 份，手工备份也占一个名额。只有同机副本，不能声称已有异地容灾。检查磁盘余量、`systemctl list-timers --all shuyu-backup.timer`、`systemctl show shuyu-backup.service -p Result -p ExecMainStatus` 和 `stat -c %y /var/lib/shuyu/backup/complete`。不要仅凭定时器活跃判断备份成功。

单独“备份”可在线执行这一段，不停应用。发布中则在维护并停写后执行。只检查或演练已有备份时跳过创建，选定明确批次作为 `BATCH`。

```bash
set -euo pipefail
OUT=$(/usr/local/lib/shuyu/backup)
BATCH=$(printf '%s\n' "$OUT" | sed -n 's/^Backup verified: //p')
[[ "$BATCH" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
printf 'verified batch %s\n' "$BATCH"
```

在同一 Bash 会话中核验。不能采用 `.partial`、其他实例或来历不明的备份。

```bash
set -euo pipefail
[[ "$BATCH" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]
DIR=/var/backups/shuyu/$BATCH
test "$(realpath -e -- "$DIR")" = "$DIR"
(
  cd "$DIR"
  for f in db.dump media.tar.gz manifest.json SHA256SUMS; do
    test -s "$f"
    test ! -L "$f"
  done
  sha256sum --check --quiet SHA256SUMS
  pg_restore --list db.dump >/dev/null
  tar -tzf media.tar.gz >/dev/null
)
```

停写备份的清单与**备份当时的运行版本**比较。正常升级时为 `PREV`，独立回退前为 `NEXT`。核对当前链接未被更换后执行 `cmp "$DIR/manifest.json" /srv/shuyu/current/manifest.json`。若脚本锁冲突，核实是否已有备份运行，等其结束后再做本次停写备份，不绕过锁。

## 2. 独立恢复验证

仅恢复验证或部署时执行。使用可信同批文件，在隔离位置恢复，禁止指向生产库和正式媒体目录。示例适用于当前 PostgreSQL 17、Flyway 和 UUID 图片布局。结构变化时对照该批次源码更新检查。只返回汇总，不输出文件名、用户行或凭据。

通常以备份清单的迁移集合为基线。若曾回切旧应用但保留兼容的新结构，要核对备份当时实际成功的迁移记录和已授权的较新版本清单。仅在二者一致时，改用该归档版本的 `manifest.json` 作为下方第三个 Python 参数，把基线和原因记入发布记录。历史不清或存在失败迁移时不放行。

```bash
set -euo pipefail
cd /
VERIFY_DB=shuyu_verify_$(python3 -c 'import secrets;print(secrets.token_hex(8))')
VERIFY_MEDIA=$(mktemp -d /var/backups/shuyu/verify-media.XXXXXXXX)
runuser -u postgres -- createdb -T template0 "$VERIFY_DB"
runuser -u postgres -- pg_restore --exit-on-error --no-owner --no-privileges \
  -d "$VERIFY_DB" <"$DIR/db.dump"
tar -xzf "$DIR/media.tar.gz" --no-same-owner -C "$VERIFY_MEDIA"
python3 - "$VERIFY_DB" "$VERIFY_MEDIA" "$DIR/manifest.json" <<'PY'
import json, pathlib, re, subprocess, sys, uuid
db, root, manifest = sys.argv[1:]
if not re.fullmatch("shuyu_verify_[0-9a-f]{16}", db):
    sys.exit("unexpected verification database")
def query(sql):
    return subprocess.check_output(["runuser","-u","postgres","--","psql","-XAt",
        "-v","ON_ERROR_STOP=1","-d",db,"-c",sql],text=True).splitlines()
scripts = query("select script from flyway_schema_history where success order by installed_rank")
if sorted(scripts) != sorted(json.loads(pathlib.Path(manifest).read_text())["migrations"]) or \
        query("select count(*) from flyway_schema_history where not success") != ["0"]:
    sys.exit("migration mismatch")
ids = query("select id from media_asset")
for identifier in ids:
    for ext in (".jpg","-small.jpg"):
        p = pathlib.Path(root) / (str(uuid.UUID(identifier)) + ext)
        if p.is_symlink() or not p.is_file() or not p.stat().st_size:
            sys.exit("media mismatch")
print("verified migrations",len(scripts),"media pairs",len(ids))
PY
```

按变更检查关键表、业务约束、抽样可读性和恢复耗时。发布停写期间还可用 `diff -qr /var/lib/shuyu/media "$VERIFY_MEDIA" >/dev/null` 对比当前批次。成功后，发布流程执行 `printf '%s\n' "$BATCH" >"$RUN/backup"`。只有确认是本次成功创建的临时资源，才在同一会话清理；若中断或名称归属不明，先核实，禁止按通配符删除。

```bash
[[ "$VERIFY_DB" =~ ^shuyu_verify_[0-9a-f]{16}$ ]]
[[ "$VERIFY_MEDIA" =~ ^/var/backups/shuyu/verify-media\.[A-Za-z0-9]{8}$ ]]
test "$(realpath -e -- "$VERIFY_MEDIA")" = "$VERIFY_MEDIA"
runuser -u postgres -- dropdb "$VERIFY_DB"
rm -r --one-file-system -- "$VERIFY_MEDIA"
unset VERIFY_DB VERIFY_MEDIA
```

## 3. 故障处置与回退上一版

使用 [发布流程](deploy.md) 中的变量与函数。重新登录时只加载函数定义，核对 `/var/log/shuyu/deploy.*/before`、`candidate`、`backup` 和验收记录。上一版为与当前实际版本对应的最后一次成功切换前的 `PREV`，由完整提交、构建号和清单交叉核对。不可把构建失败、未发布的候选或首版本身当作旧版。

| 故障点 | 处置 |
| --- | --- |
| 构建或候选检查失败 | 不动现网。保留失败阶段和脱敏诊断。 |
| 已维护，尚未换链接 | 确认 `current` 仍是原版、没有写入异常或迁移。恢复原先运行的服务，内部健康后恢复网关并验收，报告发布中止。 |
| 已换链接或已开放，确认旧版兼容 | 故障时先维护隔离流量，保存版本、配置和数据库现状。按下文回切旧应用，保留新增写入。 |
| 无可用旧版、数据异常、迁移部分完成或兼容性不明 | 保持维护，停止受影响写入，保留现场。评估前向修复或独立恢复，明确告知停服状态和所需决定。禁止盲目反复启动触发迁移。 |

独立回退请求同样按发布第 3 节获取发布锁和新建 `RUN`，不调用 `stage`。验证旧包和当前包、检查迁移及配置兼容性、按发布第 4 节维护停写并备份当前状态。若回退本次刚失败的发布，保留切换前备份，开放过写入的还需保全故障时数据。此时 `current` 的清单可能与库不同，不能用它证明数据库一致。确认旧应用能启动且不会执行未授权迁移，才执行下列操作。`NEXT` 表示现在要撤回的实际版本，`PREV` 和 `BEFORE` 指已验证可用的旧目录和提交。

```bash
set -euo pipefail
verify_release "$PREV" "$BEFORE"
test "$(readlink -e "$BASE/current")" = "$NEXT"
test "$NEXT" != "$PREV"
systemctl stop shuyu-web shuyu-api
switch_release "$PREV" "$BEFORE" "$NEXT"
```

若本次另改配置，在启动前配套恢复已获授权且验证相容的配置。确认运行环境与目标版本一致后执行 `systemctl start shuyu-api shuyu-web`。按发布第 5 节先查内部，再恢复网关并验收公网。回退失败则保持维护，不循环切换。保留实际结果、回退后的链接与时间。

## 4. 生产数据恢复另行决定

“回退上一版”只切应用。生产数据恢复须先列明目标批次、数据库和媒体范围、故障后新增写入、数据损失及停止写入时间，取得明确授权。先保全现状，用独立库和目录按同批验证，核对所有者、权限、媒体路径、运行配置、Flyway 兼容性及可返回的原库。演练参数 `--no-owner --no-privileges` 不能直接作为接管配置。获准后在维护期按实际方案切换库与媒体，验收后再开放，保留原数据。禁止对现网直接执行清库、恢复覆盖或历史 SQL 回滚。
