import type {
  CursorModelConfigOption,
  ModelInfo,
  ProviderName,
} from "@yep-anywhere/shared";
import {
  type ModelReasoningEffort,
  getModelReasoningEfforts,
  resolveModelReasoningEffort,
} from "./codexReasoning";
import {
  buildCursorModelValue,
  getCursorModelSelection,
  getPreferredCursorModelId,
  parseCursorModelBadge,
} from "./cursorModels";

/**
 * A composer model choice for the next send. `model` is the request-ready id
 * (Codex: bare slug without the `source/` picker prefix; Cursor: bracketed
 * parameter expression when options exist); undefined keeps the session's
 * current model and only changes the reasoning effort.
 */
export interface SessionModelSelection {
  model?: string;
  reasoningEffort?: string;
}

/** Antigravity folds the thought level into the model id (`gemini-3-pro-high`). */
const AGY_TIER_SUFFIX_RE = /^(.+)-(low|medium|high|xhigh|max)$/i;

const CURSOR_EFFORT_OPTION_IDS = ["reasoning", "reasoning_effort", "effort"];

/** Providers whose session effort travels separately as `reasoningEffort`. */
const SESSION_EFFORT_PROVIDERS = new Set<ProviderName>([
  "codex",
  "pi",
  "agy",
  "mcode",
  "dsh",
]);

export function providerUsesSessionEffort(
  provider: ProviderName | undefined,
): boolean {
  return provider !== undefined && SESSION_EFFORT_PROVIDERS.has(provider);
}

/** The id the provider receives for a catalog entry. */
export function requestModelId(
  provider: ProviderName | undefined,
  model: ModelInfo,
): string {
  return provider === "codex" ? (model.providerModelId ?? model.id) : model.id;
}

function cursorEffortConfigOption(
  model: ModelInfo | undefined,
): CursorModelConfigOption | undefined {
  const configs = model?.cursorConfigOptions;
  if (!configs?.length) return undefined;
  for (const id of CURSOR_EFFORT_OPTION_IDS) {
    const found = configs.find((option) => option.id === id);
    if (found) return found;
  }
  return configs.find(
    (option) => option.category === "thought_level" && option.id !== "thinking",
  );
}

function stripCursorModelParameters(model: string): string {
  const bracket = /^([^\[\]]+)\[[^\[\]]*\]$/.exec(model);
  if (bracket?.[1]) return bracket[1];
  const badge = parseCursorModelBadge(model);
  return badge?.modelId ?? model;
}

function cursorBaseModelId(
  models: readonly ModelInfo[],
  value: string | undefined,
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed === "default") return "auto";
  const selection = getCursorModelSelection([...models], trimmed);
  if (selection.model) return selection.model.id;
  return stripCursorModelParameters(trimmed);
}

function cursorEffortFromValue(
  models: readonly ModelInfo[],
  value: string | undefined,
): string | undefined {
  if (!value) return undefined;
  const selection = getCursorModelSelection([...models], value);
  if (selection.model) {
    if (selection.parameters.thinking === "false") return undefined;
    const option = cursorEffortConfigOption(selection.model);
    if (option) return selection.parameters[option.id];
  }
  const badge = parseCursorModelBadge(value);
  if (badge?.thinking === "false") return undefined;
  return badge?.reasoning;
}

/** Per-model reasoning/thought choices to render in the composer picker. */
export function getSessionModelEffortOptions(
  provider: ProviderName | undefined,
  model: ModelInfo,
): ModelReasoningEffort[] {
  if (provider === "cursor") {
    const option = cursorEffortConfigOption(model);
    return option
      ? option.options.map((entry) => ({ reasoningEffort: entry.value }))
      : [];
  }
  if (!providerUsesSessionEffort(provider)) return [];
  return getModelReasoningEfforts(model);
}

export function modelMatchesSessionModel(
  provider: ProviderName | undefined,
  model: ModelInfo,
  sessionModel: string | undefined,
): boolean {
  const current = sessionModel?.trim();
  if (!current) return false;
  if (provider === "cursor") {
    const baseId = cursorBaseModelId([model], current);
    if (baseId === model.id) return true;
  }
  const candidates = [model.id, requestModelId(provider, model)];
  if (model.resolvedModel) candidates.push(model.resolvedModel);
  for (const id of candidates) {
    if (
      current === id ||
      current.endsWith(`/${id}`) ||
      id.endsWith(`/${current}`)
    ) {
      return true;
    }
  }
  const split = AGY_TIER_SUFFIX_RE.exec(current);
  return Boolean(split?.[1] && candidates.includes(split[1]));
}

export function findSessionModel(
  provider: ProviderName | undefined,
  models: readonly ModelInfo[],
  sessionModel: string | undefined,
): ModelInfo | undefined {
  // Exact ids win over suffix/alias matches (e.g. `default` vs `opus`).
  const current = sessionModel?.trim();
  if (!current) return undefined;
  if (provider === "cursor") {
    const selection = getCursorModelSelection([...models], current);
    if (selection.model) return selection.model;
    const stripped =
      current === "default" ? "auto" : stripCursorModelParameters(current);
    const byBase = models.find((model) => model.id === stripped);
    if (byBase) return byBase;
  }
  return (
    models.find(
      (model) =>
        model.id === current || requestModelId(provider, model) === current,
    ) ??
    models.find((model) => modelMatchesSessionModel(provider, model, current))
  );
}

/** Effort recorded for the session, including Antigravity's id suffix. */
export function sessionEffectiveEffort(
  sessionModel: string | undefined,
  sessionReasoningEffort: string | undefined,
): string | undefined {
  if (sessionReasoningEffort) return sessionReasoningEffort;
  const split = sessionModel ? AGY_TIER_SUFFIX_RE.exec(sessionModel) : null;
  return split?.[2]?.toLowerCase();
}

