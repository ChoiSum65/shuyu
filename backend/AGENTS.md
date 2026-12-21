# 服务端开发约定

从根目录运行 [API 验证脚本](../ops/verify-api.ps1)。Java 21、Maven Wrapper、PostgreSQL 17。先看 [根约定](../AGENTS.md) 和 [功能说明](功能说明.md)。

1. 先定位 `api/src/main/java/cn/shuyu` 中的领域代码，再核对两个 OpenAPI 文件和调用方。Web 会话与微信令牌分别认证，复用领域规则。服务端从登录主体推导权限，避免返回无关读者信息。
2. 交接变更要验证本人身份、册、周期和单程是否匹配。在事务内校验当前状态，处理重复请求、竞争写入、过期与重试，保持消息、资格及旅程一致。变更截止时间要测边界前后。
3. 已应用的 Flyway 文件保持原样。在 `api/src/main/resources/db/migration` 新增版本，审查升级路径、已有数据兼容性和回退方案，维护 `ops/release/migrations.json` 的 LF 内容哈希。
4. 本地测试用 55438 和隔离 schema，严禁把样本、模拟微信登录、调时能力带到预发生产。不要记录密码、完整地址、单号、令牌和微信临时登录码。
5. 运行 `.\ops\verify-api.ps1` 及 `pnpm check`。变更认证、移交和共享模型需联调两端。核查测试总数和跳过数，列明迁移、配置、指标和回滚影响。
