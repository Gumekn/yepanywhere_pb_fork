/**
 * Yep Anywhere bridge plugin for DeepSeek Harness (`dsh`).
 *
 * Mounted via `dsh --profile sdk --patch <overlay.yml>` where the overlay
 * disables `sdk-jsonrpc-server`, re-enables `session-title-llm`, and loads
 * this plugin by absolute path. Because this file lives outside dsh's
 * node_modules, it uses only Node built-ins and Cordis services injected on
 * `ctx`. Stdout carries strictly newline-delimited JSON-RPC 2.0 frames.
 */

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, isAbsolute, resolve } from "node:path";
import { createInterface } from "node:readline";

export const name = "yep-dsh-bridge";
export const inject = ["agents", "llm", "sessionPersistence", "sessions"];

const FORWARDED_SESSION_EVENTS = new Set([
  "turn/start",
  "turn/end",
  "step/start",
  "step/end",
  "user/message",
  "assistant/message",
  "tool/call",
  "tool/result",
  "compaction/start",
  "compaction/summary",
  "compaction/end",
  "session/title",
  "request/context",
  "llm/retry",
  "llm/retry-started",
  "plan/mode",
  "permission/preset",
  "goal/change",
  "subagent/catalog",
  "approval/asked",
  "approval/decided",
]);

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error) {
  if (error instanceof Error) {
    const cause =
      error.cause instanceof Error
        ? `: ${error.cause.message}`
        : typeof error.cause === "string"
          ? `: ${error.cause}`
          : "";
    return `${error.message}${cause}`;
  }
  return String(error);
}

function isWriterHeldError(error) {
  const msg = errorMessage(error).toLowerCase();
  return (
    msg.includes("writer-held") ||
    msg.includes("writer held") ||
    msg.includes("already locked") ||
    msg.includes("session lock") ||
    msg.includes("lease") ||
    (isRecord(error) &&
      (error.code === "SESSION_WRITER_HELD" ||
        error.code === "session/writer-held"))
  );
}

function makeUserQuestionError(message, code) {
  const err = new Error(message);
  err.name = "UserQuestionError";
  err.code = code;
  return err;
}

function createUserMessage(content, source = { kind: "user" }) {
  return {
    id: randomUUID(),
    role: "user",
    content,
    source,
  };
}

