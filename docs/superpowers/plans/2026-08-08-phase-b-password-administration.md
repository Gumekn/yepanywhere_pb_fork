# Phase B 密码管理与管理员恢复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增独立“密码管理”设置页，使启用、修改和停用浏览器访问密码都必须通过服务端管理员密码验证，并提供不暴露到 HTTP 的本机管理员恢复机制。

**Architecture:** 保留 `AuthService` 管理访问密码和访问会话，新增独立 `AdminAuthService` 管理 `admin-auth.json` 与 `admin-recovery.key`。三个管理写接口在路由内部逐次校验管理员密码；前端只在当前表单内短暂持有输入值，不创建管理员会话、Cookie 或持久状态。本机初始化/恢复通过 Phase A 的统一终端工具调用只读 stdin 的服务端 CLI，不提供 HTTP 恢复接口。

**Tech Stack:** TypeScript 5.7、Node.js 20+、Hono 4、bcrypt 6、React 19、React Router 7、Vitest 2、Testing Library、PowerShell/Bash 本机隐藏输入、现有 JSON 文件持久化。

## Global Constraints

- Phase B 只能在 Phase A 的自动化与 Windows/macOS 隔离验收全部通过后开始实施。
- 页面只提供启用访问密码、修改访问密码、停用访问密码三个操作；不得增加访问密码“重置”按钮。
- 三个 HTTP 写操作都必须在服务端验证 `adminPassword`；不能依赖前端可见性或访问会话代替管理员验证。
- 修改访问密码不要求旧访问密码，成功后失效全部访问会话；启用后跳转登录；停用后删除访问密码和访问会话，但保留管理员凭据。
- 管理员密码每次操作重新输入；不得创建管理员 session、Cookie、token、localStorage/sessionStorage 或全局 React 状态。
- 不实现连续失败限速、验证码、失败计数、账号锁定或远程管理员恢复。
- 管理员明文不得进入 Git、客户端 bundle、日志、错误对象、API 响应、URL、命令行参数或持久化前端状态。
- `admin-auth.json` 保存 bcrypt 管理员密码哈希、恢复密钥摘要、schema 版本、创建/修改时间；`admin-recovery.key` 保存随机本机恢复密钥。
- macOS 文件权限为 `0600`；Windows ACL 只允许当前服务账户访问（必要的 SYSTEM/Administrators 继承必须显式移除）。本阶段不以 Linux 作为支持或验收平台。
- `AUTH_DISABLED=true` 或 `--auth-disable` 生效时，页面显示警告，三个管理接口拒绝状态变更。
- 管理员密码错误（包括空值）统一返回 HTTP `401` 和 `Administrator verification failed`；不泄漏“管理员是否已配置”之外的凭据细节。
- API 不返回任何 auth/admin 文件路径、哈希、恢复密钥或管理员密码。
- 页面底部必须显示“管理员密码请联系pb获取。”；旧“本地访问”页只显示访问状态和进入密码管理页的链接。
- Phase B 不修改服务生命周期实现；不得与 Phase A 提交混合。

## 数据、接口与错误契约

### 持久化 schema

```ts
export interface AdminAuthStateV1 {
  version: 1;
  passwordHash: string;
  recoveryKeyDigest: string; // sha256(raw recovery key), hex
  createdAt: string;
  updatedAt: string;
}
```

`admin-recovery.key` 为 `crypto.randomBytes(32).toString("base64url") + "\n"`。初始化采用“临时文件 + `fs.rename`”提交，两个文件均在成功写入后强制私有权限；若只存在一个文件，管理接口返回“管理员凭据未完整配置”，本机初始化命令拒绝覆盖并指引恢复/清理。

### HTTP 接口

| Route | Body | 成功 | 失败 |
|---|---|---|---|
| `POST /api/auth/manage/enable` | `{adminPassword,newPassword}` | `200 {success:true,authEnabled:true}` | 401 管理员失败；409 已启用/恢复模式；400 新密码非法 |
| `POST /api/auth/manage/change-password` | `{adminPassword,newPassword}` | `200 {success:true,authEnabled:true,sessionsInvalidated:true}` | 401 管理员失败；409 未启用/恢复模式；400 新密码非法 |
| `POST /api/auth/manage/disable` | `{adminPassword}` | `200 {success:true,authEnabled:false}` | 401 管理员失败；409 已停用/恢复模式 |

统一错误 JSON 只允许 `{ error: string, code: string }`，其中 code 为 `ADMIN_VERIFICATION_FAILED`、`INVALID_PASSWORD`、`AUTH_STATE_CONFLICT`、`AUTH_BYPASS_ACTIVE`、`ADMIN_NOT_CONFIGURED`、`INTERNAL_ERROR`。服务端 500 日志不得附请求 body。

