import { describe, expect, it } from "vitest";
import { MessageQueue } from "../../src/sdk/messageQueue.js";
import type {
  AgentProvider,
  StartSessionOptions,
} from "../../src/sdk/providers/types.js";
import { Supervisor } from "../../src/supervisor/Supervisor.js";
import { EventBus } from "../../src/watcher/EventBus.js";

function createFakeProvider(options: {
  supportsSetModel: boolean;
  initModel?: string;
  initReasoningEffort?: string;
  setReasoningEffort?: boolean;
  holdTurns?: boolean;
}) {
  const startedModels: Array<string | undefined> = [];
  const setModelCalls: Array<string | undefined> = [];
  const setReasoningEffortCalls: string[] = [];
  const releaseQueue: Array<() => void> = [];

  const provider = {
    name: "pi",
    displayName: "Fake",
    supportsPermissionMode: true,
    supportsThinkingToggle: false,
    supportsSlashCommands: false,
    usesReasoningLaunchSettings: false,
    startSession: async (startOpts: StartSessionOptions) => {
      startedModels.push(startOpts.model);
      const queue = new MessageQueue();
      if (startOpts.initialMessage) queue.push(startOpts.initialMessage);
      const sessionId = startOpts.resumeSessionId ?? "fake-session-1";
      return {
        iterator: (async function* () {
          yield {
            type: "system" as const,
            subtype: "init",
            session_id: sessionId,
            model: options.initModel ?? startOpts.model ?? "model-a",
            ...(options.initReasoningEffort
              ? { reasoningEffort: options.initReasoningEffort }
              : {}),
          };
          for await (const _message of queue.generator()) {
            if (options.holdTurns) {
              await new Promise<void>((resolve) => {
                releaseQueue.push(resolve);
              });
            }
            yield { type: "result" as const, session_id: sessionId };
          }
        })(),
        queue,
        abort: () => {
          queue.close();
          while (releaseQueue.length > 0) releaseQueue.shift()?.();
        },
        ...(options.supportsSetModel
          ? {
              setModel: async (model?: string) => {
                setModelCalls.push(model);
              },
            }
          : {}),
        ...(options.setReasoningEffort
          ? {
              setReasoningEffort: async (effort: string) => {
                setReasoningEffortCalls.push(effort);
              },
            }
          : {}),
      };
    },
  } as unknown as AgentProvider;

  return {
    provider,
    startedModels,
    setModelCalls,
    setReasoningEffortCalls,
    releaseNextTurn: () => releaseQueue.shift()?.(),
  };
}

async function startWithModelA(
  supervisor: Supervisor,
  options: { model?: string; eventBus?: EventBus; holdTurn?: boolean } = {},
) {
  const proc = await supervisor.startSession(
    "/tmp/model-switch-test",
    { text: "Q1" },
    "default",
    { model: options.model ?? "model-a" },
  );
  if (!("id" in proc)) throw new Error("session did not start");
  if (!options.holdTurn) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return proc;
}

