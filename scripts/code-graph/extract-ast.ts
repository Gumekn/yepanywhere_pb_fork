import { type Dirent, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import ts from "typescript";
import type { ExportedSymbol, GodFileCluster, GraphEdge } from "./types.js";

const SOURCE_EXT = /\.[cm]?[jt]sx?$/;
const TEST_PATTERN =
  /(?:^|\/)(?:test|tests|__tests__|__mocks__|e2e)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/;
const GENERATED_PREFIX = "packages/server/src/sdk/providers/codex-protocol/";

export interface RawFileExtract {
  id: string;
  packageName: string;
  loc: number;
  sizeBytes: number;
  text: string;
  jsdocSummary?: string;
  exports: ExportedSymbol[];
  imports: Array<{ target: string; isTypeOnly: boolean }>;
  isGenerated: boolean;
}

export interface AstExtractionResult {
  files: RawFileExtract[];
  edges: GraphEdge[];
  testMap: Map<string, string[]>;
  generatedCollapsedFiles: number;
  totalTestFiles: number;
}

function walkFiles(
  rootDir: string,
  absDir: string,
  includeTests: boolean,
  out: string[],
): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === "target" ||
      entry.name === "build" ||
      entry.name === ".gradle"
    ) {
      continue;
    }
    const abs = resolve(absDir, entry.name);
    const rel = relative(rootDir, abs).replaceAll("\\", "/");
    if (entry.isDirectory()) {
      walkFiles(rootDir, abs, includeTests, out);
    } else if (entry.isFile() && SOURCE_EXT.test(rel)) {
      const isTest = TEST_PATTERN.test(rel);
      if (includeTests ? isTest : !isTest) {
        out.push(rel);
      }
    }
  }
}

export function resolveModuleSpecifier(
  rootDir: string,
  fromFile: string,
  specifier: string,
  knownFiles: Set<string>,
): string | undefined {
  let baseAbs: string;
  if (specifier.startsWith(".")) {
    baseAbs = resolve(rootDir, dirname(fromFile), specifier);
  } else if (
    fromFile.startsWith("packages/server/") &&
    specifier.startsWith("@/")
  ) {
    baseAbs = resolve(rootDir, "packages/server/src", specifier.slice(2));
  } else if (/^@yep-anywhere\/(client|server|shared)(?:\/|$)/.test(specifier)) {
    const [pkg, ...rest] = specifier.slice("@yep-anywhere/".length).split("/");
    baseAbs =
      rest.length > 0
        ? resolve(rootDir, "packages", pkg ?? "", "src", ...rest)
        : resolve(rootDir, "packages", pkg ?? "", "src", "index.ts");
  } else {
    return undefined;
  }

  const base = relative(rootDir, baseAbs).replaceAll("\\", "/");
  if (base.startsWith(GENERATED_PREFIX)) {
    return "packages/server/src/sdk/providers/codex-protocol/index.ts";
  }

  const strippedJs = base.replace(/\.[cm]?js$/, "");
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
    `${strippedJs}.ts`,
    `${strippedJs}.tsx`,
    `${strippedJs}.mjs`,
    `${strippedJs}/index.ts`,
    `${strippedJs}/index.tsx`,
  ];
  return candidates.find((c) => knownFiles.has(c));
}