function createJsonRpcTransport(onRequest, onNotification, onClose) {
  let nextId = 1;
  const pending = new Map();
  let closed = false;

  function writeFrame(frame) {
    if (closed) return;
    try {
      process.stdout.write(`${JSON.stringify(frame)}\n`);
    } catch (error) {
      process.stderr.write(
        `[yep-dsh-bridge] stdout write failed: ${errorMessage(error)}\n`,
      );
    }
  }

  function notify(method, params) {
    writeFrame({ jsonrpc: "2.0", method, params });
  }

  function request(method, params, signal) {
    if (closed) {
      return Promise.reject(new Error("Bridge transport is closed"));
    }
    if (signal?.aborted) {
      return Promise.reject(new Error("Request aborted"));
    }
    const id = `bridge-${nextId++}`;
    return new Promise((resolvePromise, rejectPromise) => {
      const cleanup = () => {
        pending.delete(id);
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        rejectPromise(new Error("Request aborted"));
      };
      pending.set(id, {
        resolve(result) {
          cleanup();
          resolvePromise(result);
        },
        reject(error) {
          cleanup();
          rejectPromise(error);
        },
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      writeFrame({ jsonrpc: "2.0", id, method, params });
    });
  }

  const rl = createInterface({
    input: process.stdin,
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let frame;
    try {
      frame = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(frame)) return;
    const hasId = "id" in frame && frame.id !== undefined && frame.id !== null;
    const hasMethod = typeof frame.method === "string";

    if (hasId && hasMethod) {
      Promise.resolve()
        .then(() => onRequest(frame.method, frame.params))
        .then(
          (result) => {
            writeFrame({ jsonrpc: "2.0", id: frame.id, result: result ?? {} });
          },
          (error) => {
            const code =
              isRecord(error) && typeof error.rpcCode === "number"
                ? error.rpcCode
                : -32603;
            const data =
              isRecord(error) && error.rpcData !== undefined
                ? error.rpcData
                : undefined;
            writeFrame({
              jsonrpc: "2.0",
              id: frame.id,
              error: {
                code,
                message: errorMessage(error),
                ...(data !== undefined ? { data } : {}),
              },
            });
          },
        );
      return;
    }

    if (hasId && !hasMethod) {
      const key = String(frame.id);
      const entry = pending.get(key);
      if (!entry) return;
      if (isRecord(frame.error)) {
        entry.reject(
          new Error(
            typeof frame.error.message === "string"
              ? frame.error.message
              : "Host RPC error",
          ),
        );
      } else {
        entry.resolve(frame.result);
      }
      return;
    }

    if (hasMethod) {
      Promise.resolve()
        .then(() => onNotification(frame.method, frame.params))
        .catch((error) => {
          process.stderr.write(
            `[yep-dsh-bridge] notification ${frame.method} failed: ${errorMessage(error)}\n`,
          );
        });
    }
  });

  const handleClose = () => {
    if (closed) return;
    closed = true;
    for (const entry of pending.values()) {
      entry.reject(new Error("Bridge transport closed"));
    }
    pending.clear();
    onClose();
  };

  rl.on("close", handleClose);
  process.stdin.on("end", handleClose);

  return {
    notify,
    request,
    close() {
      if (closed) return;
      closed = true;
      rl.close();
      for (const entry of pending.values()) {
        entry.reject(new Error("Bridge transport closed"));
      }
      pending.clear();
    },
  };
}

function rpcError(message, data, rpcCode = -32603) {
  const err = new Error(message);
  err.rpcCode = rpcCode;
  if (data !== undefined) err.rpcData = data;
  return err;
}

function summarizeGoalView(goal) {
  if (!goal) {
    return {
      supported: true,
      hasGoal: false,
      active: false,
      status: "none",
    };
  }
  const phase = typeof goal.phase === "string" ? goal.phase : "active";
  const status =
    phase === "complete"
      ? "completed"
      : phase === "paused"
        ? "paused"
        : phase === "blocked"
          ? "blocked"
          : "active";
  const lines = [
    `Objective: ${goal.objective}`,
    `Status: ${status} (${goal.activation ?? "disarmed"})`,
    `Rounds: ${goal.roundsStarted ?? 0}/${goal.maxGoalRounds ?? 0}`,
  ];
  if (goal.blockedReason?.message) {
    lines.push(`Blocked: ${goal.blockedReason.message}`);
  }
  return {
    supported: true,
    hasGoal: true,
    active: status === "active",
    status,
    objective: goal.objective,
    phase,
    activation: goal.activation,
    roundsStarted: goal.roundsStarted,
    maxGoalRounds: goal.maxGoalRounds,
    response: lines.join("\n"),
  };
}

async function discoverCatalog(ctx) {
  const providers = ctx.llm.listProviders();
  const models = [];
  for (const provider of providers) {
    let listed = [];
    try {
      listed = await ctx.llm.listModels(provider.id);
    } catch {
      continue;
    }
    for (const model of listed) {
      let resolved;
      try {
        resolved = await ctx.llm.resolveModelInfo(provider.id, model.id);
      } catch {
        resolved = model;
      }
      const reasoning = resolved?.reasoning;
      const efforts = Array.isArray(reasoning?.efforts)
        ? reasoning.efforts.map((effort) => ({
            id: String(effort.id),
            name: String(effort.name ?? effort.id),
            ...(typeof effort.description === "string"
              ? { description: effort.description }
              : {}),
          }))
        : [];
      models.push({
        provider: provider.id,
        providerName: provider.name,
        id: model.id,
        qualifiedId: `${provider.id}/${model.id}`,
        name: model.name || model.id,
        ...(typeof model.description === "string"
          ? { description: model.description }
          : {}),
        ...(typeof resolved?.context?.contextWindow === "number"
          ? { contextWindow: resolved.context.contextWindow }
          : {}),
        ...(efforts.length > 0 ? { reasoningEfforts: efforts } : {}),
        ...(reasoning?.defaultEffort !== undefined
          ? { defaultReasoningEffort: String(reasoning.defaultEffort) }
          : {}),
        ...(Array.isArray(model.inputModalities)
          ? { inputModalities: [...model.inputModalities] }
          : {}),
      });
    }
  }

  let defaultSelection;
  try {
    defaultSelection = ctx.get("agentDefaultModel")?.currentSelection?.();
  } catch {
    defaultSelection = undefined;
  }

  let accountAuthenticated = false;
  let accountUser;
  try {
    const account = ctx.get("deepseekAccount");
    if (account && typeof account.getState === "function") {
      const state = await account.getState();
      if (
        state &&
        (state.status === "authenticated" || state.loggedIn === true)
      ) {
        accountAuthenticated = true;
        if (isRecord(state.user)) {
          accountUser = {
            ...(typeof state.user.name === "string"
              ? { name: state.user.name }
              : {}),
            ...(typeof state.user.email === "string"
              ? { email: state.user.email }
              : {}),
          };
        }
      }
    }
  } catch {
    // Account service may be absent or offline; fall back to credential/provider signals.
  }

  let hasStoredCredential = false;
  try {
    const auth = ctx.get("deepseekAuth");
    if (auth && typeof auth.hasApiKey === "function") {
      hasStoredCredential = Boolean(await auth.hasApiKey());
    }
  } catch {
    // Ignore optional auth check failures.
  }

  const hasEnvCredential = Boolean(
    process.env.DEEPSEEK_API_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim() ||
      process.env.ANTHROPIC_API_KEY?.trim() ||
      process.env.OPENROUTER_API_KEY?.trim(),
  );

  // If any provider beyond the always-bundled DeepSeek routes is registered, or
  // DeepSeek account/API key is present, consider dsh authenticated.
  const hasThirdPartyProvider = providers.some(
    (p) => p.id !== "deepseek-official" && p.id !== "deepseek-account",
  );
  const authenticated =
    accountAuthenticated ||
    hasStoredCredential ||
    hasEnvCredential ||
    hasThirdPartyProvider ||
    models.length > 0;

  let permissionPresets = [];
  let defaultPermissionPreset;
  try {
    const catalog = ctx.get("permissionPresets")?.catalog?.();
    if (catalog) {
      permissionPresets = catalog.options.map((opt) => ({
        value: opt.value,
        name: opt.name,
        ...(opt.description ? { description: opt.description } : {}),
      }));
      defaultPermissionPreset = catalog.defaultPreset;
    }
  } catch {
    // Ignore if permission presets service is absent.
  }

  return {
    providers: providers.map((p) => ({ id: p.id, name: p.name })),
    models,
    defaultSelection: defaultSelection
      ? {
          provider: defaultSelection.provider,
          model: defaultSelection.model,
          ...(defaultSelection.reasoningEffort !== undefined
            ? { reasoningEffort: String(defaultSelection.reasoningEffort) }
            : {}),
        }
      : undefined,
    auth: {
      authenticated,
      accountAuthenticated,
      hasStoredCredential,
      ...(accountUser ? { user: accountUser } : {}),
    },
    permissionPresets,
    defaultPermissionPreset,
  };
}

function parseModelSelection(input, defaultSelection) {
  if (!input) return defaultSelection;
  if (
    isRecord(input) &&
    typeof input.provider === "string" &&
    typeof input.model === "string"
  ) {
    return {
      provider: input.provider,
      model: input.model,
      ...(typeof input.reasoningEffort === "string" &&
      input.reasoningEffort.trim()
        ? { reasoningEffort: input.reasoningEffort.trim() }
        : {}),
    };
  }
  if (typeof input === "string" && input.trim()) {
    const trimmed = input.trim();
    const slash = trimmed.indexOf("/");
    if (slash > 0 && slash < trimmed.length - 1) {
      return {
        provider: trimmed.slice(0, slash),
        model: trimmed.slice(slash + 1),
      };
    }
    return {
      provider: defaultSelection?.provider ?? "deepseek-official",
      model: trimmed,
    };
  }
  return defaultSelection;
}

async function listCommandsAndSkills(ctx, agent, cwd) {
  const items = [];
  const seen = new Set();
  try {
    const commands = ctx.get("commands")?.list?.(agent) ?? [];
    for (const cmd of commands) {
      if (!cmd?.name || seen.has(cmd.name)) continue;
      seen.add(cmd.name);
      items.push({
        name: cmd.name,
        description: cmd.description || "",
        source: "command",
        ...(cmd.input?.hint ? { argumentHint: cmd.input.hint } : {}),
      });
    }
  } catch {
    // Commands registry optional.
  }
  try {
    const skills = (await ctx.get("skills")?.list?.({ cwd })) ?? [];
    for (const skill of skills) {
      if (!skill?.name || seen.has(skill.name)) continue;
      if (skill.invocation && skill.invocation.userInvocable === false)
        continue;
      seen.add(skill.name);
      items.push({
        name: skill.name,
        description: skill.description || "",
        source: "skill",
        ...(skill.path ? { path: skill.path } : {}),
      });
    }
  } catch {
    // Skill discovery optional.
  }
  return items;
}

function resolveDefaultModel(ctx) {
  try {
    const sel = ctx.get("agentDefaultModel")?.currentSelection?.();
    if (sel?.provider && sel?.model) return sel;
  } catch {
    // Fallback below.
  }
  return { provider: "deepseek-official", model: "deepseek-chat" };
}

function findBoundaryBeforeUserMessage(events, targetMessageId) {
  let targetIndex = -1;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (
      ev?.type === "user/message" &&
      isRecord(ev.data) &&
      (ev.data.id === targetMessageId ||
        `dsh-${ev.seq ?? i}` === targetMessageId)
    ) {
      targetIndex = i;
      break;
    }
  }
  if (targetIndex < 0) return { found: false, boundary: undefined };

  // Walk back to before the turn/start that opened the target user message.
  let cutIndex = targetIndex - 1;
  while (cutIndex >= 0) {
    const type = events[cutIndex]?.type;
    if (type === "turn/start" || type === "step/start") {
      cutIndex--;
      continue;
    }
    break;
  }
  if (cutIndex < 0) {
    return { found: true, boundary: -1 };
  }
  return { found: true, boundary: events[cutIndex]?.seq ?? cutIndex };
}

function findLastCompletedTurnBoundary(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]?.type === "turn/end") {
      return events[i]?.seq ?? i;
    }
  }
  return events.length > 0
    ? (events[events.length - 1]?.seq ?? events.length - 1)
    : -1;
}