describe("Supervisor composer model switch on queue", () => {
  it("switches a live process in place and emits session-updated when the composer picked a model", async () => {
    const fake = createFakeProvider({ supportsSetModel: true });
    const eventBus = new EventBus();
    const updatedEvents: Array<{ model?: string }> = [];
    eventBus.subscribe((event) => {
      if (event.type === "session-updated") {
        updatedEvents.push({ model: event.model });
      }
    });
    const supervisor = new Supervisor({ provider: fake.provider, eventBus });
    try {
      const proc = await startWithModelA(supervisor);
      const queued = await supervisor.queueMessageToSession(
        proc.sessionId,
        "/tmp/model-switch-test",
        { text: "Q2" },
        "default",
        { model: "model-b", applyModelChange: true },
      );
      expect(queued).toMatchObject({ success: true, restarted: false });
      expect(fake.setModelCalls).toEqual(["model-b"]);
      expect(fake.startedModels).toEqual(["model-a"]);
      expect(proc.resolvedModel).toBe("model-b");
      expect(updatedEvents).toContainEqual({ model: "model-b" });
    } finally {
      await supervisor.shutdown();
    }
  });

  it("ignores a differing model from callers that did not pick one", async () => {
    const fake = createFakeProvider({ supportsSetModel: true });
    const supervisor = new Supervisor({ provider: fake.provider });
    try {
      const proc = await startWithModelA(supervisor);
      const queued = await supervisor.queueMessageToSession(
        proc.sessionId,
        "/tmp/model-switch-test",
        { text: "Q2" },
        "default",
        { model: "model-b" },
      );
      expect(queued).toMatchObject({ success: true, restarted: false });
      expect(fake.setModelCalls).toEqual([]);
    } finally {
      await supervisor.shutdown();
    }
  });

  it("restarts on the picked model when idle and the provider cannot switch live", async () => {
    const fake = createFakeProvider({ supportsSetModel: false });
    const supervisor = new Supervisor({ provider: fake.provider });
    try {
      const proc = await startWithModelA(supervisor);
      const queued = await supervisor.queueMessageToSession(
        proc.sessionId,
        "/tmp/model-switch-test",
        { text: "Q2" },
        "default",
        { model: "model-b", applyModelChange: true },
      );
      expect(queued).toMatchObject({ success: true, restarted: true });
      expect(fake.startedModels).toEqual(["model-a", "model-b"]);
    } finally {
      await supervisor.shutdown();
    }
  });

  it("refuses to abort an active turn when a non-live-switchable model is requested without deferring", async () => {
    const fake = createFakeProvider({
      supportsSetModel: false,
      holdTurns: true,
    });
    const supervisor = new Supervisor({ provider: fake.provider });
    try {
      const proc = await startWithModelA(supervisor, { holdTurn: true });
      expect(proc.state.type).toBe("in-turn");

      const queued = await supervisor.queueMessageToSession(
        proc.sessionId,
        "/tmp/model-switch-test",
        { text: "Q2" },
        "default",
        { model: "model-b", applyModelChange: true },
      );
      expect(queued).toEqual({ success: false, error: "session_busy" });
      expect(fake.startedModels).toEqual(["model-a"]);
      expect(proc.state.type).toBe("in-turn");
    } finally {
      await supervisor.shutdown();
    }
  });

  it("applies a deferred model switch after the running turn settles without interrupting it", async () => {
    const fake = createFakeProvider({
      supportsSetModel: false,
      holdTurns: true,
    });
    const supervisor = new Supervisor({ provider: fake.provider });
    try {
      const proc = await startWithModelA(supervisor, { holdTurn: true });
      expect(proc.state.type).toBe("in-turn");

      proc.deferMessage(
        { text: "Q2" },
        { model: "model-b", applyModelChange: true },
      );
      expect(fake.startedModels).toEqual(["model-a"]);

      fake.releaseNextTurn();
      await new Promise((resolve) => setTimeout(resolve, 40));

      expect(fake.startedModels).toEqual(["model-a", "model-b"]);
      expect(
        supervisor.getProcessForSession("fake-session-1")?.resolvedModel,
      ).toBe("model-b");
    } finally {
      await supervisor.shutdown();
    }
  });

  it("applies model change when resumeSession hits an existing live process", async () => {
    const fake = createFakeProvider({ supportsSetModel: true });
    const supervisor = new Supervisor({ provider: fake.provider });
    try {
      const proc = await startWithModelA(supervisor);
      const resumed = await supervisor.resumeSession(
        proc.sessionId,
        "/tmp/model-switch-test",
        { text: "Q2" },
        "default",
        { model: "model-b", applyModelChange: true },
      );
      expect("id" in resumed).toBe(true);
      if (!("id" in resumed)) return;
      expect(resumed.id).toBe(proc.id);
      expect(fake.setModelCalls).toEqual(["model-b"]);
      expect(resumed.resolvedModel).toBe("model-b");
    } finally {
      await supervisor.shutdown();
    }
  });
});