### 本机终端接口

- `node yep.mjs setup-admin`：仅当管理员凭据不存在时，平台引擎隐藏读取两次管理员密码，通过 stdin 传给 Bundle CLI。
- `node yep.mjs reset-admin-password`：平台引擎隐藏读取两次新管理员密码；Bundle CLI 校验当前 data dir 所有权、恢复密钥文件和其 SHA-256 摘要后更新 bcrypt 哈希。
- 内部 Bundle 命令只接受 `--setup-admin-stdin`、`--reset-admin-stdin`；明文不能放在 argv。stdin 格式为单行 JSON `{"password":"..."}`，处理后立即丢弃引用。
- 不增加 `/api/auth/manage/reset`、WebSocket 恢复消息或浏览器入口。

## 文件结构与职责

| 文件 | 变更 | 单一职责 |
|---|---|---|
| `packages/server/src/admin-auth/AdminAuthService.ts` | 新建 | 管理员 schema、错误码、初始化、验证、恢复和文件持久化 |
| `packages/server/src/utils/filePermissions.ts` | 修改 | macOS 0600、Windows 精确 ACL 和所有权检查 |
| `packages/server/test/admin-auth/AdminAuthService.test.ts` | 新建 | 凭据生命周期、权限、损坏文件和秘密不泄漏测试 |
| `packages/server/src/auth/routes.ts` | 修改 | 复用现有 auth router，加入三个管理员验证写路由并移除旧绕过接口和路径泄漏 |
| `packages/server/src/auth/AuthService.ts` | 修改 | 访问密码状态变更和全会话失效原子语义 |
| `packages/server/src/app.ts`、`packages/server/src/index.ts` | 修改 | 初始化并注入 `AdminAuthService`、挂载管理路由 |
| `packages/server/test/auth/AuthRoutes.test.ts` | 修改 | 管理 API 状态矩阵、错误契约、session 回归、旧写接口不可用和 status 不返回路径 |
| `packages/server/src/admin-auth/cli.ts` | 新建 | 从 stdin 本机初始化/恢复，不接受 argv 密码 |
| `packages/server/src/cli.ts` | 修改 | `--setup-admin-stdin` 与 `--reset-admin-stdin` 分支 |
| `yep.mjs`、`scripts/service-manager.test.mjs` | 修改 | 直接复用 Phase A 分发器并测试两个本机管理员动作，不改变 1..12 服务菜单 |
| `scripts/yep.ps1`、`yep.sh` | 修改 | 隐藏读取两次密码并通过 stdin 调用 Bundle |
| `packages/client/src/api/client.ts` | 修改 | 新管理 API 类型与方法，删除旧绕过方法和 `authFilePath` |
| `packages/client/src/contexts/AuthContext.tsx` | 修改 | 暴露管理动作结果，不保存管理员密码或路径 |
| `packages/client/src/pages/settings/PasswordManagementSettings.tsx` | 新建 | 三状态密码管理表单和二次确认 UI |
| `packages/client/src/pages/settings/PasswordManagementSettings.test.tsx` | 新建 | 页面状态、清空秘密、跳转和确认测试 |
| `packages/client/src/pages/settings/LocalAccessSettings.tsx` | 修改 | 删除密码编辑控件，保留状态和入口 |
| `packages/client/src/pages/settings/LocalAccessSettings.test.tsx` | 新建 | 防止管理员验证绕过回归 |
| `packages/client/src/pages/settings/SettingsLayout.tsx`、`packages/client/src/i18n-settings.ts` | 修改 | 注册同级“密码管理”分类 |
| `packages/client/src/i18n/*.json` | 修改 | 六种现有 locale 的导航、表单、警告和错误文案 |
| `docs/project/remote-access.md`、`README.md`、`CLAUDE.md` | 修改 | 管理员初始化、本机恢复、安全边界和访问密码管理说明 |
| `.github/workflows/ci.yml` | 修改 | 复用现有 CI，增加 macOS/Windows 权限和 secret regression 测试 |

---

### Task 1: 实现跨平台私有文件权限与所有权校验

**Files:**
- Modify: `packages/server/src/utils/filePermissions.ts`
- Create: `packages/server/test/utils/filePermissions.test.ts`

**Interfaces:**
- Produces: `enforcePrivateFile(filePath, deps?)`、`assertOwnedPrivatePath(dataDir, filePath, deps?)`。
- Consumes: 可注入 `platform`, `execFile`, `getuid`, `stat`，以便不修改真实 Windows ACL 的单元测试。

- [ ] **Step 1: 写 macOS/Windows 失败测试**