async function admitPromptContent(ctx, rawBlocks) {
  const blocks = [];
  const encodedImages = [];
  const imageSlots = [];

  for (const raw of rawBlocks) {
    if (!isRecord(raw)) continue;
    if (raw.type === "text" && typeof raw.text === "string") {
      blocks.push({ type: "text", text: raw.text });
    } else if (raw.type === "image") {
      let data = typeof raw.data === "string" ? raw.data : undefined;
      if (!data && typeof raw.path === "string") {
        const buf = await readFile(raw.path);
        data = buf.toString("base64");
      }
      if (!data) continue;
      const mediaType =
        typeof raw.mimeType === "string" && raw.mimeType
          ? raw.mimeType
          : typeof raw.mediaType === "string" && raw.mediaType
            ? raw.mediaType
            : "image/png";
      imageSlots.push(blocks.length);
      blocks.push(null);
      encodedImages.push({
        data: Buffer.from(data, "base64"),
        mediaType,
        ...(typeof raw.name === "string" && raw.name ? { name: raw.name } : {}),
      });
    } else if (raw.type === "file") {
      const store = ctx.get("attachments");
      if (store && typeof store.saveFile === "function") {
        let dataBuf;
        if (typeof raw.data === "string") {
          dataBuf = Buffer.from(raw.data, "base64");
        } else if (typeof raw.path === "string") {
          dataBuf = await readFile(raw.path);
        }
        if (dataBuf) {
          const ref = await store.saveFile({
            data: dataBuf,
            ...(typeof raw.name === "string" && raw.name
              ? { name: raw.name }
              : typeof raw.path === "string"
                ? { name: basename(raw.path) }
                : {}),
          });
          blocks.push({ type: "file", attachment: ref });
          continue;
        }
      }
      if (typeof raw.path === "string") {
        blocks.push({ type: "text", text: `[Attached file: ${raw.path}]` });
      }
    }
  }

  if (encodedImages.length > 0) {
    const store = ctx.get("attachments");
    if (!store || typeof store.saveImages !== "function") {
      throw rpcError("Image prompt requires an attachment store");
    }
    const refs = await store.saveImages(encodedImages);
    for (let i = 0; i < imageSlots.length; i++) {
      blocks[imageSlots[i]] = { type: "image", attachment: refs[i] };
    }
  }

  return blocks.filter(Boolean);
}

