import type {
  Provider,
  ProviderCapabilities,
  ProviderMetadata,
} from "../types";

/**
 * Client-side provider for DeepSeek Harness (`dsh`).
 *
 * Driven natively via Yep's Cordis bridge plugin (`dsh --profile sdk --patch`),
 * supporting streaming responses, mid-turn steering, approvals, structured
 * user questions, plan mode, compaction, goals, and edit-fork branching.
 */
export class DshProvider implements Provider {
  readonly id = "dsh";
  readonly displayName = "dsh";

  readonly capabilities: ProviderCapabilities = {
    supportsDag: false,
    supportsCloning: false,
  };

  readonly metadata: ProviderMetadata = {
    description:
      "DeepSeek Harness CLI with native streaming, approvals, plan mode, goals, and compaction.",
    limitations: ["Subagent transcripts are not linked separately yet"],
    website: "https://github.com/deepseek-ai/deepseek-harness",
    cliName: "dsh",
  };
}
