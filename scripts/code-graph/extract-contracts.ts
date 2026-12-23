import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { RawFileExtract } from "./extract-ast.js";
import type {
  EventBusContract,
  GraphEdge,
  HttpRouteContract,
  ProviderAspectRow,
  StoreContract,
} from "./types.js";

export interface ContractExtractionResult {
  httpRoutes: HttpRouteContract[];
  events: EventBusContract[];
  stores: StoreContract[];
  providers: ProviderAspectRow[];
  contractEdges: GraphEdge[];
  fileContracts: Map<
    string,
    {
      httpRoutes: string[];
      httpCalls: string[];
      eventsEmitted: string[];
      eventsListened: string[];
      storesAccessed: string[];
    }
  >;
}

function normalizePathPattern(p: string): string {
  return (
    p
      .replace(/\?.*$/, "")
      .replace(/\$\{[^}]+\}/g, ":param")
      .replace(/:[a-zA-Z0-9_]+/g, ":param")
      .replace(/\/+/g, "/")
      .replace(/\/$/, "") || "/"
  );
}

function joinUrlPrefix(prefix: string, subPath: string): string {
  const cleanPrefix = prefix.replace(/\/$/, "");
  const cleanSub = subPath.startsWith("/") ? subPath : `/${subPath}`;
  if (cleanSub === "/") return cleanPrefix || "/";
  return `${cleanPrefix}${cleanSub}`.replace(/\/+/g, "/");
}

