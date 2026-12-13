import type { ModelInfo } from "@yep-anywhere/shared";
import { describe, expect, it } from "vitest";
import {
  buildSessionModelSelection,
  findSessionModel,
  formatSessionModelLabel,
  getSessionModelEffortOptions,
  resolveNextSessionModel,
  switchableSessionModels,
} from "../sessionModelSelection";

const efforts = (...values: string[]) =>
  values.map((reasoningEffort) => ({ reasoningEffort }));

const codexModels: ModelInfo[] = [
  {
    id: "gpt-5.5",
    name: "GPT-5.5",
    supportedReasoningEfforts: efforts("low", "medium", "high", "xhigh"),
    defaultReasoningEffort: "medium",
  },
  {
    id: "deepseek/deepseek-v4-flash",
    providerModelId: "deepseek-v4-flash",
    modelProvider: "deepseek",
    name: "DeepSeek V4 Flash",
    supportedReasoningEfforts: efforts("low", "medium", "high"),
    defaultReasoningEffort: "high",
  },
];

const cursorModels: ModelInfo[] = [
  {
    id: "auto",
    name: "Auto",
    cursorConfigOptions: [],
  },
  {
    id: "grok-4.7",
    name: "Grok 4.7",
    cursorConfigOptions: [
      {
        id: "context",
        name: "Context",
        category: "model_config",
        currentValue: "256k",
        options: [
          { value: "256k", name: "256K" },
          { value: "500k", name: "500K" },
        ],
      },
      {
        id: "reasoning_effort",
        name: "Effort",
        category: "thought_level",
        currentValue: "high",
        options: [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
          { value: "xhigh", name: "Extra High" },
        ],
      },
      {
        id: "fast",
        name: "Fast",
        category: "model_config",
        currentValue: "false",
        options: [
          { value: "false", name: "Off" },
          { value: "true", name: "Fast" },
        ],
      },
    ],
  },
  {
    id: "claude-opus-5",
    name: "Claude Opus 5",
    cursorConfigOptions: [
      {
        id: "thinking",
        name: "Thinking",
        category: "thought_level",
        currentValue: "true",
        options: [
          { value: "false", name: "Off" },
          { value: "true", name: "On" },
        ],
      },
      {
        id: "context",
        name: "Context",
        category: "model_config",
        currentValue: "300k",
        options: [
          { value: "300k", name: "300K" },
          { value: "1m", name: "1M" },
        ],
      },
      {
        id: "effort",
        name: "Effort",
        category: "thought_level",
        currentValue: "high",
        options: [
          { value: "low", name: "Low" },
          { value: "high", name: "High" },
        ],
      },
    ],
  },
];