/** Models a session may switch to mid-conversation. */
export function switchableSessionModels(
  _provider: ProviderName | undefined,
  models: readonly ModelInfo[],
): ModelInfo[] {
  return [...models];
}

export interface ResolvedSessionModelChoice {
  /** Request-ready model id, or the raw session model when not listed. */
  model: string | undefined;
  /** Catalog entry when the model is listed. */
  info: ModelInfo | undefined;
  reasoningEffort: string | undefined;
}

/** What the next send will use: the pending choice over the session's own. */
export function resolveNextSessionModel(input: {
  provider: ProviderName | undefined;
  models: readonly ModelInfo[];
  sessionModel: string | undefined;
  sessionReasoningEffort: string | undefined;
  selection: SessionModelSelection | null;
}): ResolvedSessionModelChoice {
  const { provider, models, sessionModel, sessionReasoningEffort, selection } =
    input;
  const model = selection?.model ?? sessionModel;
  if (provider === "cursor") {
    const info = findSessionModel("cursor", models, model);
    return {
      model,
      info,
      reasoningEffort: cursorEffortFromValue(models, model),
    };
  }
  const info = selection?.model
    ? models.find(
        (entry) => requestModelId(provider, entry) === selection.model,
      )
    : findSessionModel(provider, models, sessionModel);
  const reasoningEffort =
    selection?.reasoningEffort ??
    (selection?.model
      ? undefined
      : sessionEffectiveEffort(sessionModel, sessionReasoningEffort));
  return { model, info, reasoningEffort };
}

function buildCursorSelection(input: {
  picked: ModelInfo;
  pickedEffort: string | undefined;
  models: readonly ModelInfo[];
  sessionModel: string | undefined;
}): SessionModelSelection | null {
  const { picked, pickedEffort, models, sessionModel } = input;
  const current = findSessionModel("cursor", models, sessionModel);
  const sameModel = current?.id === picked.id;
  if (sameModel && pickedEffort === undefined) {
    return null;
  }

  const hasOptions = (picked.cursorConfigOptions?.length ?? 0) > 0;
  if (!hasOptions) {
    if (sameModel) return null;
    return { model: picked.id };
  }

  const mutableModels = [...models];
  const currentSelection = getCursorModelSelection(
    mutableModels,
    sessionModel ?? null,
  );
  const params: Record<string, string> = sameModel
    ? { ...currentSelection.parameters }
    : Object.fromEntries(
        (picked.cursorConfigOptions ?? []).map((option) => [
          option.id,
          option.currentValue,
        ]),
      );

  const effortOption = cursorEffortConfigOption(picked);
  if (pickedEffort !== undefined && effortOption) {
    params[effortOption.id] = pickedEffort;
    const thinkingOption = picked.cursorConfigOptions?.find(
      (option) => option.id === "thinking",
    );
    if (thinkingOption?.options.some((option) => option.value === "true")) {
      params.thinking = "true";
    }
  } else if (!sameModel && effortOption) {
    const currentEffort = cursorEffortFromValue(models, sessionModel);
    if (
      currentEffort &&
      effortOption.options.some((option) => option.value === currentEffort)
    ) {
      params[effortOption.id] = currentEffort;
    }
  }

  const value = buildCursorModelValue(picked, params);
  const normalizedCurrent = sessionModel
    ? getPreferredCursorModelId(mutableModels, sessionModel)
    : null;
  if (sameModel && (value === sessionModel || value === normalizedCurrent)) {
    return null;
  }
  return { model: value };
}

/**
 * Build the pending selection for a picked model/effort. Returns null when it
 * equals what the session already uses, so an unchanged pick sends nothing new.
 */
export function buildSessionModelSelection(input: {
  provider: ProviderName | undefined;
  picked: ModelInfo;
  pickedEffort: string | undefined;
  models: readonly ModelInfo[];
  sessionModel: string | undefined;
  sessionReasoningEffort: string | undefined;
}): SessionModelSelection | null {
  const { provider, picked, models, sessionModel, sessionReasoningEffort } =
    input;
  if (provider === "cursor") {
    return buildCursorSelection({
      picked,
      pickedEffort: input.pickedEffort,
      models,
      sessionModel,
    });
  }
  const current = findSessionModel(provider, models, sessionModel);
  const currentEffort = sessionEffectiveEffort(
    sessionModel,
    sessionReasoningEffort,
  );
  const usesEffort =
    providerUsesSessionEffort(provider) &&
    getModelReasoningEfforts(picked).length > 0;
  if (current?.id === picked.id) {
    // The current model's own row/effort: only a different effort is a change.
    if (
      !usesEffort ||
      input.pickedEffort === undefined ||
      input.pickedEffort === currentEffort
    ) {
      return null;
    }
    return { reasoningEffort: input.pickedEffort };
  }
  // A new model keeps the current effort when it supports it.
  const effort = usesEffort
    ? (input.pickedEffort ?? resolveModelReasoningEffort(picked, currentEffort))
    : undefined;
  return {
    model: requestModelId(provider, picked),
    ...(effort !== undefined ? { reasoningEffort: effort } : {}),
  };
}

/** Short trigger label, e.g. `GPT-5.5 · high`. */
export function formatSessionModelLabel(
  choice: ResolvedSessionModelChoice,
): string | null {
  const fallbackName = choice.model
    ? stripCursorModelParameters(choice.model)
    : undefined;
  const name = choice.info?.name ?? fallbackName;
  if (!name) return null;
  return choice.reasoningEffort ? `${name} · ${choice.reasoningEffort}` : name;
}
