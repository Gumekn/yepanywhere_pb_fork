# Phase A 跨平台服务管理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 仅通过终端入口 `node yep.mjs`，在 Windows 与 macOS 上以相同菜单、动作和退出码安全管理开发服务、生产服务、登录自启动、自愈、状态和日志。

**Architecture:** 不新增运行时文件。`yep.mjs` 继续作为薄分发器，Windows 生命周期留在现有 `scripts/yep.ps1` 和 Scheduled Task 脚本，macOS 生命周期留在现有 `yep.sh` 和 LaunchAgent 脚本。Phase A 只新增 `scripts/service-manager.test.mjs`，用 Node 内置测试框架统一覆盖分发契约、两个平台引擎的黑盒行为以及显式开启的隔离生命周期测试。

**Tech Stack:** Node.js 20+ ESM、Node `node:test`、PowerShell 5.1/7、Bash 3.2+、Windows Task Scheduler、macOS launchd、现有 GitHub Actions。

## Global Constraints

- 官方且唯一的用户入口为 `node yep.mjs`；不新增 `.cmd`、`.command`、桌面快捷方式或原生 GUI。
- 仅支持 Windows（Node.js `win32`）和 macOS（Node.js `darwin`）；Linux 等其他平台明确输出“不受支持”并退出 `2`，不能按 macOS 处理。
- Phase A 不新增运行时脚本、helper、module 或配置文件；只允许新增 `scripts/service-manager.test.mjs`。
- 必须复用现有 `yep.mjs`、`scripts/yep.ps1`、`yep.sh`、Windows Scheduled Task 安装/卸载/运行脚本及 macOS LaunchAgent 安装/卸载脚本。
- 两个平台的菜单编号、动作名、动作参数和退出码必须一致；内部可以分别使用 Scheduled Task 与 launchd。
- 状态和停止操作不能只依据端口；必须联合校验托管器、PID、命令入口绝对路径、端口和当前实例配置。
- Windows 不得新增或遗留 Machine scope 环境变量；macOS plist 只保存当前实例需要的环境。
- `status`、`logs` 和已构建生产服务启停不依赖 pnpm；`start-dev`、`restart-dev`、`rebuild` 才检查项目固定的 pnpm。
- 默认测试不得注册、卸载、启动或停止真实任务/LaunchAgent；危险测试只有设置 `YEP_SERVICE_MANAGER_LIFECYCLE_TEST=1` 才执行。
- 生命周期测试必须同时隔离任务名/labels、端口、profile、数据目录和日志目录，清理时只能使用这些精确值。
- 当前工作区已有未提交脚本修改；实施时逐文件合并，禁止覆盖整份用户文件。

## 动作与退出码契约

菜单和直接命令固定为：

| 编号 | 动作 | 含义 |
|---|---|---|
| `1` | `status` | 查看生产、开发、托管、自启动、自愈、身份和日志状态 |
| `2` | `start-prod` | 通过操作系统托管器启动生产 Bundle |
| `3` | `stop-prod` | 主动停止生产服务，当前登录会话不再自愈 |
| `4` | `restart-prod` | 保持自启动配置不变，停止后重新启动生产服务 |
| `5` | `start-dev` | 启动开发服务，支持 `--fg`/`--bg` |
| `6` | `stop-dev` | 只停止当前 repo 的开发服务 |
| `7` | `restart-dev` | 只重启当前 repo 的开发服务 |
| `8` | `enable-autostart` | 只启用未来登录启动，不立即启动服务 |
| `9` | `disable-autostart` | 只停用未来登录启动，不停止当前服务 |
| `10` | `rebuild` | 使用现有部署脚本重构建并重启生产服务 |
| `11` | `logs` | 输出真实日志路径及存在状态 |
| `12` | `stop-all` | 安全停止当前实例的开发和生产服务 |
| `0` | `quit` | 退出 |

