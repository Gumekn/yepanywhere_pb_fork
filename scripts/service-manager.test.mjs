import assert from "node:assert/strict";
import test from "node:test";

import { MENU_ITEMS, detectPlatform, dispatch, main } from "../yep.mjs";

const silentStream = { write() {} };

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
