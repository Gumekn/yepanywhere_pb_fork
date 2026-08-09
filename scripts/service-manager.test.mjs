import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { MENU_ITEMS, detectPlatform, dispatch, main } from "../yep.mjs";

const silentStream = { write() {} };
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function runWindowsEngine(action, extraEnv = {}) {
  return spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      path.join(repoRoot, "scripts", "yep.ps1"),
      action,
    ],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        YEP_SERVICE_MANAGER_DRY_RUN: "1",
        YEP_TASK_NAME: "YepAnywhereServer-PhaseA-Test",
        YEP_DEPLOY_PORT: "18022",
        YEP_CODEX_BRIDGE_PORT: "18023",
        YEP_CLAUDE_BRIDGE_PORT: "18024",
        YEP_DEV_PORT: "18100",
        YEP_DEV_MAINT_PORT: "18101",
        YEP_DEV_VITE_PORT: "18102",
        YEP_ANYWHERE_PROFILE: "phase-a-test",
        ...extraEnv,
      },
      encoding: "utf8",
      windowsHide: true,
    },
  );
}

function windowsTaskSnapshot(taskName) {
  const result = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `$task = Get-ScheduledTask -TaskName '${taskName}' -ErrorAction SilentlyContinue; if ($task) { $task.State } else { 'missing' }`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test("menu matches the approved 1..12 contract", () => {
  assert.deepEqual(
    MENU_ITEMS.map(({ key, action }) => [key, action]),
    [
      ["1", "status"],
      ["2", "start-prod"],
      ["3", "stop-prod"],
      ["4", "restart-prod"],
      ["5", "start-dev"],
      ["6", "stop-dev"],
      ["7", "restart-dev"],
      ["8", "enable-autostart"],
      ["9", "disable-autostart"],
      ["10", "rebuild"],
      ["11", "logs"],
      ["12", "stop-all"],
      ["0", "quit"],
    ],
  );
});

test("only win32 and darwin are supported", () => {
  assert.equal(detectPlatform("win32"), "windows");
  assert.equal(detectPlatform("darwin"), "macos");
  assert.equal(detectPlatform("linux"), null);
});

test("main propagates the platform engine exit code", async () => {
  const code = await main({
    argv: ["status"],
    platform: "win32",
    dispatchImpl: async () => 6,
  });

  assert.equal(code, 6);
});

test("direct arguments are forwarded unchanged", async () => {
  let received;
  const code = await main({
    argv: ["start-dev", "--fg"],
    platform: "darwin",
    dispatchImpl: async (request) => {
      received = request;
      return 0;
    },
    output: silentStream,
    error: silentStream,
  });

  assert.equal(code, 0);
  assert.deepEqual(received, {
    target: "macos",
    action: "start-dev",
    actionArgs: ["--fg"],
    output: silentStream,
    error: silentStream,
  });
});

test("unknown actions return usage error without dispatching", async () => {
  let dispatched = false;
  const code = await main({
    argv: ["unknown"],
    platform: "win32",
    dispatchImpl: async () => {
      dispatched = true;
      return 0;
    },
    error: silentStream,
  });

  assert.equal(code, 2);
  assert.equal(dispatched, false);
});

test("unsupported platforms return 2 without dispatching", async () => {
  let dispatched = false;
  const code = await main({
    argv: ["status"],
    platform: "linux",
    dispatchImpl: async () => {
      dispatched = true;
      return 0;
    },
    error: silentStream,
  });

  assert.equal(code, 2);
  assert.equal(dispatched, false);
});

test("Windows dispatch invokes only the PowerShell engine and returns its code", async () => {
  let invocation;
  const code = await dispatch({
    target: "windows",
    action: "status",
    actionArgs: ["--json"],
    existsImpl: () => true,
    commandExistsImpl: (command) => command === "pwsh",
    spawnImpl: (command, args) => {
      invocation = { command, args };
      return 5;
    },
    output: silentStream,
    error: silentStream,
  });

  assert.equal(code, 5);
  assert.equal(invocation.command, "pwsh");
  assert.deepEqual(invocation.args.slice(-2), ["status", "--json"]);
  assert.match(invocation.args.at(-3), /scripts[\\/]yep\.ps1$/);
});

test("macOS dispatch invokes only the Bash engine and returns its code", async () => {
  let invocation;
  const code = await dispatch({
    target: "macos",
    action: "logs",
    existsImpl: () => true,
    commandExistsImpl: (command) => command === "bash",
    spawnImpl: (command, args) => {
      invocation = { command, args };
      return 6;
    },
    output: silentStream,
    error: silentStream,
  });

  assert.equal(code, 6);
  assert.equal(invocation.command, "bash");
  assert.match(invocation.args[0], /yep\.sh$/);
  assert.equal(invocation.args[1], "logs");
});

test("a missing platform engine returns dependency error", async () => {
  const code = await dispatch({
    target: "windows",
    action: "status",
    existsImpl: () => false,
    commandExistsImpl: () => true,
    output: silentStream,
    error: silentStream,
  });

  assert.equal(code, 3);
});

test(
  "Windows status dry-run reports isolated configuration without changing the task",
  { skip: process.platform !== "win32" },
  () => {
    const taskName = "YepAnywhereServer-PhaseA-Test";
    const before = windowsTaskSnapshot(taskName);
    const result = runWindowsEngine("status");
    const after = windowsTaskSnapshot(taskName);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(after, before);
    const match = result.stdout.match(/^\[yep-dry-run\] (.+)$/m);
    assert.ok(match, result.stdout);
    const report = JSON.parse(match[1]);
    assert.equal(report.action, "status");
    assert.equal(report.taskName, taskName);
    assert.equal(report.ports.prod, 18022);
    assert.equal(report.ports.dev, 18100);
  },
);

test(
  "Windows engine exposes the complete command contract without dry-run side effects",
  { skip: process.platform !== "win32" },
  () => {
    const taskName = "YepAnywhereServer-PhaseA-Test";
    const before = windowsTaskSnapshot(taskName);
    const actions = [
      "status",
      "start-prod",
      "stop-prod",
      "restart-prod",
      "start-dev",
      "stop-dev",
      "restart-dev",
      "enable-autostart",
      "disable-autostart",
      "rebuild",
      "logs",
      "stop-all",
      "help",
    ];

    for (const action of actions) {
      const result = runWindowsEngine(action);
      assert.equal(result.status, 0, `${action}: ${result.stderr}`);
      const match = result.stdout.match(/^\[yep-dry-run\] (.+)$/m);
      assert.ok(match, `${action}: ${result.stdout}`);
      assert.equal(JSON.parse(match[1]).action, action);
    }

    const unknown = runWindowsEngine("unknown");
    assert.equal(unknown.status, 2, unknown.stderr);
    assert.equal(windowsTaskSnapshot(taskName), before);
  },
);

test(
  "Windows dry-run exposes explicit autostart and ownership-safe lifecycle semantics",
  { skip: process.platform !== "win32" },
  () => {
    const reports = Object.fromEntries(
      [
        "start-prod",
        "stop-prod",
        "enable-autostart",
        "disable-autostart",
        "stop-all",
      ].map((action) => {
        const result = runWindowsEngine(action);
        assert.equal(result.status, 0, `${action}: ${result.stderr}`);
        const match = result.stdout.match(/^\[yep-dry-run\] (.+)$/m);
        assert.ok(match, `${action}: ${result.stdout}`);
        return [action, JSON.parse(match[1])];
      }),
    );

    assert.deepEqual(reports["start-prod"].effects, {
      ensureTask: "on-demand",
      startTask: true,
      stopTask: false,
      changeAutostart: false,
      terminateVerifiedOnly: true,
    });
    assert.equal(reports["stop-prod"].effects.stopTask, true);
    assert.equal(reports["stop-prod"].effects.terminateVerifiedOnly, true);
    assert.deepEqual(reports["enable-autostart"].effects, {
      ensureTask: "logon",
      startTask: false,
      stopTask: false,
      changeAutostart: true,
      terminateVerifiedOnly: false,
    });
    assert.deepEqual(reports["disable-autostart"].effects, {
      ensureTask: "on-demand",
      startTask: false,
      stopTask: false,
      changeAutostart: true,
      terminateVerifiedOnly: false,
    });
    assert.equal(reports["stop-all"].effects.terminateVerifiedOnly, true);
  },
);