```ts
it("sets 0600 on macOS", async () => {
  await enforcePrivateFile(file, { platform: "darwin" });
  expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
});

it("replaces inherited Windows ACL with current service account", async () => {
  await enforcePrivateFile("C:\\data\\admin-auth.json", {
    platform: "win32", account: "HOST\\svc", execFile,
  });
  expect(execFile).toHaveBeenCalledWith("icacls.exe", expect.arrayContaining([
    "C:\\data\\admin-auth.json", "/inheritance:r", "/grant:r", "HOST\\svc:(R,W)"
  ]));
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm --filter @yep-anywhere/server test -- filePermissions.test.ts`

Expected: FAIL，现有函数在 Windows 为 no-op。

- [ ] **Step 3: 实现权限收紧与所有权验证**

macOS 使用 `chmod(0o600)` 并验证 `stat.uid === process.getuid()`；Windows 依次执行 `icacls /inheritance:r`、`/grant:r <current-account>:(R,W)` 并读取 `icacls` 输出确认不存在 `Everyone`/`Users` 授权。命令参数使用数组传递，不能拼接 shell 字符串。

- [ ] **Step 4: 保持现有 API 兼容**

让 `enforceOwnerReadWriteFilePermissions` 内部调用新函数，避免其他服务文件权限回归；Windows 收紧只对明确调用 `enforcePrivateFile` 的敏感文件生效，不批量改整个 data dir。

- [ ] **Step 5: 运行聚焦回归并提交**

Run: `pnpm --filter @yep-anywhere/server test -- filePermissions.test.ts AuthService.test.ts`

Expected: PASS。

```powershell
git add packages/server/src/utils/filePermissions.ts packages/server/test/utils/filePermissions.test.ts
git commit -m "feat: enforce private credential file permissions"
```

### Task 2: 实现管理员凭据生命周期与本机恢复

**Files:**
- Create: `packages/server/src/admin-auth/AdminAuthService.ts`
- Create: `packages/server/test/admin-auth/AdminAuthService.test.ts`

**Interfaces:**
- Produces: `initialize()`, `isConfigured()`, `setup(password)`, `verify(password)`, `resetWithLocalRecovery(password)`, `getPublicStatus()`。
- Consumes: data dir、bcrypt、`enforcePrivateFile`、`assertOwnedPrivatePath`；不得提供返回 hash/key/path 的公共方法。

- [ ] **Step 1: 写 schema 与首次初始化失败测试**

```ts
expect(service.isConfigured()).toBe(false);
const result = await service.setup("approved-admin-password");
expect(result).toEqual({ configured: true });
expect(await service.verify("approved-admin-password")).toBe(true);
expect(await service.verify("wrong-password")).toBe(false);
expect(await fs.stat(path.join(dir, "admin-auth.json"))).toMatchObject({ mode: expect.any(Number) });
```

断言 JSON 只有 `version,passwordHash,recoveryKeyDigest,createdAt,updatedAt`，不含明文；key 为 32-byte base64url。

- [ ] **Step 2: 写损坏/部分状态/重复 setup 失败测试**

覆盖：只存在 JSON、只存在 key、version 非 1、非法 JSON、重复 `setup`、少于 6 字符密码。任何失败均不得覆盖现有文件。

- [ ] **Step 3: 运行测试确认失败**

Run: `pnpm --filter @yep-anywhere/server test -- AdminAuthService.test.ts`

Expected: FAIL，模块不存在。

- [ ] **Step 4: 实现原子初始化**

```ts
const rawRecoveryKey = crypto.randomBytes(32).toString("base64url");
const state: AdminAuthStateV1 = {
  version: 1,
  passwordHash: await bcrypt.hash(password, 12),
  recoveryKeyDigest: createHash("sha256").update(rawRecoveryKey).digest("hex"),
  createdAt: now,
  updatedAt: now,
};
```

分别写 `.tmp-<pid>-<random>`，收紧权限，再 rename；失败时只清理本次临时文件。日志只能出现 `[AdminAuth] setup succeeded|failed`，不能插入 error 中的输入值。

- [ ] **Step 5: 实现验证和本机 reset**

`verify` 在未配置或 bcrypt 失败时只返回 `false`。`resetWithLocalRecovery` 先验证 data dir/两个文件所有权与权限，再读取 key、计算 SHA-256、用 `timingSafeEqual` 比较摘要，最后只替换 password hash/updatedAt，恢复 key 保持不变。

- [ ] **Step 6: 增加秘密不泄漏断言**

将 sentinel `AdminSecret-DoNotLeak-9381` 作为输入，spy `console`/logger、捕获异常、序列化所有公开结果，断言均不包含 sentinel、passwordHash、recoveryKeyDigest、文件路径。