function getLineNumber(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function extractHttpContracts(files: RawFileExtract[]): {
  httpRoutes: HttpRouteContract[];
  edges: GraphEdge[];
  routeByFile: Map<string, string[]>;
  callsByFile: Map<string, string[]>;
} {
  const appFile = files.find((f) => f.id === "packages/server/src/app.ts");
  // Map route factory name -> mounted prefixes in app.ts
  const factoryToFile = new Map<string, string>();
  const factoryPrefixes = new Map<string, Set<string>>();

  for (const f of files) {
    if (
      f.id.startsWith("packages/server/src/routes/") ||
      f.id === "packages/server/src/auth/routes.ts" ||
      f.id === "packages/server/src/push/routes.ts"
    ) {
      for (const exp of f.exports) {
        if (exp.name.startsWith("create") || exp.name === "health") {
          factoryToFile.set(exp.name, f.id);
        }
      }
    }
  }

  if (appFile) {
    const routeCallRe =
      /app\.route\(\s*["'`]([^"'`]+)["'`]\s*,\s*([a-zA-Z0-9_]+)\s*\(?/g;
    for (const m of appFile.text.matchAll(routeCallRe)) {
      const prefix = m[1];
      const factory = m[2];
      if (!prefix || !factory) continue;
      const set = factoryPrefixes.get(factory) ?? new Set<string>();
      set.add(prefix);
      factoryPrefixes.set(factory, set);
    }
  }

  const filePrefixes = new Map<string, string[]>();
  for (const [factory, prefixes] of factoryPrefixes) {
    const f = factoryToFile.get(factory);
    if (!f) continue;
    const existing = filePrefixes.get(f) ?? [];
    for (const p of prefixes) {
      if (!existing.includes(p)) existing.push(p);
    }
    filePrefixes.set(f, existing);
  }
  // Known special mounts in index.ts / session-display
  if (!filePrefixes.has("packages/server/src/routes/session-display.ts")) {
    filePrefixes.set("packages/server/src/routes/session-display.ts", ["/api"]);
  }
  if (!filePrefixes.has("packages/server/src/routes/sessions.ts")) {
    filePrefixes.set("packages/server/src/routes/sessions.ts", ["/api"]);
  }

  const httpRoutes: HttpRouteContract[] = [];
  const routeByFile = new Map<string, string[]>();

  const routeFiles = files.filter(
    (f) =>
      f.id.startsWith("packages/server/src/routes/") ||
      f.id === "packages/server/src/auth/routes.ts" ||
      f.id === "packages/server/src/push/routes.ts",
  );

  const methodRe = /\.(get|post|put|delete|patch)\(\s*["'`]([^"'`]+)["'`]/g;

  for (const f of routeFiles) {
    const prefixes = filePrefixes.get(f.id) ?? ["/api"];
    const primaryPrefix = prefixes[0] ?? "/api";
    const foundRoutes = new Set<string>();
    for (const m of f.text.matchAll(methodRe)) {
      const method = (m[1] ?? "get").toUpperCase();
      const subPath = m[2] ?? "/";
      if (!subPath.startsWith("/")) continue;
      const fullPath =
        subPath.startsWith("/api/") || subPath === "/health"
          ? subPath
          : joinUrlPrefix(primaryPrefix, subPath);
      const key = `${method} ${fullPath}`;
      if (foundRoutes.has(key)) continue;
      foundRoutes.add(key);
      httpRoutes.push({
        method,
        path: fullPath,
        mountPrefix: primaryPrefix,
        serverFile: f.id,
        line: getLineNumber(f.text, m.index ?? 0),
        clientCallers: [],
      });
    }
    if (foundRoutes.size > 0) {
      routeByFile.set(f.id, [...foundRoutes]);
    }
  }

  // Match client API calls
  const clientFiles = files.filter((f) =>
    f.id.startsWith("packages/client/src/"),
  );
  const callsByFile = new Map<string, string[]>();
  const edgeKeys = new Set<string>();
  const edges: GraphEdge[] = [];

  const routeByNorm = new Map<string, HttpRouteContract[]>();
  for (const r of httpRoutes) {
    const norm = normalizePathPattern(r.path);
    const list = routeByNorm.get(norm) ?? [];
    list.push(r);
    routeByNorm.set(norm, list);
  }

  const urlCallRe =
    /(?:fetchJSON|fetchBlob|fetchText|fetchRaw|fetch|apiUrl)\s*(?:<[^>]*>)?\(\s*([`"'])(\/[^`"']*)\1/g;

  for (const cf of clientFiles) {
    const calls = new Set<string>();
    for (const m of cf.text.matchAll(urlCallRe)) {
      const rawUrl = m[2];
      if (!rawUrl) continue;
      const stripped = rawUrl.replace(/\?.*$/, "");
      const cleanUrl =
        stripped.startsWith("/api/") || stripped === "/health"
          ? stripped
          : `/api${stripped}`;
      calls.add(cleanUrl);
      const norm = normalizePathPattern(cleanUrl);
      const matched = routeByNorm.get(norm);
      if (matched) {
        const line = getLineNumber(cf.text, m.index ?? 0);
        for (const r of matched) {
          if (
            !r.clientCallers.some(
              (c) => c.file === cf.id && c.rawUrl === cleanUrl,
            )
          ) {
            r.clientCallers.push({ file: cf.id, line, rawUrl: cleanUrl });
          }
          const eKey = `${cf.id}->${r.serverFile}`;
          if (!edgeKeys.has(eKey)) {
            edgeKeys.add(eKey);
            edges.push({
              from: cf.id,
              to: r.serverFile,
              kind: "contract-http",
              label: r.path,
            });
          }
        }
      }
    }
    if (calls.size > 0) {
      callsByFile.set(cf.id, [...calls]);
    }
  }

  httpRoutes.sort((a, b) => a.path.localeCompare(b.path));
  return { httpRoutes, edges, routeByFile, callsByFile };
}

function extractEventBusContracts(files: RawFileExtract[]): {
  events: EventBusContract[];
  edges: GraphEdge[];
  emittedByFile: Map<string, string[]>;
  listenedByFile: Map<string, string[]>;
} {
  const eventBusFile = files.find(
    (f) => f.id === "packages/server/src/watcher/EventBus.ts",
  );
  const knownEventTypes = new Set<string>();
  if (eventBusFile) {
    const typeRe = /type:\s*"([a-z0-9-]+)"/g;
    for (const m of eventBusFile.text.matchAll(typeRe)) {
      if (m[1]) knownEventTypes.add(m[1]);
    }
  }

  const eventMap = new Map<string, EventBusContract>();
  for (const ev of knownEventTypes) {
    eventMap.set(ev, { eventType: ev, emitters: [], listeners: [] });
  }

  const emittedByFile = new Map<string, string[]>();
  const listenedByFile = new Map<string, string[]>();

  const serverFiles = files.filter(
    (f) =>
      f.id.startsWith("packages/server/src/") &&
      f.id !== "packages/server/src/watcher/EventBus.ts",
  );

  for (const f of serverFiles) {
    const emitted = new Set<string>();
    const listened = new Set<string>();

    // Match emit({ type: "..." })
    const emitRe =
      /\.emit\s*\(\s*\{[\s\S]{0,160}?type:\s*["']([a-z0-9-]+)["']/g;
    for (const m of f.text.matchAll(emitRe)) {
      const ev = m[1];
      if (!ev || !knownEventTypes.has(ev)) continue;
      emitted.add(ev);
      const entry = eventMap.get(ev);
      if (entry && !entry.emitters.some((e) => e.file === f.id)) {
        entry.emitters.push({
          file: f.id,
          line: getLineNumber(f.text, m.index ?? 0),
        });
      }
    }

    // Match event.type === "..." or case "..."
    const listenRe =
      /(?:\.type\s*===\s*|case\s+|subscribe\s*\(\s*)["']([a-z0-9-]+)["']/g;
    for (const m of f.text.matchAll(listenRe)) {
      const ev = m[1];
      if (!ev || !knownEventTypes.has(ev)) continue;
      listened.add(ev);
      const entry = eventMap.get(ev);
      if (entry && !entry.listeners.some((l) => l.file === f.id)) {
        entry.listeners.push({
          file: f.id,
          line: getLineNumber(f.text, m.index ?? 0),
        });
      }
    }

    if (emitted.size > 0) emittedByFile.set(f.id, [...emitted]);
    if (listened.size > 0) listenedByFile.set(f.id, [...listened]);
  }

  const edges: GraphEdge[] = [];
  const edgeSet = new Set<string>();
  const events = [...eventMap.values()]
    .filter((e) => e.emitters.length > 0 || e.listeners.length > 0)
    .sort((a, b) => a.eventType.localeCompare(b.eventType));

  for (const ev of events) {
    for (const em of ev.emitters) {
      for (const li of ev.listeners) {
        if (em.file === li.file) continue;
        const key = `${em.file}->${li.file}`;
        if (edgeSet.has(key)) continue;
        edgeSet.add(key);
        edges.push({
          from: em.file,
          to: li.file,
          kind: "contract-event",
          label: ev.eventType,
        });
      }
    }
  }

  return { events, edges, emittedByFile, listenedByFile };
}

function extractStoreContracts(files: RawFileExtract[]): {
  stores: StoreContract[];
  storesByFile: Map<string, string[]>;
} {
  const definitions: Array<{
    id: string;
    name: string;
    location: string;
    authority: StoreContract["authority"];
    riskNote: string;
    writerPatterns: RegExp[];
    readerPatterns: RegExp[];
  }> = [
    {
      id: "store-claude-native",
      name: "Claude Code 原生会话 (JSONL)",
      location: "~/.claude/projects/",
      authority: "external-readonly",
      riskNote:
        "由 Claude CLI 持久化；Yep 仅只读解析与归档，禁止直接篡改活跃会话文件。",
      writerPatterns: [],
      readerPatterns: [/sessions\/reader\.ts$/, /projects\/scanner\.ts$/],
    },
    {
      id: "store-codex-native",
      name: "Codex 原生 Rollout & Manifest",
      location: "~/.codex/sessions/",
      authority: "external-readonly",
      riskNote:
        "Codex app-server 持 rollout 锁并在 exit 时释放；Yep 通过 reader/catalog 读取。",
      writerPatterns: [],
      readerPatterns: [
        /sessions\/codex-/,
        /codex-history\//,
        /projects\/codex-scanner\.ts$/,
      ],
    },
    {
      id: "store-agy-native",
      name: "Antigravity CLI (agy) SQLite & Brain",
      location: "~/.gemini/antigravity-cli/",
      authority: "external-readonly",
      riskNote:
        "只读红线！必须使用 readOnly 模式打开，普通 sqlite3 会触发 WAL checkpoint 污染 mtime。",
      writerPatterns: [],
      readerPatterns: [
        /sessions\/agy-/,
        /projects\/agy-scanner\.ts$/,
        /sdk\/providers\/agy/,
      ],
    },
    {
      id: "store-cursor-native",
      name: "Cursor App/CLI 会话 SQLite",
      location: "~/.cursor/acp-sessions/*/store.db",
      authority: "external-readonly",
      riskNote:
        "只读红线！必须只读打开，避免修改 store.db / -wal mtime 导致旧会话冲顶。",
      writerPatterns: [],
      readerPatterns: [
        /sessions\/cursor-/,
        /projects\/cursor-scanner\.ts$/,
        /sdk\/providers\/cursor/,
      ],
    },
    {
      id: "store-mcode-native",
      name: "MiniMax Code 共享会话存储",
      location: "~/.minimax/",
      authority: "external-readonly",
      riskNote: "CLI 与桌面 App 共用目录；Yep 严格只读，不得写入。",
      writerPatterns: [],
      readerPatterns: [/sessions\/mcode-/, /projects\/mcode-scanner\.ts$/],
    },
    {
      id: "store-dsh-native",
      name: "DeepSeek Harness zstd 帧日志",
      location: "~/.dsh/sessions/",
      authority: "external-readonly",
      riskNote:
        "原生 dsh CLI 写入 zstd 帧日志；Yep 仅通过 dsh-reader 只读解码。",
      writerPatterns: [],
      readerPatterns: [/sessions\/dsh-/, /projects\/dsh-scanner\.ts$/],
    },
    {
      id: "store-pi-native",
      name: "Pi Coding Agent 会话树",
      location: "~/.pi/agent/sessions/",
      authority: "external-readonly",
      riskNote: "由 pi CLI 管理原生树结构；Yep 只读解析并通过 RPC 驱动扩展。",
      writerPatterns: [],
      readerPatterns: [/sessions\/pi-/, /projects\/pi-scanner\.ts$/],
    },
    {
      id: "store-yep-metadata",
      name: "Yep 自有会话与项目元数据 (JSON)",
      location: "~/.yep-anywhere/session-metadata.json & project-metadata.json",
      authority: "yep-writable",
      riskNote:
        "须原子写盘并消除 fs.watch 自触发竞态；不要误当 provider transcript writer。",
      writerPatterns: [
        /metadata\/SessionMetadataService\.ts$/,
        /metadata\/ProjectMetadataService\.ts$/,
      ],
      readerPatterns: [
        /services\/SessionCommandService\.ts$/,
        /routes\/sessions\.ts$/,
      ],
    },
    {
      id: "store-yep-indexes",
      name: "Yep 摘要索引与全文搜索索引",
      location: "~/.yep-anywhere/indexes/",
      authority: "yep-writable",
      riskNote: "有界派生缓存；不得用全文索引替代实时运行态 ownership。",
      writerPatterns: [
        /indexes\/SessionIndexService\.ts$/,
        /indexes\/SessionContentIndexService\.ts$/,
      ],
      readerPatterns: [
        /routes\/global-sessions\.ts$/,
        /routes\/search\.ts$/,
        /routes\/inbox\.ts$/,
      ],
    },
    {
      id: "store-yep-notifications",
      name: "Yep 已读水位与推送状态",
      location: "~/.yep-anywhere/notifications.json & push-subscriptions.json",
      authority: "yep-writable",
      riskNote: "跨设备同步已读状态；需保证磁盘同步与原子写盘保护。",
      writerPatterns: [
        /notifications\/NotificationService\.ts$/,
        /push\/PushService\.ts$/,
      ],
      readerPatterns: [/push\/PushNotifier\.ts$/, /routes\/inbox\.ts$/],
    },
    {
      id: "store-display-cache",
      name: "SessionDisplay 内存投影与工具详情缓存",
      location: "内存态 (按 30s 空闲回收)",
      authority: "ephemeral-cache",
      riskNote:
        "有界派生视图；排查显示异常需与原生历史和 runtime journal 逐层比对。",
      writerPatterns: [/display\/SessionDisplayService\.ts$/],
      readerPatterns: [
        /routes\/session-display\.ts$/,
        /routes\/ws-handlers\.ts$/,
      ],
    },
  ];

  const storesByFile = new Map<string, string[]>();
  const stores: StoreContract[] = definitions.map((def) => {
    const writers: string[] = [];
    const readers: string[] = [];
    for (const f of files) {
      if (def.writerPatterns.some((re) => re.test(f.id))) {
        writers.push(f.id);
        const list = storesByFile.get(f.id) ?? [];
        if (!list.includes(def.name)) list.push(def.name);
        storesByFile.set(f.id, list);
      }
      if (def.readerPatterns.some((re) => re.test(f.id))) {
        readers.push(f.id);
        const list = storesByFile.get(f.id) ?? [];
        if (!list.includes(def.name)) list.push(def.name);
        storesByFile.set(f.id, list);
      }
    }
    return {
      id: def.id,
      name: def.name,
      location: def.location,
      authority: def.authority,
      riskNote: def.riskNote,
      writers,
      readers,
    };
  });

  return { stores, storesByFile };
}

function extractProviderMatrix(
  rootDir: string,
  files: RawFileExtract[],
): ProviderAspectRow[] {
  const specs: Array<{
    providerId: string;
    displayName: string;
    status: ProviderAspectRow["status"];
    protocol: string;
    adapterRe: RegExp;
    readerRe: RegExp;
    scannerRe: RegExp;
    clientRe: RegExp;
    sharedRe: RegExp;
    resourceRe: RegExp;
    sideRe: RegExp;
    smokePrefix: string;
    expectResource?: boolean;
  }> = [
    {
      providerId: "codex",
      displayName: "Codex (OpenAI)",
      status: "active",
      protocol: "app-server JSON-RPC + 4510 Bridge",
      adapterRe: /sdk\/providers\/codex(?!-oss).*\.ts$|codex-bridge\//,
      readerRe: /sessions\/codex-.*\.ts$|codex-history\//,
      scannerRe: /projects\/codex-scanner\.ts$/,
      clientRe: /client\/src\/providers\/implementations\/CodexProvider\.ts$/,
      sharedRe: /shared\/src\/codex-schema\//,
      resourceRe: /server\/resources\/codex-model-proxy\//,
      sideRe: /side-conversations\/.*codex/i,
      smokePrefix: "smoke-codex-",
      expectResource: true,
    },
    {
      providerId: "agy",
      displayName: "Antigravity CLI (agy)",
      status: "active",
      protocol: "ACP + 热 Language Server 池",
      adapterRe: /sdk\/providers\/agy.*\.ts$/,
      readerRe: /sessions\/agy-.*\.ts$/,
      scannerRe: /projects\/agy-scanner\.ts$/,
      clientRe: /client\/src\/providers\/implementations\/AgyProvider\.ts$/,
      sharedRe: /shared\/src\/.*agy/i,
      resourceRe: /server\/resources\/.*agy/i,
      sideRe: /side-conversations\/agy.*\.ts$/,
      smokePrefix: "smoke-agy-",
    },
    {
      providerId: "pi",
      displayName: "Pi Coding Agent",
      status: "active",
      protocol: "pi --mode rpc + Yep Extension",
      adapterRe: /sdk\/providers\/pi.*\.ts$/,
      readerRe: /sessions\/pi-.*\.ts$/,
      scannerRe: /projects\/pi-scanner\.ts$/,
      clientRe: /client\/src\/providers\/implementations\/PiProvider\.ts$/,
      sharedRe: /shared\/src\/pi-schema\//,
      resourceRe: /server\/resources\/pi-.*\.mjs$/,
      sideRe: /side-conversations\/.*pi/i,
      smokePrefix: "smoke-pi-",
      expectResource: true,
    },
    {
      providerId: "dsh",
      displayName: "DeepSeek Harness (dsh)",
      status: "active",
      protocol: "dsh --profile sdk --patch + Bridge",
      adapterRe: /sdk\/providers\/dsh.*\.ts$/,
      readerRe: /sessions\/dsh-.*\.ts$/,
      scannerRe: /projects\/dsh-scanner\.ts$/,
      clientRe: /client\/src\/providers\/implementations\/DshProvider\.ts$/,
      sharedRe: /shared\/src\/.*dsh/i,
      resourceRe: /server\/resources\/dsh-yep-bridge\.mjs$/,
      sideRe: /side-conversations\/.*dsh/i,
      smokePrefix: "smoke-dsh-",
      expectResource: true,
    },
    {
      providerId: "mcode",
      displayName: "MiniMax Code (mcode)",
      status: "active",
      protocol: "mcode acp + ~/.minimax 只读",
      adapterRe: /sdk\/providers\/mcode.*\.ts$/,
      readerRe: /sessions\/mcode-.*\.ts$/,
      scannerRe: /projects\/mcode-scanner\.ts$/,
      clientRe: /client\/src\/providers\/implementations\/McodeProvider\.ts$/,
      sharedRe: /shared\/src\/.*mcode/i,
      resourceRe: /server\/resources\/.*mcode/i,
      sideRe: /side-conversations\/.*mcode/i,
      smokePrefix: "smoke-mcode-",
    },
    {
      providerId: "cursor",
      displayName: "Cursor Agent",
      status: "active",
      protocol: "Cursor CLI / App 会话接管",
      adapterRe: /sdk\/providers\/cursor.*\.ts$/,
      readerRe: /sessions\/cursor-.*\.ts$/,
      scannerRe: /projects\/cursor-scanner\.ts$/,
      clientRe: /client\/src\/providers\/implementations\/CursorProvider\.ts$/,
      sharedRe: /shared\/src\/.*cursor/i,
      resourceRe: /server\/resources\/.*cursor/i,
      sideRe: /side-conversations\/.*cursor/i,
      smokePrefix: "smoke-cursor-",
    },
    {
      providerId: "gemini-acp",
      displayName: "Gemini CLI (ACP)",
      status: "active",
      protocol: "gemini --experimental-acp",
      adapterRe: /sdk\/providers\/gemini.*\.ts$/,
      readerRe: /sessions\/gemini-.*\.ts$/,
      scannerRe: /projects\/gemini-scanner\.ts$/,
      clientRe:
        /client\/src\/providers\/implementations\/Gemini.*Provider\.ts$/,
      sharedRe: /shared\/src\/gemini-schema\//,
      resourceRe: /server\/resources\/.*gemini/i,
      sideRe: /side-conversations\/.*gemini/i,
      smokePrefix: "smoke-gemini-",
    },
    {
      providerId: "claude",
      displayName: "Claude Code (历史兼容)",
      status: "legacy-readonly",
      protocol: "Agent SDK (历史只读保留)",
      adapterRe: /sdk\/providers\/claude.*\.ts$/,
      readerRe: /sessions\/reader\.ts$/,
      scannerRe: /projects\/scanner\.ts$/,
      clientRe: /client\/src\/providers\/implementations\/ClaudeProvider\.ts$/,
      sharedRe: /shared\/src\/claude-sdk-schema\//,
      resourceRe: /server\/resources\/.*claude/i,
      sideRe: /side-conversations\/.*claude/i,
      smokePrefix: "smoke-claude-",
    },
  ];

  const scriptsDir = resolve(rootDir, "scripts");
  const allScripts = existsSync(scriptsDir) ? readdirSync(scriptsDir) : [];

  return specs.map((spec) => {
    const pick = (re: RegExp) =>
      files.filter((f) => re.test(f.id)).map((f) => f.id);
    const serverAdapter = pick(spec.adapterRe);
    const sessionReader = pick(spec.readerRe);
    const projectScanner = pick(spec.scannerRe);
    const clientRegistry = pick(spec.clientRe);
    const sharedSchema = pick(spec.sharedRe);
    const runtimeResources = pick(spec.resourceRe);
    const sideConversation = pick(spec.sideRe);
    const smokeScripts = allScripts
      .filter((s) => s.startsWith(spec.smokePrefix))
      .map((s) => `scripts/${s}`);

    const missingAspects: string[] = [];
    if (serverAdapter.length === 0) missingAspects.push("serverAdapter");
    if (sessionReader.length === 0) missingAspects.push("sessionReader");
    if (projectScanner.length === 0) missingAspects.push("projectScanner");
    if (clientRegistry.length === 0) missingAspects.push("clientRegistry");
    if (spec.expectResource && runtimeResources.length === 0) {
      missingAspects.push("runtimeResources");
    }
    if (spec.status === "active" && smokeScripts.length === 0) {
      missingAspects.push("smokeScript");
    }

    return {
      providerId: spec.providerId,
      displayName: spec.displayName,
      status: spec.status,
      protocol: spec.protocol,
      serverAdapter,
      sessionReader,
      projectScanner,
      clientRegistry,
      sharedSchema,
      runtimeResources,
      sideConversation,
      smokeScripts,
      missingAspects,
    };
  });
}

export function extractContracts(
  rootDir: string,
  files: RawFileExtract[],
): ContractExtractionResult {
  const {
    httpRoutes,
    edges: httpEdges,
    routeByFile,
    callsByFile,
  } = extractHttpContracts(files);
  const {
    events,
    edges: eventEdges,
    emittedByFile,
    listenedByFile,
  } = extractEventBusContracts(files);
  const { stores, storesByFile } = extractStoreContracts(files);
  const providers = extractProviderMatrix(rootDir, files);

  const fileContracts = new Map<
    string,
    {
      httpRoutes: string[];
      httpCalls: string[];
      eventsEmitted: string[];
      eventsListened: string[];
      storesAccessed: string[];
    }
  >();

  for (const f of files) {
    fileContracts.set(f.id, {
      httpRoutes: routeByFile.get(f.id) ?? [],
      httpCalls: callsByFile.get(f.id) ?? [],
      eventsEmitted: emittedByFile.get(f.id) ?? [],
      eventsListened: listenedByFile.get(f.id) ?? [],
      storesAccessed: storesByFile.get(f.id) ?? [],
    });
  }

  return {
    httpRoutes,
    events,
    stores,
    providers,
    contractEdges: [...httpEdges, ...eventEdges],
    fileContracts,
  };
}
