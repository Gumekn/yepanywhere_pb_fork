# Phase A 服务管理执行交接

日期：2026-08-08  
目标聊天：独立的 Phase A 实施聊天  
状态：需求、设计和实施计划已确认，等待实施

## 1. 本聊天的唯一目标

完成跨平台服务管理 Phase A：用户只需在终端执行 `node yep.mjs`，即可在 Windows 与 macOS 上使用相同菜单、命令名称和退出码，安全管理生产服务、开发服务、登录自启动、自愈、状态和日志。

本聊天不实施密码管理、管理员凭据、认证 API 或密码管理页面。Phase A 与 Phase B 不得混在同一提交中。

## 2. 开始前必须阅读

按顺序完整阅读：

1. 仓库根目录 `AGENTS.md` 与 `CLAUDE.md`。
2. `docs/superpowers/specs/2026-08-08-service-management-and-password-admin-design.md` 的第 1～5、7～8 节。
3. `docs/superpowers/plans/2026-08-08-phase-a-cross-platform-service-management.md` 全文。
4. 当前实现：
   - `yep.mjs`
   - `scripts/yep.ps1`
   - `scripts/install-task-scheduler.ps1`
   - `scripts/uninstall-task-scheduler.ps1`
   - `scripts/run-yepanywhere.ps1`
   - `yep.sh`
   - `scripts/install-launchagents.sh`
   - `scripts/uninstall-launchagents.sh`
   - `.github/workflows/ci.yml`

设计文档是需求事实来源，Phase A 计划是执行顺序和验证事实来源。如两者出现冲突，先停止实施并向用户说明，不要自行扩大范围。

## 3. 已确认且不得重新讨论的决策

- 唯一用户入口是 `node yep.mjs`。
- 只需要终端入口，不新增 Windows `.cmd`、macOS `.command`、桌面快捷方式或 GUI。
- 仅支持 Windows（Node.js `win32`）和 macOS（Node.js `darwin`）。Linux 等其他平台必须明确输出“不受支持”并返回非 0，不能按 macOS 处理。
- Phase A 运行时代码零新增文件。
- 必须复用现有 `yep.mjs`、`scripts/yep.ps1`、`yep.sh` 及现有 Scheduled Task/LaunchAgent 安装、卸载和运行脚本。
- Phase A 唯一允许新增的文件是 `scripts/service-manager.test.mjs`。
- 不新增 `contract.mjs`、PowerShell module、macOS helper、独立 CI workflow 或手工测试说明文件。
- 复用 `.github/workflows/ci.yml` 增加 Windows/macOS matrix。
- Windows 不得写入或遗留 Machine scope 环境变量。
- 状态判断和停止操作不得只依赖端口，不能误判或误杀无关 Node 进程。
- 默认安全测试不得修改真实任务、LaunchAgent 或生产服务；真实生命周期测试必须显式开启并完全隔离。

## 4. 统一动作契约

菜单和直接命令必须一一对应：

| 编号 | 动作 |
|---|---|
| `1` | `status` |
| `2` | `start-prod` |
| `3` | `stop-prod` |
| `4` | `restart-prod` |
| `5` | `start-dev` |
| `6` | `stop-dev` |
| `7` | `restart-dev` |
| `8` | `enable-autostart` |
| `9` | `disable-autostart` |
| `10` | `rebuild` |
| `11` | `logs` |
| `12` | `stop-all` |
| `0` | `quit` |

兼容入口 `stop`、`enable-launchd` 可以继续存在于平台脚本内部，但不得出现在统一菜单中。

退出码：`0` 成功/幂等，`2` 参数或平台错误，`3` 缺依赖，`4` 端口/身份冲突，`5` 托管器失败，`6` 后置验证失败。`yep.mjs` 必须原样传播平台引擎退出码。

## 5. 当前实现的已知事实

这些事实来自 2026-08-08 Windows 无副作用检查；开始实施时应重新验证：