| 退出码 | 含义 |
|---|---|
| `0` | 成功，或已经处于目标状态 |
| `2` | 未知动作、参数错误或平台不受支持 |
| `3` | 缺少当前动作需要的 Node、PowerShell/Bash、pnpm、Bundle 或平台脚本 |
| `4` | 端口被非目标进程占用，或进程身份不匹配 |
| `5` | Scheduled Task/launchd 操作失败 |
| `6` | 操作执行后未达到目标状态 |

## 文件结构与复用边界

| 文件 | 变更 | 职责 |
|---|---|---|
| `yep.mjs` | 修改 | 菜单、平台识别、动作校验、依赖检查、平台分发、退出码传播 |
| `scripts/yep.ps1` | 修改 | Windows 动作编排、身份验证、状态、日志和安全停止 |
| `scripts/install-task-scheduler.ps1` | 修改 | 注册精确任务动作、登录自启动和失败重启，不写全局环境 |
| `scripts/uninstall-task-scheduler.ps1` | 修改 | 只卸载指定任务并处理其拥有的进程 |
| `scripts/run-yepanywhere.ps1` | 修改 | 复用为任务运行入口，设置进程局部环境、真实日志并等待生产进程 |
| `yep.sh` | 修改 | macOS 动作编排、身份验证、状态、日志和安全停止 |
| `scripts/install-launchagents.sh` | 修改 | 继续生成现有三个 plist，支持隔离值和 `--no-start` |
| `scripts/uninstall-launchagents.sh` | 修改 | 支持精确停止、仅停用自启动和完整卸载三种模式 |
| `scripts/service-manager.test.mjs` | **新建（唯一）** | Node 契约、平台黑盒、隔离安全与可选生命周期测试 |
| `package.json` | 修改 | 增加 `test:service-manager` 命令 |
| `.github/workflows/ci.yml` | 修改 | 在现有 workflow 中增加 Windows/macOS 测试矩阵 |
| `README.md`、`CLAUDE.md`、`docs/DEPLOYMENT_MODES.md` | 修改 | 统一终端入口、菜单、日志、退出码和验收方法 |

不创建 `scripts/service-manager/contract.mjs`、`windows.psm1`、`macos.sh`、平台独立测试文件、新 workflow 或新手工测试文档。

---

### Task 1: 用唯一测试文件固化分发器契约

**Files:**
- Create: `scripts/service-manager.test.mjs`
- Modify: `yep.mjs`
- Modify: `package.json`

**Interfaces:**
- Produces: `MENU_ITEMS`、`detectPlatform(nodePlatform)`、`dispatch(options)`、`main(options)`。
- `main` options: `{ argv, platform, dispatchImpl, input, output, error }`；生产默认值来自 `process`，测试可注入。
- `dispatch` options: `{ target, action, actionArgs, spawnImpl }`；返回平台进程的整数退出码。

- [ ] **Step 1: 创建测试文件并写失败的菜单、平台和退出码测试**

`scripts/service-manager.test.mjs` 只使用 Node 内置模块：

```js
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  MENU_ITEMS,
  detectPlatform,
  main,
} from "../yep.mjs";

test("menu matches the approved 1..12 contract", () => {
  assert.deepEqual(MENU_ITEMS.map(({ key, action }) => [key, action]), [
    ["1", "status"], ["2", "start-prod"], ["3", "stop-prod"],
    ["4", "restart-prod"], ["5", "start-dev"], ["6", "stop-dev"],
    ["7", "restart-dev"], ["8", "enable-autostart"],
    ["9", "disable-autostart"], ["10", "rebuild"], ["11", "logs"],
    ["12", "stop-all"], ["0", "quit"],
  ]);
});

test("only win32 and darwin are supported", () => {
  assert.equal(detectPlatform("win32"), "windows");
  assert.equal(detectPlatform("darwin"), "macos");
  assert.equal(detectPlatform("linux"), null);
});

test("main propagates the platform engine exit code", async () => {
  const code = await main({
    argv: ["status"],
    platform: "win32",
    dispatchImpl: async () => 6,
  });
  assert.equal(code, 6);
});
```

