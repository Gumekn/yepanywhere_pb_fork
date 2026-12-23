/**
 * Lightweight zero-dependency stdio MCP Server for Yep Anywhere Code Graph.
 *
 * Exposes 7 graph-first query tools so AI agents (Codex, Claude Code, Antigravity)
 * can prune context, trace contracts, inspect provider matrices, and select targeted
 * tests before reading raw source files.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CodeGraph, FileNode, GraphEdge } from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "../..");
const GRAPH_JSON_PATH = resolve(ROOT_DIR, ".yep-graph/graph.json");

let cachedGraph: CodeGraph | null = null;
let cachedMtime = 0;

function loadGraph(): CodeGraph {
  if (!existsSync(GRAPH_JSON_PATH)) {
    throw new Error(
      `Code graph not found at ${GRAPH_JSON_PATH}. Run "pnpm graph:build" first.`,
    );
  }
  const raw = readFileSync(GRAPH_JSON_PATH, "utf8");
  const parsed = JSON.parse(raw) as CodeGraph;
  cachedGraph = parsed;
  cachedMtime = Date.now();
  return parsed;
}

function getGraph(): CodeGraph {
  if (cachedGraph && Date.now() - cachedMtime < 5000) return cachedGraph;
  return loadGraph();
}

const TOOLS = [
  {
    name: "graph_status",
    description:
      "Get Yep Anywhere code graph metadata, commit baseline, freshness, and project-map drift status.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "impact_analysis",
    description:
      "Compute 1-hop and 2-hop upstream blast radius, co-change hidden coupling, affected HTTP/EventBus contracts, and hot-apply tier for one or more files or a symbol name.",
    inputSchema: {
      type: "object",
      properties: {
        files: {
          type: "array",
          items: { type: "string" },
          description:
            "Repository-relative file paths (e.g. packages/server/src/app.ts)",
        },
        symbol: {
          type: "string",
          description: "Optional exported symbol name to resolve to files",
        },
      },
    },
  },
  {
    name: "trace_contract",
    description:
      "Trace end-to-end HTTP routes, EventBus events, or storage authority boundaries across client and server.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Route fragment (e.g. /api/sessions), event name, or store keyword",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "provider_matrix",
    description:
      "Inspect the 8-aspect coverage matrix (adapter, reader, scanner, client registry, shared schema, resources, side-conversation, smoke scripts) for one or all Agent Providers.",
    inputSchema: {
      type: "object",
      properties: {
        providerId: {
          type: "string",
          description:
            "Optional provider ID (codex, agy, pi, dsh, mcode, cursor, gemini-acp, claude)",
        },
      },
    },
  },
  {
    name: "find_redundancy_candidates",
    description:
      "List isolated/potentially redundant files (already filtered by entry points, contract roots, and consolidation.md dual-path protections) plus hot-apply classifier drifts.",
    inputSchema: {
      type: "object",
      properties: {
        includeProtected: {
          type: "boolean",
          description: "Include protected dual-path whitelist items",
        },
      },
    },
  },
  {
    name: "god_file_clusters",
    description:
      "Return functional symbol clusters inside large God files (>=1500 LOC) to plan modular refactoring.",
    inputSchema: {
      type: "object",
      properties: {
        filePath: {
          type: "string",
          description: "Optional specific file path filter (e.g. codex.ts)",
        },
      },
    },
  },
  {
    name: "select_verification",
    description:
      "Given changed file paths, return targeted Vitest test files, lint/typecheck commands, and inferred hot-apply disruption tier.",
    inputSchema: {
      type: "object",
      properties: {
        changedFiles: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["changedFiles"],
    },
  },
];

function handleToolCall(name: string, args: Record<string, unknown>): unknown {
  const g = getGraph();
  const fileMap = new Map<string, FileNode>(g.files.map((f) => [f.id, f]));
  const inAdj = new Map<string, GraphEdge[]>();
  for (const e of g.edges) {
    const list = inAdj.get(e.to) ?? [];
    list.push(e);
    inAdj.set(e.to, list);
  }

  switch (name) {
    case "graph_status":
      return {
        meta: g.meta,
        domains: g.domains.map((d) => ({
          id: d.id,
          name: d.name,
          fileCount: d.fileCount,
          loc: d.loc,
          summary: d.summary,
        })),
        projectMapDrift: g.health.projectMapDrift,
      };

    case "impact_analysis": {
      const targetSet = new Set<string>(
        Array.isArray(args.files) ? (args.files as string[]) : [],
      );
      if (typeof args.symbol === "string" && args.symbol.trim()) {
        const sym = args.symbol.trim();
        for (const f of g.files) {
          if (f.exports.some((e) => e.name === sym)) targetSet.add(f.id);
        }
      }
      const targets = [...targetSet].filter((id) => fileMap.has(id));
      const direct = new Set<string>();
      const hop2 = new Set<string>();
      const coChanges: Array<{ file: string; count: number; ratio: number }> =
        [];
      const tests = new Set<string>();
      const routes = new Set<string>();
      const events = new Set<string>();
      const tierOrder: Record<string, number> = {
        ignored: 0,
        client: 1,
        shell: 2,
        runtime: 3,
        shared: 4,
      };
      let maxTier = "ignored";

      for (const id of targets) {
        const node = fileMap.get(id);
        if (!node) continue;
        if ((tierOrder[node.hotApplyTier] ?? 0) > (tierOrder[maxTier] ?? 0)) {
          maxTier = node.hotApplyTier;
        }
        for (const t of node.testFiles) tests.add(t);
        for (const r of node.contracts.httpRoutes) routes.add(r);
        for (const ev of node.contracts.eventsEmitted) events.add(ev);
        for (const ev of node.contracts.eventsListened) events.add(ev);
        for (const c of node.coChanges) {
          if (!targetSet.has(c.file)) coChanges.push(c);
        }
        for (const e1 of inAdj.get(id) ?? []) {
          if (!targetSet.has(e1.from)) direct.add(e1.from);
          for (const e2 of inAdj.get(e1.from) ?? []) {
            if (!targetSet.has(e2.from) && !direct.has(e2.from)) {
              hop2.add(e2.from);
            }
          }
        }
      }
      for (const id of direct) {
        const node = fileMap.get(id);
        if (!node) continue;
        for (const t of node.testFiles) tests.add(t);
        if ((tierOrder[node.hotApplyTier] ?? 0) > (tierOrder[maxTier] ?? 0)) {
          maxTier = node.hotApplyTier;
        }
      }

      return {
        targets,
        maxHotApplyTier: maxTier,
        directImpact: [...direct].slice(0, 50),
        transitiveHop2Count: hop2.size,
        transitiveHop2Sample: [...hop2].slice(0, 30),
        coChangeWarnings: coChanges.slice(0, 15),
        affectedHttpRoutes: [...routes],
        affectedEvents: [...events],
        recommendedTests: [...tests].slice(0, 30),
      };
    }

    case "trace_contract": {
      const q = String(args.query ?? "").toLowerCase();
      return {
        httpRoutes: g.contracts.httpRoutes
          .filter(
            (r) =>
              r.path.toLowerCase().includes(q) ||
              r.serverFile.toLowerCase().includes(q),
          )
          .slice(0, 30),
        events: g.contracts.events.filter((ev) =>
          ev.eventType.toLowerCase().includes(q),
        ),
        stores: g.contracts.stores.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.location.toLowerCase().includes(q) ||
            s.id.toLowerCase().includes(q),
        ),
      };
    }

    case "provider_matrix": {
      const pid =
        typeof args.providerId === "string"
          ? args.providerId.toLowerCase()
          : "";
      return pid
        ? g.providers.filter((p) => p.providerId.toLowerCase().includes(pid))
        : g.providers;
    }

    case "find_redundancy_candidates":
      return {
        redundancyCandidates: g.health.redundancyCandidates,
        classifierDrifts: g.health.classifierDrifts,
        runtimeCycles: g.health.runtimeCycles,
        ...(args.includeProtected
          ? { protectedDualPaths: g.health.protectedDualPaths }
          : {}),
      };

    case "god_file_clusters": {
      const fp =
        typeof args.filePath === "string" ? args.filePath.toLowerCase() : "";
      return fp
        ? g.health.godFiles.filter((x) => x.file.toLowerCase().includes(fp))
        : g.health.godFiles;
    }

    case "select_verification": {
      const changed = Array.isArray(args.changedFiles)
        ? (args.changedFiles as string[])
        : [];
      const impact = handleToolCall("impact_analysis", {
        files: changed,
      }) as {
        maxHotApplyTier: string;
        recommendedTests: string[];
      };
      const needsTypography = changed.some((f) =>
        f.startsWith("packages/client/src/"),
      );
      const commands: string[] = [];
      const srv = impact.recommendedTests.filter((t) =>
        t.startsWith("packages/server/"),
      );
      const cli = impact.recommendedTests.filter((t) =>
        t.startsWith("packages/client/"),
      );
      const shd = impact.recommendedTests.filter((t) =>
        t.startsWith("packages/shared/"),
      );
      if (shd.length) {
        commands.push(
          `pnpm --filter @yep-anywhere/shared test -- ${shd
            .map((x) => x.replace("packages/shared/", ""))
            .slice(0, 8)
            .join(" ")}`,
        );
      }
      if (srv.length) {
        commands.push(
          `pnpm --filter @yep-anywhere/server test -- ${srv
            .map((x) => x.replace("packages/server/", ""))
            .slice(0, 8)
            .join(" ")}`,
        );
      }
      if (cli.length) {
        commands.push(
          `pnpm --filter @yep-anywhere/client test -- ${cli
            .map((x) => x.replace("packages/client/", ""))
            .slice(0, 8)
            .join(" ")}`,
        );
      }
      if (needsTypography) commands.push("pnpm lint:typography");
      commands.push("pnpm typecheck");
      return {
        maxHotApplyTier: impact.maxHotApplyTier,
        testCount: impact.recommendedTests.length,
        tests: impact.recommendedTests,
        commands,
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Stdio JSON-RPC 2.0 transport (supports both newline-delimited JSON and Content-Length framing)
let useContentLengthFraming = false;

function writeMessage(msg: unknown): void {
  const json = JSON.stringify(msg);
  if (useContentLengthFraming) {
    const byteLen = Buffer.byteLength(json, "utf8");
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

function handleJsonRpc(req: {
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}): void {
  const { id, method, params } = req;
  if (!method) return;

  if (method === "notifications/initialized" || id === undefined) {
    return;
  }

  try {
    if (method === "initialize") {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: {
            name: "yep-code-graph",
            version: "0.1.0",
          },
        },
      });
      return;
    }

    if (method === "tools/list") {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: { tools: TOOLS },
      });
      return;
    }

    if (method === "tools/call") {
      const toolName = String(params?.name ?? "");
      const toolArgs =
        (params?.arguments as Record<string, unknown> | undefined) ?? {};
      const data = handleToolCall(toolName, toolArgs);
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        },
      });
      return;
    }

    writeMessage({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    writeMessage({
      jsonrpc: "2.0",
      id,
      error: {
        code: -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    });
  }
}

let buffer = Buffer.alloc(0);
process.stdin.on("data", (chunk: Buffer) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length > 0) {
    const str = buffer.toString("utf8");
    if (str.startsWith("Content-Length:")) {
      useContentLengthFraming = true;
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const header = buffer.subarray(0, headerEnd).toString("utf8");
      const match = header.match(/Content-Length:\s*(\d+)/i);
      const len = match?.[1] ? Number.parseInt(match[1], 10) : 0;
      const total = headerEnd + 4 + len;
      if (buffer.length < total) break;
      const body = buffer.subarray(headerEnd + 4, total).toString("utf8");
      buffer = buffer.subarray(total);
      handleJsonRpc(JSON.parse(body));
    } else {
      const nl = buffer.indexOf("\n");
      if (nl === -1) break;
      const line = buffer.subarray(0, nl).toString("utf8").trim();
      buffer = buffer.subarray(nl + 1);
      if (!line) continue;
      handleJsonRpc(JSON.parse(line));
    }
  }
});
