#!/usr/bin/env node
/**
 * yep.mjs - Unified cross-platform service manager for Yep Anywhere.
 *
 * This is the single user entry point for Windows and macOS.
 * Flow:
 *   1. Detect the current operating system.
 *   2. Choose an action from the shared menu or accept a direct command.
 *   3. Route the action to scripts/yep.ps1 (Windows) or yep.sh (macOS).
 *
 * The actual engines (yep.sh on macOS, scripts/yep.ps1 on Windows) are unchanged;
 * this file only validates the shared contract and dispatches.
 *
 * Usage:
 *   node yep.mjs                 # interactive shared menu
 *   node yep.mjs status          # direct command (platform auto-detected)
 *   pnpm yep                     # same as `node yep.mjs`
 *
 * Port layout (identical on both platforms):
 *   Dev:    main 3400, maintenance 3401, Vite 3402
 *   Prod:   8022 (Bundle entry dist/npm-package/dist/cli.js)
 *   Bridges: Codex 4510, Claude 4520
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultRepoRoot = path.resolve(__dirname);

export const MENU_ITEMS = [
  {
    key: "1",
    action: "status",
    label: "查看服务状态",
  },
  {
    key: "2",
    action: "start-prod",
    label: "启动生产服务",
  },
  { key: "3", action: "stop-prod", label: "停止生产服务" },
  { key: "4", action: "restart-prod", label: "重启生产服务" },
  { key: "5", action: "start-dev", label: "启动开发服务" },
  { key: "6", action: "stop-dev", label: "停止开发服务" },
  { key: "7", action: "restart-dev", label: "重启开发服务" },
  {
    key: "8",
    action: "enable-autostart",
    label: "启用登录自启动",
  },
  {
    key: "9",
    action: "disable-autostart",
    label: "停用登录自启动",
  },
  { key: "10", action: "rebuild", label: "重构建并重启生产服务" },
  { key: "11", action: "logs", label: "查看日志位置" },
  { key: "12", action: "stop-all", label: "停止全部 Yep Anywhere 服务" },
  { key: "0", action: "quit", label: "退出" },
];

const VALID_ACTIONS = new Set([
  ...MENU_ITEMS.map(({ action }) => action),
  "help",
]);

const PNPM_ACTIONS = new Set(["start-dev", "restart-dev", "rebuild"]);

function runCommand(
  cmd,
  args,
  { spawnImpl = spawn, cwd = defaultRepoRoot } = {},
) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnImpl(cmd, args, {
        stdio: "inherit",
        cwd,
        windowsHide: true,
      });
    } catch (err) {
      console.error(`Failed to launch "${cmd}": ${err.message}`);
      resolve(3);
      return;
    }

    if (Number.isInteger(child)) {
      resolve(child);
      return;
    }
    if (child && typeof child.then === "function") {
      child.then(resolve, () => resolve(3));
      return;
    }

    child.on("error", (err) => {
      console.error(`Failed to launch "${cmd}": ${err.message}`);
      resolve(3);
    });
    child.on("close", (code) => resolve(code ?? 0));
  });
}

export function detectPlatform(nodePlatform) {
  if (nodePlatform === "win32") return "windows";
  if (nodePlatform === "darwin") return "macos";
  return null;
}

function ask(rl, question) {
  return new Promise((resolve) =>
    rl.question(question, (answer) => resolve((answer || "").trim())),
  );
}

function commandExists(command) {
  try {
    const probe = process.platform === "win32" ? "where.exe" : "which";
    const args = [command];
    execFileSync(probe, args, { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function writeMenu(output) {
  output.write("\nYep Anywhere 服务管理\n\n");
  for (const item of MENU_ITEMS) {
    output.write(`  ${item.key}. ${item.label}\n`);
  }
  output.write("\n");
}

async function readMenuChoice({ input, output }) {
  writeMenu(output);
  const rl = readline.createInterface({ input, output });
  try {
    const choice = await ask(rl, "请选择操作: ");
    return MENU_ITEMS.find(({ key }) => key === choice)?.action ?? null;
  } finally {
    rl.close();
  }
}

export async function dispatch({
  target,
  action,
  actionArgs = [],
  spawnImpl = spawn,
  existsImpl = fs.existsSync,
  commandExistsImpl = commandExists,
  repoRoot = defaultRepoRoot,
  output = process.stdout,
  error = process.stderr,
}) {
  if (PNPM_ACTIONS.has(action) && !commandExistsImpl("pnpm")) {
    error.write(
      "[yep] 缺少 pnpm。请运行 corepack enable，并使用仓库 packageManager 指定的版本。\n",
    );
    return 3;
  }

  if (target === "windows") {
    const ps1 = path.join(repoRoot, "scripts", "yep.ps1");
    if (!existsImpl(ps1)) {
      error.write(`[yep] 缺少 Windows 平台引擎: ${ps1}\n`);
      return 3;
    }

    const psExe = commandExistsImpl("pwsh")
      ? "pwsh"
      : commandExistsImpl("powershell")
        ? "powershell"
        : null;
    if (!psExe) {
      error.write("[yep] 缺少 PowerShell（pwsh 或 powershell）。\n");
      return 3;
    }

    output.write(`[yep] → Windows: ${psExe} ${ps1} ${action}\n`);
    return runCommand(
      psExe,
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        ps1,
        action,
        ...actionArgs,
      ],
      { spawnImpl, cwd: repoRoot },
    );
  }

  const yepSh = path.join(repoRoot, "yep.sh");
  if (!existsImpl(yepSh)) {
    error.write(`[yep] 缺少 macOS 平台引擎: ${yepSh}\n`);
    return 3;
  }
  if (!commandExistsImpl("bash")) {
    error.write("[yep] 缺少 Bash。\n");
    return 3;
  }

  output.write(`[yep] → macOS: bash ${yepSh} ${action}\n`);
  return runCommand("bash", [yepSh, action, ...actionArgs], {
    spawnImpl,
    cwd: repoRoot,
  });
}

export async function main({
  argv = process.argv.slice(2),
  platform = process.platform,
  dispatchImpl = dispatch,
  input = process.stdin,
  output = process.stdout,
  error = process.stderr,
} = {}) {
  const target = detectPlatform(platform);
  if (!target) {
    error.write(`不受支持的平台: ${platform}；仅支持 Windows 和 macOS。\n`);
    return 2;
  }

  const rawAction = argv[0] ?? (await readMenuChoice({ input, output }));
  const action =
    rawAction === "-h" || rawAction === "--help" ? "help" : rawAction;

  if (action === "quit") return 0;
  if (!action || !VALID_ACTIONS.has(action)) {
    error.write(`未知动作: ${action ?? ""}\n`);
    return 2;
  }

  return dispatchImpl({
    target,
    action,
    actionArgs: argv.slice(1),
    output,
    error,
  });
}

function isDirectInvocation(moduleUrl, entryPath) {
  if (!entryPath) return false;
  return fileURLToPath(moduleUrl) === path.resolve(entryPath);
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  process.exitCode = await main();
}