- [ ] **Step 2: 运行测试确认旧实现失败**

Run: `node --test scripts/service-manager.test.mjs`

Expected: FAIL；当前 `yep.mjs` 未导出契约、菜单不同、Linux 被映射为 macOS，且退出码未传播。

- [ ] **Step 3: 将现有 `yep.mjs` 改为可导入的薄分发器**

核心结构固定为：

```js
export function detectPlatform(nodePlatform) {
  if (nodePlatform === "win32") return "windows";
  if (nodePlatform === "darwin") return "macos";
  return null;
}

export async function main({
  argv = process.argv.slice(2),
  platform = process.platform,
  dispatchImpl = dispatch,
  input = process.stdin,
  output = process.stdout,
  error = process.stderr,
} = {}) {
  const target = detectPlatform(platform);
  if (!target) {
    error.write(`不受支持的平台: ${platform}；仅支持 Windows 和 macOS。\n`);
    return 2;
  }
  const action = argv[0] ?? await readMenuChoice({ input, output });
  if (action === "quit") return 0;
  if (!VALID_ACTIONS.has(action)) return 2;
  return dispatchImpl({ target, action, actionArgs: argv.slice(1) });
}
```

入口调用必须写回退出码：

```js
if (isDirectInvocation(import.meta.url, process.argv[1])) {
  process.exitCode = await main();
}
```

删除平台选择页面、`Linux -> macOS` 回退和 macOS 特殊动作映射。`status` 等查询动作不检查 pnpm；只有开发和重构建动作检查 pnpm。

- [ ] **Step 4: 补充参数转发、未知动作、缺失引擎和平台映射测试**

同一测试文件增加：

```js
test("direct arguments are forwarded unchanged", async () => {
  let received;
  const code = await main({
    argv: ["start-dev", "--fg"],
    platform: "darwin",
    dispatchImpl: async (request) => { received = request; return 0; },
  });
  assert.equal(code, 0);
  assert.deepEqual(received, {
    target: "macos", action: "start-dev", actionArgs: ["--fg"],
  });
});

test("unknown actions return usage error", async () => {
  assert.equal(await main({ argv: ["unknown"], platform: "win32" }), 2);
});
```

用 fake `spawnImpl` 分别返回 `0`、`5`、`6`，断言 `dispatch` 原样返回；验证 Windows 只调用 `scripts/yep.ps1`，macOS 只调用 `yep.sh`。

- [ ] **Step 5: 增加测试命令并运行**

在 `package.json` 增加：

```json
"test:service-manager": "node --test scripts/service-manager.test.mjs"
```

Run: `pnpm test:service-manager`

Expected: PASS；测试数量不低于 8，0 failure，Linux 注入测试返回 `2` 且没有调用 Bash。

- [ ] **Step 6: 提交分发器契约**

```powershell
git add yep.mjs scripts/service-manager.test.mjs package.json
git commit -m "fix: unify service manager dispatch contract"
```

### Task 2: 复用现有 Windows 脚本修复生命周期和安全停止

**Files:**
- Modify: `scripts/service-manager.test.mjs`
- Modify: `scripts/yep.ps1`
- Modify: `scripts/install-task-scheduler.ps1`
- Modify: `scripts/uninstall-task-scheduler.ps1`
- Modify: `scripts/run-yepanywhere.ps1`

**Interfaces:**
- Consumes: `YEP_TASK_NAME`、`YEP_DEPLOY_PORT`、`YEP_DEV_PORT`、`YEP_ANYWHERE_PROFILE`、`YEP_ANYWHERE_DATA_DIR`、`YEP_LAUNCHD_LOG_DIR`。
- Produces: 完整动作契约；`YEP_SERVICE_MANAGER_DRY_RUN=1` 时输出一行 `[yep-dry-run] {json}` 且不修改任务或进程。
- Task action: 现有 `run-yepanywhere.ps1 -WaitForServer`，参数和环境均限定到当前任务实例。