function extractLeadingComment(text: string): string | undefined {
  const trimmed = text.trimStart();
  const blockMatch = trimmed.match(/^\/\*\*([\s\S]*?)\*\//);
  if (blockMatch?.[1]) {
    const lines = blockMatch[1]
      .split("\n")
      .map((l) => l.replace(/^\s*\*\s?/, "").trim())
      .filter((l) => l.length > 0 && !l.startsWith("@"));
    if (lines.length > 0) {
      const joined = lines.slice(0, 2).join(" ");
      return joined.length > 160 ? `${joined.slice(0, 157)}...` : joined;
    }
  }
  const lineMatch = trimmed.match(/^(?:\/\/[^\n]*\n){1,3}/);
  if (lineMatch?.[0]) {
    const lines = lineMatch[0]
      .split("\n")
      .map((l) => l.replace(/^\/\/\s?/, "").trim())
      .filter(
        (l) =>
          l.length > 0 &&
          !l.startsWith("@ts-") &&
          !l.startsWith("biome-ignore") &&
          !l.startsWith("eslint-"),
      );
    if (lines.length > 0) {
      const joined = lines.slice(0, 2).join(" ");
      return joined.length > 160 ? `${joined.slice(0, 157)}...` : joined;
    }
  }
  return undefined;
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
}

function parseFileAst(
  rootDir: string,
  filePath: string,
  text: string,
  knownFiles: Set<string>,
): {
  exports: ExportedSymbol[];
  imports: Array<{ target: string; isTypeOnly: boolean }>;
} {
  const sf = ts.createSourceFile(
    filePath,
    text,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  const exports: ExportedSymbol[] = [];
  const importsMap = new Map<string, boolean>(); // target -> isTypeOnly (false wins over true)

  const addImport = (specifier: string, isTypeOnly: boolean) => {
    const target = resolveModuleSpecifier(
      rootDir,
      filePath,
      specifier,
      knownFiles,
    );
    if (!target || target === filePath) return;
    const prev = importsMap.get(target);
    if (prev === undefined) {
      importsMap.set(target, isTypeOnly);
    } else if (prev && !isTypeOnly) {
      importsMap.set(target, false);
    }
  };

  const lineOf = (node: ts.Node) =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      const clause = stmt.importClause;
      const isTypeOnly = Boolean(
        clause?.isTypeOnly ||
          (clause &&
            !clause.name &&
            clause.namedBindings &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every((el) => el.isTypeOnly)),
      );
      addImport(stmt.moduleSpecifier.text, isTypeOnly);
    } else if (ts.isExportDeclaration(stmt)) {
      if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const isTypeOnly = Boolean(
          stmt.isTypeOnly ||
            (stmt.exportClause &&
              ts.isNamedExports(stmt.exportClause) &&
              stmt.exportClause.elements.length > 0 &&
              stmt.exportClause.elements.every((el) => el.isTypeOnly)),
        );
        addImport(stmt.moduleSpecifier.text, isTypeOnly);
      }
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          exports.push({
            name: el.name.text,
            kind: "reexport",
            line: lineOf(el),
          });
        }
      }
    } else if (ts.isFunctionDeclaration(stmt) && hasExportModifier(stmt)) {
      exports.push({
        name: stmt.name?.text ?? "default",
        kind: "function",
        line: lineOf(stmt),
      });
    } else if (ts.isClassDeclaration(stmt) && hasExportModifier(stmt)) {
      exports.push({
        name: stmt.name?.text ?? "default",
        kind: "class",
        line: lineOf(stmt),
      });
    } else if (ts.isInterfaceDeclaration(stmt) && hasExportModifier(stmt)) {
      exports.push({
        name: stmt.name.text,
        kind: "interface",
        line: lineOf(stmt),
      });
    } else if (ts.isTypeAliasDeclaration(stmt) && hasExportModifier(stmt)) {
      exports.push({
        name: stmt.name.text,
        kind: "type",
        line: lineOf(stmt),
      });
    } else if (ts.isEnumDeclaration(stmt) && hasExportModifier(stmt)) {
      exports.push({
        name: stmt.name.text,
        kind: "enum",
        line: lineOf(stmt),
      });
    } else if (ts.isVariableStatement(stmt) && hasExportModifier(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          exports.push({
            name: decl.name.text,
            kind: "const",
            line: lineOf(decl),
          });
        }
      }
    }
  }

  // Catch dynamic import("...")
  const visitDynamic = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      addImport(node.arguments[0].text, false);
    }
    ts.forEachChild(node, visitDynamic);
  };
  visitDynamic(sf);

  return {
    exports,
    imports: [...importsMap.entries()].map(([target, isTypeOnly]) => ({
      target,
      isTypeOnly,
    })),
  };
}

export function extractAstGraph(rootDir: string): AstExtractionResult {
  const scanRoots = [
    "packages/server/src",
    "packages/server/resources",
    "packages/client/src",
    "packages/shared/src",
    "packages/desktop/src",
    "packages/mobile/src",
  ];

  const allProdFiles: string[] = [];
  for (const rel of scanRoots) {
    walkFiles(rootDir, resolve(rootDir, rel), false, allProdFiles);
  }

  let generatedCollapsedFiles = 0;
  const prodFiles: string[] = [];
  for (const f of allProdFiles) {
    if (f.startsWith(GENERATED_PREFIX)) {
      generatedCollapsedFiles++;
      continue;
    }
    prodFiles.push(f);
  }

  // Add a single collapsed anchor node for codex-protocol if generated files exist
  const collapsedCodexNode =
    "packages/server/src/sdk/providers/codex-protocol/index.ts";
  if (generatedCollapsedFiles > 0) {
    prodFiles.push(collapsedCodexNode);
  }

  const knownFiles = new Set(prodFiles);
  const files: RawFileExtract[] = [];
  const edges: GraphEdge[] = [];

  for (const filePath of prodFiles) {
    const pkg = filePath.split("/")[1] ?? "root";
    if (filePath === collapsedCodexNode && generatedCollapsedFiles > 0) {
      files.push({
        id: filePath,
        packageName: pkg,
        loc: 0,
        sizeBytes: 0,
        text: "",
        jsdocSummary: `自动生成的 Codex app-server 协议类型集合（已折叠 ${generatedCollapsedFiles} 个生成文件以减少图谱噪声）。`,
        exports: [],
        imports: [],
        isGenerated: true,
      });
      continue;
    }

    const abs = resolve(rootDir, filePath);
    const text = readFileSync(abs, "utf8");
    const sizeBytes = statSync(abs).size;
    const loc = text.split("\n").length;
    const jsdocSummary = extractLeadingComment(text);
    const { exports, imports } = parseFileAst(
      rootDir,
      filePath,
      text,
      knownFiles,
    );

    files.push({
      id: filePath,
      packageName: pkg,
      loc,
      sizeBytes,
      text,
      jsdocSummary,
      exports,
      imports,
      isGenerated: false,
    });

    for (const imp of imports) {
      edges.push({
        from: filePath,
        to: imp.target,
        kind: imp.isTypeOnly ? "type-import" : "runtime-import",
      });
    }
  }

  // Extract test -> prod mapping
  const testRoots = [
    "packages/server/test",
    "packages/server/src",
    "packages/client/src",
    "packages/client/e2e",
    "packages/shared/src",
    "packages/shared/test",
  ];
  const testFilesSet = new Set<string>();
  for (const rel of testRoots) {
    const found: string[] = [];
    walkFiles(rootDir, resolve(rootDir, rel), true, found);
    for (const tf of found) testFilesSet.add(tf);
  }

  const testMap = new Map<string, string[]>();
  for (const tf of testFilesSet) {
    try {
      const text = readFileSync(resolve(rootDir, tf), "utf8");
      const { imports } = parseFileAst(rootDir, tf, text, knownFiles);
      for (const imp of imports) {
        const list = testMap.get(imp.target) ?? [];
        if (!list.includes(tf)) {
          list.push(tf);
          testMap.set(imp.target, list);
        }
      }
    } catch {
      // Ignore unreadable test files
    }
  }

  return {
    files,
    edges,
    testMap,
    generatedCollapsedFiles,
    totalTestFiles: testFilesSet.size,
  };
}

