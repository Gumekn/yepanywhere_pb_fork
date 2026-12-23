import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
// @ts-expect-error runtime-reload-classifier is a plain ESM JS module
import { classifyChangedFile } from "../runtime-reload-classifier.js";
import {
  analyzeHealth,
  computeDomainEdges,
  isEntryFile,
} from "./analyze-health.js";
import { extractAstGraph } from "./extract-ast.js";
import { extractContracts } from "./extract-contracts.js";
import { extractGitSignals } from "./extract-git.js";
import { renderDashboardHtml } from "./render-dashboard.js";
import {
  DOMAIN_TEMPLATES,
  classifyDomain,
  getFolderKey,
  inferFileSemantic,
  resolveFolderSemantic,
} from "./semantics.js";
import type {
  CodeGraph,
  DomainInfo,
  FileNode,
  FolderInfo,
  HotApplyTier,
} from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "../..");
const OUT_DIR = resolve(ROOT_DIR, ".yep-graph");

function writeSqliteGraph(dbPath: string, graph: CodeGraph): void {
  rmSync(dbPath, { force: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE files (
      id TEXT PRIMARY KEY,
      package_name TEXT,
      folder TEXT,
      domain_id TEXT,
      loc INTEGER,
      hot_apply_tier TEXT,
      summary TEXT,
      key_logic TEXT,
      semantic_source TEXT,
      imports_count INTEGER,
      imported_by_count INTEGER,
      churn_90d INTEGER,
      bugfix_90d INTEGER,
      exports_json TEXT,
      tests_json TEXT
    );
    CREATE TABLE edges (
      from_file TEXT,
      to_file TEXT,
      kind TEXT,
      label TEXT
    );
    CREATE TABLE http_routes (
      method TEXT,
      path TEXT,
      server_file TEXT,
      line INTEGER,
      callers_json TEXT
    );
    CREATE TABLE events (
      event_type TEXT PRIMARY KEY,
      emitters_json TEXT,
      listeners_json TEXT
    );
    CREATE INDEX idx_edges_from ON edges(from_file);
    CREATE INDEX idx_edges_to ON edges(to_file);
    CREATE INDEX idx_files_domain ON files(domain_id);
    CREATE INDEX idx_files_folder ON files(folder);
  `);

  const insMeta = db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)");
  insMeta.run("meta", JSON.stringify(graph.meta));
  insMeta.run("domains", JSON.stringify(graph.domains));
  insMeta.run("providers", JSON.stringify(graph.providers));
  insMeta.run("health", JSON.stringify(graph.health));

  const insFile = db.prepare(`
    INSERT INTO files (
      id, package_name, folder, domain_id, loc, hot_apply_tier,
      summary, key_logic, semantic_source, imports_count, imported_by_count,
      churn_90d, bugfix_90d, exports_json, tests_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const f of graph.files) {
    insFile.run(
      f.id,
      f.packageName,
      f.folder,
      f.domainId,
      f.loc,
      f.hotApplyTier,
      f.summary,
      f.keyLogic,
      f.semanticSource,
      f.importsCount,
      f.importedByCount,
      f.churn90d,
      f.bugfix90d,
      JSON.stringify(f.exports),
      JSON.stringify(f.testFiles),
    );
  }

  const insEdge = db.prepare(
    "INSERT INTO edges (from_file, to_file, kind, label) VALUES (?, ?, ?, ?)",
  );
  for (const e of graph.edges) {
    insEdge.run(e.from, e.to, e.kind, e.label ?? null);
  }

  const insRoute = db.prepare(
    "INSERT INTO http_routes (method, path, server_file, line, callers_json) VALUES (?, ?, ?, ?, ?)",
  );
  for (const r of graph.contracts.httpRoutes) {
    insRoute.run(
      r.method,
      r.path,
      r.serverFile,
      r.line,
      JSON.stringify(r.clientCallers),
    );
  }

  const insEvent = db.prepare(
    "INSERT INTO events (event_type, emitters_json, listeners_json) VALUES (?, ?, ?)",
  );
  for (const ev of graph.contracts.events) {
    insEvent.run(
      ev.eventType,
      JSON.stringify(ev.emitters),
      JSON.stringify(ev.listeners),
    );
  }

  db.close();
}

export function buildCodeGraph(rootDir = ROOT_DIR): CodeGraph {
  const startedAt = Date.now();

  const ast = extractAstGraph(rootDir);
  const knownIds = new Set(ast.files.map((f) => f.id));
  const contracts = extractContracts(rootDir, ast.files);
  const git = extractGitSignals(rootDir, knownIds);

  const allEdges = [...ast.edges, ...contracts.contractEdges];

  // Precompute degrees
  const inCount = new Map<string, number>();
  const outCount = new Map<string, number>();
  const rtInCount = new Map<string, number>();
  const rtOutCount = new Map<string, number>();

  for (const e of allEdges) {
    outCount.set(e.from, (outCount.get(e.from) ?? 0) + 1);
    inCount.set(e.to, (inCount.get(e.to) ?? 0) + 1);
    if (e.kind === "runtime-import") {
      rtOutCount.set(e.from, (rtOutCount.get(e.from) ?? 0) + 1);
      rtInCount.set(e.to, (rtInCount.get(e.to) ?? 0) + 1);
    }
  }

  // Build FileNodes
  const fileNodes: FileNode[] = ast.files.map((raw) => {
    const folder = getFolderKey(raw.id);
    const domainId = classifyDomain(raw.id);
    const folderSem = resolveFolderSemantic(folder);
    const fc = contracts.fileContracts.get(raw.id) ?? {
      httpRoutes: [],
      httpCalls: [],
      eventsEmitted: [],
      eventsListened: [],
      storesAccessed: [],
    };
    const fileSem = inferFileSemantic({
      filePath: raw.id,
      folderSummary: folderSem.summary,
      jsdocSummary: raw.jsdocSummary,
      exportNames: raw.exports.map((e) => e.name),
      httpRoutes: fc.httpRoutes,
      eventsEmitted: fc.eventsEmitted,
      eventsListened: fc.eventsListened,
    });
    const tier = classifyChangedFile(raw.id) as HotApplyTier;

    return {
      id: raw.id,
      packageName: raw.packageName,
      folder,
      domainId,
      loc: raw.loc,
      sizeBytes: raw.sizeBytes,
      isGenerated: raw.isGenerated,
      isEntry: isEntryFile(raw.id),
      hotApplyTier: tier,
      summary: fileSem.summary,
      keyLogic: fileSem.keyLogic,
      semanticSource: fileSem.source,
      jsdocSummary: raw.jsdocSummary,
      exports: raw.exports,
      importsCount: outCount.get(raw.id) ?? 0,
      importedByCount: inCount.get(raw.id) ?? 0,
      runtimeImportsCount: rtOutCount.get(raw.id) ?? 0,
      runtimeImportedByCount: rtInCount.get(raw.id) ?? 0,
      testFiles: ast.testMap.get(raw.id) ?? [],
      churn90d: git.churn90d.get(raw.id) ?? 0,
      bugfix90d: git.bugfix90d.get(raw.id) ?? 0,
      lastModified: git.lastModified.get(raw.id),
      coChanges: git.coChanges.get(raw.id) ?? [],
      contracts: fc,
    };
  });

  // Aggregate Folders
  const folderMap = new Map<string, FileNode[]>();
  for (const f of fileNodes) {
    const list = folderMap.get(f.folder) ?? [];
    list.push(f);
    folderMap.set(f.folder, list);
  }

  const folders: FolderInfo[] = [...folderMap.entries()]
    .map(([path, list]) => {
      const sem = resolveFolderSemantic(path);
      const testSet = new Set<string>();
      for (const f of list) {
        for (const t of f.testFiles) testSet.add(t);
      }
      const sorted = [...list].sort((a, b) => b.loc - a.loc);
      return {
        path,
        domainId: sorted[0]?.domainId ?? classifyDomain(path),
        title: sem.title,
        summary: sem.summary,
        keyLogic: sem.keyLogic,
        semanticSource: sem.source,
        fileCount: list.length,
        loc: list.reduce((s, f) => s + f.loc, 0),
        testFileCount: testSet.size,
        topFiles: sorted.slice(0, 5).map((f) => f.id),
      };
    })
    .sort((a, b) => b.loc - a.loc);

  // Aggregate Domains
  const domains: DomainInfo[] = DOMAIN_TEMPLATES.map((tpl) => {
    const list = fileNodes.filter((f) => f.domainId === tpl.id);
    const tiers: Record<HotApplyTier, number> = {
      client: 0,
      shell: 0,
      runtime: 0,
      shared: 0,
      ignored: 0,
    };
    for (const f of list) tiers[f.hotApplyTier]++;
    const domainFolders = folders
      .filter((fld) => fld.domainId === tpl.id)
      .map((fld) => fld.path);
    const entries = list
      .filter((f) => f.isEntry || f.importedByCount >= 10)
      .sort((a, b) => b.importedByCount - a.importedByCount)
      .slice(0, 6)
      .map((f) => f.id);
    return {
      ...tpl,
      fileCount: list.length,
      loc: list.reduce((s, f) => s + f.loc, 0),
      folders: domainFolders,
      entryFiles: entries,
      tiers,
    };
  });

  const domainEdges = computeDomainEdges(fileNodes, allEdges);
  const health = analyzeHealth({
    rawFiles: ast.files,
    fileNodes,
    edges: allEdges,
    projectMapDrift: git.projectMapDrift,
  });

  const buildDurationMs = Date.now() - startedAt;
  const totalLoc = fileNodes.reduce((s, f) => s + f.loc, 0);

  return {
    meta: {
      schemaVersion: 1,
      projectName: "yep-anywhere",
      generatedAt: new Date().toISOString(),
      gitCommit: git.gitCommit,
      gitShortCommit: git.gitShortCommit,
      gitBranch: git.gitBranch,
      gitDirtyFiles: git.gitDirtyFiles,
      nodeVersion: process.version,
      buildDurationMs,
      stats: {
        totalSourceFiles: fileNodes.filter((f) => !f.isGenerated).length,
        generatedCollapsedFiles: ast.generatedCollapsedFiles,
        totalLoc,
        totalTestFiles: ast.totalTestFiles,
        totalDomains: domains.length,
        totalFolders: folders.length,
        totalEdges: allEdges.length,
        httpRoutesCount: contracts.httpRoutes.length,
        eventTypesCount: contracts.events.length,
      },
    },
    domains,
    domainEdges,
    folders,
    files: fileNodes,
    edges: allEdges,
    contracts: {
      httpRoutes: contracts.httpRoutes,
      events: contracts.events,
      stores: contracts.stores,
    },
    providers: contracts.providers,
    health,
  };
}

function main(): void {
  const graph = buildCodeGraph(ROOT_DIR);
  mkdirSync(OUT_DIR, { recursive: true });

  const jsonPath = resolve(OUT_DIR, "graph.json");
  const sqlitePath = resolve(OUT_DIR, "graph.sqlite");
  const htmlPath = resolve(OUT_DIR, "dashboard.html");

  writeFileSync(jsonPath, JSON.stringify(graph, null, 2), "utf8");
  writeSqliteGraph(sqlitePath, graph);
  writeFileSync(htmlPath, renderDashboardHtml(graph), "utf8");

  const s = graph.meta.stats;
  console.log(`\n[yep-code-graph] 构建完成 (${graph.meta.buildDurationMs}ms)`);
  console.log(
    `  基线: ${graph.meta.gitBranch}@${graph.meta.gitShortCommit} | 源码: ${s.totalSourceFiles} 文件 (${s.totalLoc.toLocaleString()} LOC, 折叠 ${s.generatedCollapsedFiles} 生成文件)`,
  );
  console.log(
    `  图谱: ${s.totalDomains} 板块 / ${s.totalFolders} 目录 / ${s.totalEdges} 边 | HTTP 路由 ${s.httpRoutesCount} 条 | EventBus 事件 ${s.eventTypesCount} 类`,
  );
  console.log(
    `  体检: 巨石文件 ${graph.health.godFiles.length} | 冗余候选 ${graph.health.redundancyCandidates.length} | hot-apply 分类漂移 ${graph.health.classifierDrifts.length} | 运行时环 ${graph.health.runtimeCycles.length} | project-map 落后 ${graph.health.projectMapDrift.commitsBehind} commits`,
  );
  console.log("  产物:");
  console.log(`    - JSON:      ${jsonPath}`);
  console.log(`    - SQLite:    ${sqlitePath}`);
  console.log(`    - 控制面板:   ${htmlPath}`);
  console.log("  打开面板: open .yep-graph/dashboard.html\n");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
