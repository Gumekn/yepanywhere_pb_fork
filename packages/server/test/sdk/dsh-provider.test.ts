import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findDshCliPath } from "../../src/sdk/providers/dsh-cli.js";
import {
  DSH_FALLBACK_MODELS,
  buildDshModelCatalog,
  resolveDshModelSelection,
} from "../../src/sdk/providers/dsh-models.js";
import {
  buildDshQuestionAnswers,
  buildPlanReviewApprovalAnswer,
  findPlanReviewQuestion,
  toYepQuestions,
} from "../../src/sdk/providers/dsh-questions.js";
import {
  DshProvider,
  toDshPermissionConfig,
} from "../../src/sdk/providers/dsh.js";

describe("dsh models", () => {
  it("builds qualified models with reasoning efforts and bubbles the default selection", () => {
    const models = buildDshModelCatalog(
      [
        {
          provider: "deepseek-official",
          providerName: "DeepSeek API",
          id: "deepseek-flash",
          name: "DeepSeek-V4.1-Flash",
          contextWindow: 1_048_576,
          defaultReasoningEffort: "high",
          reasoningEfforts: [
            { id: "none", name: "None" },
            { id: "high", name: "High" },
          ],
        },
        {
          provider: "deepseek-official",
          providerName: "DeepSeek API",
          id: "deepseek-pro",
          name: "DeepSeek-V4.1-Pro",
          contextWindow: 1_048_576,
        },
      ],
      { provider: "deepseek-official", model: "deepseek-pro" },
    );
    expect(models).toHaveLength(2);
    expect(models[0]?.id).toBe("deepseek-official/deepseek-pro");
    expect(models[1]).toMatchObject({
      id: "deepseek-official/deepseek-flash",
      providerModelId: "deepseek-flash",
      supportsEffort: true,
      defaultReasoningEffort: "high",
      supportedReasoningEfforts: [
        { reasoningEffort: "none" },
        { reasoningEffort: "high" },
      ],
    });
  });

  it("resolves qualified, bare, and default model selections", () => {
    expect(
      resolveDshModelSelection(
        "deepseek-official/deepseek-pro",
        "medium",
        DSH_FALLBACK_MODELS,
      ),
    ).toEqual({
      provider: "deepseek-official",
      model: "deepseek-pro",
      reasoningEffort: "medium",
    });

    expect(
      resolveDshModelSelection(
        "deepseek-flash",
        undefined,
        DSH_FALLBACK_MODELS,
      ),
    ).toEqual({
      provider: "deepseek-official",
      model: "deepseek-flash",
    });

    expect(
      resolveDshModelSelection(undefined, "low", DSH_FALLBACK_MODELS, {
        provider: "deepseek-account",
        model: "deepseek-chat",
      }),
    ).toEqual({
      provider: "deepseek-account",
      model: "deepseek-chat",
      reasoningEffort: "low",
    });
  });
});

describe("dsh permission mapping", () => {
  it("maps Yep permission modes onto native dsh presets and plan mode", () => {
    expect(toDshPermissionConfig("default")).toEqual({
      permissionPreset: "workspace-write",
      planMode: false,
    });
    expect(toDshPermissionConfig("acceptEdits")).toEqual({
      permissionPreset: "workspace-write",
      planMode: false,
    });
    expect(toDshPermissionConfig("plan")).toEqual({
      permissionPreset: "workspace-write",
      planMode: true,
    });
    expect(toDshPermissionConfig("bypassPermissions")).toEqual({
      permissionPreset: "danger-full-access",
      planMode: false,
    });
  });
});

describe("dsh questions & plan review", () => {
  it("converts plan-review questions into approval and decline answers", () => {
    const items = [
      {
        id: "plan-review",
        question: "Review the plan",
        detail: "# Plan\n1. Do X",
        options: [{ label: "Approve" }, { label: "Keep planning" }],
        intent: { kind: "plan-review" as const, approve: "Approve" },
      },
    ];
    const planReview = findPlanReviewQuestion(items);
    expect(planReview?.id).toBe("plan-review");
    if (!planReview) throw new Error("Expected planReview");
    expect(buildPlanReviewApprovalAnswer(planReview, true)).toEqual({
      answers: [{ id: "plan-review", selected: ["Approve"] }],
    });
    expect(
      buildPlanReviewApprovalAnswer(planReview, false, "Add tests"),
    ).toEqual({
      answers: [
        {
          id: "plan-review",
          selected: ["Keep planning"],
          custom: "Add tests",
        },
      ],
    });
  });

  it("maps multi-select and custom answers back to AskUserQuestionAnswer", () => {
    const items = [
      {
        id: "q1",
        question: "Which framework?",
        header: "Stack",
        options: [
          { label: "React", description: "UI" },
          { label: "Vue", description: "UI" },
        ],
        multiSelect: true,
      },
    ];
    const yepQs = toYepQuestions(items);
    expect(yepQs[0]).toMatchObject({
      id: "q1",
      header: "Stack",
      multiSelect: true,
      custom: true,
    });
    expect(buildDshQuestionAnswers(items, { q1: ["React", "Svelte"] })).toEqual(
      {
        answers: [{ id: "q1", selected: ["React"], custom: "Svelte" }],
      },
    );
  });
});

describe("DshProvider offline bridge lifecycle", () => {
  it("starts a real bridge session, updates controls, and tears down cleanly when dsh is installed", async () => {
    const dshPath = await findDshCliPath();
    if (!dshPath) return;

    const scratch = mkdtempSync(join(tmpdir(), "yep-dsh-provider-test-"));
    const dshHome = join(scratch, "dsh-home");
    const cwd = join(scratch, "workspace");
    const provider = new DshProvider({ dshPath, dshHome });
    try {
      const models = await provider.getAvailableModels({
        waitForRefresh: true,
      });
      expect(models.length).toBeGreaterThan(0);

      const session = await provider.startSession({
        cwd: scratch,
        permissionMode: "default",
      });
      try {
        expect(session.sessionId).toBeTruthy();
        expect(session.isProcessAlive?.()).toBe(true);

        const commands = await session.supportedCommands?.();
        expect(commands?.some((c) => c.name === "compact")).toBe(true);
        expect(commands?.some((c) => c.name === "plan")).toBe(true);
        expect(commands?.some((c) => c.name === "goal")).toBe(true);

        expect(await session.setPermissionMode?.("plan")).toBe("plan");
        expect(await session.setPermissionMode?.("bypassPermissions")).toBe(
          "bypassPermissions",
        );

        const goal = await session.getGoal?.();
        expect(goal?.response).toBeTruthy();

        const initMsg = await session.iterator.next();
        expect(initMsg.done).toBe(false);
        expect(initMsg.value).toMatchObject({
          type: "system",
          subtype: "init",
          session_id: session.sessionId,
        });
      } finally {
        session.abort();
      }
      // Unused local var guard
      expect(cwd).toBeTruthy();
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 30_000);
});