- [ ] **Step 1: 在唯一测试文件中加入 Windows 失败测试**

Windows 条件测试使用 `{ skip: process.platform !== "win32" }`，覆盖：

```js
test("windows engine exposes the complete command contract", {
  skip: process.platform !== "win32",
}, () => {
  for (const action of [
    "status", "start-prod", "stop-prod", "restart-prod",
    "start-dev", "stop-dev", "restart-dev", "enable-autostart",
    "disable-autostart", "rebuild", "logs", "stop-all", "help",
  ]) {
    const result = runEngine(action, { YEP_SERVICE_MANAGER_DRY_RUN: "1" });
    assert.equal(result.status, 0, `${action}: ${result.stderr}`);
  }
});
```

另外断言：未知命令退出 `2`；dry-run 前后 `Get-ScheduledTask -TaskName YepAnywhereServer-PhaseA-Test` 状态完全不变；输出 JSON 中任务名和端口均为隔离值。

- [ ] **Step 2: 运行 Windows 测试确认现有动作和语义失败**

Run: `pnpm test:service-manager`

Expected: FAIL；当前缺少 `stop-prod`、`stop-dev`、`logs`、`stop-all`，任务名不可覆盖，dry-run 不存在。

- [ ] **Step 3: 在现有 `scripts/yep.ps1` 内统一配置、动作和退出码**

不抽取新 module。在脚本顶部集中解析：

```powershell
$TaskName = if ($env:YEP_TASK_NAME) { $env:YEP_TASK_NAME } else { "YepAnywhereServer" }
$DryRun = $env:YEP_SERVICE_MANAGER_DRY_RUN -eq "1"
$RepoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$CliJs = [IO.Path]::GetFullPath((Join-Path $RepoRoot "dist/npm-package/dist/cli.js"))
```

所有动作返回 `0|2|3|4|5|6`；最外层只执行一次 `exit $exitCode`。`status` 和 `logs` 不创建目录、不启动任务。旧 `stop` 仅作为 `stop-all` 的兼容 alias，不出现在统一菜单。

- [ ] **Step 4: 以任务和进程身份替换按端口盲判/盲杀**

在同一 PowerShell 文件中复用 `Get-NetTCPConnection`、`Get-ScheduledTask` 和 `Get-CimInstance Win32_Process`。目标生产 PID 必须满足：

1. 是隔离任务动作启动的进程或其后代；
2. CommandLine 包含规范化后的当前 `$CliJs`；
3. CommandLine 的 `--port` 等于 `$ServerPort`；
4. 监听 PID 与上述 PID 相同。

端口有监听但身份不匹配时，`status` 输出 `port-conflict`，`start-prod` 返回 `4`，任何停止动作不得调用 `Stop-Process`。开发服务采用当前 repo 启动 PID/命令路径和三个开发端口联合验证。

- [ ] **Step 5: 修复 Scheduled Task、自启动、自愈和日志**

修改现有安装脚本：

- 接受 `YEP_TASK_NAME` 和现有隔离环境变量；移除固定 WorkBuddy Node 路径，只接受 `YEP_NODE_EXE` 或 `Get-Command node` 的绝对路径。
- 删除四个 `[Environment]::SetEnvironmentVariable(..., "Machine")` 调用。
- 删除十分钟重复触发器；保留登录触发器、`RestartCount=3`、`RestartInterval=1 minute`。
- 任务动作调用现有 `run-yepanywhere.ps1 -WaitForServer`，后者设置进程局部 `NODE_ENV=production`、profile/data-dir/端口并重定向真实 stdout/stderr。
- `--no-start` 注册或更新任务但不启动；`enable-autostart` 使用它增加登录 trigger，`disable-autostart` 移除登录 trigger 但保留当前任务实例。
- `stop-prod` 调用 `Stop-ScheduledTask` 并只清理已验证后代；主动停止不能触发失败重启，下次登录是否启动仍由 trigger 决定。

