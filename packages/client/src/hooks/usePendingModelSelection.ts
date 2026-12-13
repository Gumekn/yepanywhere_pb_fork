import { useCallback, useEffect, useState } from "react";
import type { SessionModelSelection } from "../lib/sessionModelSelection";

const STORAGE_PREFIX = "yep-next-model:";

function read(sessionId: string | undefined): SessionModelSelection | null {
  if (!sessionId) return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_PREFIX + sessionId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const { model, reasoningEffort } = parsed as Record<string, unknown>;
    const selection: SessionModelSelection = {
      ...(typeof model === "string" && model ? { model } : {}),
      ...(typeof reasoningEffort === "string" && reasoningEffort
        ? { reasoningEffort }
        : {}),
    };
    return selection.model || selection.reasoningEffort ? selection : null;
  } catch {
    return null;
  }
}

/**
 * The composer's not-yet-sent model choice for one session. Kept per tab in
 * sessionStorage so a reload or reconnect keeps it until the next send.
 */
export function usePendingModelSelection(
  sessionId: string | undefined,
): [
  SessionModelSelection | null,
  (selection: SessionModelSelection | null) => void,
] {
  const [state, setState] = useState(() => ({
    sessionId,
    selection: read(sessionId),
  }));
  // Switching sessions must not carry the previous session's choice over.
  useEffect(() => {
    setState((current) =>
      current.sessionId === sessionId
        ? current
        : { sessionId, selection: read(sessionId) },
    );
  }, [sessionId]);

  const setSelection = useCallback(
    (selection: SessionModelSelection | null) => {
      setState({ sessionId, selection });
      if (!sessionId) return;
      try {
        if (selection) {
          window.sessionStorage.setItem(
            STORAGE_PREFIX + sessionId,
            JSON.stringify(selection),
          );
        } else {
          window.sessionStorage.removeItem(STORAGE_PREFIX + sessionId);
        }
      } catch {
        // Storage can be unavailable (private mode); the in-memory state wins.
      }
    },
    [sessionId],
  );

  return [state.sessionId === sessionId ? state.selection : null, setSelection];
}
