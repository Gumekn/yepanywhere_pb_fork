import type { ModelInfo, ProviderName } from "@yep-anywhere/shared";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { selectCursorModels } from "../lib/cursorModels";
import { useProviders } from "./useProviders";

/** Providers whose catalog refreshes in the background (probe / CLI list). */
const FRESH_CATALOG_PROVIDERS = new Set<ProviderName>([
  "cursor",
  "mcode",
  "agy",
  "dsh",
]);

/**
 * Model catalog for a session's provider, available without a live process.
 * Mirrors the new-session form: the shared provider list first, then a fresh
 * catalog for providers that refresh in the background, fetched only once
 * `enabled` (the picker opened) so idle sessions trigger no probes.
 */
export function useSessionModelCatalog(
  provider: ProviderName | undefined,
  enabled: boolean,
): { models: ModelInfo[]; loading: boolean } {
  const { providers, loading: providersLoading } = useProviders();
  const listed =
    providers.find((candidate) => candidate.name === provider)?.models ?? [];
  const [fresh, setFresh] = useState<{
    provider: ProviderName;
    models: ModelInfo[];
  } | null>(null);
  const [freshLoading, setFreshLoading] = useState(false);
  const needsFresh =
    enabled &&
    provider !== undefined &&
    FRESH_CATALOG_PROVIDERS.has(provider) &&
    fresh?.provider !== provider;

  useEffect(() => {
    if (!needsFresh || !provider) return;
    let cancelled = false;
    setFreshLoading(true);
    api
      .getProvider(provider, { fresh: true })
      .then(({ provider: info }) => {
        if (!cancelled) setFresh({ provider, models: info.models ?? [] });
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setFreshLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [needsFresh, provider]);

  const freshModels =
    fresh && fresh.provider === provider ? fresh.models : null;
  const models =
    provider === "cursor"
      ? selectCursorModels(listed, freshModels)
      : freshModels && freshModels.length > 0
        ? freshModels
        : listed;
  return {
    models,
    loading: models.length === 0 && (providersLoading || freshLoading),
  };
}
