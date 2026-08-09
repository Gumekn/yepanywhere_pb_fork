# Phase B 密码管理执行交接

日期：2026-08-08  
目标聊天：独立的 Phase B 实施聊天  
状态：需求、设计和计划已确认；必须等待 Phase A 完成

## 1. 启动门槛

Phase B 不得与 Phase A 并行修改同一工作区，也不得在 Phase A 未验收时开始。

开始前必须取得并记录以下证据：

- `scripts/service-manager.test.mjs` 已存在。
- `pnpm test:service-manager` 在 Windows 与 macOS 默认安全层通过。
- Windows 与 macOS 隔离生命周期矩阵通过。
- Phase A 的 lint、typecheck、全量测试通过。
- `node yep.mjs setup-admin` 和 `reset-admin-password` 尚未实现，或已明确由 Phase B 接管实现。
- Phase A 工作已经提交或以清晰、可审查的 diff 与 Phase B 隔离。

任一条件不满足时，停止 Phase B 并回到 Phase A 聊天处理，不能在 Phase B 中顺手修复服务生命周期。

## 2. 本聊天的唯一目标

实现独立“密码管理”设置页，使启用、修改、停用浏览器访问密码都必须通过服务端管理员密码验证，并提供仅在服务所在电脑可执行的管理员初始化和恢复命令。

本聊天不修改 Phase A 的菜单编号、服务生命周期、自启动、自愈、进程识别或日志策略。Phase B 只能在现有统一入口上增加两个不进入 1～12 菜单的直接命令：

```text
node yep.mjs setup-admin
node yep.mjs reset-admin-password
```

## 3. 开始前必须阅读

按顺序完整阅读：

1. 根目录 `AGENTS.md` 和 `CLAUDE.md`。
2. `docs/superpowers/handoffs/2026-08-08-phase-a-service-management-handoff.md` 的完成标准，确认 Phase A 证据。
3. `docs/superpowers/specs/2026-08-08-service-management-and-password-admin-design.md` 的第 1～3、6～8 节。
4. `docs/superpowers/plans/2026-08-08-phase-b-password-administration.md` 全文。
5. 现有认证和设置实现：
   - `packages/server/src/auth/AuthService.ts`
   - `packages/server/src/auth/routes.ts`
   - `packages/server/src/utils/filePermissions.ts`
   - `packages/server/src/cli.ts`
   - `packages/client/src/api/client.ts`
   - `packages/client/src/contexts/AuthContext.tsx`
   - `packages/client/src/pages/settings/LocalAccessSettings.tsx`
   - `packages/client/src/pages/settings/SettingsLayout.tsx`
   - `yep.mjs`
   - `scripts/yep.ps1`
   - `yep.sh`
   - `scripts/service-manager.test.mjs`

## 4. 已确认且不得重新讨论的产品决策

- 设置导航新增与“外观”“模型”同级的“密码管理”标签。
- 页面只提供启用访问密码、修改访问密码、停用访问密码三个操作。
- 三个操作都必须在服务端逐次验证管理员密码。
- 修改访问密码不要求旧访问密码；成功后注销全部访问会话。
- 停用访问密码删除访问凭据和访问会话，但保留管理员凭据。
- 不提供前端访问密码重置按钮。
- 不实现连续失败限速、验证码、失败计数或账号锁定。
- 不创建管理员 session、Cookie、token、localStorage 或 React 全局密码状态。
- 管理员密码不得进入 Git、客户端 bundle、日志、错误对象、API 响应、URL 或命令行参数。
- 管理员忘记密码时，只能在服务电脑上通过本机恢复密钥重设；不提供 HTTP、WebSocket 或浏览器恢复入口。
- 页面底部逐字显示“管理员密码请联系pb获取。”。
- 仅以 Windows 和 macOS 作为支持和验收平台，不把 Linux 当作 macOS。

## 5. 复用与文件边界

优先复用现有实现：