卸载脚本只操作 `$TaskName` 及其已验证后代，删除 `*cli.js*--port*` 模糊匹配。

- [ ] **Step 6: 让 status/logs 输出真实可核验结果**

`status` 展示任务安装/运行、登录 trigger、自愈设置、PID、Bundle 路径、端口、profile 和日志存在性；将 `LastTaskResult` 同时打印十六进制和可读提示。`logs` 输出实际由 `run-yepanywhere.ps1` 使用的 `server.out.log`、`server.err.log` 和应用 `server.log`，不存在时标记“尚未生成”。

- [ ] **Step 7: 运行 Windows 默认安全测试**

Run: `pnpm test:service-manager`

Run: `powershell -NoProfile -Command "$errors=@(); Get-ChildItem scripts -Filter *.ps1 | % { $t=$null; $e=$null; [void][Management.Automation.Language.Parser]::ParseFile($_.FullName,[ref]$t,[ref]$e); $errors += $e }; if($errors.Count){$errors; exit 1}"`

Expected: PASS；dry-run 不创建或修改隔离任务，所有 PowerShell 文件无解析错误。

- [ ] **Step 8: 提交 Windows 生命周期修复**

```powershell
git add scripts/yep.ps1 scripts/install-task-scheduler.ps1 scripts/uninstall-task-scheduler.ps1 scripts/run-yepanywhere.ps1 scripts/service-manager.test.mjs
git commit -m "fix: make Windows service lifecycle ownership-safe"
```

### Task 3: 复用现有 macOS 脚本统一 LaunchAgent 生命周期

**Files:**
- Modify: `scripts/service-manager.test.mjs`
- Modify: `yep.sh`
- Modify: `scripts/install-launchagents.sh`
- Modify: `scripts/uninstall-launchagents.sh`

**Interfaces:**
- Consumes: 现有 `YEP_LAUNCHD_SERVER_LABEL`、`YEP_LAUNCHD_BRIDGE_LABEL`、`YEP_LAUNCHD_CLAUDE_BRIDGE_LABEL` 和端口/profile/data-dir/log-dir 覆盖。
- Produces: 与 Windows 完全一致的动作和退出码；相同 `[yep-dry-run] {json}` 契约。

- [ ] **Step 1: 在唯一测试文件中加入 macOS 失败测试**

macOS 条件测试使用 `{ skip: process.platform !== "darwin" }`，循环执行与 Windows 完全相同的动作列表。每个动作设置：

```js
const isolatedEnv = {
  YEP_SERVICE_MANAGER_DRY_RUN: "1",
  YEP_LAUNCHD_SERVER_LABEL: "com.yepanywhere.phase-a-test.server",
  YEP_LAUNCHD_BRIDGE_LABEL: "com.yepanywhere.phase-a-test.codex",
  YEP_LAUNCHD_CLAUDE_BRIDGE_LABEL: "com.yepanywhere.phase-a-test.claude",
  YEP_DEPLOY_PORT: "18022",
  YEP_CODEX_BRIDGE_PORT: "18023",
  YEP_CLAUDE_BRIDGE_PORT: "18024",
  YEP_ANYWHERE_PROFILE: "phase-a-test",
};
```

测试前后用 `launchctl print gui/$UID/<label>` 记录存在状态，断言 dry-run 不改变任何 label。

- [ ] **Step 2: 运行 macOS 测试确认旧命令失败**

Run on macOS: `pnpm test:service-manager`

Expected: FAIL；当前缺少统一停止、自启动停用、日志和 dry-run 动作。

- [ ] **Step 3: 在现有 `yep.sh` 中补齐统一动作**

保留现有构建、状态、启动和 LaunchAgent 函数，不创建新 helper 文件。主 dispatch 接受完整动作名；旧 `stop`、`enable-launchd` 只保留兼容 alias。所有函数显式返回统一退出码。

`status` 关联 `launchctl print` 的 PID、`ps` 命令路径、plist `ProgramArguments`、实际端口和 profile；端口被无关进程占用时报告 `port-conflict`。

