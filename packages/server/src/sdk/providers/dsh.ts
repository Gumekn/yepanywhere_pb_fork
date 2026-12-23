/**
 * DeepSeek Harness (`dsh`) full-featured native provider.
 *
 * Spawns `dsh --profile sdk --patch <yep-bridge.patch.yml>` which loads
 * `packages/server/resources/dsh-yep-bridge.mjs` inside dsh's Cordis runtime.
 * This provides full interactive capabilities on par with Codex, Antigravity,
 * and Pi:
 * - Token-by-token streaming (thinking + text + tool calls)
 * - Mid-turn steering (`agent.steer`) and graceful turn cancellation
 * - Tool approvals (`approval/request`) and structured questionnaires / plan
 *   review (`user-questions/request` -> AskUserQuestion / ExitPlanMode)
 * - Dynamic model, reasoning effort, permission preset, and native plan mode
 * - Native context compaction (`/compact`), goals (`/goal`), slash commands
 *   and skills discovery, image & file attachments, and native edit-fork
 *
 * History continues to be read strictly read-only from `$DSH_HOME/sessions`
 * by `DshSessionReader`.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import type {
  ContextStatusSdkPayload,
  ModelInfo,
  PermissionMode,
  ProviderGoalAction,
  ProviderGoalState,
  SlashCommand,
} from "@yep-anywhere/shared";
import { writeAgentCommandCache } from "../../agent-commands/command-cache.js";
import { getDataDir } from "../../config.js";
import { getLogger } from "../../logging/logger.js";
import {
  DSH_HOME,
  adaptToolCall,
  resolveDshHome,
} from "../../sessions/dsh-store.js";
import {
  OWN_PROCESS_GROUP,
  terminateProcessTree,
} from "../../utils/processTree.js";
import { MessageQueue, getUserPromptProjection } from "../messageQueue.js";
import type { QueuedUserMessage, SDKMessage, UserMessage } from "../types.js";
import {
  ensureDshBridgePatchFile,
  findDshCliPath,
  resolveDshBridgePluginPath,
} from "./dsh-cli.js";
import {
  DSH_FALLBACK_MODELS,
  type DshBridgeModelEntry,
  type DshModelSelection,
  buildDshModelCatalog,
  resolveDshModelSelection,
} from "./dsh-models.js";
import {
  type DshQuestionItem,
  buildDshQuestionAnswers,
  buildPlanReviewApprovalAnswer,
  findPlanReviewQuestion,
  toYepQuestions,
} from "./dsh-questions.js";
import { filterEnvForChildProcess } from "./env-filter.js";
import type {
  AgentProvider,
  AgentSession,
  AgentSteerResult,
  AuthStatus,
  CompactOptions,
  ProviderName,
  StartSessionOptions,
} from "./types.js";

const log = getLogger();

const DSH_PERMISSION_MODES: readonly PermissionMode[] = [
  "default",
  "acceptEdits",
  "plan",
  "bypassPermissions",
];

const DSH_EDIT_APPROVAL_TOOLS = new Set([
  "str_replace_editor",
  "write",
  "edit",
  "create_file",
  "write_file",
  "edit_file",
  "apply_patch",
]);

const DSH_CLOSE_GRACE_MS = 3_000;
const DSH_DEFAULT_TIMEOUT_MS = 60_000;
const DSH_CATALOG_TTL_MS = 5 * 60_000;
const DSH_STREAM_FLUSH_MS = 40;

export interface DshProviderConfig {
  /** Explicit path to the `dsh` executable (test seam / override). */
  dshPath?: string;
  /** Explicit path to `dsh-yep-bridge.mjs` (test seam). */
  bridgePluginPath?: string;
  /** Explicit `$DSH_HOME` directory (test seam). */
  dshHome?: string;
  /** RPC timeout in milliseconds. */
  timeoutMs?: number;
}

interface DshBridgeAuthInfo {
  authenticated?: boolean;
  accountAuthenticated?: boolean;
  hasStoredCredential?: boolean;
  user?: { name?: string; email?: string };
}

interface DshBridgeCatalog {
  models: ModelInfo[];
  defaultSelection?: DshModelSelection;
  auth: DshBridgeAuthInfo;
  fetchedAt: number;
}

interface DshBridgeCommand {
  name: string;
  description?: string;
  source?: string;
  argumentHint?: string;
}

interface DshBridgeSessionResponse {
  sessionId: string;
  cwd?: string;
  model?: DshModelSelection;
  permissionPreset?: string;
  planMode?: boolean;
  contextWindow?: number;
  commands?: DshBridgeCommand[];
  forkedFromSessionId?: string;
}

interface DshBridgeNotification {
  method: string;
  params: Record<string, unknown>;
}

interface DshPromptContentBlock {
  type: "text" | "image" | "file";
  text?: string;
  data?: string;
  mimeType?: string;
  path?: string;
  name?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Map Yep permission mode onto dsh's native permission preset + plan mode. */
export function toDshPermissionConfig(mode: PermissionMode | undefined): {
  permissionPreset: "workspace-write" | "danger-full-access";
  planMode: boolean;
} {
  switch (mode) {
    case "bypassPermissions":
      return { permissionPreset: "danger-full-access", planMode: false };
    case "plan":
      return { permissionPreset: "workspace-write", planMode: true };
    default:
      return { permissionPreset: "workspace-write", planMode: false };
  }
}

function mapDshCommands(
  raw: readonly DshBridgeCommand[] | undefined,
): SlashCommand[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (cmd) => typeof cmd?.name === "string" && cmd.name.trim().length > 0,
    )
    .map((cmd) => ({
      name: cmd.name.trim(),
      description: cmd.description ?? "",
      ...(cmd.argumentHint ? { argumentHint: cmd.argumentHint } : {}),
      source: cmd.source === "skill" ? "skill" : "extension",
    }));
}

