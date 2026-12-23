# 书屿操作技能

在仓库根目录打开 Codex 或 Antigravity。支持项目技能的工具可读取 `.agents/skills/`，其他工具可直接按以下文件执行。

| 任务 | 使用说明 | 完成依据 |
| --- | --- | --- |
| 本地启动、换机、构建或浏览器回归 | [shuyu-local](.agents/skills/shuyu-local/SKILL.md) | 运行版本、健康响应、用例和数据隔离 |
| 改业务状态或 API、跨端联调 | [shuyu-contracts](.agents/skills/shuyu-contracts/SKILL.md) | 接口、类型、权限和两端回归一致 |
| 部署最新版本、云端构建、SSH、网关、证书、备份恢复或回退 | [shuyu-ops](.agents/skills/shuyu-ops/SKILL.md) | GitHub main 提交、云机产物、备份批次、切换与公网验收 |

“部署最新版本”按 [生产发布流程](.agents/skills/shuyu-ops/references/deploy.md) 更新书屿 Web 与 API。云端从 GitHub 拉取并编译。本机未推送的更改不参与发布，推送本身不触发上线。

当前电脑的服务器记录放在运维技能下的 `references/server.local.md`。它只在本机存在。换机按 [模板](.agents/skills/shuyu-ops/references/server.example.md) 重建并重新录入凭据。切勿把凭据写到本索引或 AGENTS 文件。