- `node yep.mjs help` 和 `node yep.mjs status` 当前可运行。
- 生产健康检查 `http://127.0.0.1:8022/health` 曾返回 200。
- `.mjs` 没有 Windows 文件关联，但本阶段不解决双击入口。
- `yep.mjs` 当前把所有非 Windows 平台当成 macOS，并且交互时要求选择平台。
- 平台脚本对非法命令返回 `2`，但 `yep.mjs` 当前吞掉子进程退出码并返回 `0`。
- Windows 菜单和 macOS 菜单不同，缺少部分统一动作。
- 当前 Windows Scheduled Task 使用登录触发器和每十分钟重复触发器；主动停止后可能再次启动。
- 当前任务动作直接运行 Node Bundle，没有使用 `scripts/run-yepanywhere.ps1`，但该脚本注释声称自己是任务入口。
- Windows 安装脚本当前写入 `NODE_ENV`、`NODE_OPTIONS`、`LOG_TO_FILE`、`LOG_LEVEL` 四个 Machine 环境变量。
- `scripts/yep.ps1` 按端口判断和终止进程；卸载脚本模糊匹配 `*cli.js*--port*`，存在误杀风险。
- `status` 曾打印不存在的 `server.out.log`、`server.err.log`、`dev-console.out.log`、`dev-console.err.log`，实际存在的是应用 `server.log`。
- 当前 Windows 主机没有可用 Bash/WSL，因此 macOS 必须在真实 macOS 或 macOS CI 上验证，不能用 Windows 静态检查代替。

## 6. 工作区保护

开始时执行 `git status --short` 和相关文件的 `git diff`。当前工作区可能已有用户未提交修改，尤其是：

- `packages/server/src/supervisor/Process.ts`
- `scripts/install-task-scheduler.ps1`
- `scripts/uninstall-task-scheduler.ps1`
- `scripts/yep.ps1`
- `yep.mjs`

这些修改属于用户。逐块合并，不能覆盖整份文件，不能使用 `git reset --hard`、`git checkout --` 或其他破坏性回退。

## 7. 实施顺序

严格执行 Phase A 计划中的五个任务：

1. 新建唯一测试文件，先固化菜单、平台识别、参数转发和退出码，再修改 `yep.mjs`。
2. 在同一测试文件追加 Windows 失败测试，再修复现有 PowerShell 和 Scheduled Task 脚本。
3. 在同一测试文件追加 macOS 失败测试，再修复现有 Bash 和 LaunchAgent 脚本。
4. 在同一测试文件完成端口冲突、不误杀、缺失依赖和显式隔离生命周期矩阵。
5. 修改现有 CI 和现有文档，完成最终回归。

每个任务遵循红—绿测试：先运行测试确认因缺失行为而失败，再实现最小改动，再运行聚焦测试。不要一次同时重写 Windows 和 macOS。

## 8. 唯一测试文件的职责

`scripts/service-manager.test.mjs` 只使用 Node 内置模块，包含两层：

### 默认安全层

每次本地和 CI 运行，不修改系统托管状态：

- 菜单精确匹配 1～12 和 0。
- `win32 -> scripts/yep.ps1`，`darwin -> yep.sh`。
- Linux/其他平台返回 `2`，且不调用 Bash。
- 参数原样转发，平台退出码原样返回。
- 未知动作、缺引擎、缺 pnpm、缺 Bundle 返回约定退出码。
- Windows PowerShell/macOS Bash 暴露相同动作和 dry-run JSON。
- 端口被测试创建的无关 Node 进程占用时报告冲突。
- `stop-all` 不终止测试创建的无关进程。
- dry-run 前后隔离任务/labels 状态不变。

### 显式生命周期层

只有 `YEP_SERVICE_MANAGER_LIFECYCLE_TEST=1` 才运行。缺少任一隔离变量时必须失败，不能回退到默认生产值。

隔离值至少包括：