function extractToolResultText(content: unknown): string {
  if (!Array.isArray(content)) {
    return typeof content === "string" ? content : "";
  }
  const parts: string[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    } else if (block.type === "image") {
      const att = isRecord(block.attachment) ? block.attachment : {};
      const name = typeof att.name === "string" ? att.name : "image";
      parts.push(`[Image: ${name}]`);
    } else if (block.type === "file") {
      const att = isRecord(block.attachment) ? block.attachment : {};
      const name = typeof att.name === "string" ? att.name : "file";
      parts.push(`[File: ${name}]`);
    }
  }
  return parts.join("\n");
}

function adaptDshUsage(raw: unknown):
  | {
      input_tokens: number;
      output_tokens: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
    }
  | undefined {
  if (!isRecord(raw)) return undefined;
  const input = typeof raw.inputTokens === "number" ? raw.inputTokens : 0;
  const output = typeof raw.outputTokens === "number" ? raw.outputTokens : 0;
  const cacheRead =
    typeof raw.cacheReadTokens === "number" ? raw.cacheReadTokens : undefined;
  const cacheWrite =
    typeof raw.cacheWriteTokens === "number" ? raw.cacheWriteTokens : undefined;
  return {
    input_tokens: input,
    output_tokens: output,
    ...(cacheRead !== undefined ? { cache_read_input_tokens: cacheRead } : {}),
    ...(cacheWrite !== undefined
      ? { cache_creation_input_tokens: cacheWrite }
      : {}),
  };
}

function thinkingMessage(
  sessionId: string,
  uuid: string | null,
  thinking: string,
): SDKMessage {
  return {
    type: "assistant",
    uuid: uuid ?? randomUUID(),
    session_id: sessionId,
    message: {
      role: "assistant",
      content: [{ type: "thinking", thinking }],
    },
  } as SDKMessage;
}

function textMessage(
  sessionId: string,
  uuid: string | null,
  text: string,
): SDKMessage {
  return {
    type: "assistant",
    uuid: uuid ?? randomUUID(),
    session_id: sessionId,
    message: {
      role: "assistant",
      content: [{ type: "text", text }],
    },
  } as SDKMessage;
}

/**
 * Bidirectional NDJSON-RPC 2.0 client talking to `dsh-yep-bridge.mjs` over stdio.
 */
class DshBridgeClient {
  private child: ChildProcess | null = null;
  private nextId = 1;
  private readonly pending = new Map<
    string,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();
  private closed = false;
  private stderrTail = "";
  private onNotification:
    | ((notification: DshBridgeNotification) => void)
    | null = null;
  private onRequest:
    | ((
        method: string,
        params: Record<string, unknown>,
      ) => Promise<Record<string, unknown>>)
    | null = null;
  private onExit:
    | ((code: number | null, signal: NodeJS.Signals | null) => void)
    | null = null;

  constructor(private readonly defaultTimeoutMs = DSH_DEFAULT_TIMEOUT_MS) {}

  get pid(): number | undefined {
    return this.child?.pid;
  }

  isAlive(): boolean {
    const child = this.child;
    return Boolean(
      child?.pid &&
        child.exitCode === null &&
        child.signalCode === null &&
        !child.killed,
    );
  }

  setNotificationHandler(
    handler: (notification: DshBridgeNotification) => void,
  ): void {
    this.onNotification = handler;
  }

  setRequestHandler(
    handler: (
      method: string,
      params: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>,
  ): void {
    this.onRequest = handler;
  }

  setExitHandler(
    handler: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): void {
    this.onExit = handler;
  }

  start(
    dshPath: string,
    patchPath: string,
    cwd: string,
    env: NodeJS.ProcessEnv,
  ): void {
    const child = spawn(dshPath, ["--profile", "sdk", "--patch", patchPath], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: OWN_PROCESS_GROUP,
    });
    this.child = child;

    child.stderr?.on("data", (chunk: Buffer | string) => {
      const text = chunk.toString();
      this.stderrTail = (this.stderrTail + text).slice(-4_000);
    });

    if (child.stdout) {
      const rl = createInterface({
        input: child.stdout,
        crlfDelay: Number.POSITIVE_INFINITY,
      });
      rl.on("line", (line) => {
        this.handleLine(line);
      });
    }

    child.on("error", (error) => {
      this.rejectAll(new Error(`Failed to start dsh bridge: ${error.message}`));
    });

    child.on("exit", (code, signal) => {
      this.closed = true;
      const detail = this.stderrTail.trim();
      const suffix = detail ? ` (${detail.slice(-400)})` : "";
      this.rejectAll(
        new Error(
          `dsh bridge exited unexpectedly (code=${String(code)}, signal=${String(signal)})${suffix}`,
        ),
      );
      this.onExit?.(code, signal);
    });
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let frame: unknown;
    try {
      frame = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(frame)) return;
    const hasId = "id" in frame && frame.id !== undefined && frame.id !== null;
    const hasMethod = typeof frame.method === "string";

    if (hasId && !hasMethod) {
      const key = String(frame.id);
      const entry = this.pending.get(key);
      if (!entry) return;
      this.pending.delete(key);
      if (entry.timer) clearTimeout(entry.timer);
      if (isRecord(frame.error)) {
        const msg =
          typeof frame.error.message === "string"
            ? frame.error.message
            : "dsh bridge error";
        const err = new Error(msg) as Error & {
          rpcCode?: number;
          rpcData?: unknown;
        };
        if (typeof frame.error.code === "number")
          err.rpcCode = frame.error.code;
        if (frame.error.data !== undefined) err.rpcData = frame.error.data;
        entry.reject(err);
      } else {
        entry.resolve(frame.result);
      }
      return;
    }

    if (hasId && hasMethod) {
      const id = frame.id;
      const method = frame.method as string;
      const params = isRecord(frame.params) ? frame.params : {};
      if (!this.onRequest) {
        this.writeFrame({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `No handler for ${method}` },
        });
        return;
      }
      Promise.resolve()
        .then(() => this.onRequest?.(method, params))
        .then(
          (result) => {
            this.writeFrame({ jsonrpc: "2.0", id, result: result ?? {} });
          },
          (error) => {
            this.writeFrame({
              jsonrpc: "2.0",
              id,
              error: {
                code: -32603,
                message: error instanceof Error ? error.message : String(error),
              },
            });
          },
        );
      return;
    }

