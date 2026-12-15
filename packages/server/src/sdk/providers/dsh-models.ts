import type { ModelInfo, ReasoningEffortInfo } from "@yep-anywhere/shared";

export interface DshBridgeReasoningEffort {
  id: string;
  name: string;
  description?: string;
}

export interface DshBridgeModelEntry {
  provider: string;
  providerName?: string;
  id: string;
  qualifiedId?: string;
  name?: string;
  description?: string;
  contextWindow?: number;
  reasoningEfforts?: DshBridgeReasoningEffort[];
  defaultReasoningEffort?: string;
  inputModalities?: string[];
}

export interface DshModelSelection {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

export const DSH_FALLBACK_MODELS: ModelInfo[] = [
  {
    id: "deepseek-official/deepseek-flash",
    providerModelId: "deepseek-flash",
    name: "DeepSeek-V4.1-Flash",
    description: "DeepSeek API",
    contextWindow: 1_048_576,
    supportsEffort: true,
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: [
      { reasoningEffort: "none" },
      { reasoningEffort: "low" },
      { reasoningEffort: "medium" },
      { reasoningEffort: "high" },
    ],
  },
  {
    id: "deepseek-official/deepseek-pro",
    providerModelId: "deepseek-pro",
    name: "DeepSeek-V4.1-Pro",
    description: "DeepSeek API",
    contextWindow: 1_048_576,
    supportsEffort: true,
    defaultReasoningEffort: "high",
    supportedReasoningEfforts: [
      { reasoningEffort: "none" },
      { reasoningEffort: "low" },
      { reasoningEffort: "medium" },
      { reasoningEffort: "high" },
    ],
  },
];

export function buildDshModelCatalog(
  entries: readonly DshBridgeModelEntry[],
  defaultSelection?: DshModelSelection,
): ModelInfo[] {
  const seen = new Set<string>();
  const models: ModelInfo[] = [];

  for (const entry of entries) {
    if (!entry.provider || !entry.id) continue;
    const qualifiedId = entry.qualifiedId || `${entry.provider}/${entry.id}`;
    if (seen.has(qualifiedId)) continue;
    seen.add(qualifiedId);

    const efforts: ReasoningEffortInfo[] = Array.isArray(entry.reasoningEfforts)
      ? entry.reasoningEfforts
          .filter((e) => typeof e.id === "string" && e.id.trim().length > 0)
          .map((e) => ({
            reasoningEffort: e.id.trim(),
            ...(e.description ? { description: e.description } : {}),
          }))
      : [];

    const descriptionParts: string[] = [];
    if (entry.providerName) descriptionParts.push(entry.providerName);
    if (entry.description) descriptionParts.push(entry.description);

    models.push({
      id: qualifiedId,
      providerModelId: entry.id,
      name: entry.name?.trim() || entry.id,
      ...(descriptionParts.length > 0
        ? { description: descriptionParts.join(" · ") }
        : {}),
      ...(typeof entry.contextWindow === "number" && entry.contextWindow > 0
        ? { contextWindow: entry.contextWindow }
        : {}),
      ...(efforts.length > 0
        ? {
            supportsEffort: true,
            supportedReasoningEfforts: efforts,
            ...(entry.defaultReasoningEffort
              ? { defaultReasoningEffort: entry.defaultReasoningEffort }
              : {}),
          }
        : {}),
    });
  }

  if (models.length === 0) return [...DSH_FALLBACK_MODELS];

  // Bubble the configured default model to the top so new sessions default to it.
  if (defaultSelection?.provider && defaultSelection?.model) {
    const defaultId = `${defaultSelection.provider}/${defaultSelection.model}`;
    const idx = models.findIndex((m) => m.id === defaultId);
    if (idx > 0) {
      const [picked] = models.splice(idx, 1);
      if (picked) models.unshift(picked);
    }
  }
  return models;
}

export function resolveDshModelSelection(
  requestedModel: string | undefined,
  requestedEffort: string | undefined,
  catalog: readonly ModelInfo[],
  defaultSelection?: DshModelSelection,
): DshModelSelection | undefined {
  const effort = requestedEffort?.trim() || undefined;
  const trimmed = requestedModel?.trim();
  if (!trimmed) {
    if (!defaultSelection) return undefined;
    return {
      provider: defaultSelection.provider,
      model: defaultSelection.model,
      ...(effort
        ? { reasoningEffort: effort }
        : defaultSelection.reasoningEffort
          ? { reasoningEffort: defaultSelection.reasoningEffort }
          : {}),
    };
  }

  const slash = trimmed.indexOf("/");
  if (slash > 0 && slash < trimmed.length - 1) {
    return {
      provider: trimmed.slice(0, slash),
      model: trimmed.slice(slash + 1),
      ...(effort ? { reasoningEffort: effort } : {}),
    };
  }

  // Match bare model id against discovered catalog first.
  const matched = catalog.find(
    (item) => item.providerModelId === trimmed || item.id === trimmed,
  );
  if (matched) {
    const matchSlash = matched.id.indexOf("/");
    if (matchSlash > 0 && matchSlash < matched.id.length - 1) {
      return {
        provider: matched.id.slice(0, matchSlash),
        model: matched.id.slice(matchSlash + 1),
        ...(effort ? { reasoningEffort: effort } : {}),
      };
    }
  }

  return {
    provider: defaultSelection?.provider ?? "deepseek-official",
    model: trimmed,
    ...(effort ? { reasoningEffort: effort } : {}),
  };
}