- [ ] **Step 7: 运行测试并提交**

Run: `pnpm --filter @yep-anywhere/server test -- AdminAuthService.test.ts filePermissions.test.ts`

Expected: PASS。

```powershell
git add packages/server/src/admin-auth/AdminAuthService.ts packages/server/test/admin-auth/AdminAuthService.test.ts
git commit -m "feat: add local administrator credential store"
```

### Task 3: 收紧访问密码领域操作与移除旧绕过接口

**Files:**
- Modify: `packages/server/src/auth/AuthService.ts`
- Modify: `packages/server/src/auth/routes.ts`
- Modify: `packages/server/test/auth/AuthService.test.ts`
- Modify: `packages/server/test/auth/AuthRoutes.test.ts`

**Interfaces:**
- Produces: `enableAccessPassword(newPassword)`, `changeAccessPasswordAndInvalidateSessions(newPassword)`, `disableAccessPassword()`；保留现有 `invalidateAllSessions()` 公共能力。
- Removes: HTTP `POST /enable`、`POST /disable`、`POST /change-password`、`POST /setup` 的写能力；这些路径返回 `404` 或明确 `410`，不能继续执行状态变更。

- [ ] **Step 1: 写全会话失效和停用语义失败测试**

```ts
await service.enableAccessPassword("first-password");
const a = await service.createSession("device-a");
const b = await service.createSession("device-b");
await service.changeAccessPasswordAndInvalidateSessions("second-password");
expect(await service.validateSession(a)).toBe(false);
expect(await service.validateSession(b)).toBe(false);
expect(await service.verifyPassword("second-password")).toBe(true);
```

停用测试断言 `enabled=false`、访问 account 删除、sessions 清空；管理员文件不属于该 service，因而不会被触碰。

- [ ] **Step 2: 写旧接口不可绕过测试**

依次请求 `/enable`、`/disable`、`/change-password`、`/setup`，断言没有管理员凭据时均不能改变状态。`GET /status` 响应键中不得有 `authFilePath`。

- [ ] **Step 3: 运行测试确认失败**

Run: `pnpm --filter @yep-anywhere/server test -- AuthService.test.ts AuthRoutes.test.ts`

Expected: FAIL，因为旧写接口仍可用且 status 返回文件路径。

- [ ] **Step 4: 实现单次保存的访问状态变更**

修改密码先完成 bcrypt，随后同步替换 hash，并复用从现有 `invalidateAllSessions()` 提取的 `clearAllSessionsInMemory()` 清空 session，最后只 `await save()` 一次；公开的 `invalidateAllSessions()` 也调用同一 helper 后保存。启用/停用同理。保留旧 TypeScript 方法名时只能作为 deprecated 内部 alias，HTTP 路由不得调用。

- [ ] **Step 5: 精简公共 auth routes**

保留 `/status`、`/login`、`/logout`、`/localhost-access`。status 只返回：

```json
{"enabled":true,"authenticated":false,"setupRequired":false,"disabledByEnv":false,"hasDesktopToken":false,"localhostOpen":false,"adminConfigured":true}
```

`adminConfigured` 由后续依赖注入；不返回任何文件路径。

- [ ] **Step 6: 运行测试并提交**

Run: `pnpm --filter @yep-anywhere/server test -- AuthService.test.ts AuthRoutes.test.ts`

Expected: PASS。

```powershell
git add packages/server/src/auth/AuthService.ts packages/server/src/auth/routes.ts packages/server/test/auth/AuthService.test.ts packages/server/test/auth/AuthRoutes.test.ts
git commit -m "fix: close legacy access password mutation paths"
```

### Task 4: 实现三项管理员验证 HTTP 操作

**Files:**
- Modify: `packages/server/src/auth/routes.ts`
- Modify: `packages/server/test/auth/AuthRoutes.test.ts`
- Modify: `packages/server/src/app.ts`
- Modify: `packages/server/src/index.ts`

**Interfaces:**
- Produces: 现有 `createAuthRoutes` 中的 `/manage/enable`、`/manage/change-password`、`/manage/disable` 三个路由。
- Consumes: Task 2 `AdminAuthService.verify` 与 Task 3 的三个访问密码领域方法。

- [ ] **Step 1: 写完整路由状态矩阵失败测试**

每个 endpoint 覆盖：空 admin、错误 admin、admin 未配置、恢复模式、错误 auth 当前状态、新密码缺失/少于 6、成功。错误管理员统一：

```ts
expect(res.status).toBe(401);
expect(await res.json()).toEqual({
  error: "Administrator verification failed",
  code: "ADMIN_VERIFICATION_FAILED",
});
```

- [ ] **Step 2: 写 session 与 cookie 回归测试**