    if (hasMethod) {
      this.onNotification?.({
        method: frame.method as string,
        params: isRecord(frame.params) ? frame.params : {},
      });
    }
  }

  private writeFrame(frame: Record<string, unknown>): void {
    if (this.closed || !this.child?.stdin?.writable) return;
    try {
      this.child.stdin.write(`${JSON.stringify(frame)}\n`);
    } catch {
      // Ignore write errors during shutdown.
    }
  }

  async request<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = this.defaultTimeoutMs,
  ): Promise<T> {
    if (this.closed || !this.child?.stdin?.writable) {
      throw new Error(`dsh bridge is not connected (method: ${method})`);
    }
    const id = `yep-${this.nextId++}`;
    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`dsh bridge request timed out: ${method}`));
            }, timeoutMs)
          : undefined;
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      this.writeFrame({ jsonrpc: "2.0", id, method, params });
    });
  }

  private rejectAll(error: Error): void {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  async close(): Promise<void> {
    if (this.closed && !this.isAlive()) return;
    try {
      if (!this.closed && this.isAlive()) {
        await this.request("shutdown", {}, DSH_CLOSE_GRACE_MS);
      }
    } catch {
      // Fall back to process termination below.
    }
    this.closed = true;
    const child = this.child;
    if (child && this.isAlive()) {
      await terminateProcessTree(child, DSH_CLOSE_GRACE_MS);
    }
    this.rejectAll(new Error("dsh bridge closed"));
  }
}

export class DshProvider implements AgentProvider {
  readonly name: ProviderName = "dsh";
  readonly displayName = "dsh";
  readonly supportsPermissionMode = true;
  readonly permissionModes: readonly PermissionMode[] = DSH_PERMISSION_MODES;
  readonly supportsThinkingToggle = false;
  readonly usesReasoningLaunchSettings = true;
  readonly defersInputDuringTurn = false;
  readonly supportsSlashCommands = true;

  private readonly dshPath?: string;
  private readonly bridgePluginPath?: string;
  private readonly dshHome?: string;
  private readonly timeoutMs: number;
  private cachedCatalog: DshBridgeCatalog | null = null;
  private catalogRefresh: Promise<DshBridgeCatalog> | null = null;

  constructor(config: DshProviderConfig = {}) {
    this.dshPath = config.dshPath;
    this.bridgePluginPath = config.bridgePluginPath;
    this.dshHome = config.dshHome;
    this.timeoutMs = config.timeoutMs ?? DSH_DEFAULT_TIMEOUT_MS;
  }

  async isInstalled(): Promise<boolean> {
    return (await findDshCliPath(this.dshPath)) !== null;
  }

  async isAuthenticated(): Promise<boolean> {
    const status = await this.getAuthStatus();
    return status.authenticated;
  }

  async getAuthStatus(): Promise<AuthStatus> {
    const cliPath = await findDshCliPath(this.dshPath);
    if (!cliPath) {
      return { installed: false, authenticated: false, enabled: false };
    }
    if (this.cachedCatalog) {
      const authenticated = Boolean(this.cachedCatalog.auth.authenticated);
      return {
        installed: true,
        authenticated,
        enabled: authenticated,
        ...(this.cachedCatalog.auth.user
          ? { user: this.cachedCatalog.auth.user }
          : {}),
      };
    }
    // Fast local credential check so `/api/providers` stays responsive without
    // spawning a cold Node process on every poll.
    const dshHome = this.dshHome ?? resolveDshHome();
    const hasLocalConfig =
      existsSync(join(dshHome, ".credentials.yaml")) ||
      existsSync(join(dshHome, "credentials.json")) ||
      existsSync(join(dshHome, "cordis.patch.yml")) ||
      Boolean(
        process.env.DEEPSEEK_API_KEY?.trim() ||
          process.env.OPENAI_API_KEY?.trim() ||
          process.env.ANTHROPIC_API_KEY?.trim(),
      );
    // Warm the real catalog asynchronously for accurate models & auth info.
    void this.refreshCatalog().catch(() => {});
    return {
      installed: true,
      authenticated: hasLocalConfig,
      enabled: hasLocalConfig,
    };
  }

  async getAvailableModels(options?: {
    waitForRefresh?: boolean;
  }): Promise<ModelInfo[]> {
    const now = Date.now();
    if (
      this.cachedCatalog &&
      now - this.cachedCatalog.fetchedAt < DSH_CATALOG_TTL_MS
    ) {
      return this.cachedCatalog.models;
    }
    if (options?.waitForRefresh === false) {
      void this.refreshCatalog().catch(() => {});
      return this.cachedCatalog?.models ?? [...DSH_FALLBACK_MODELS];
    }
    try {
      const catalog = await this.refreshCatalog();
      return catalog.models;
    } catch (error) {
      log.warn(
        {
          event: "dsh_catalog_probe_failed",
          error: error instanceof Error ? error.message : String(error),
        },
        "Failed to probe dsh model catalog; returning fallback models",
      );
      return this.cachedCatalog?.models ?? [...DSH_FALLBACK_MODELS];
    }
  }

