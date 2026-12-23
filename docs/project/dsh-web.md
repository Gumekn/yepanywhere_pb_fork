# DeepSeek Harness (`dsh`) 原生 Provider 集成

Yep 直接将 DeepSeek Harness（`dsh`）接入为全功能原生 provider，行为与 Codex、Antigravity（`agy`）、Pi 对齐。早期的内嵌 `dsh web` 代理页面与只读模式限制已移除。

## 安装与运行时要求

- `dsh` `0.3.0-rc.1` 及以上版本要求 Node.js `^24.22.3 || >=26.13.1`。
- 若本机默认 Node 为 22（例如 Yep 服务端运行在 Node 22），可在 nvm 中安装 Node 24（保持默认 22 不变），在 Node 24 下全局安装 `@deepseek-ai/dsh`，并通过 `~/.local/bin/dsh` 包装脚本固定使用 Node 24 执行：

```sh
#!/bin/sh
exec "/Users/<user>/.nvm/versions/node/v24.24.0/bin/node" "/Users/<user>/.nvm/versions/node/v24.24.0/bin/dsh" "$@"
```

- Yep 依次检查 `YEP_DSH_PATH`、当前 Node 所在目录、`~/.local/bin/dsh` 和 `PATH`。
- 「设置 → 提供商 → CLI 更新」支持直接检查和更新 npm 全局安装及上述 Node-pinned wrapper 形式的 `dsh`。

## 协议与架构

Yep 通过 `dsh --profile sdk --patch <dataDir>/dsh-bridge/yep-bridge.patch.yml` 启动受管 `dsh` 进程：

- 补丁层禁用默认 `sdk-jsonrpc-server`（其缺少逐 token 流式、取消与会话内切换模型）和 `schedule`，重新启用 `session-title-llm`，并挂载随包分发的 `packages/server/resources/dsh-yep-bridge.mjs` Cordis 插件。
- 桥接插件复用 dsh `sdk` profile 完整的工具链、技能、MCP 服务器、凭据存储（`$DSH_HOME/.credentials.yaml` / DeepSeek 账号 / 环境变量）与 JSONL+zstd 会话持久化（`$DSH_HOME/sessions`）。
- 能力覆盖：
  - 逐 token 实时流式输出（思考 + 正文 + 工具调用与结果 + 重试状态）
  - Turn 进行中实时 `steer` 与优雅中断（`agent.cancel`）
  - 原生权限预设与计划模式映射（`default` / `acceptEdits` / `plan` / `bypassPermissions`），以及工具审批弹窗
  - 原生结构化问答（`user-questions/request` → `AskUserQuestion`）与计划审查（`plan-review` → `ExitPlanMode`）
  - 动态切换模型（`${provider}/${model}`）与推理强度（`reasoningEffort`）
  - 手动上下文压缩（`/compact` 及离线会话压缩）、目标控制（`/goal`）、斜杠命令与技能目录、图片与文件附件上传
  - 源保留式历史消息编辑与分支（`session/fork` → `data.fork()` + `agents.createFromData()`）

## 会话读取与并发写锁

- 历史会话读取仍由 `packages/server/src/sessions/dsh-store.ts` 与 `dsh-reader.ts` 以严格只读方式解析 `$DSH_HOME/sessions/<encoded-cwd>/<session-id>/session.v<N>.jsonl.zstd`，不碰 `session.lock`。
- 若同一会话正被外部终端或 `dsh web` 持有写锁，桥接层会在恢复时返回 `session_writer_held` 错误，防止覆盖或破坏会话锁。

## 实现入口

- 桥接插件：`packages/server/resources/dsh-yep-bridge.mjs`（随 `scripts/build-bundle.ts` 一起打包校验）
- 服务端 Provider：`packages/server/src/sdk/providers/dsh.ts`、`dsh-cli.ts`、`dsh-models.ts`、`dsh-questions.ts`
- 只读会话存储与项目扫描：`packages/server/src/sessions/dsh-store.ts`、`dsh-reader.ts`、`packages/server/src/projects/dsh-scanner.ts`
- 客户端：`packages/client/src/providers/implementations/DshProvider.ts`、`useProviderPermissionModeConfig.ts`、`providerPermissionModes.ts`、`sessionBranching.ts`

## 验证

```zsh
pnpm --filter @yep-anywhere/server test -- test/sdk/dsh-provider.test.ts test/sessions/dsh-store.test.ts test/supervisor/external-dsh-sessions.test.ts test/routes/harness-updates.test.ts test/services/HarnessUpdateService.test.ts test/services/SessionCommandService.test.ts
pnpm --filter @yep-anywhere/client test -- src/pages/settings/HarnessUpdates.test.tsx
pnpm typecheck
pnpm lint
```
