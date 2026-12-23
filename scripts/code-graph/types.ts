export type HotApplyTier =
  | "client"
  | "shell"
  | "runtime"
  | "shared"
  | "ignored";

export type SemanticSource = "curated" | "jsdoc" | "inferred";

export interface DomainInfo {
  id: string;
  name: string;
  layer:
    | "presentation"
    | "gateway"
    | "orchestration"
    | "runtime"
    | "providers"
    | "data"
    | "integrations"
    | "shared"
    | "shells";
  color: string;
  summary: string;
  keyLogic: string;
  invariants: string[];
  fileCount: number;
  loc: number;
  folders: string[];
  entryFiles: string[];
  tiers: Record<HotApplyTier, number>;
}

export interface FolderInfo {
  path: string;
  domainId: string;
  title: string;
  summary: string;
  keyLogic: string;
  semanticSource: SemanticSource;
  fileCount: number;
  loc: number;
  testFileCount: number;
  topFiles: string[];
}

export interface ExportedSymbol {
  name: string;
  kind:
    | "function"
    | "class"
    | "interface"
    | "type"
    | "const"
    | "enum"
    | "reexport";
  line: number;
}

export interface FileNode {
  id: string;
  packageName: string;
  folder: string;
  domainId: string;
  loc: number;
  sizeBytes: number;
  isGenerated: boolean;
  isEntry: boolean;
  hotApplyTier: HotApplyTier;
  summary: string;
  keyLogic: string;
  semanticSource: SemanticSource;
  jsdocSummary?: string;
  exports: ExportedSymbol[];
  importsCount: number;
  importedByCount: number;
  runtimeImportsCount: number;
  runtimeImportedByCount: number;
  testFiles: string[];
  churn90d: number;
  bugfix90d: number;
  lastModified?: string;
  coChanges: Array<{ file: string; count: number; ratio: number }>;
  contracts: {
    httpRoutes: string[];
    httpCalls: string[];
    eventsEmitted: string[];
    eventsListened: string[];
    storesAccessed: string[];
  };
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: "runtime-import" | "type-import" | "contract-http" | "contract-event";
  label?: string;
}

export interface DomainEdge {
  from: string;
  to: string;
  runtimeCount: number;
  typeCount: number;
  contractCount: number;
}

export interface HttpRouteContract {
  method: string;
  path: string;
  mountPrefix: string;
  serverFile: string;
  line: number;
  clientCallers: Array<{ file: string; line: number; rawUrl: string }>;
}

export interface EventBusContract {
  eventType: string;
  emitters: Array<{ file: string; line: number }>;
  listeners: Array<{ file: string; line: number }>;
}

export interface StoreContract {
  id: string;
  name: string;
  location: string;
  authority: "yep-writable" | "external-readonly" | "ephemeral-cache";
  riskNote: string;
  writers: string[];
  readers: string[];
}

export interface ProviderAspectRow {
  providerId: string;
  displayName: string;
  status: "active" | "legacy-readonly" | "alias";
  protocol: string;
  serverAdapter: string[];
  sessionReader: string[];
  projectScanner: string[];
  clientRegistry: string[];
  sharedSchema: string[];
  runtimeResources: string[];
  sideConversation: string[];
  smokeScripts: string[];
  missingAspects: string[];
}

export interface GodFileCluster {
  file: string;
  loc: number;
  domainId: string;
  summary: string;
  functionCount: number;
  clusters: Array<{
    name: string;
    symbolCount: number;
    locEstimate: number;
    sampleSymbols: string[];
  }>;
}

export interface RedundancyCandidate {
  file: string;
  loc: number;
  domainId: string;
  reason: string;
  confidence: "high" | "medium" | "protected";
  protectionNote?: string;
}

export interface ClassifierDriftItem {
  file: string;
  declaredTier: HotApplyTier;
  graphDerivedTier: HotApplyTier;
  reason: string;
}

export interface HealthReport {
  godFiles: GodFileCluster[];
  redundancyCandidates: RedundancyCandidate[];
  protectedDualPaths: RedundancyCandidate[];
  runtimeCycles: string[][];
  classifierDrifts: ClassifierDriftItem[];
  projectMapDrift: {
    baselineCommit: string;
    commitsBehind: number;
    changedFilesSinceBaseline: number;
    newFilesSinceBaseline: string[];
  };
}

export interface CodeGraph {
  meta: {
    schemaVersion: number;
    projectName: string;
    generatedAt: string;
    gitCommit: string;
    gitShortCommit: string;
    gitBranch: string;
    gitDirtyFiles: string[];
    nodeVersion: string;
    buildDurationMs: number;
    stats: {
      totalSourceFiles: number;
      generatedCollapsedFiles: number;
      totalLoc: number;
      totalTestFiles: number;
      totalDomains: number;
      totalFolders: number;
      totalEdges: number;
      httpRoutesCount: number;
      eventTypesCount: number;
    };
  };
  domains: DomainInfo[];
  domainEdges: DomainEdge[];
  folders: FolderInfo[];
  files: FileNode[];
  edges: GraphEdge[];
  contracts: {
    httpRoutes: HttpRouteContract[];
    events: EventBusContract[];
    stores: StoreContract[];
  };
  providers: ProviderAspectRow[];
  health: HealthReport;
}