  private async refreshCatalog(): Promise<DshBridgeCatalog> {
    if (this.catalogRefresh) return this.catalogRefresh;
    this.catalogRefresh = (async () => {
      const cliPath = await findDshCliPath(this.dshPath);
      if (!cliPath) {
        return {
          models: [...DSH_FALLBACK_MODELS],
          auth: { authenticated: false },
          fetchedAt: Date.now(),
        };
      }
      const patchPath = await this.preparePatchFile();
      const client = new DshBridgeClient(30_000);
      client.start(cliPath, patchPath, process.cwd(), this.buildChildEnv());
      try {
        const init = await client.request<{
          models?: DshBridgeModelEntry[];
          defaultSelection?: DshModelSelection;
          auth?: DshBridgeAuthInfo;
        }>("initialize", {}, 30_000);
        const catalog: DshBridgeCatalog = {
          models: buildDshModelCatalog(
            init.models ?? [],
            init.defaultSelection,
          ),
          defaultSelection: init.defaultSelection,
          auth: init.auth ?? { authenticated: true },
          fetchedAt: Date.now(),
        };
        this.cachedCatalog = catalog;
        return catalog;
      } finally {
        await client.close();
      }
    })().finally(() => {
      this.catalogRefresh = null;
    });
    return this.catalogRefresh;
  }

  private async preparePatchFile(): Promise<string> {
    const pluginPath = resolveDshBridgePluginPath(this.bridgePluginPath);
    const patchDir = join(getDataDir(), "dsh-bridge");
    return ensureDshBridgePatchFile(patchDir, pluginPath);
  }

  private buildChildEnv(): NodeJS.ProcessEnv {
    const env = filterEnvForChildProcess(process.env);
    if (this.dshHome) {
      env.DSH_HOME = this.dshHome;
    } else if (!env.DSH_HOME && DSH_HOME) {
      env.DSH_HOME = DSH_HOME;
    }
    return env;
  }