/**
 * Analyze internal symbols of a large file and group them into functional
 * clusters to guide modular decomposition during refactoring.
 */
export function analyzeGodFileClusters(
  file: RawFileExtract,
  domainId: string,
  summary: string,
): GodFileCluster {
  const sf = ts.createSourceFile(
    file.id,
    file.text,
    ts.ScriptTarget.Latest,
    true,
    file.id.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

  const buckets = new Map<string, { symbols: string[]; locEstimate: number }>();

  const categorize = (name: string): string => {
    const lower = name.toLowerCase();
    if (/approv|permission|question|input|prompt|interact|ask/.test(lower)) {
      return "审批与用户交互 (Approval & Input)";
    }
    if (/fork|rollback|branch|rewind|clone|edit/.test(lower)) {
      return "分叉、回滚与会话编辑 (Fork & Rollback)";
    }
    if (
      /stream|delta|event|notify|notif|emit|subscrib|ws|patch|flush/.test(lower)
    ) {
      return "流式事件与订阅推送 (Streaming & Events)";
    }
    if (
      /parse|normaliz|format|convert|map|extract|decode|build|render|transform/.test(
        lower,
      )
    ) {
      return "协议解析与数据归一化 (Parsing & Normalization)";
    }
    if (
      /start|stop|spawn|kill|close|abort|init|connect|reconn|process|lifecycle|cleanup|dispose|shutdown|health|poll/.test(
        lower,
      )
    ) {
      return "进程与连接生命周期 (Lifecycle & Process)";
    }
    if (
      /load|read|write|save|cache|store|index|file|path|dir|disk|meta/.test(
        lower,
      )
    ) {
      return "存储读取与缓存管理 (Storage & Cache)";
    }
    if (
      /model|auth|account|token|login|config|env|setting|option/.test(lower)
    ) {
      return "模型、账号与配置 (Models, Auth & Config)";
    }
    if (
      /route|handle|get|post|put|delete|api|fetch|request|response/.test(lower)
    ) {
      return "API 路由与请求处理 (Routes & Handlers)";
    }
    return "核心编排与辅助逻辑 (Core & Helpers)";
  };

  let functionCount = 0;
  const addSymbol = (name: string, node: ts.Node) => {
    functionCount++;
    const startLine = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    const endLine = sf.getLineAndCharacterOfPosition(node.getEnd()).line;
    const lines = Math.max(1, endLine - startLine + 1);
    const cat = categorize(name);
    const cur = buckets.get(cat) ?? { symbols: [], locEstimate: 0 };
    cur.symbols.push(name);
    cur.locEstimate += lines;
    buckets.set(cat, cur);
  };

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      addSymbol(stmt.name.text, stmt);
    } else if (ts.isClassDeclaration(stmt)) {
      for (const member of stmt.members) {
        if (
          ts.isMethodDeclaration(member) &&
          member.name &&
          ts.isIdentifier(member.name)
        ) {
          addSymbol(member.name.text, member);
        }
      }
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) ||
            ts.isFunctionExpression(decl.initializer))
        ) {
          addSymbol(decl.name.text, decl);
        }
      }
    }
  }

  const clusters = [...buckets.entries()]
    .map(([name, info]) => ({
      name,
      symbolCount: info.symbols.length,
      locEstimate: info.locEstimate,
      sampleSymbols: info.symbols.slice(0, 6),
    }))
    .sort((a, b) => b.locEstimate - a.locEstimate);

  return {
    file: file.id,
    loc: file.loc,
    domainId,
    summary,
    functionCount,
    clusters,
  };
}