change 成功后两个现有 session 均失效；disable 成功后访问 account/session 删除、admin 仍可验证；enable 成功后不创建访问 session。响应不得设置管理员 Cookie，也不得 echo request 字段。

- [ ] **Step 3: 运行测试确认失败**

Run: `pnpm --filter @yep-anywhere/server test -- AuthRoutes.test.ts`

Expected: FAIL，路由不存在。

- [ ] **Step 4: 实现统一解析和验证顺序**

每个 handler 按固定顺序执行：恢复模式检查 → JSON shape → `adminAuthService.isConfigured` → `verify(adminPassword)` → auth 状态检查 → 新访问密码规则 → 领域写操作。即使管理员为空也走统一 401 分支；不得在日志中传递 `body`。

```ts
if (!(await adminAuthService.verify(typeof body.adminPassword === "string" ? body.adminPassword : ""))) {
  audit({ action, outcome: "failure", reason: "verification" });
  return c.json({ error: "Administrator verification failed", code: "ADMIN_VERIFICATION_FAILED" }, 401);
}
```

- [ ] **Step 5: 注入服务并挂载路由**

`index.ts` 在监听前初始化 `AdminAuthService`；`app.ts` 将 `/api/auth/manage` 挂到 auth route namespace。虽然 auth middleware 对 `/api/auth/*` 放行，manage route 自身必须始终执行管理员验证；增加注释和测试锁定这一安全边界。

- [ ] **Step 6: 测试日志和响应不泄密**

用 sentinel 请求三条路径成功与失败，收集 audit spy、console spy、响应 body/header，断言 sentinel、hash/key/path 均不存在；audit 仅包含 `{action,outcome,reason?}`。

- [ ] **Step 7: 运行认证回归并提交**

Run: `pnpm --filter @yep-anywhere/server test -- AuthRoutes.test.ts AuthService.test.ts`

Expected: PASS。

```powershell
git add packages/server/src/auth/routes.ts packages/server/test/auth/AuthRoutes.test.ts packages/server/src/app.ts packages/server/src/index.ts
git commit -m "feat: require administrator verification for password changes"
```

### Task 5: 实现本机管理员初始化与恢复命令

**Files:**
- Create: `packages/server/src/admin-auth/cli.ts`
- Create: `packages/server/test/admin-auth/cli.test.ts`
- Modify: `packages/server/src/cli.ts`
- Modify: `yep.mjs`
- Modify: `scripts/yep.ps1`
- Modify: `yep.sh`
- Modify: `scripts/service-manager.test.mjs`

**Interfaces:**
- Produces: Bundle 内部 `--setup-admin-stdin`、`--reset-admin-stdin`；用户动作 `setup-admin`、`reset-admin-password`。
- Consumes: stdin 单行 JSON；当前 Phase A profile/data-dir 参数。

- [ ] **Step 1: 写 CLI 安全边界失败测试**

测试 argv 带 `--setup-admin my-secret` 必须以 `2` 失败；stdin 模式成功；非本机 data dir 所有权、缺 recovery key、摘要不匹配均失败；不存在任何 HTTP reset route。

- [ ] **Step 2: 实现 stdin-only server CLI**

最多读取 16 KiB stdin，JSON 只允许 `password` 字符串，长度至少 6；解析后调用 `setup` 或 `resetWithLocalRecovery`。成功只输出“Administrator credentials configured/reset successfully.”，不输出文件路径或恢复 key。

- [ ] **Step 3: 扩展分发契约但不改 Phase A 数字菜单**

`setup-admin` 与 `reset-admin-password` 作为直接命令和 `help` 的“本机安全操作”段落存在；Phase A 的 1..12 菜单保持不变。两个动作要求 Bundle，且只能在 Windows（Node.js 平台标识 `win32`）或 macOS（Node.js 平台标识 `darwin`）本机运行。

- [ ] **Step 4: 实现平台隐藏输入**

PowerShell 使用两次 `Read-Host -AsSecureString`，比较后在内存中转为普通字符串、序列化 JSON、通过 stdin 管道给 Node，`finally` 清零 BSTR。Bash 使用 `read -r -s` 两次，禁止 shell history/argv，使用 Node 小段代码从环境外的 stdin 构造 JSON 管道；脚本退出前 `unset password confirm`。

- [ ] **Step 5: 验证明文不在进程命令行**

在测试中用 sentinel 执行命令并同时枚举 `Win32_Process.CommandLine`/`ps -o command`，断言只看到 `--setup-admin-stdin` 或 `--reset-admin-stdin`，看不到 sentinel。

- [ ] **Step 6: 运行测试并提交**

Run: `pnpm --filter @yep-anywhere/server test -- admin-auth/cli.test.ts AdminAuthService.test.ts`

