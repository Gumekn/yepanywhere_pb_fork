import type { RawFileExtract } from "./extract-ast.js";
import { analyzeGodFileClusters } from "./extract-ast.js";
import { classifyDomain } from "./semantics.js";
import type {
  ClassifierDriftItem,
  FileNode,
  GodFileCluster,
  GraphEdge,
  HealthReport,
  HotApplyTier,
  RedundancyCandidate,
} from "./types.js";

const ENTRY_FILES = new Set<string>([
  "packages/server/src/index.ts",
  "packages/server/src/cli.ts",
  "packages/server/src/app.ts",
  "packages/client/src/main.tsx",
  "packages/client/src/App.tsx",
  "packages/client/src/vite-env.d.ts",
  "packages/shared/src/index.ts",
  "packages/desktop/src/main.tsx",
  "packages/desktop/src/App.tsx",
  "packages/mobile/src/main.tsx",
]);

/**
 * Dual-path or intentionally retained files documented in docs/project-map/consolidation.md
 * that must not be blindly deleted as "redundant".
 */
const PROTECTED_DUAL_PATHS: Array<{ pattern: RegExp; note: string }> = [
  {
    pattern: /ContentBlockRenderer\.tsx$/,
    note: "受保护双轨路径：history=legacy 与嵌套 transcript 仍使用 ContentBlockRenderer（见 consolidation.md）",
  },
  {
    pattern: /ThinkingRenderer\.tsx$|ThinkingBlock\.tsx$/,
    note: "受保护双轨路径：ThinkingBlock（按需拉取）与 ThinkingRenderer（整段渲染）契约不同",
  },
  {
    pattern: /GitStatusPage\.tsx$/,
    note: "导出 GitStatusContent 供 SourceControlSettings 复用，非死路由（见 findings.md C5）",
  },
  {
    pattern: /packages\/server\/resources\//,
    note: "运行期由子进程按磁盘路径动态加载（dsh/pi/codex-model-proxy），不在静态 TS import 图中",
  },
  {
    pattern: /packages\/server\/src\/sdk\/providers\/(claude|gemini)\.ts$/,
    note: "历史兼容保留：用于旧会话回放或别名兼容",
  },
  {
    pattern: /packages\/shared\/src\/index\.ts$/,
    note: "Workspace 公共出口 barrel 文件",
  },
  {
    pattern: /\.d\.ts$/,
    note: "TypeScript 全局环境类型声明文件（由 tsconfig 自动加载，无需显式 import）",
  },
  {
    pattern: /packages\/server\/src\/sdk\/mock\.ts$/,
    note: "测试专用 Mock SDK 适配层（被多组服务端测试引用）",
  },
  {
    pattern: /\/index\.ts$|\/index\.tsx$/,
    note: "模块聚合导出入口",
  },
];

function detectCycles(
  fileIds: string[],
  runtimeAdj: Map<string, string[]>,
  maxCycles = 30,
): string[][] {
  const done = new Set<string>();
  const active: string[] = [];
  const activeSet = new Set<string>();
  const cycles: string[][] = [];
  const seenSig = new Set<string>();

  const visit = (node: string) => {
    if (cycles.length >= maxCycles) return;
    if (activeSet.has(node)) {
      const idx = active.indexOf(node);
      const cyc = [...active.slice(idx), node];
      const sig = [...cyc.slice(0, -1)].sort().join("|");
      if (!seenSig.has(sig)) {
        seenSig.add(sig);
        cycles.push(cyc);
      }
      return;
    }
    if (done.has(node)) return;
    active.push(node);
    activeSet.add(node);
    for (const next of runtimeAdj.get(node) ?? []) {
      visit(next);
    }
    active.pop();
    activeSet.delete(node);
    done.add(node);
  };

  for (const id of fileIds) {
    if (cycles.length >= maxCycles) break;
    visit(id);
  }
  return cycles;
}

function collectReachable(
  roots: string[],
  adj: Map<string, string[]>,
): Set<string> {
  const visited = new Set<string>();
  const stack = [...roots];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || visited.has(cur)) continue;
    visited.add(cur);
    for (const nxt of adj.get(cur) ?? []) {
      if (!visited.has(nxt)) stack.push(nxt);
    }
  }
  return visited;
}