  async startSession(options: StartSessionOptions): Promise<AgentSession> {
    const cliPath = await findDshCliPath(this.dshPath);
    if (!cliPath) {
      throw new Error(
        "dsh CLI not found. Install @deepseek-ai/dsh or set YEP_DSH_PATH.",
      );
    }

    const patchPath = await this.preparePatchFile();
    const client = new DshBridgeClient(this.timeoutMs);
    const queue = new MessageQueue();
    const abortController = new AbortController();

    let sessionId = options.resumeSessionId ?? "";
    let activePermissionMode: PermissionMode =
      options.permissionMode ?? "default";
    let cachedModels: ModelInfo[] = this.cachedCatalog?.models ?? [
      ...DSH_FALLBACK_MODELS,
    ];
    let defaultSelection: DshModelSelection | undefined =
      this.cachedCatalog?.defaultSelection;
    let activeCommands: SlashCommand[] = [];
    let activeContextWindow: number | undefined;

    // Track tool names and arguments by callId for approvals and tool results.
    const toolCallDetails = new Map<
      string,
      {
        nativeName: string;
        adaptedName: string;
        input: Record<string, unknown>;
      }
    >();
    const pendingQuestions = new Map<string, AbortController>();
    const pendingApprovals = new Map<string, AbortController>();

    const notifications: DshBridgeNotification[] = [];
    let notifyWake: (() => void) | null = null;
    let processExited = false;
    let exitError: Error | null = null;

    const pushNotification = (notification: DshBridgeNotification) => {
      notifications.push(notification);
      if (notifyWake) {
        const wake = notifyWake;
        notifyWake = null;
        wake();
      }
    };

    const waitForNotification = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        if (
          notifications.length > 0 ||
          processExited ||
          abortController.signal.aborted
        ) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          if (notifyWake === wake) notifyWake = null;
          resolve();
        }, ms);
        const wake = () => {
          clearTimeout(timer);
          resolve();
        };
        notifyWake = wake;
      });

    client.setNotificationHandler((notification) => {
      if (notification.method === "user-question.cancelled") {
        const reqId = String(notification.params.requestId ?? "");
        const ctrl = pendingQuestions.get(reqId);
        if (ctrl) {
          pendingQuestions.delete(reqId);
          ctrl.abort();
        }
        return;
      }
      if (notification.method === "approval.cancelled") {
        const reqId = String(notification.params.requestId ?? "");
        const ctrl = pendingApprovals.get(reqId);
        if (ctrl) {
          pendingApprovals.delete(reqId);
          ctrl.abort();
        }
        return;
      }
      pushNotification(notification);
    });

    client.setExitHandler((code, signal) => {
      processExited = true;
      if (!abortController.signal.aborted && code !== 0) {
        exitError = new Error(
          `dsh process exited unexpectedly (code=${String(code)}, signal=${String(signal)})`,
        );
      }
      for (const ctrl of pendingQuestions.values()) ctrl.abort();
      pendingQuestions.clear();
      for (const ctrl of pendingApprovals.values()) ctrl.abort();
      pendingApprovals.clear();
      if (notifyWake) {
        const wake = notifyWake;
        notifyWake = null;
        wake();
      }
    });

    // Handle host-bound approval & structured user question requests.
    client.setRequestHandler(async (method, params) => {
      if (method === "approval/request") {
        const requestId = String(params.requestId ?? randomUUID());
        const nativeToolName = String(params.toolName ?? "tool");
        const callId =
          typeof params.callId === "string" ? params.callId : undefined;
        const reason =
          typeof params.reason === "string" ? params.reason : undefined;
        const detail = callId ? toolCallDetails.get(callId) : undefined;

        if (activePermissionMode === "bypassPermissions") {
          return { outcome: "allowed-once" };
        }
        if (
          activePermissionMode === "acceptEdits" &&
          DSH_EDIT_APPROVAL_TOOLS.has(nativeToolName.toLowerCase())
        ) {
          return { outcome: "allowed-once" };
        }
        if (!options.onToolApproval) {
          return { outcome: "rejected" };
        }

        const ctrl = new AbortController();
        pendingApprovals.set(requestId, ctrl);
        const signal = AbortSignal.any([abortController.signal, ctrl.signal]);
        try {
          const toolName = detail?.adaptedName ?? nativeToolName;
          const toolInput: Record<string, unknown> = {
            ...(detail?.input ?? {}),
            ...(reason ? { reason } : {}),
          };
          const decision = await options.onToolApproval(toolName, toolInput, {
            signal,
            respectProviderDecision: true,
          });
          if (signal.aborted) return { outcome: "cancelled" };
          return {
            outcome:
              decision.behavior === "allow" ? "allowed-once" : "rejected",
          };
        } catch {
          return { outcome: signal.aborted ? "cancelled" : "rejected" };
        } finally {
          pendingApprovals.delete(requestId);
        }
      }

      if (method === "user-question/ask") {
        const requestId = String(params.requestId ?? randomUUID());
        const rawQuestions = Array.isArray(params.questions)
          ? (params.questions as DshQuestionItem[])
          : [];
        if (!options.onToolApproval || rawQuestions.length === 0) {
          return { cancelled: true };
        }

        const ctrl = new AbortController();
        pendingQuestions.set(requestId, ctrl);
        const signal = AbortSignal.any([abortController.signal, ctrl.signal]);
        try {
          const planReview = findPlanReviewQuestion(rawQuestions);
          if (planReview) {
            const planText = planReview.detail?.trim() || planReview.question;
            const decision = await options.onToolApproval(
              "ExitPlanMode",
              { plan: planText },
              { signal, respectProviderDecision: true },
            );
            if (signal.aborted) return { cancelled: true };
            if (decision.behavior === "allow") {
              return buildPlanReviewApprovalAnswer(planReview, true) as Record<
                string,
                unknown
              >;
            }
            const feedback =
              typeof decision.message === "string"
                ? decision.message
                : undefined;
            return buildPlanReviewApprovalAnswer(
              planReview,
              false,
              feedback,
            ) as Record<string, unknown>;
          }

          const yepQuestions = toYepQuestions(rawQuestions);
          const decision = await options.onToolApproval(
            "AskUserQuestion",
            { questions: yepQuestions },
            { signal, respectProviderDecision: true },
          );
          if (signal.aborted || decision.behavior !== "allow") {
            return { cancelled: true };
          }
          const rawAnswers = isRecord(decision.updatedInput)
            ? decision.updatedInput.answers
            : undefined;
          if (!isRecord(rawAnswers)) {
            return { cancelled: true };
          }
          return buildDshQuestionAnswers(
            rawQuestions,
            rawAnswers,
          ) as unknown as Record<string, unknown>;
        } catch {
          return { cancelled: true };
        } finally {
          pendingQuestions.delete(requestId);
        }
      }

      throw new Error(`Unsupported host callback: ${method}`);
    });

    client.start(cliPath, patchPath, options.cwd, this.buildChildEnv());

    // Initialize bridge and establish/resume/fork the dsh session before returning.
    let sessionResp: DshBridgeSessionResponse;
    try {
      const init = await client.request<{
        models?: DshBridgeModelEntry[];
        defaultSelection?: DshModelSelection;
        auth?: DshBridgeAuthInfo;
      }>("initialize", {}, 30_000);
      cachedModels = buildDshModelCatalog(
        init.models ?? [],
        init.defaultSelection,
      );
      defaultSelection = init.defaultSelection;
      this.cachedCatalog = {
        models: cachedModels,
        defaultSelection,
        auth: init.auth ?? { authenticated: true },
        fetchedAt: Date.now(),
      };

      const requestedEffort =
        options.reasoningEffort ??
        (typeof options.effort === "string" ? options.effort : undefined);
      const resolvedSelection = resolveDshModelSelection(
        options.model,
        requestedEffort,
        cachedModels,
        defaultSelection,
      );
      const permConfig = toDshPermissionConfig(activePermissionMode);

      if (options.resumeSessionId && options.resumeSessionAt) {
        sessionResp = await client.request<DshBridgeSessionResponse>(
          "session/fork",
          {
            sourceSessionId: options.resumeSessionId,
            beforeMessageId: options.resumeSessionAt,
            cwd: options.cwd,
            ...(resolvedSelection ? { model: resolvedSelection } : {}),
            ...(requestedEffort ? { reasoningEffort: requestedEffort } : {}),
            ...permConfig,
          },
        );
      } else if (options.resumeSessionId) {
        sessionResp = await client.request<DshBridgeSessionResponse>(
          "session/resume",
          {
            sessionId: options.resumeSessionId,
            cwd: options.cwd,
            ...(options.model && resolvedSelection
              ? { model: resolvedSelection }
              : {}),
            ...(requestedEffort ? { reasoningEffort: requestedEffort } : {}),
            ...(options.permissionMode ? permConfig : {}),
          },
        );
      } else {
        sessionResp = await client.request<DshBridgeSessionResponse>(
          "session/new",
          {
            cwd: options.cwd,
            ...(resolvedSelection ? { model: resolvedSelection } : {}),
            ...(requestedEffort ? { reasoningEffort: requestedEffort } : {}),
            ...permConfig,
          },
        );
      }
    } catch (error) {
      await client.close();
      throw error;
    }

    sessionId = sessionResp.sessionId;
    activeCommands = mapDshCommands(sessionResp.commands);
    activeContextWindow = sessionResp.contextWindow;
    if (sessionResp.planMode) {
      activePermissionMode = "plan";
    } else if (sessionResp.permissionPreset === "danger-full-access") {
      activePermissionMode = "bypassPermissions";
    }
    if (activeCommands.length > 0) {
      void writeAgentCommandCache("dsh", options.cwd, activeCommands).catch(
        () => {},
      );
    }

    const effectiveModelId = sessionResp.model
      ? `${sessionResp.model.provider}/${sessionResp.model.model}`
      : options.model;

    if (options.initialMessage) {
      queue.push(options.initialMessage);
    }

    const buildPromptBlocks = async (
      message: UserMessage | QueuedUserMessage,
    ): Promise<DshPromptContentBlock[]> => {
      const projection = getUserPromptProjection(message);
      const blocks: DshPromptContentBlock[] = [];
      const text = projection.internalPrompt.trim();
      if (text) {
        blocks.push({ type: "text", text });
      }
      const seenImages = new Set<string>();
      const attachments =
        "attachments" in message && Array.isArray(message.attachments)
          ? message.attachments
          : [];
      for (const att of attachments) {
        if (!att?.path) continue;
        const mime = att.mimeType ?? "";
        if (mime.startsWith("image/")) {
          try {
            const data = (await readFile(att.path)).toString("base64");
            if (!seenImages.has(data)) {
              seenImages.add(data);
              blocks.push({
                type: "image",
                data,
                mimeType: mime,
                name: att.originalName ?? basename(att.path),
              });
            }
            continue;
          } catch {
            // Fall through to file reference.
          }
        }
        blocks.push({
          type: "file",
          path: att.path,
          name: att.originalName ?? basename(att.path),
        });
      }
      return blocks;
    };

    async function* messageIterator(): AsyncIterableIterator<SDKMessage> {
      // Announce initialized session immediately so Supervisor binds the stable ID.
      yield {
        type: "system",
        subtype: "init",
        session_id: sessionId,
        cwd: sessionResp.cwd ?? options.cwd,
        ...(effectiveModelId ? { model: effectiveModelId } : {}),
        permissionMode: activePermissionMode,
      } as SDKMessage;

      try {
        for await (const queued of queue.generator()) {
          if (abortController.signal.aborted || processExited) break;
          const blocks = await buildPromptBlocks(queued);
          if (blocks.length === 0) continue;

          let promptResp: {
            kind?: string;
            messageId?: string;
            result?: { kind?: string; text?: string };
          };
          try {
            promptResp = await client.request("session/prompt", {
              sessionId,
              contentBlocks: blocks,
            });
          } catch (error) {
            yield {
              type: "error",
              session_id: sessionId,
              error: error instanceof Error ? error.message : String(error),
            } as SDKMessage;
            yield {
              type: "result",
              session_id: sessionId,
              turnStatus: "failed",
              is_error: true,
            } as SDKMessage;
            continue;
          }

          // Native slash commands (e.g. /compact, /plan off, /permission) settle immediately.
          if (promptResp.kind === "command") {
            const cmdText = promptResp.result?.text?.trim();
            const isErr = promptResp.result?.kind === "error";
            if (cmdText) {
              yield {
                type: "assistant",
                uuid: randomUUID(),
                session_id: sessionId,
                message: {
                  role: "assistant",
                  content: [{ type: "text", text: cmdText }],
                },
              } as SDKMessage;
            }
            yield {
              type: "result",
              session_id: sessionId,
              turnStatus: isErr ? "failed" : "completed",
              ...(isErr ? { is_error: true } : {}),
            } as SDKMessage;
            continue;
          }

          // Stream live events until this turn settles (turn/end or idle).
          let turnDone = false;
          let turnStatus: "completed" | "interrupted" | "failed" = "completed";
          let turnError: string | undefined;
          let lastUsage: ReturnType<typeof adaptDshUsage>;

          let thinking = "";
          let thinkingId: string | null = null;
          let thinkingDirty = false;
          let text = "";
          let textId: string | null = null;
          let textDirty = false;
          let sawTurnStart = false;
          let streamedAnyInStep = false;

          const flushThinking = function* (): Generator<SDKMessage> {
            if (thinking && thinkingDirty) {
              yield thinkingMessage(sessionId, thinkingId, thinking);
            }
            thinking = "";
            thinkingId = null;
            thinkingDirty = false;
          };
          const flushText = function* (): Generator<SDKMessage> {
            if (text && textDirty) {
              yield textMessage(sessionId, textId, text);
            }
            text = "";
            textId = null;
            textDirty = false;
          };

          while (!abortController.signal.aborted && !turnDone) {
            if (notifications.length === 0) {
              if (processExited) {
                turnStatus = "failed";
                turnError = exitError?.message ?? "dsh process exited";
                break;
              }
              await waitForNotification(DSH_STREAM_FLUSH_MS);
            }

            while (notifications.length > 0) {
              const note = notifications.shift();
              if (!note) continue;
              if (
                note.params.sessionId &&
                String(note.params.sessionId) !== sessionId
              ) {
                continue;
              }

              if (note.method === "assistant.stream") {
                const frame = isRecord(note.params.frame)
                  ? note.params.frame
                  : null;
                if (!frame) continue;
                if (frame.type === "start") {
                  streamedAnyInStep = false;
                  options.onRetryStatus?.(undefined);
                } else if (frame.type === "chunk" && isRecord(frame.chunk)) {
                  const chunk = frame.chunk;
                  if (
                    chunk.type === "reasoning-delta" &&
                    typeof chunk.text === "string"
                  ) {
                    yield* flushText();
                    thinking += chunk.text;
                    thinkingId ??= randomUUID();
                    thinkingDirty = true;
                    streamedAnyInStep = true;
                  } else if (
                    chunk.type === "text-delta" &&
                    typeof chunk.text === "string"
                  ) {
                    yield* flushThinking();
                    text += chunk.text;
                    textId ??= randomUUID();
                    textDirty = true;
                    streamedAnyInStep = true;
                  } else if (chunk.type === "usage") {
                    lastUsage = adaptDshUsage(chunk.usage);
                  }
                } else if (frame.type === "end") {
                  yield* flushThinking();
                  yield* flushText();
                }
                continue;
              }

              if (note.method === "session.event") {
                const ev = isRecord(note.params.event)
                  ? note.params.event
                  : null;
                if (!ev || typeof ev.type !== "string") continue;
                const data = isRecord(ev.data) ? ev.data : {};

                if (ev.type === "turn/start") {
                  sawTurnStart = true;
                  continue;
                }

                if (ev.type === "llm/retry") {
                  const attempt =
                    typeof data.attempt === "number" ? data.attempt : 1;
                  const maxAttempts =
                    typeof data.maxAttempts === "number"
                      ? data.maxAttempts
                      : undefined;
                  const delayMs =
                    typeof data.delayMs === "number" ? data.delayMs : undefined;
                  const reason =
                    isRecord(data.failure) &&
                    typeof data.failure.message === "string"
                      ? data.failure.message
                      : "Retrying model request";
                  options.onRetryStatus?.({
                    attempt,
                    ...(maxAttempts !== undefined ? { maxAttempts } : {}),
                    ...(delayMs !== undefined
                      ? {
                          nextRetryAt: new Date(
                            Date.now() + delayMs,
                          ).toISOString(),
                        }
                      : {}),
                    message: reason,
                  });
                  continue;
                }

                if (ev.type === "request/context") {
                  if (typeof data.contextWindow === "number") {
                    activeContextWindow = data.contextWindow;
                  }
                  continue;
                }

                if (ev.type === "plan/mode") {
                  if (data.active === true) {
                    activePermissionMode = "plan";
                  } else if (
                    data.active === false &&
                    activePermissionMode === "plan"
                  ) {
                    activePermissionMode = "default";
                  }
                  continue;
                }

                if (ev.type === "permission/preset") {
                  if (data.preset === "danger-full-access") {
                    activePermissionMode = "bypassPermissions";
                  } else if (
                    activePermissionMode === "bypassPermissions" &&
                    data.preset === "workspace-write"
                  ) {
                    activePermissionMode = "default";
                  }
                  continue;
                }

                if (ev.type === "tool/call") {
                  yield* flushThinking();
                  yield* flushText();
                  const callId = String(data.callId ?? randomUUID());
                  const nativeName = String(data.name ?? "tool");
                  const adapted = adaptToolCall(nativeName, data.arguments);
                  toolCallDetails.set(callId, {
                    nativeName,
                    adaptedName: adapted.name,
                    input: adapted.arguments,
                  });
                  yield {
                    type: "assistant",
                    uuid: randomUUID(),
                    session_id: sessionId,
                    message: {
                      role: "assistant",
                      content: [
                        {
                          type: "tool_use",
                          id: callId,
                          name: adapted.name,
                          input: adapted.arguments,
                        },
                      ],
                    },
                  } as SDKMessage;
                  continue;
                }

                if (ev.type === "tool/result") {
                  const message = isRecord(data.message) ? data.message : {};
                  const callId = String(message.toolCallId ?? "");
                  const resultText = extractToolResultText(message.content);
                  yield {
                    type: "user",
                    uuid:
                      typeof message.id === "string"
                        ? message.id
                        : randomUUID(),
                    session_id: sessionId,
                    message: {
                      role: "user",
                      content: [
                        {
                          type: "tool_result",
                          tool_use_id: callId,
                          content: resultText,
                          is_error: message.isError === true,
                        },
                      ],
                    },
                  } as SDKMessage;
                  continue;
                }

                if (ev.type === "assistant/message") {
                  const usage = adaptDshUsage(data.usage);
                  if (usage) lastUsage = usage;
                  // If an adapter committed text without streaming deltas, emit it now.
                  if (!streamedAnyInStep && isRecord(data.message)) {
                    const blocksArr = Array.isArray(data.message.content)
                      ? data.message.content
                      : [];
                    for (const blk of blocksArr) {
                      if (!isRecord(blk)) continue;
                      if (
                        blk.type === "reasoning" &&
                        typeof blk.text === "string" &&
                        blk.text
                      ) {
                        yield thinkingMessage(sessionId, null, blk.text);
                      } else if (
                        blk.type === "text" &&
                        typeof blk.text === "string" &&
                        blk.text
                      ) {
                        yield textMessage(sessionId, null, blk.text);
                      }
                    }
                  }
                  continue;
                }

                if (ev.type === "compaction/summary") {
                  yield {
                    type: "system",
                    subtype: "compact_boundary",
                    session_id: sessionId,
                  } as SDKMessage;
                  continue;
                }

                if (ev.type === "turn/end") {
                  yield* flushThinking();
                  yield* flushText();
                  options.onRetryStatus?.(undefined);
                  const reason = isRecord(data.reason) ? data.reason : {};
                  if (reason.kind === "aborted") {
                    turnStatus = "interrupted";
                  } else if (reason.kind === "error") {
                    turnStatus = "failed";
                    const errObj = isRecord(reason.error) ? reason.error : {};
                    turnError =
                      typeof errObj.message === "string" &&
                      errObj.message.trim()
                        ? errObj.message
                        : "The dsh turn failed.";
                  } else {
                    turnStatus = "completed";
                  }
                  turnDone = true;
                  break;
                }
                continue;
              }

              if (note.method === "session.error") {
                const msg =
                  typeof note.params.message === "string"
                    ? note.params.message
                    : "dsh agent error";
                turnError = msg;
                turnStatus = "failed";
                continue;
              }

              if (
                note.method === "session.status" &&
                note.params.status === "idle" &&
                sawTurnStart
              ) {
                // Fallback settlement if agent went idle without emitting turn/end.
                turnDone = true;
                break;
              }
            }

            if (thinkingDirty && thinking) {
              yield thinkingMessage(sessionId, thinkingId, thinking);
              thinkingDirty = false;
            }
            if (textDirty && text) {
              yield textMessage(sessionId, textId, text);
              textDirty = false;
            }
          }

          yield* flushThinking();
          yield* flushText();
          options.onRetryStatus?.(undefined);

          if (turnError && !abortController.signal.aborted) {
            yield {
              type: "error",
              session_id: sessionId,
              error: turnError,
            } as SDKMessage;
          }
          if (!abortController.signal.aborted) {
            yield {
              type: "result",
              session_id: sessionId,
              turnStatus,
              ...(turnStatus === "failed" ? { is_error: true } : {}),
              ...(lastUsage ? { usage: lastUsage } : {}),
            } as SDKMessage;
          }
        }
      } finally {
        options.onRetryStatus?.(undefined);
        await client.close();
      }
    }

    const session: AgentSession = {
      iterator: messageIterator(),
      queue,
      sessionId,
      pid: () => client.pid,
      isProcessAlive: () => client.isAlive(),
      abort: () => {
        abortController.abort();
        queue.close();
        for (const ctrl of pendingQuestions.values()) ctrl.abort();
        pendingQuestions.clear();
        for (const ctrl of pendingApprovals.values()) ctrl.abort();
        pendingApprovals.clear();
        void client.close();
      },
      interrupt: async () => {
        if (!client.isAlive()) return;
        await client.request("session/cancel", { sessionId });
      },
      steer: async (message: UserMessage): Promise<AgentSteerResult> => {
        if (!client.isAlive()) return false;
        const blocks = await buildPromptBlocks(message);
        if (blocks.length === 0) return false;
        const res = await client.request<{ accepted?: boolean }>(
          "session/steer",
          { sessionId, contentBlocks: blocks },
        );
        return Boolean(res.accepted);
      },
      setModel: async (model?: string) => {
        if (!client.isAlive() || !model) return;
        const selection = resolveDshModelSelection(
          model,
          undefined,
          cachedModels,
          defaultSelection,
        );
        if (!selection) return;
        await client.request("session/set_model", {
          sessionId,
          model: selection,
        });
      },
      setReasoningEffort: async (effort: string) => {
        if (!client.isAlive()) return;
        await client.request("session/set_model", {
          sessionId,
          reasoningEffort: effort,
        });
      },
      setPermissionMode: async (mode: PermissionMode) => {
        activePermissionMode = mode;
        if (!client.isAlive()) return mode;
        const permConfig = toDshPermissionConfig(mode);
        await client.request("session/set_permission", {
          sessionId,
          ...permConfig,
        });
        return mode;
      },
      compact: async (_compactOptions?: CompactOptions) => {
        if (!client.isAlive()) return;
        await client.request("session/compact", { sessionId }, 180_000);
      },
      getGoal: async (): Promise<ProviderGoalState> => {
        if (!client.isAlive()) {
          return { response: "No active goal." };
        }
        const res = await client.request<{ response?: string }>(
          "session/goal",
          { sessionId, action: "get" },
        );
        return { response: res.response ?? "No active goal." };
      },
      goalAction: async (
        action: ProviderGoalAction,
        objective?: string,
      ): Promise<ProviderGoalState> => {
        if (!client.isAlive()) {
          throw new Error("dsh session is not active");
        }
        const res = await client.request<{
          response?: string;
          active?: boolean;
        }>("session/goal", {
          sessionId,
          action,
          ...(objective !== undefined ? { objective } : {}),
        });
        return {
          response: res.response ?? "Goal updated.",
          startedTurn:
            (action === "set" || action === "replace" || action === "resume") &&
            Boolean(res.active),
        };
      },
      supportedModels: async () => this.getAvailableModels(),
      supportedCommands: async () => {
        if (!client.isAlive()) return activeCommands;
        try {
          const res = await client.request<{ commands?: DshBridgeCommand[] }>(
            "session/commands",
            { sessionId },
          );
          activeCommands = mapDshCommands(res.commands);
          if (activeCommands.length > 0) {
            void writeAgentCommandCache(
              "dsh",
              options.cwd,
              activeCommands,
            ).catch(() => {});
          }
        } catch {
          // Return last known command list.
        }
        return activeCommands;
      },
      getContextUsage: async (): Promise<ContextStatusSdkPayload | null> => {
        if (!client.isAlive()) return null;
        try {
          const res = await client.request<{
            totalTokens?: number;
            contextWindow?: number;
          }>("session/context_usage", { sessionId });
          const maxTokens = res.contextWindow ?? activeContextWindow;
          if (
            typeof res.totalTokens !== "number" ||
            typeof maxTokens !== "number"
          ) {
            return null;
          }
          const percentage =
            maxTokens > 0
              ? Math.min(
                  100,
                  Math.round((res.totalTokens / maxTokens) * 1000) / 10,
                )
              : 0;
          return {
            source: "sdk",
            model: effectiveModelId ?? "dsh",
            totalTokens: res.totalTokens,
            maxTokens,
            rawMaxTokens: maxTokens,
            percentage,
            categories: [
              {
                name: "Conversation",
                tokens: res.totalTokens,
                color: "var(--accent)",
              },
            ],
            mcpTools: [],
            memoryFiles: [],
            agents: [],
          };
        } catch {
          return null;
        }
      },
      initializationResult: async () => ({
        models: cachedModels.map((m) => ({
          id: m.id,
          ...(m.contextWindow !== undefined
            ? { contextWindow: m.contextWindow }
            : {}),
        })),
      }),
    };

    return session;
  }
}

export const dshProvider = new DshProvider();