Run: `node --test scripts/service-manager.test.mjs`

Expected: PASS。

```powershell
git add packages/server/src/admin-auth/cli.ts packages/server/test/admin-auth/cli.test.ts packages/server/src/cli.ts yep.mjs scripts/yep.ps1 yep.sh scripts/service-manager.test.mjs
git commit -m "feat: add local-only administrator recovery commands"
```

### Task 6: 增加客户端 API 与认证状态动作

**Files:**
- Modify: `packages/client/src/api/client.ts`
- Modify: `packages/client/src/api/client.test.ts`
- Modify: `packages/client/src/contexts/AuthContext.tsx`
- Create: `packages/client/src/contexts/AuthContext.test.tsx`

**Interfaces:**
- Produces: `api.enableManagedAuth`, `api.changeManagedAuthPassword`, `api.disableManagedAuth`；AuthContext 同名动作。
- Removes: `authFilePath`、`enableAuth`、`disableAuth`、`changePassword`、`setupAccount` 浏览器写能力。

- [ ] **Step 1: 写客户端请求失败测试**

```ts
await api.enableManagedAuth("admin", "new-access-password");
expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/auth/manage/enable"), expect.objectContaining({
  method: "POST",
  body: JSON.stringify({ adminPassword: "admin", newPassword: "new-access-password" }),
}));
```

另两项分别命中 `/change-password` 与 `/disable`，不存在对旧 `/auth/enable|disable|change-password|setup` 的调用。

- [ ] **Step 2: 更新 AuthStatus 与 context 状态**

`AuthStatus` 删除 `authFilePath`，增加 `adminConfigured:boolean`。Context 管理动作只接收参数并立即 await API；不得把 `adminPassword` 放进 `useState`、context value、事件总线或日志。

- [ ] **Step 3: 定义动作后的认证状态**

- enable：`authEnabled=true,isAuthenticated=false`，清 login-required 状态后导航 `/login`。
- change：`authEnabled=true,isAuthenticated=false`，所有 session 已失效，导航 `/login`。
- disable：`authEnabled=false,isAuthenticated=true`，保持 localhost 状态并重新 `checkAuth()`。

- [ ] **Step 4: 运行客户端聚焦测试**

Run: `pnpm --filter @yep-anywhere/client test -- client.test.ts AuthContext.test.tsx`

Expected: PASS；mock 调用完成后无法从 context value 读取管理员输入。

- [ ] **Step 5: 提交**

```powershell
git add packages/client/src/api/client.ts packages/client/src/api/client.test.ts packages/client/src/contexts/AuthContext.tsx packages/client/src/contexts/AuthContext.test.tsx
git commit -m "feat: add administrator-verified auth client actions"
```

### Task 7: 构建独立密码管理页与导航

**Files:**
- Create: `packages/client/src/pages/settings/PasswordManagementSettings.tsx`
- Create: `packages/client/src/pages/settings/PasswordManagementSettings.test.tsx`
- Modify: `packages/client/src/pages/settings/SettingsLayout.tsx`
- Modify: `packages/client/src/i18n-settings.ts`
- Modify: `packages/client/src/i18n/en.json`
- Modify: `packages/client/src/i18n/zh-CN.json`
- Modify: `packages/client/src/i18n/es.json`
- Modify: `packages/client/src/i18n/fr.json`
- Modify: `packages/client/src/i18n/de.json`
- Modify: `packages/client/src/i18n/ja.json`

**Interfaces:**
- Produces: settings category id `password-management`，图标 `🔐`，组件 `PasswordManagementSettings`。
- Consumes: Task 6 AuthContext 管理动作与 `authEnabled/authDisabledByEnv/adminConfigured`。

- [ ] **Step 1: 写导航与停用状态失败测试**

断言分类与“外观”“模型”同级，label/description 为“密码管理 / 启用、修改或停用浏览器访问密码”；auth 停用时只渲染管理员密码、新访问密码、确认密码和启用按钮。

- [ ] **Step 2: 写启用状态和恢复模式失败测试**

auth 启用时同时渲染修改卡片和停用卡片；停用需要先点击危险按钮，再在确认 UI 点击“确认停用”。`authDisabledByEnv=true` 时显示恢复模式警告且所有 submit disabled。

- [ ] **Step 3: 写秘密清理与动作结果测试**

成功和 API 抛错两条路径都断言管理员密码 input 变为空；建议同时清空新密码与确认密码。enable/change 成功触发 `/login`；disable 成功刷新为停用状态。测试不得 snapshot 明文密码。

- [ ] **Step 4: 实现页面局部状态**

页面内使用三个独立表单，管理员密码 state 绝不提升到 context。提交结构：