- Windows task：`YepAnywhereServer-PhaseA-Test`
- macOS labels：`com.yepanywhere.phase-a-test.*`
- 生产/Bridge 端口：`18022/18023/18024`
- 开发端口：`18100/18101/18102`
- profile：`phase-a-test`
- 临时 data/log 目录

生命周期矩阵：注册但不启动 → 启动 → 关闭管理终端后存活 → 异常退出后恢复 → 主动停止后不恢复 → 重启 → enable/disable autostart 语义 → dev/prod 隔离 → 日志存在性 → 精确卸载和清理。

## 9. 关键实现约束

### Windows

- 删除十分钟重复触发器，只保留登录触发和 Task Scheduler 失败重启。
- 主动 `Stop-ScheduledTask` 不应触发失败重启；下次登录是否启动由登录 trigger 决定。
- 复用 `scripts/run-yepanywhere.ps1 -WaitForServer` 作为受控任务入口，设置进程局部环境并产生真实 stdout/stderr。
- `enable-autostart` 只增加登录 trigger，不立即启动。
- `disable-autostart` 只移除登录 trigger，不停止当前任务实例。
- 任务名必须支持 `YEP_TASK_NAME` 覆盖。
- 卸载和停止只处理精确任务及经 PID、任务父子关系、Bundle 绝对路径和端口验证的进程。

### macOS

- 继续复用三个现有 LaunchAgent labels 和环境覆盖。
- `stop-prod` bootout jobs 但保留 plist，使当前会话不恢复、下次登录仍可启动。
- `disable-autostart` 删除 plist 但不 bootout 当前 jobs。
- `enable-autostart` 调用现有 installer `--no-start`，只写 plist。
- `stop-all` 不使用宽泛 `pkill node`，只停止经 label/PID/路径/端口验证的进程。

## 10. 必须执行的验证

默认安全验证：

```text
pnpm test:service-manager
pnpm lint
pnpm typecheck
pnpm test
```

Windows 额外验证全部 PowerShell 文件可解析；macOS 额外运行：

```text
bash -n yep.sh scripts/install-launchagents.sh scripts/uninstall-launchagents.sh
```

然后分别在真实 Windows 与真实 macOS 执行计划给出的隔离生命周期命令。不得因为一个平台通过就推断另一个平台通过。

## 11. Phase A 完成标准

只有以下全部满足，才能将 Phase A 标记完成并允许 Phase B 开始：

- 运行时代码零新增文件，唯一新增文件是 `scripts/service-manager.test.mjs`。
- Windows/macOS 菜单、直接命令和退出码一致。
- Linux 等不受支持平台明确失败。
- 生产进程不依赖管理终端存活。
- 异常退出会自愈，主动停止不会自愈。
- enable/disable autostart 不隐式启停当前服务。
- dev/prod 可独立启停。
- 端口冲突不误报，停止动作不误杀。
- 日志路径真实可用，启动失败可诊断。
- Windows Machine 环境前后无新增或遗留。
- Windows/macOS 默认测试、隔离生命周期测试、lint、typecheck 和全量测试均通过。

## 12. 新聊天启动提示词

将以下内容作为 Phase A 新聊天的第一条消息：

```text
请执行 Phase A 跨平台服务管理计划。工作目录是 D:\yepanywhere-zpb\yepanywhere_pb_fork。

先完整阅读 AGENTS.md、CLAUDE.md、docs/superpowers/handoffs/2026-08-08-phase-a-service-management-handoff.md、设计文档和 Phase A 实施计划。使用 superpowers:executing-plans 按任务顺序实施，并遵循 TDD 与 verification-before-completion。

严格约束：唯一入口是 node yep.mjs；只支持 Windows 与 macOS；不新增运行时文件；唯一允许新增的文件是 scripts/service-manager.test.mjs；复用现有 PowerShell/Bash/托管脚本；保留所有用户未提交修改。默认测试不得改变真实生产服务，生命周期测试必须使用计划规定的完全隔离值。不要实施 Phase B。
```

