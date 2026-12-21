---
name: shuyu-local
description: 启动、构建、排查书屿本机 Web、微信小程序、Spring Boot 或 PostgreSQL，执行浏览器与小程序联调时使用。
---

1. 从仓库根打开 PowerShell 7，读取 [启动表](../../../README.md)。加载 `. .\ops\dev-env.ps1`，确认 Node 24、pnpm 11.25.0、JDK 21、PostgreSQL 17。先看 3000、18080、55438 是否被占用，保留其他工作区的服务。
2. 只验证 API 时运行 `.\ops\verify-api.ps1`。只改 Web 时运行 `pnpm check` 和 `pnpm build`。首次启动双端用 `.\ops\run-web.ps1 -Build`，已构建用 `.\ops\run-web.ps1`。仅在需要样本且空库时加 `-Seed`。
3. 访问 3000 首页、书库和 18080 的 `/actuator/health`。异常时先检查 `.local/api.err`、`.local/web.err` 和 `.local/postgres.log`，只摘录脱敏错误。不要执行数据库重置。
4. 回归前释放本次占用的应用端口。用 `.\ops\run-web.ps1 -Test` 跑隔离浏览器测试。微信端先 `pnpm mp:check`，再在数据库运行且 Web、API 已构建时按阶段执行 `pnpm mp:e2e` 至 `pnpm mp3:e2e`。截图依赖 `SHUYU_P0_ROOT` 指向的产品目录，保存到 `.local/evidence`。
5. 报告每个命令、用例数、失败或跳过项、启动后保留的进程。仅在本次启动且没有其他使用方时关闭本项目数据库。