describe("sessionModelSelection", () => {
  it("defaults to the session's last model and effort", () => {
    const next = resolveNextSessionModel({
      provider: "codex",
      models: codexModels,
      sessionModel: "gpt-5.5",
      sessionReasoningEffort: "high",
      selection: null,
    });
    expect(next.info?.id).toBe("gpt-5.5");
    expect(formatSessionModelLabel(next)).toBe("GPT-5.5 · high");
  });

  it("returns null when the pick equals what the session uses", () => {
    const base = {
      provider: "codex" as const,
      models: codexModels,
      sessionModel: "gpt-5.5",
      sessionReasoningEffort: "high",
    };
    const gpt = codexModels[0] as ModelInfo;
    expect(
      buildSessionModelSelection({
        ...base,
        picked: gpt,
        pickedEffort: undefined,
      }),
    ).toBeNull();
    expect(
      buildSessionModelSelection({
        ...base,
        picked: gpt,
        pickedEffort: "high",
      }),
    ).toBeNull();
    expect(
      buildSessionModelSelection({ ...base, picked: gpt, pickedEffort: "low" }),
    ).toEqual({ reasoningEffort: "low" });
  });

  it("sends Codex's bare slug and keeps a supported effort on model change", () => {
    const selection = buildSessionModelSelection({
      provider: "codex",
      picked: codexModels[1] as ModelInfo,
      pickedEffort: undefined,
      models: codexModels,
      sessionModel: "gpt-5.5",
      sessionReasoningEffort: "medium",
    });
    expect(selection).toEqual({
      model: "deepseek-v4-flash",
      reasoningEffort: "medium",
    });
    const next = resolveNextSessionModel({
      provider: "codex",
      models: codexModels,
      sessionModel: "gpt-5.5",
      sessionReasoningEffort: "medium",
      selection,
    });
    expect(formatSessionModelLabel(next)).toBe("DeepSeek V4 Flash · medium");
  });

  it("falls back to the model default when the effort is unsupported", () => {
    expect(
      buildSessionModelSelection({
        provider: "codex",
        picked: codexModels[1] as ModelInfo,
        pickedEffort: undefined,
        models: codexModels,
        sessionModel: "gpt-5.5",
        sessionReasoningEffort: "xhigh",
      }),
    ).toEqual({ model: "deepseek-v4-flash", reasoningEffort: "high" });
  });

  it("drops reasoningEffort when switching to a model without effort options", () => {
    const codexWithNoEffort: ModelInfo[] = [
      ...codexModels,
      { id: "no-effort", name: "No Effort" },
    ];
    expect(
      buildSessionModelSelection({
        provider: "codex",
        picked: codexWithNoEffort[2] as ModelInfo,
        pickedEffort: undefined,
        models: codexWithNoEffort,
        sessionModel: "gpt-5.5",
        sessionReasoningEffort: "high",
      }),
    ).toEqual({ model: "no-effort" });
  });

  it("matches Antigravity tier-suffixed session models", () => {
    const agyModels: ModelInfo[] = [
      {
        id: "gemini-3-pro",
        name: "Gemini 3 Pro",
        supportedReasoningEfforts: efforts("low", "high"),
      },
    ];
    expect(findSessionModel("agy", agyModels, "gemini-3-pro-high")?.id).toBe(
      "gemini-3-pro",
    );
    expect(
      formatSessionModelLabel(
        resolveNextSessionModel({
          provider: "agy",
          models: agyModels,
          sessionModel: "gemini-3-pro-high",
          sessionReasoningEffort: undefined,
          selection: null,
        }),
      ),
    ).toBe("Gemini 3 Pro · high");
  });

  it("omits effort for providers that do not use a session effort", () => {
    const claudeModels: ModelInfo[] = [
      { id: "opus", name: "Opus", supportedReasoningEfforts: efforts("high") },
      { id: "sonnet", name: "Sonnet" },
    ];
    expect(
      buildSessionModelSelection({
        provider: "claude",
        picked: claudeModels[1] as ModelInfo,
        pickedEffort: undefined,
        models: claudeModels,
        sessionModel: "opus",
        sessionReasoningEffort: undefined,
      }),
    ).toEqual({ model: "sonnet" });
  });

  it("keeps both LLM gateway and Google AI Ultra models in the Pi picker", () => {
    const piModels: ModelInfo[] = [
      { id: "google-ai-ultra/gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
      {
        id: "gateway/glm-5",
        name: "GLM 5",
        supportedRequestProtocols: ["openai-compatible"],
      },
    ];
    expect(switchableSessionModels("pi", piModels).map((m) => m.id)).toEqual([
      "google-ai-ultra/gemini-4-hydrogen",
      "gateway/glm-5",
    ]);
  });

  it("matches parameterized Cursor expressions and updates effort while preserving other options", () => {
    const sessionModel =
      "grok-4.7[context=500k,reasoning_effort=high,fast=false]";
    const next = resolveNextSessionModel({
      provider: "cursor",
      models: cursorModels,
      sessionModel,
      sessionReasoningEffort: undefined,
      selection: null,
    });
    expect(next.info?.id).toBe("grok-4.7");
    expect(next.reasoningEffort).toBe("high");
    expect(formatSessionModelLabel(next)).toBe("Grok 4.7 · high");

    // Flat/unparameterized catalog still formats cleanly without leaking `[...]`.
    const flatNext = resolveNextSessionModel({
      provider: "cursor",
      models: [{ id: "grok-4.7", name: "Grok 4.7" }],
      sessionModel,
      sessionReasoningEffort: undefined,
      selection: null,
    });
    expect(formatSessionModelLabel(flatNext)).toBe("Grok 4.7 · high");

    // Same model & same effort returns null.
    const grok = cursorModels[1] as ModelInfo;
    expect(
      buildSessionModelSelection({
        provider: "cursor",
        picked: grok,
        pickedEffort: "high",
        models: cursorModels,
        sessionModel,
        sessionReasoningEffort: undefined,
      }),
    ).toBeNull();

    // Changing effort keeps context=500k and fast=false.
    expect(
      buildSessionModelSelection({
        provider: "cursor",
        picked: grok,
        pickedEffort: "medium",
        models: cursorModels,
        sessionModel,
        sessionReasoningEffort: undefined,
      }),
    ).toEqual({
      model: "grok-4.7[context=500k,reasoning_effort=medium,fast=false]",
    });

    // Picking a model with thinking+effort enables thinking when an effort is selected.
    const opus = cursorModels[2] as ModelInfo;
    expect(
      getSessionModelEffortOptions("cursor", opus).map(
        (entry) => entry.reasoningEffort,
      ),
    ).toEqual(["low", "high"]);
    expect(
      buildSessionModelSelection({
        provider: "cursor",
        picked: opus,
        pickedEffort: "low",
        models: cursorModels,
        sessionModel: "claude-opus-5[thinking=false,effort=high]",
        sessionReasoningEffort: undefined,
      }),
    ).toEqual({
      model: "claude-opus-5[thinking=true,context=300k,effort=low]",
    });
  });
});