- [ ] **Step 4: 用现有安装/卸载脚本表达三种精确语义**

扩展 `scripts/uninstall-launchagents.sh` 的参数，不新建脚本：

- `--stop-only`：对三个隔离 label 执行 bootout，保留 plist，供 `stop-prod` 使用；因此当前登录会话不被 KeepAlive 拉起，下次登录仍可启动。
- `--disable-autostart`：只删除三个 plist，不 bootout 当前已加载 job，供 `disable-autostart` 使用。
- 默认卸载：精确 bootout 并删除三个 plist，供显式卸载和测试清理使用。

`enable-autostart` 调用现有 `install-launchagents.sh --no-start`，只写 plist，不 bootstrap；`start-prod` 显式 bootstrap；`restart-prod` 保存当前 plist/自启动状态后 stop/start。

- [ ] **Step 5: 加入进程身份和安全停止**

只有 label、PID、规范化 Bundle 路径和端口全部匹配时才停止。`stop-all` 先 `bootout` 当前三个 labels，再停止已验证的当前 repo 开发 PID；不得使用宽泛 `pkill node` 或仅按端口 kill。

- [ ] **Step 6: 运行 macOS 默认安全测试**

Run on macOS: `bash -n yep.sh scripts/install-launchagents.sh scripts/uninstall-launchagents.sh`

Run on macOS: `pnpm test:service-manager`

Expected: PASS；三份 Bash 文件语法通过，dry-run 前后隔离 labels 状态不变，动作和退出码与 Windows 相同。

- [ ] **Step 7: 提交 macOS 生命周期修复**

```bash
git add yep.sh scripts/install-launchagents.sh scripts/uninstall-launchagents.sh scripts/service-manager.test.mjs
git commit -m "fix: unify macOS service lifecycle contract"
```

### Task 4: 在唯一测试文件中完成安全与隔离生命周期测试

**Files:**
- Modify: `scripts/service-manager.test.mjs`

**Interfaces:**
- 默认模式：契约、语法、dry-run、端口冲突和不误杀测试。
- 生命周期模式：`YEP_SERVICE_MANAGER_LIFECYCLE_TEST=1`，使用真实但完全隔离的 Scheduled Task/LaunchAgent。

- [ ] **Step 1: 实现通用测试工具且保持在同一文件**

在 `scripts/service-manager.test.mjs` 内定义 `run()`、`waitFor()`、`getFreePort()`、`startUnrelatedListener()`、`snapshotManagerState()` 和 `cleanupIsolatedResources()`。临时目录使用 `mkdtemp(path.join(os.tmpdir(), "yep-phase-a-"))`，`after()` 中只删除该绝对目录。

- [ ] **Step 2: 测试无关端口进程不会被误判或误杀**

测试启动一个由测试拥有的 Node HTTP listener，占用动态隔离端口；用该端口执行 `status`，期望输出 `port-conflict`；执行 `start-prod` 期望退出 `4`；执行 `stop-all` 后 listener 必须仍存活。最后测试代码只终止自己创建的 PID。

- [ ] **Step 3: 测试缺失依赖的动作级行为**

通过受控 PATH 和临时 repo 配置验证：

- 无 pnpm 时 `status`、`logs`、生产停止仍可执行，`start-dev`、`restart-dev`、`rebuild` 返回 `3`。
- Bundle 缺失时 `start-prod`、`restart-prod` 返回 `3`，`status`、`stop-prod`、自启动开关仍可执行。
- 引擎文件缺失通过注入 dispatcher 的 `repoRoot` 或 `existsImpl` 验证，返回 `3` 并输出绝对缺失路径。

- [ ] **Step 4: 添加显式生命周期测试守卫**