export function apply(ctx) {
  const sessions = new Map(); // sessionId -> { handle, agent, cwd }
  const ownedRootIds = new Set();
  const lifetime = new AbortController();
  let shuttingDown = false;
  let shutdownPromise;

  const ownsAgent = (agent) => {
    if (!agent?.session?.id) return false;
    const sid = String(agent.session.id);
    if (sessions.has(sid) && sessions.get(sid).agent === agent) return true;
    const subagents = ctx.get("subagents");
    if (subagents && typeof subagents.rootOf === "function") {
      try {
        const root = subagents.rootOf(agent);
        const rootId = root?.session?.id ? String(root.session.id) : undefined;
        return Boolean(rootId && sessions.get(rootId)?.agent === root);
      } catch {
        return false;
      }
    }
    return false;
  };

  const getSessionRecord = (sessionId) => {
    const rec = sessions.get(String(sessionId));
    if (!rec)
      throw rpcError(
        `Unknown session: ${sessionId}`,
        { code: "unknown_session" },
        -32602,
      );
    return rec;
  };

  const applyPermissionAndPlan = (record, permissionPreset, planMode) => {
    const { agent } = record;
    const presetService = ctx.get("permissionPresets");
    if (
      typeof permissionPreset === "string" &&
      permissionPreset &&
      presetService
    ) {
      const available = presetService.names ?? [];
      if (available.includes(permissionPreset)) {
        try {
          presetService.set(agent.session, permissionPreset);
        } catch (error) {
          process.stderr.write(
            `[yep-dsh-bridge] permission preset "${permissionPreset}" failed: ${errorMessage(error)}\n`,
          );
        }
      }
    }
    const planService = ctx.get("planMode");
    if (
      typeof planMode === "boolean" &&
      planService &&
      typeof planService.set === "function"
    ) {
      try {
        planService.set(agent, planMode);
      } catch (error) {
        process.stderr.write(
          `[yep-dsh-bridge] planMode(${planMode}) failed: ${errorMessage(error)}\n`,
        );
      }
    }
  };

  const readSessionState = (record) => {
    const { agent } = record;
    const currentModel = agent.model?.current?.();
    let permissionPreset;
    try {
      permissionPreset = ctx.get("permissionPresets")?.current?.(agent.session);
    } catch {
      permissionPreset = undefined;
    }
    let planActive = false;
    try {
      const state = ctx.get("planMode")?.get?.(agent);
      planActive = Boolean(state?.active || state?.pending);
    } catch {
      planActive = false;
    }
    let contextWindow;
    try {
      contextWindow = agent.session.requestContext?.()?.contextWindow;
    } catch {
      contextWindow = undefined;
    }
    return {
      sessionId: String(agent.session.id),
      cwd: agent.session.header?.cwd ?? record.cwd,
      model: currentModel
        ? {
            provider: currentModel.provider,
            model: currentModel.model,
            ...(currentModel.reasoningEffort !== undefined
              ? { reasoningEffort: String(currentModel.reasoningEffort) }
              : {}),
          }
        : undefined,
      permissionPreset,
      planMode: planActive,
      ...(typeof contextWindow === "number" ? { contextWindow } : {}),
    };
  };

  const closeOneSession = async (sessionId) => {
    const sid = String(sessionId);
    const rec = sessions.get(sid);
    if (!rec) return;
    sessions.delete(sid);
    ownedRootIds.delete(sid);
    try {
      rec.agent.cancel({ kind: "user" });
    } catch {
      // Ignore cancel errors during teardown.
    }
    try {
      await rec.agent.whenIdle();
    } catch {
      // Ignore idle errors during teardown.
    }
    try {
      await ctx.get("subagents")?.drainDescendants?.([rec.agent]);
    } catch {
      // Ignore subagent drain errors.
    }
    try {
      await ctx.sessions.flush(rec.agent.session);
    } catch {
      // Ignore flush errors.
    }
    try {
      await rec.handle.dispose();
    } catch {
      // Ignore dispose errors.
    }
  };

  const shutdownAll = async () => {
    if (shutdownPromise) return shutdownPromise;
    shuttingDown = true;
    lifetime.abort(new Error("Bridge shutting down"));
    shutdownPromise = (async () => {
      const ids = [...sessions.keys()];
      await Promise.allSettled(ids.map((id) => closeOneSession(id)));
    })();
    return shutdownPromise;
  };

  const handleRequest = async (method, params) => {
    const p = isRecord(params) ? params : {};

    if (method === "initialize") {
      // Wait for Cordis loader plugins (such as MCP or adapters) if available.
      try {
        const mcpManager = ctx.get("mcpManager");
        if (mcpManager && typeof mcpManager.whenSettled === "function") {
          await Promise.race([
            mcpManager.whenSettled(),
            new Promise((r) => setTimeout(r, 4000)),
          ]);
        }
      } catch {
        // Non-fatal: MCP servers can finish connecting asynchronously.
      }
      const catalog = await discoverCatalog(ctx);
      return {
        serverInfo: { name: "yep-dsh-bridge", version: "1.0.0" },
        ...catalog,
      };
    }

    if (method === "catalog/models") {
      return discoverCatalog(ctx);
    }

    if (method === "session/new") {
      if (typeof p.cwd !== "string" || !isAbsolute(p.cwd)) {
        throw rpcError(
          "cwd must be an absolute path",
          { code: "invalid_cwd" },
          -32602,
        );
      }
      const sessionId =
        typeof p.sessionId === "string" && p.sessionId.trim()
          ? p.sessionId.trim()
          : randomUUID();
      const defaultSel = resolveDefaultModel(ctx);
      const selection = parseModelSelection(p.model, defaultSel);
      if (
        typeof p.reasoningEffort === "string" &&
        p.reasoningEffort.trim() &&
        selection
      ) {
        selection.reasoningEffort = p.reasoningEffort.trim();
      }
      const fsService = ctx.get("fs");
      const canonicalCwd =
        fsService && typeof fsService.resolve === "function"
          ? fsService.processPath(await fsService.resolve(p.cwd))
          : resolve(p.cwd);
      const handle = await ctx.agents.create({
        sessionId,
        meta: { cwd: canonicalCwd },
        agentOptions: selection ?? {},
      });
      const record = { handle, agent: handle.agent, cwd: canonicalCwd };
      sessions.set(sessionId, record);
      ownedRootIds.add(sessionId);
      if (selection?.provider && selection?.model) {
        try {
          handle.agent.model.select(selection);
        } catch {
          // Agent options already carry the route.
        }
      }
      applyPermissionAndPlan(record, p.permissionPreset, p.planMode);
      await ctx.sessions.flush(handle.agent.session);
      const commands = await listCommandsAndSkills(
        ctx,
        handle.agent,
        canonicalCwd,
      );
      return { ...readSessionState(record), commands };
    }

    if (method === "session/resume") {
      if (typeof p.sessionId !== "string" || !p.sessionId.trim()) {
        throw rpcError(
          "sessionId is required",
          { code: "invalid_session_id" },
          -32602,
        );
      }
      const sessionId = p.sessionId.trim();
      const existing = sessions.get(sessionId);
      if (existing) {
        applyPermissionAndPlan(existing, p.permissionPreset, p.planMode);
        const commands = await listCommandsAndSkills(
          ctx,
          existing.agent,
          existing.cwd,
        );
        return { ...readSessionState(existing), commands };
      }
      const defaultSel = resolveDefaultModel(ctx);
      const requestedSel = p.model
        ? parseModelSelection(p.model, defaultSel)
        : undefined;
      if (
        typeof p.reasoningEffort === "string" &&
        p.reasoningEffort.trim() &&
        requestedSel
      ) {
        requestedSel.reasoningEffort = p.reasoningEffort.trim();
      }
      let handle;
      try {
        handle = await ctx.agents.resume({
          resumeSessionId: sessionId,
          agentOptions: requestedSel ?? defaultSel,
        });
      } catch (error) {
        if (isWriterHeldError(error)) {
          throw rpcError(
            `Session "${sessionId}" is currently open in another dsh process.`,
            { code: "session_writer_held", sessionId },
          );
        }
        throw error;
      }
      const cwd =
        handle.agent.session.header?.cwd ??
        (typeof p.cwd === "string" ? p.cwd : process.cwd());
      const record = { handle, agent: handle.agent, cwd };
      sessions.set(sessionId, record);
      ownedRootIds.add(sessionId);
      if (requestedSel?.provider && requestedSel?.model) {
        try {
          handle.agent.model.select(requestedSel);
        } catch {
          // Keep resumed selection if requested route is invalid.
        }
      } else if (
        typeof p.reasoningEffort === "string" &&
        p.reasoningEffort.trim()
      ) {
        const cur = handle.agent.model?.current?.();
        if (cur?.provider && cur?.model) {
          try {
            handle.agent.model.select({
              provider: cur.provider,
              model: cur.model,
              reasoningEffort: p.reasoningEffort.trim(),
            });
          } catch {
            // Ignore unsupported effort.
          }
        }
      }
      applyPermissionAndPlan(record, p.permissionPreset, p.planMode);
      const commands = await listCommandsAndSkills(ctx, handle.agent, cwd);
      return { ...readSessionState(record), commands };
    }

    if (method === "session/fork") {
      const sourceSessionId =
        typeof p.sourceSessionId === "string" ? p.sourceSessionId.trim() : "";
      if (!sourceSessionId) {
        throw rpcError(
          "sourceSessionId is required",
          { code: "invalid_params" },
          -32602,
        );
      }
      const sessionQuery = ctx.get("sessionQuery");
      if (!sessionQuery || typeof sessionQuery.observeSession !== "function") {
        throw rpcError("sessionQuery service is unavailable", {
          code: "fork_unavailable",
        });
      }
      const observed = await sessionQuery.observeSession(sourceSessionId);
      try {
        const events = observed.events ?? [];
        const cwd =
          observed.header?.cwd ??
          (typeof p.cwd === "string" ? p.cwd : process.cwd());
        const defaultSel = resolveDefaultModel(ctx);
        const selection = parseModelSelection(p.model, defaultSel);
        if (
          typeof p.reasoningEffort === "string" &&
          p.reasoningEffort.trim() &&
          selection
        ) {
          selection.reasoningEffort = p.reasoningEffort.trim();
        }
        let boundary;
        if (typeof p.beforeMessageId === "string" && p.beforeMessageId.trim()) {
          const found = findBoundaryBeforeUserMessage(
            events,
            p.beforeMessageId.trim(),
          );
          if (!found.found) {
            throw rpcError(
              `Message "${p.beforeMessageId}" not found in session "${sourceSessionId}"`,
              { code: "fork_anchor_not_found" },
            );
          }
          boundary = found.boundary;
        } else {
          boundary = findLastCompletedTurnBoundary(events);
        }

        const childId = randomUUID();
        let handle;
        if (boundary === undefined || boundary < 0) {
          // Editing the first prompt starts a fresh session in the same cwd.
          handle = await ctx.agents.create({
            sessionId: childId,
            meta: { cwd },
            agentOptions: selection ?? {},
          });
        } else {
          const childData = await observed.data.fork(childId, {
            at: boundary,
            meta: {},
          });
          handle = await ctx.agents.createFromData(childData, {
            mode: "create",
            agentOptions: selection ?? defaultSel,
          });
        }
        const record = { handle, agent: handle.agent, cwd };
        sessions.set(childId, record);
        ownedRootIds.add(childId);
        if (selection?.provider && selection?.model) {
          try {
            handle.agent.model.select(selection);
          } catch {
            // Keep inherited model if selection is invalid.
          }
        }
        applyPermissionAndPlan(record, p.permissionPreset, p.planMode);
        await ctx.sessions.flush(handle.agent.session);
        const commands = await listCommandsAndSkills(ctx, handle.agent, cwd);
        return {
          ...readSessionState(record),
          forkedFromSessionId: sourceSessionId,
          commands,
        };
      } finally {
        if (typeof observed[Symbol.dispose] === "function") {
          observed[Symbol.dispose]();
        } else if (typeof observed.dispose === "function") {
          observed.dispose();
        }
      }
    }

    if (method === "session/prompt") {
      const record = getSessionRecord(p.sessionId);
      const rawBlocks = Array.isArray(p.contentBlocks) ? p.contentBlocks : [];
      const firstText =
        rawBlocks.length === 1 &&
        isRecord(rawBlocks[0]) &&
        rawBlocks[0].type === "text" &&
        typeof rawBlocks[0].text === "string"
          ? rawBlocks[0].text.trim()
          : undefined;

      // Native slash command routing (e.g. /compact, /plan, /goal, /permission).
      if (firstText?.startsWith("/")) {
        const commandsService = ctx.get("commands");
        const cmdName = firstText.slice(1).split(/\s+/, 1)[0]?.toLowerCase();
        if (
          commandsService &&
          cmdName &&
          typeof commandsService.find === "function" &&
          commandsService.find(record.agent, cmdName)
        ) {
          const execution = await commandsService.execute(
            record.agent,
            firstText,
            [],
            lifetime.signal,
          );
          if (execution) {
            return {
              kind: "command",
              commandId: execution.commandId,
              result: execution.result,
              state: readSessionState(record),
            };
          }
        }
      }

      const content = await admitPromptContent(ctx, rawBlocks);
      if (content.length === 0) {
        throw rpcError(
          "Prompt content cannot be empty",
          { code: "empty_prompt" },
          -32602,
        );
      }
      const message = createUserMessage(content, { kind: "user" });
      record.agent.followup(message);
      return { kind: "prompt", messageId: message.id };
    }

    if (method === "session/steer") {
      const record = getSessionRecord(p.sessionId);
      const rawBlocks = Array.isArray(p.contentBlocks) ? p.contentBlocks : [];
      const content = await admitPromptContent(ctx, rawBlocks);
      if (content.length === 0) {
        throw rpcError(
          "Steer content cannot be empty",
          { code: "empty_steer" },
          -32602,
        );
      }
      const message = createUserMessage(content, { kind: "user" });
      record.agent.steer(message);
      return { accepted: true, messageId: message.id };
    }

    if (method === "session/cancel") {
      const record = getSessionRecord(p.sessionId);
      record.agent.cancel({ kind: "user" });
      return { cancelled: true };
    }

    if (method === "session/set_model") {
      const record = getSessionRecord(p.sessionId);
      const cur = record.agent.model?.current?.() ?? resolveDefaultModel(ctx);
      let selection;
      if (p.model !== undefined) {
        selection = parseModelSelection(p.model, cur);
        if (typeof p.reasoningEffort === "string" && p.reasoningEffort.trim()) {
          selection.reasoningEffort = p.reasoningEffort.trim();
        }
      } else if (cur) {
        selection = {
          provider: cur.provider,
          model: cur.model,
          ...(typeof p.reasoningEffort === "string" && p.reasoningEffort.trim()
            ? { reasoningEffort: p.reasoningEffort.trim() }
            : {}),
        };
      }
      if (!selection?.provider || !selection?.model) {
        throw rpcError(
          "Cannot resolve model selection",
          { code: "invalid_model" },
          -32602,
        );
      }
      // Validate route with LLM runtime before recording.
      const resolved = await ctx.llm.resolveCallConfig(selection);
      const normalized = {
        provider: resolved.provider,
        model: resolved.model,
        ...(selection.reasoningEffort !== undefined
          ? { reasoningEffort: selection.reasoningEffort }
          : {}),
      };
      record.agent.model.select(normalized);
      return readSessionState(record);
    }

    if (method === "session/set_permission") {
      const record = getSessionRecord(p.sessionId);
      applyPermissionAndPlan(record, p.permissionPreset, p.planMode);
      return readSessionState(record);
    }

    if (method === "session/compact") {
      const record = getSessionRecord(p.sessionId);
      const compaction = ctx.get("compaction");
      if (!compaction || typeof compaction.compactNow !== "function") {
        throw rpcError("Compaction service is not available", {
          code: "compact_unavailable",
        });
      }
      const result = await compaction.compactNow(record.agent, lifetime.signal);
      if (result === null) {
        return { compacted: false, message: "No compactable history yet." };
      }
      return {
        compacted: true,
        shadowedCount: result.shadowedSeqs?.length ?? 0,
        shadowedTokenCount: result.shadowedTokenCount ?? 0,
        summarySeq: result.summarySeq,
      };
    }

    if (method === "session/goal") {
      const record = getSessionRecord(p.sessionId);
      const goals = ctx.get("goals");
      if (!goals) {
        return {
          supported: false,
          hasGoal: false,
          active: false,
          status: "none",
        };
      }
      const action = typeof p.action === "string" ? p.action : "get";
      const objective =
        typeof p.objective === "string" ? p.objective.trim() : "";
      const current = goals.get(record.agent);
      if (action === "get") {
        return summarizeGoalView(current);
      }
      if (action === "set" || action === "replace") {
        if (!objective) {
          throw rpcError(
            "Goal objective is required",
            { code: "invalid_goal" },
            -32602,
          );
        }
        if (current) {
          const updated = goals.edit(
            record.agent,
            { id: current.id, revision: current.revision },
            { objective },
          );
          if (updated.phase === "paused" || updated.activation === "disarmed") {
            const resumed = goals.resume(record.agent, {
              id: updated.id,
              revision: updated.revision,
            });
            return summarizeGoalView(resumed);
          }
          return summarizeGoalView(updated);
        }
        const created = goals.create(record.agent, { objective });
        return summarizeGoalView(created);
      }
      if (!current) {
        return summarizeGoalView(undefined);
      }
      const ref = { id: current.id, revision: current.revision };
      if (action === "pause") {
        return summarizeGoalView(goals.pause(record.agent, ref));
      }
      if (action === "resume") {
        return summarizeGoalView(goals.resume(record.agent, ref));
      }
      if (action === "clear" || action === "complete") {
        goals.clear(record.agent, ref);
        return summarizeGoalView(undefined);
      }
      return summarizeGoalView(current);
    }

    if (method === "session/commands") {
      const record = getSessionRecord(p.sessionId);
      const commands = await listCommandsAndSkills(
        ctx,
        record.agent,
        record.cwd,
      );
      return { commands };
    }

    if (method === "session/context_usage") {
      const record = getSessionRecord(p.sessionId);
      const meter = ctx.get("tokenMeter");
      const used = meter
        ? meter.measure(record.agent.session)?.totalTokens
        : undefined;
      const contextWindow =
        record.agent.session.requestContext?.()?.contextWindow;
      return {
        ...(typeof used === "number" ? { totalTokens: used } : {}),
        ...(typeof contextWindow === "number" ? { contextWindow } : {}),
      };
    }

    if (method === "session/close") {
      await closeOneSession(p.sessionId);
      return {};
    }

    if (method === "shutdown") {
      await shutdownAll();
      setImmediate(() => {
        process.exit(0);
      });
      return {};
    }

    throw rpcError(`Method not found: ${method}`, undefined, -32601);
  };

  const transport = createJsonRpcTransport(
    handleRequest,
    () => {},
    () => {
      void shutdownAll().finally(() => {
        process.exit(0);
      });
    },
  );

  // Forward live assistant streaming chunks (token-by-token text, reasoning, tool args).
  ctx.on("agent/assistant-stream", ({ agent, frame }) => {
    if (!ownsAgent(agent)) return;
    const sessionId = String(agent.session.id);
    if (!ownedRootIds.has(sessionId)) return;
    transport.notify("assistant.stream", { sessionId, frame });
  });

  // Forward committed durable session events for owned sessions.
  ctx.on("session/event", (session, event) => {
    const sessionId = String(session.header?.id ?? "");
    if (!ownedRootIds.has(sessionId)) return;
    if (!FORWARDED_SESSION_EVENTS.has(event.type)) return;
    transport.notify("session.event", { sessionId, event });
  });

  ctx.on("agent/status", ({ agent, status }) => {
    const sessionId = String(agent.session?.id ?? "");
    if (!ownedRootIds.has(sessionId)) return;
    transport.notify("session.status", { sessionId, status });
  });

  ctx.on("agent/error", ({ agent, error }) => {
    const sessionId = String(agent.session?.id ?? "");
    if (!ownedRootIds.has(sessionId)) return;
    transport.notify("session.error", {
      sessionId,
      message: errorMessage(error),
    });
  });

  // Route tool approval requests to Yep host.
  ctx.on("approval/request", async (request, next) => {
    if (shuttingDown || !ownsAgent(request.agent)) return next();
    const sessionId = String(request.agent.session.id);
    const requestId = randomUUID();
    const signal = request.signal
      ? AbortSignal.any([request.signal, lifetime.signal])
      : lifetime.signal;
    if (signal.aborted) return "cancelled";

    const onAbort = () => {
      transport.notify("approval.cancelled", { requestId, sessionId });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const result = await transport.request(
        "approval/request",
        {
          requestId,
          sessionId,
          toolName: request.toolName,
          ...(request.callId !== undefined
            ? { callId: String(request.callId) }
            : {}),
          ...(request.reason !== undefined ? { reason: request.reason } : {}),
          ...(request.displayReason !== undefined
            ? { displayReason: request.displayReason }
            : {}),
        },
        signal,
      );
      const outcome = isRecord(result) ? result.outcome : undefined;
      if (
        outcome === "allowed-once" ||
        outcome === "rejected" ||
        outcome === "cancelled"
      ) {
        return outcome;
      }
      return "rejected";
    } catch {
      return signal.aborted ? "cancelled" : "unavailable";
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  });

  // Route structured user questions (including plan-review from exit_plan_mode) to Yep host.
  ctx.on("user-questions/request", async (request, next) => {
    const agent = request.agent;
    if (shuttingDown || !agent || !ownsAgent(agent)) return next();
    const sessionId = String(agent.session.id);
    const requestId = randomUUID();
    const signal = request.signal
      ? AbortSignal.any([request.signal, lifetime.signal])
      : lifetime.signal;
    if (signal.aborted) {
      throw makeUserQuestionError("User question aborted", "ASK_ABORTED");
    }

    const onAbort = () => {
      transport.notify("user-question.cancelled", { requestId, sessionId });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const result = await transport.request(
        "user-question/ask",
        {
          requestId,
          sessionId,
          questions: request.questions,
          ...(request.wait ? { wait: request.wait } : {}),
        },
        signal,
      );
      if (isRecord(result) && result.cancelled === true) {
        throw makeUserQuestionError(
          "The user dismissed the question",
          "ASK_CANCELLED",
        );
      }
      if (!isRecord(result) || !Array.isArray(result.answers)) {
        throw makeUserQuestionError(
          "Host returned invalid question answers",
          "BAD_ANSWER",
        );
      }
      return { answers: result.answers };
    } catch (error) {
      if (error?.name === "UserQuestionError") throw error;
      throw makeUserQuestionError(
        signal.aborted
          ? "User question cancelled"
          : `Host could not answer question: ${errorMessage(error)}`,
        signal.aborted ? "ASK_ABORTED" : "PROVIDER_ERROR",
      );
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  });

  ctx.effect(
    () => async () => {
      await shutdownAll();
      transport.close();
    },
    "yep-dsh-bridge",
  );
}