export function analyzeHealth(params: {
  rawFiles: RawFileExtract[];
  fileNodes: FileNode[];
  edges: GraphEdge[];
  projectMapDrift: HealthReport["projectMapDrift"];
}): HealthReport {
  const { rawFiles, fileNodes, edges, projectMapDrift } = params;
  const rawMap = new Map(rawFiles.map((f) => [f.id, f]));
  const nodeMap = new Map(fileNodes.map((f) => [f.id, f]));

  const runtimeAdj = new Map<string, string[]>();
  const allAdj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const f of fileNodes) {
    runtimeAdj.set(f.id, []);
    allAdj.set(f.id, []);
    inDegree.set(f.id, 0);
  }

  for (const e of edges) {
    if (e.kind === "runtime-import") {
      runtimeAdj.get(e.from)?.push(e.to);
    }
    allAdj.get(e.from)?.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  // 1. God Files (>= 1500 LOC) with internal symbol clusters
  const godFiles: GodFileCluster[] = fileNodes
    .filter((f) => !f.isGenerated && f.loc >= 1500)
    .sort((a, b) => b.loc - a.loc)
    .slice(0, 20)
    .map((f) => {
      const raw = rawMap.get(f.id);
      return raw
        ? analyzeGodFileClusters(raw, f.domainId, f.summary)
        : {
            file: f.id,
            loc: f.loc,
            domainId: f.domainId,
            summary: f.summary,
            functionCount: 0,
            clusters: [],
          };
    });

  // 2. Reachability from true entry points + contract roots
  const roots: string[] = [];
  for (const f of fileNodes) {
    if (
      ENTRY_FILES.has(f.id) ||
      f.id.startsWith("packages/server/resources/") ||
      f.contracts.httpRoutes.length > 0 ||
      f.id.endsWith("vite-env.d.ts") ||
      f.id.startsWith("packages/desktop/src/") ||
      f.id.startsWith("packages/mobile/src/")
    ) {
      roots.push(f.id);
    }
  }
  const reachable = collectReachable(roots, allAdj);

  const redundancyCandidates: RedundancyCandidate[] = [];
  const protectedDualPaths: RedundancyCandidate[] = [];

  for (const f of fileNodes) {
    if (f.isGenerated) continue;
    const prot = PROTECTED_DUAL_PATHS.find((p) => p.pattern.test(f.id));
    if (prot && f.id.includes("ContentBlockRenderer")) {
      protectedDualPaths.push({
        file: f.id,
        loc: f.loc,
        domainId: f.domainId,
        reason: "双轨渲染保留路径（不可直接合并或删除）",
        confidence: "protected",
        protectionNote: prot.note,
      });
    }

    const inDeg = inDegree.get(f.id) ?? 0;
    if (inDeg === 0 && !reachable.has(f.id)) {
      if (prot) {
        protectedDualPaths.push({
          file: f.id,
          loc: f.loc,
          domainId: f.domainId,
          reason: "静态入度为 0，但属于已知受保护入口或动态加载路径",
          confidence: "protected",
          protectionNote: prot.note,
        });
      } else {
        const hasTests = f.testFiles.length > 0;
        redundancyCandidates.push({
          file: f.id,
          loc: f.loc,
          domainId: f.domainId,
          reason: hasTests
            ? `生产代码静态入度为 0（仅被 ${f.testFiles.length} 个测试文件引用），疑似遗留或可移除`
            : "生产代码与测试入度均为 0，且无 HTTP/EventBus 契约挂接，高置信度孤立文件候选",
          confidence: hasTests ? "medium" : "high",
        });
      }
    }
  }

  redundancyCandidates.sort((a, b) => {
    if (a.confidence !== b.confidence) {
      return a.confidence === "high" ? -1 : 1;
    }
    return b.loc - a.loc;
  });

  // 3. Static runtime import cycles
  const runtimeCycles = detectCycles(
    fileNodes.filter((f) => !f.isGenerated).map((f) => f.id),
    runtimeAdj,
  );

  // 4. runtime-reload-classifier.js drift check:
  // Any file transitively imported (runtime) by runtime/control-server.ts or
  // supervisor/Supervisor.ts actually runs inside the external runtime process!
  const runtimeEntryRoots = [
    "packages/server/src/runtime/control-server.ts",
    "packages/server/src/runtime/run-agent-runtime.ts",
    "packages/server/src/supervisor/Supervisor.ts",
  ].filter((id) => nodeMap.has(id));

  const runtimeReachable = collectReachable(runtimeEntryRoots, runtimeAdj);
  const classifierDrifts: ClassifierDriftItem[] = [];

  for (const id of runtimeReachable) {
    const node = nodeMap.get(id);
    if (!node || node.isGenerated) continue;
    if (node.hotApplyTier === "shell") {
      classifierDrifts.push({
        file: id,
        declaredTier: node.hotApplyTier,
        graphDerivedTier: "shared",
        reason:
          "runtime-reload-classifier.js 将其判为 shell，但外部 runtime 控制面/Supervisor 在运行时传递导入了它（实际应归为 shared/runtime 档）",
      });
    }
  }
  classifierDrifts.sort((a, b) => a.file.localeCompare(b.file));

  return {
    godFiles,
    redundancyCandidates: redundancyCandidates.slice(0, 60),
    protectedDualPaths,
    runtimeCycles,
    classifierDrifts: classifierDrifts.slice(0, 60),
    projectMapDrift,
  };
}

export function isEntryFile(filePath: string): boolean {
  return ENTRY_FILES.has(filePath);
}

export function computeDomainEdges(fileNodes: FileNode[], edges: GraphEdge[]) {
  const fileDomain = new Map(fileNodes.map((f) => [f.id, f.domainId]));
  const map = new Map<
    string,
    {
      from: string;
      to: string;
      runtimeCount: number;
      typeCount: number;
      contractCount: number;
    }
  >();

  for (const e of edges) {
    const fd = fileDomain.get(e.from) ?? classifyDomain(e.from);
    const td = fileDomain.get(e.to) ?? classifyDomain(e.to);
    if (fd === td) continue;
    const key = `${fd}->${td}`;
    const cur = map.get(key) ?? {
      from: fd,
      to: td,
      runtimeCount: 0,
      typeCount: 0,
      contractCount: 0,
    };
    if (e.kind === "runtime-import") cur.runtimeCount++;
    else if (e.kind === "type-import") cur.typeCount++;
    else cur.contractCount++;
    map.set(key, cur);
  }

  return [...map.values()].sort(
    (a, b) =>
      b.runtimeCount + b.contractCount - (a.runtimeCount + a.contractCount),
  );
}