```ts
try {
  await auth.enableManagedAuth(adminPassword, newPassword);
} catch (error) {
  setError(toSafeMessage(error));
} finally {
  setAdminPassword("");
  setNewPassword("");
  setConfirmPassword("");
}
```

客户端校验新密码至少 6 字符且两次一致；服务端仍重复验证。

- [ ] **Step 5: 添加精确文案**

中文底部必须逐字为：`管理员密码请联系pb获取。`。英文为 `Contact pb to obtain the administrator password.`；其他 locale 提供等义翻译。增加 `settingsPasswordManagementTitle/Description`、状态、启用、修改、停用、确认、恢复模式、校验和安全错误键。

- [ ] **Step 6: 运行页面测试**

Run: `pnpm --filter @yep-anywhere/client test -- PasswordManagementSettings.test.tsx`

Expected: PASS。

- [ ] **Step 7: 提交**

```powershell
git add packages/client/src/pages/settings/PasswordManagementSettings.tsx packages/client/src/pages/settings/PasswordManagementSettings.test.tsx packages/client/src/pages/settings/SettingsLayout.tsx packages/client/src/i18n-settings.ts packages/client/src/i18n
git commit -m "feat: add password management settings page"
```

### Task 8: 移除“本地访问”密码绕过并保留状态入口

**Files:**
- Modify: `packages/client/src/pages/settings/LocalAccessSettings.tsx`
- Create: `packages/client/src/pages/settings/LocalAccessSettings.test.tsx`
- Modify: `packages/client/src/i18n/en.json`
- Modify: `packages/client/src/i18n/zh-CN.json`
- Modify: `packages/client/src/i18n/es.json`
- Modify: `packages/client/src/i18n/fr.json`
- Modify: `packages/client/src/i18n/de.json`
- Modify: `packages/client/src/i18n/ja.json`

**Interfaces:**
- Produces: 只读访问密码状态 badge + `/settings/password-management` 链接。
- Removes: `requirePassword`、`authPassword`、`authPasswordConfirm`、密码 toggle/inputs、旧 auth 写调用和相关 apply 分支。

- [ ] **Step 1: 写不可绕过失败测试**

渲染 LocalAccessSettings 后断言不存在 password input、不存在“要求密码”toggle、不调用任何 manage/legacy auth mutation；存在“已启用/已停用”状态和“前往密码管理”链接。

- [ ] **Step 2: 从合并表单删除认证编辑状态**

`checkForChanges` 和 `updateHasChanges` 只比较端口、network、allowed hosts、localhost open；`handleApplyChanges` 不执行任何访问密码动作。保留 auth status 是为了控制 localhost-open 可见性和显示入口。

- [ ] **Step 3: 实现状态卡和链接**

```tsx
<Link to={`${basePath}/settings/password-management`} className="settings-button">
  {t("localAccessOpenPasswordManagement")}
</Link>
```

恢复模式时显示警告，但链接仍可进入只读的密码管理页。

- [ ] **Step 4: 运行本地访问与密码页测试**

Run: `pnpm --filter @yep-anywhere/client test -- LocalAccessSettings.test.tsx PasswordManagementSettings.test.tsx`

Expected: PASS。

- [ ] **Step 5: 扫描旧浏览器写路径**

Run: `rg -n 'auth/(enable|disable|change-password|setup)|enableAuth\(|disableAuth\(|changePassword\(' packages/client/src`

Expected: 无匹配；登录/logout/localhost-access 不在该表达式范围。

- [ ] **Step 6: 提交**

```powershell
git add packages/client/src/pages/settings/LocalAccessSettings.tsx packages/client/src/pages/settings/LocalAccessSettings.test.tsx packages/client/src/i18n
git commit -m "fix: remove access password controls from local settings"
```

### Task 9: 安全回归、跨平台 ACL CI 与文档验收

**Files:**
- Modify: `.github/workflows/ci.yml`
- Modify: `docs/project/remote-access.md`
- Modify: `README.md`
- Modify: `CLAUDE.md`

**Interfaces:**
- Produces: macOS/Windows 认证安全门禁、本机恢复手册和 Phase B 验收证据。

- [ ] **Step 1: 扩展现有 CI matrix**

在现有 `.github/workflows/ci.yml` 增加 macOS/Windows matrix，不新建 workflow。macOS 运行 `0600` 所有权测试、全部 auth/admin/client 聚焦测试和客户端 build；Windows 运行相同聚焦测试及 `filePermissions`、`AdminAuthService` 真实临时文件 ACL 测试。Windows 测试用 `icacls <file>` 断言没有 `Everyone`/`BUILTIN\\Users`，并在 finally 只删除测试临时目录。

