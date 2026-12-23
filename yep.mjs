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

const entryFile = fileURLToPath(import.meta.url);
const repoRoot = path.dirname(entryFile);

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
  "stop",
]);

export function backendForPlatform(platform) {
  if (platform === "win32") {
    return {
      command: "powershell.exe",
      args: [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        path.join(repoRoot, "scripts", "yep.ps1"),
      ],
    };
  }

  if (platform === "darwin") {
    return {
      command: "bash",
      args: [path.join(repoRoot, "yep.sh")],
    };
  }

  return null;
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
  platform = target === "windows"
    ? "win32"
    : target === "macos"
      ? "darwin"
      : process.platform,
  args = action ? [action, ...actionArgs] : [],
  existsImpl = fs.existsSync,
  commandExistsImpl = commandExists,
  error = process.stderr,
  spawnImpl = spawn,
} = {}) {
  const backend = backendForPlatform(platform);
  if (!backend) {
    console.error(`Yep Anywhere 不支持的操作系统：${platform}`);
    return 1;
  }

  if (target) {
    if (!existsImpl(backend.args.at(-1))) {
      error.write(`[yep] 缺少平台引擎: ${backend.args.at(-1)}\n`);
      return 3;
    }
    if (target === "windows" && commandExistsImpl("pwsh")) {
      backend.command = "pwsh";
    } else if (!commandExistsImpl(backend.command)) {
      error.write(`[yep] 缺少 ${backend.command}\n`);
      return 3;
    }
  }

  return new Promise((resolve) => {
    let child;
    let settled = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      resolve(code);
    };

    try {
      child = spawnImpl(backend.command, [...backend.args, ...args], {
        cwd: repoRoot,
        stdio: "inherit",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`无法启动 Yep Anywhere 服务脚本：${message}`);
      finish(1);
      return;
    }

    if (Number.isInteger(child)) {
      finish(child);
      return;
    }
    if (child && typeof child.then === "function") {
      child.then(finish, () => finish(3));
      return;
    }
    child.once("error", (error) => {
      console.error(`无法启动 Yep Anywhere 服务脚本：${error.message}`);
      finish(1);
    });
    child.once("close", (code) => finish(typeof code === "number" ? code : 1));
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

  let action =
    !argv.length || argv[0] === "menu"
      ? await readMenuChoice({ input, output })
      : argv[0];
  if (action === "-h" || action === "--help") action = "help";
  if (action === "enable-launchd" && target === "macos")
    action = "enable-autostart";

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

const isDirectRun =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === entryFile;

if (isDirectRun) {
  process.exitCode = await main();
}