- `AuthService` 继续负责访问密码和访问会话。
- 现有 `packages/server/src/auth/routes.ts` 承载三个新的 manage routes，不新建 `manage-routes.ts`。
- 现有 `filePermissions.ts` 增加 macOS `0600` 与 Windows ACL 能力。
- 现有 `yep.mjs` 增加两个直接命令，不改变 Phase A 数字菜单。
- 现有 `scripts/yep.ps1` 和 `yep.sh` 负责隐藏输入并通过 stdin 调用 Bundle。
- 继续复用 Phase A 唯一的 `scripts/service-manager.test.mjs` 测试本机命令分发，不新建第二套服务管理契约测试。
- 修改现有 `.github/workflows/ci.yml` 增加 macOS/Windows 安全 matrix，不新建 auth workflow。

允许且有明确职责的新文件包括：

- `packages/server/src/admin-auth/AdminAuthService.ts`
- `packages/server/src/admin-auth/cli.ts`
- 对应的聚焦服务端测试文件
- `packages/client/src/pages/settings/PasswordManagementSettings.tsx`
- 对应的页面和防绕过测试

不要新建纯转发的 `types.ts`、`index.ts` 或与现有 auth router 重复的 route 文件。

## 6. 安全边界

### 管理员文件

数据目录新增：

```text
admin-auth.json
admin-recovery.key
```

`admin-auth.json` 只包含 schema version、bcrypt hash、恢复密钥 SHA-256 摘要和时间戳；`admin-recovery.key` 保存 32-byte 随机 base64url 密钥。不得持久化管理员明文。

macOS 两个文件必须是当前服务账户所有且权限 `0600`。Windows 必须移除继承并只授权当前服务账户读写；命令参数使用数组，不能拼接 shell 字符串。

初始化采用临时文件、收紧权限、rename 的原子流程。只存在一个文件、非法 JSON、版本错误或摘要不匹配都必须安全失败，不能覆盖现有凭据。

### HTTP

三个写接口：

```text
POST /api/auth/manage/enable
POST /api/auth/manage/change-password
POST /api/auth/manage/disable
```

固定验证顺序：恢复绕过模式 → JSON shape → 管理员配置状态 → 管理员密码 → 当前 auth 状态 → 新访问密码规则 → 领域写操作。

空或错误管理员密码统一返回：

```json
{
  "error": "Administrator verification failed",
  "code": "ADMIN_VERIFICATION_FAILED"
}
```

状态码为 401。不得通过不同文案泄漏管理员凭据细节。500 日志不能附 request body。

旧 `/enable`、`/disable`、`/change-password`、`/setup` 不能继续绕过管理员验证修改状态；`GET /status` 不返回任何 auth/admin 文件路径。

### 本机命令

- 平台脚本隐藏读取两次密码。
- 明文通过 stdin 单行 JSON 传给 Bundle 内部 `--setup-admin-stdin` 或 `--reset-admin-stdin`。
- 明文不得进入 argv、环境变量、shell history 或日志。
- Bundle 最多读取 16 KiB stdin，处理后释放引用。
- reset 必须验证相同 data dir 的所有权、私有权限、恢复 key 和摘要。

## 7. 实施顺序

严格执行 Phase B 计划：

1. 文件私有权限和所有权。
2. `AdminAuthService` 凭据生命周期与本机恢复。
3. 收紧 `AuthService` 访问密码领域操作并关闭旧绕过接口。
4. 在现有 auth router 中实现三个管理员验证接口。
5. 实现 stdin-only Bundle CLI 与两个统一终端命令。
6. 更新客户端 API 和 AuthContext，不保存管理员密码。
7. 新增独立密码管理页和设置导航。
8. 从“本地访问”删除密码编辑控件，保留状态和入口。
9. 完成 secret、session、ACL、bundle、日志和 UI 回归。

每个任务先写失败测试、确认失败原因与目标行为一致，再实现最小代码并运行聚焦测试。不要一次同时修改服务端安全边界和 UI。

## 8. 必须覆盖的测试

### 服务端

- 管理员首次初始化、重复初始化、错误密码、损坏/部分文件状态。
- 恢复 key 摘要和 data dir 所有权验证。
- macOS `0600` 与 Windows 精确 ACL。
- enable/change/disable 的完整状态矩阵。
- 修改密码后全部现有 session 失效。
- 停用后访问 account/session 删除，管理员凭据保留。
- 旧写接口不能改变状态。
- status/response/header/log/audit 不泄漏路径、hash、key 或密码。
- argv 带明文必须失败；stdin-only CLI 成功。

