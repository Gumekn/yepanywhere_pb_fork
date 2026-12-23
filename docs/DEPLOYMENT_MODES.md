# 部署模式说明

本机 macOS 生产部署使用上游 `scripts/deploy.sh` / `scripts/redeploy-server.sh` 与 `scripts/install-launchagents.sh` 管理；`yep.sh` 只是轻薄封装。Windows 端继续使用原有 `scripts/yep.ps1` 等脚本（另案收敛）。

## 模式对比

| 项目 | 开发模式 | 生产模式 |
|------|----------|----------|
| 启动方式 | `pnpm dev` | 由 LaunchAgent 运行 `dist/npm-package` 的独立 Bundle（`--port` 取 `YEP_DEPLOY_PORT`） |
| 默认端口 | 3400 | 8022（本机通过 `.env.deploy.local` 设为 8030） |
| 默认 Base Path | `/yep` | `/yep`（构建与 LaunchAgent 必须一致） |
| 本地部署入口 | `scripts/deploy.sh --dev-server`（切换热重载） | `scripts/deploy.sh --server-only` / `scripts/redeploy-server.sh` |
| 自启动与常驻 | — | `scripts/install-launchagents.sh`（`RunAtLoad` + `KeepAlive` 崩溃自愈） |

## 常用命令（macOS）

```bash
# 完整部署 / 重建并重启生产服务（上游部署链）
scripts/deploy.sh --server-only

# 只重启当前已部署的 Bundle（不重新构建）
scripts/deploy.sh --server-only --restart-only

# 写入/修复登录自启动 LaunchAgent（不启动当前实例）
scripts/install-launchagents.sh --server-only --no-start

# 移除全部登录自启动 LaunchAgent（会停止对应实例；当前 server 与 codex-bridge 都会移除）
scripts/uninstall-launchagents.sh
```

只移除 server 的持久 plist 且不停止当前实例可用 `bash yep.sh disable-autostart`（不会删除 `com.yueyuan.yepanywhere.codex-bridge.plist`）。

## 轻量封装 `yep.sh`

```bash
bash yep.sh rebuild          # 等价于 scripts/deploy.sh --server-only
bash yep.sh start-prod       # 启动已安装的生产 LaunchAgent
bash yep.sh restart-prod     # scripts/deploy.sh --server-only --restart-only
bash yep.sh stop-prod        # 停止当前已加载的生产实例（保留 plist）
bash yep.sh status           # LaunchAgent 状态与 /health、/build-info.json
bash yep.sh enable-autostart # scripts/install-launchagents.sh --server-only --no-start
bash yep.sh disable-autostart
```

开发模式请直接运行 `pnpm dev`；`yep.sh` 不再实现自己的构建、依赖安装、Bundle 交换或重启逻辑。

## 配置与端口

部署脚本会加载仓库根目录的 `.env.deploy.local`（或 `YEP_DEPLOY_ENV_FILE` 指定的文件）。本机配置端口 `YEP_DEPLOY_PORT=8030`；未指定 `YEP_DEPLOY_BASE_PATH` 时默认使用 `/yep`，与 `build-bundle.ts`、Vite 构建客户端资源路径以及 `scripts/redeploy-server.sh` 的默认值一致。若确需根路径部署，请在构建与重启时显式传入 `YEP_DEPLOY_BASE_PATH=/`，不要在 `/yep` 实例上混用默认 `/` 构建。

LaunchAgent 由 `scripts/install-launchagents.sh` 生成：`RunAtLoad=true`，`KeepAlive` 仅在异常退出时重启（`SuccessfulExit=false`），并写入 `BASE_PATH`、端口、日志路径等环境变量。不要手工添加重复的 `KeepAlive` 键。

## 日志与状态

- 生产输出/错误日志：`~/.yep-anywhere/logs/server-launchd.out.log`、`~/.yep-anywhere/logs/server-launchd.err.log`
- Codex bridge（4510）日志：`~/.yep-anywhere/logs/codex-bridge-launchd.out.log` / `.err.log`
- 开发日志：`~/.yep-anywhere/logs/dev-console.log`、`~/.yep-anywhere/logs/server.log`
- `bash yep.sh status` 或在浏览器访问 `http://127.0.0.1:8030/yep/` 检查服务。
