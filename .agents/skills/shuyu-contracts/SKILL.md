---
name: shuyu-contracts
description: 变更书屿业务状态、权限、数据表、OpenAPI、共享类型，或诊断 Web 与小程序对同一单册结果不一致时使用。
---

1. 读 [前端地图](../../../frontend/功能说明.md) 与 [后端规则](../../../backend/功能说明.md)。列出触发者、受影响者、单册、前置状态、写入结果、失效动作及失败提示。
2. 核对 `packages/contracts/openapi.yaml`、`miniprogram.yaml` 与两端实际调用。区分 Web Cookie 加 CSRF 和微信 Bearer。复用领域服务，私有上下文按本人权限取。
3. 数据变更追加 Flyway 版本，评估旧端兼容与回滚，核对迁移清单。改契约后运行 `pnpm contracts:generate` 和 `pnpm contracts:check`，审阅生成差异。检查小程序兼容控制器及调用方是否同步。
4. 运行 `pnpm check`、`pnpm mp:check`、`.\ops\verify-api.ps1`。更新产物，再用相关 E2E 覆盖正常、越权、重复请求、到期边界和重新进入。对比两端同册、同人、同一时刻结果。
5. 在功能说明中记录行为和影响范围。涉及线上兼容时写明发布先后、回退条件以及需要保留的数据。