- [ ] **Step 2: 添加客户端 bundle secret regression**

测试构建前在测试进程输入 sentinel `AdminSecret-DoNotLeak-9381` 完成 API/component 流程；构建后运行：

```powershell
rg -n "AdminSecret-DoNotLeak-9381|admin-recovery\.key|recoveryKeyDigest|passwordHash" packages/client/dist
```

Expected: 无匹配。文件名与服务端类型可以存在于 server bundle，但不得存在客户端 bundle。

- [ ] **Step 3: 添加网络和日志泄漏回归**

服务端测试遍历 manage/status 的所有成功/失败响应、headers 与 audit/console 输出，断言不含 sentinel、`admin-auth.json` 绝对路径、raw recovery key、bcrypt hash。管理员错误只有统一文案。

- [ ] **Step 4: 更新本机初始化与恢复文档**

文档只给：

```text
node yep.mjs setup-admin
node yep.mjs reset-admin-password
```

明确必须在服务电脑、使用相同 profile/data dir、密码隐藏输入、恢复依赖 data dir 所有权与 recovery key；主机账户可读写 data dir 是最终信任边界。不得在示例中放真实管理员密码或恢复 key。

- [ ] **Step 5: 记录浏览器验收矩阵（不自动启动额外浏览器）**

按仓库约定，先完成代码与非侵入式检查；如需 UI 实测，先获得用户许可再启动浏览器/dev server。手工矩阵覆盖：未启用、已启用、恢复模式、三次错误管理员密码、启用跳登录、修改令两台设备重新登录、停用后再次启用、底部精确文案、无 reset 按钮。

- [ ] **Step 6: 运行完整回归**

Run: `pnpm lint`

Run: `pnpm typecheck`

Run: `pnpm --filter @yep-anywhere/server test -- AuthService.test.ts AuthRoutes.test.ts AdminAuthService.test.ts cli.test.ts filePermissions.test.ts`

Run: `pnpm --filter @yep-anywhere/client test -- client.test.ts AuthContext.test.tsx PasswordManagementSettings.test.tsx LocalAccessSettings.test.tsx`

Run: `pnpm --filter @yep-anywhere/client build`

Run: `pnpm test`

Expected: 全部 PASS；bundle 扫描无 secret 命中。

- [ ] **Step 7: 对照设计 6.6 完成验收记录**

逐项记录命令、HTTP 状态、session ID 前后有效性、文件 mode/ACL、响应/日志扫描结果和页面截图路径。任何一项未通过不得标记 Phase B 完成。

- [ ] **Step 8: 提交**

```powershell
git add .github/workflows/ci.yml docs/project/remote-access.md README.md CLAUDE.md
git commit -m "test: verify password administration security boundaries"
```

## Phase B 最终验证清单

- [ ] 设置导航有独立 `🔐 密码管理`，与外观/模型同级。
- [ ] “本地访问”没有密码 input、toggle 或旧 auth 写调用，只有状态和入口。
- [ ] enable/change/disable 三项缺少或错误管理员密码均返回统一 401，状态不变。
- [ ] 恢复模式下页面只读，manage API 返回 `AUTH_BYPASS_ACTIVE`。
- [ ] 启用访问密码后跳登录且不自动创建访问 session。
- [ ] 修改访问密码不要求旧访问密码，并使所有现有访问 session 失效。
- [ ] 停用后 access account/session 删除，admin credentials/recovery key 保留且可再次启用。
- [ ] 旧 `/auth/enable|disable|change-password|setup` 无法改变状态。
- [ ] status/API 不返回 auth/admin 文件路径、hash、key 或密码。
- [ ] 管理员密码不出现在 argv、client bundle、日志、response、URL、React context/storage。
- [ ] 本机 setup/reset 校验相同 data dir 的所有权和 recovery key 摘要；不存在 HTTP reset route。
- [ ] macOS 两个文件为 0600 且属于当前服务账户；Windows ACL 只允许当前服务账户。
- [ ] UI 成功/失败后管理员密码字段立即清空；无失败限速/锁定/reset 按钮。
- [ ] 中文页底逐字显示“管理员密码请联系pb获取。”。
- [ ] lint、typecheck、server/client 测试、client build、全量测试和安全扫描全部通过。

## 提交与上线边界

Phase B 按服务端凭据 → 访问密码领域 → 管理 API → 本机恢复 → 客户端 API → 新页面 → 旧入口收口 → 安全回归的顺序提交。上线前必须先在隔离 profile 初始化管理员凭据并完成三操作矩阵；生产初始化只在服务所在电脑执行，禁止把初始管理员密码写入部署脚本、plist、Scheduled Task 参数、`.env`、GitHub Actions 或文档。