### 客户端

- 未启用和已启用两种页面状态。
- 三个操作都发送管理员密码到专用 manage API。
- 成功和失败后立即清空管理员密码字段。
- 启用后跳转登录页；修改后其他设备必须重新登录。
- 恢复绕过模式下页面只读。
- “本地访问”没有密码输入框、toggle 或旧 auth 写调用。
- 无 reset 按钮，底部文案精确。

### Secret regression

使用 sentinel `AdminSecret-DoNotLeak-9381` 覆盖成功和失败流程，扫描：

- API response/header
- server audit/console/error
- 进程命令行
- 客户端构建产物
- React context/storage

任何命中都属于阻断缺陷。

## 9. 必须执行的验证

执行 Phase B 计划列出的聚焦命令，并最终运行：

```text
pnpm lint
pnpm typecheck
pnpm --filter @yep-anywhere/server test -- AuthService.test.ts AuthRoutes.test.ts AdminAuthService.test.ts cli.test.ts filePermissions.test.ts
pnpm --filter @yep-anywhere/client test -- client.test.ts AuthContext.test.tsx PasswordManagementSettings.test.tsx LocalAccessSettings.test.tsx
pnpm --filter @yep-anywhere/client build
node --test scripts/service-manager.test.mjs
pnpm test
```

macOS 必须验证真实 `0600` 和所有者；Windows 必须用 `icacls` 验证没有 `Everyone`、`BUILTIN\Users` 等多余授权。两个平台分别保存证据，不得互相推断。

如需启动浏览器或额外 dev server 做 UI 验收，先遵守仓库约定取得用户许可；没有许可时只做代码、构建和非侵入式测试。

## 10. Phase B 完成标准

- 独立密码管理页和导航存在。
- “本地访问”不能绕过管理员验证修改密码。
- 三个写接口缺少或输错管理员密码都统一失败且不改变状态。
- 恢复模式下页面只读、API 拒绝变更。
- 启用后要求登录；修改后所有访问 session 失效；停用后管理员凭据保留。
- 管理员明文不在 argv、客户端 bundle、响应、日志、URL、context/storage 中。
- setup/reset 只在本机通过 stdin 执行，不存在 HTTP reset route。
- macOS/Windows 私有文件权限验证通过。
- 页面无访问密码 reset 按钮，底部精确显示确认文案。
- lint、typecheck、聚焦测试、客户端 build、服务管理回归和全量测试全部通过。

## 11. 工作区与提交边界

开始时执行 `git status --short` 和相关文件的 `git diff`。保留 Phase A 已完成修改及用户其他未提交工作，不覆盖整份文件。

提交顺序保持：私有文件 → 管理员凭据 → 访问密码领域 → 管理 API → 本机恢复 → 客户端 API → 新页面 → 旧入口收口 → 安全回归。提交信息不得提及 AI、Claude 或 Codex。

## 12. 新聊天启动提示词

Phase A 全部完成后，将以下内容作为 Phase B 新聊天的第一条消息：

```text
请执行 Phase B 密码管理与管理员恢复计划。工作目录是 D:\yepanywhere-zpb\yepanywhere_pb_fork。

先完整阅读 AGENTS.md、CLAUDE.md、docs/superpowers/handoffs/2026-08-08-phase-b-password-administration-handoff.md、设计文档和 Phase B 实施计划。先验证并记录 Phase A 的完成证据；如 Phase A 未通过，停止 Phase B。

使用 superpowers:executing-plans 按任务顺序实施，遵循 TDD、系统性调试和 verification-before-completion。复用现有 AuthService、auth routes、filePermissions、yep.mjs、scripts/yep.ps1、yep.sh、scripts/service-manager.test.mjs 和 ci.yml。管理员明文不得进入 Git、argv、环境变量、客户端 bundle、响应或日志。只支持并验收 Windows 与 macOS。不要修改 Phase A 服务生命周期。
```