```js
const lifecycleEnabled = process.env.YEP_SERVICE_MANAGER_LIFECYCLE_TEST === "1";

test("isolated production lifecycle", { skip: !lifecycleEnabled }, async (t) => {
  assert.notEqual(process.env.YEP_TASK_NAME, "YepAnywhereServer");
  assert.match(process.env.YEP_ANYWHERE_PROFILE ?? "", /^phase-a-test/);
  // start -> health -> stop -> verify no recovery -> restart -> uninstall
});
```

守卫还必须拒绝默认端口 `8022/3400/4510/4520`、默认 label 和默认数据目录。任何隔离变量缺失时立即失败，不能回退到生产默认值。

- [ ] **Step 5: 实现 Windows/macOS 相同生命周期矩阵**

顺序固定为：

1. 记录 Machine 环境和默认任务/labels 快照。
2. 注册隔离托管配置但不启动，确认登录自启动状态可见。
3. `start-prod`，等待隔离健康端口成功；管理终端退出后服务仍存活。
4. 结束已验证的生产 PID，等待托管器失败重启并确认 PID 变化。
5. `stop-prod`，等待超过失败重启窗口，确认没有恢复。
6. `start-prod`、`restart-prod`，确认健康且自启动设置未变化。
7. `disable-autostart`，确认当前服务仍运行、未来登录配置已关闭。
8. `enable-autostart`，确认不会隐式启动已停止服务。
9. 分别启动/停止 dev，确认 prod PID 不变；分别停止 prod，确认 dev PID 不变。
10. `logs` 返回的 stdout/stderr/application 路径真实存在或明确标记尚未生成。
11. 完整卸载隔离资源；确认默认任务/labels、Machine 环境和生产端口与测试前一致。

- [ ] **Step 6: 在 Windows 隔离运行**

```powershell
$env:YEP_SERVICE_MANAGER_LIFECYCLE_TEST = "1"
$env:YEP_TASK_NAME = "YepAnywhereServer-PhaseA-Test"
$env:YEP_DEPLOY_PORT = "18022"
$env:YEP_CODEX_BRIDGE_PORT = "18023"
$env:YEP_CLAUDE_BRIDGE_PORT = "18024"
$env:YEP_DEV_PORT = "18100"
$env:YEP_DEV_MAINT_PORT = "18101"
$env:YEP_DEV_VITE_PORT = "18102"
$env:YEP_ANYWHERE_PROFILE = "phase-a-test"
$env:YEP_ANYWHERE_DATA_DIR = "$env:TEMP\yep-phase-a-test\data"
$env:YEP_LAUNCHD_LOG_DIR = "$env:TEMP\yep-phase-a-test\logs"
pnpm test:service-manager
```

Expected: PASS；测试输出列出每个状态转换，默认 `YepAnywhereServer` 和 8022 服务未改变。

- [ ] **Step 7: 在 macOS 隔离运行**

```bash
YEP_SERVICE_MANAGER_LIFECYCLE_TEST=1 \
YEP_LAUNCHD_SERVER_LABEL=com.yepanywhere.phase-a-test.server \
YEP_LAUNCHD_BRIDGE_LABEL=com.yepanywhere.phase-a-test.codex \
YEP_LAUNCHD_CLAUDE_BRIDGE_LABEL=com.yepanywhere.phase-a-test.claude \
YEP_DEPLOY_PORT=18022 YEP_CODEX_BRIDGE_PORT=18023 YEP_CLAUDE_BRIDGE_PORT=18024 \
YEP_DEV_PORT=18100 YEP_DEV_MAINT_PORT=18101 YEP_DEV_VITE_PORT=18102 \
YEP_ANYWHERE_PROFILE=phase-a-test \
YEP_ANYWHERE_DATA_DIR="$TMPDIR/yep-phase-a-test/data" \
YEP_LAUNCHD_LOG_DIR="$TMPDIR/yep-phase-a-test/logs" \
pnpm test:service-manager
```

Expected: PASS；测试完成后三个隔离 labels/plists 均不存在，默认 labels 和生产端口未改变。

- [ ] **Step 8: 提交完整测试矩阵**

```powershell
git add scripts/service-manager.test.mjs
git commit -m "test: cover isolated service manager lifecycle"
```

