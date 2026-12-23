import { constants, existsSync } from "node:fs";
import { access, mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

/** Launching and updating must resolve the same DSH installation. */
export async function findDshCliPath(
  explicitPath?: string,
): Promise<string | null> {
  const configured = explicitPath ?? process.env.YEP_DSH_PATH;
  const candidates = configured
    ? [configured]
    : [
        join(dirname(process.execPath), "dsh"),
        join(homedir(), ".local", "bin", "dsh"),
        ...(process.env.PATH ?? "")
          .split(delimiter)
          .filter(Boolean)
          .map((dir) => join(dir, "dsh")),
      ];
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      /* Try the next installation location. */
    }
  }
  return null;
}

/**
 * Locate the bundled `dsh-yep-bridge.mjs` Cordis plugin. Works both in
 * source runs (`packages/server/src/sdk/providers`) and packaged bundle runs
 * (`dist/npm-package/dist/...`).
 */
export function resolveDshBridgePluginPath(explicitPath?: string): string {
  if (explicitPath) return resolve(explicitPath);
  const candidates = [
    resolve(MODULE_DIR, "../../../resources/dsh-yep-bridge.mjs"),
    resolve(MODULE_DIR, "../../resources/dsh-yep-bridge.mjs"),
    resolve(MODULE_DIR, "../resources/dsh-yep-bridge.mjs"),
    resolve(process.cwd(), "packages/server/resources/dsh-yep-bridge.mjs"),
    resolve(process.cwd(), "resources/dsh-yep-bridge.mjs"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0] ?? resolve("resources/dsh-yep-bridge.mjs");
}

/**
 * Write the per-data-dir overlay patch that swaps `sdk-jsonrpc-server` for
 * Yep's full-featured Cordis bridge plugin and re-enables LLM session titles.
 */
export async function ensureDshBridgePatchFile(
  patchDir: string,
  bridgePluginPath: string,
): Promise<string> {
  await mkdir(patchDir, { recursive: true, mode: 0o700 });
  const patchPath = join(patchDir, "yep-bridge.patch.yml");
  const escapedPluginPath = JSON.stringify(bridgePluginPath);
  const content = [
    "# Managed by Yep Anywhere — do not edit manually.",
    "- id: sdk-jsonrpc-server",
    "  disabled: true",
    "- id: schedule",
    "  disabled: true",
    "- id: session-title-llm",
    "  disabled: false",
    "- insert:",
    "    - id: yep-dsh-bridge",
    `      name: ${escapedPluginPath}`,
    "",
  ].join("\n");
  await writeFile(patchPath, content, { mode: 0o600 });
  return patchPath;
}