### Task 5: 接入现有 CI 并更新现有文档

**Files:**
- Modify: `.github/workflows/ci.yml`
- Modify: `README.md`
- Modify: `CLAUDE.md`
- Modify: `docs/DEPLOYMENT_MODES.md`

**Interfaces:**
- Produces: 每次 PR 的 Windows/macOS 默认安全测试；用户可复制的统一终端命令。
- Consumes: `pnpm test:service-manager`；CI 不执行带系统状态修改的生命周期模式。

- [ ] **Step 1: 在现有 CI workflow 增加双平台 job**

追加到 `.github/workflows/ci.yml`，不新建 workflow：

```yaml
  service-manager:
    strategy:
      fail-fast: false
      matrix:
        os: [windows-latest, macos-latest]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm test:service-manager
```

该 job 只运行默认安全层；隔离生命周期测试保留为两台真实目标系统的显式验收。

- [ ] **Step 2: 更新现有用户文档**

三个文档统一写明：

```text
node yep.mjs                 # 交互式统一菜单
node yep.mjs status          # 查询状态
node yep.mjs start-prod      # 启动生产服务
node yep.mjs stop-prod       # 主动停止生产服务
node yep.mjs logs            # 查看真实日志路径
```

删除“选择平台”、Linux/macOS 合并描述和平台菜单差异；说明只支持 Windows/macOS，生产启停不依赖 pnpm，开发和重构建需要项目固定 pnpm。

- [ ] **Step 3: 运行完整验证**

Run: `pnpm test:service-manager`

Run: `pnpm lint`

Run: `pnpm typecheck`

Run: `pnpm test`

Run on Windows: PowerShell parser command from Task 2。

Run on macOS: `bash -n yep.sh scripts/install-launchagents.sh scripts/uninstall-launchagents.sh`。

Expected: 全部退出 `0`，无失败测试；Windows/macOS 默认安全测试均通过。

- [ ] **Step 4: 对照验收标准复核证据**

必须保存或粘贴以下结果：菜单快照、直接命令退出码、Windows/macOS 默认测试摘要、两个隔离生命周期测试摘要、端口冲突不误杀证据、托管器状态、日志绝对路径、Windows Machine 环境前后对比。任一缺失时 Phase A 不得标记完成。

- [ ] **Step 5: 提交 CI 和文档**

```powershell
git add .github/workflows/ci.yml README.md CLAUDE.md docs/DEPLOYMENT_MODES.md
git commit -m "docs: publish unified terminal service workflow"
```

## Phase A 最终验证清单

- [ ] 运行时代码零新增文件；唯一新增文件是 `scripts/service-manager.test.mjs`。
- [ ] Windows/macOS 都只需执行 `node yep.mjs`，无平台选择步骤，菜单和直接命令一致。
- [ ] `win32` 只调用 PowerShell，`darwin` 只调用 Bash，其他平台返回 `2` 且不调用平台脚本。
- [ ] `yep.mjs` 原样传播平台引擎退出码。
- [ ] Windows 没有十分钟重复触发器，不写 Machine 环境；主动停止不自愈，异常退出会失败重启。
- [ ] macOS 主服务和两个 Bridge 在主动停止后不被 KeepAlive 拉起。
- [ ] enable/disable autostart 只改变未来登录行为，不隐式启停当前服务。
- [ ] dev/prod 可独立启停，状态和停止不会按端口误判或误杀。
- [ ] status/logs 展示的 PID、路径、端口、profile、托管、自启动、自愈和日志均可复核。
- [ ] 默认安全测试、Windows/macOS 隔离生命周期测试、lint、typecheck 和全量测试全部通过。

## 提交与回滚边界

按“分发器契约 → Windows 生命周期 → macOS 生命周期 → 隔离测试 → CI/文档”独立提交。任何平台回归时只回滚对应提交；不得回滚或覆盖工作区中用户已有的无关修改。Phase A 全部验收后才开始 Phase B。
