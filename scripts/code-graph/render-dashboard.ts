import type { CodeGraph } from "./types.js";

function escapeScriptJson(data: unknown): string {
  return JSON.stringify(data)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

export function renderDashboardHtml(graph: CodeGraph): string {
  const payload = escapeScriptJson(graph);

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Yep Anywhere 架构与代码图谱控制面板</title>
<style>
  :root {
    --bg: #0b1020;
    --bg-elev: #121933;
    --bg-card: #161f3d;
    --bg-hover: #1e2a50;
    --border: #27345e;
    --text: #e6ecff;
    --muted: #93a3c8;
    --accent: #38bdf8;
    --accent-2: #a78bfa;
    --green: #34d399;
    --amber: #fbbf24;
    --red: #fb7185;
    --orange: #f97316;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 14px;
    line-height: 1.5;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 40;
    background: rgba(11, 16, 32, 0.94);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid var(--border);
    padding: 12px 20px;
  }
  .header-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .brand h1 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .meta-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12px;
    color: var(--muted);
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-elev);
    font-family: var(--mono);
    font-size: 11px;
    color: var(--text);
  }
  .pill.warn { border-color: rgba(251, 191, 36, 0.5); color: var(--amber); background: rgba(251, 191, 36, 0.08); }
  .pill.danger { border-color: rgba(251, 113, 133, 0.5); color: var(--red); background: rgba(251, 113, 133, 0.08); }
  .pill.ok { border-color: rgba(52, 211, 153, 0.45); color: var(--green); background: rgba(52, 211, 153, 0.08); }
  .pill.tier-client { border-color: rgba(56, 189, 248, 0.5); color: #7dd3fc; }
  .pill.tier-shell { border-color: rgba(167, 139, 250, 0.5); color: #c4b5fd; }
  .pill.tier-runtime { border-color: rgba(249, 115, 22, 0.6); color: #fdba74; background: rgba(249, 115, 22, 0.12); }
  .pill.tier-shared { border-color: rgba(251, 113, 133, 0.6); color: #fda4af; background: rgba(251, 113, 133, 0.12); }
  .pill.tier-ignored { color: var(--muted); }

  .search-wrap {
    position: relative;
    min-width: 320px;
    flex: 0 1 420px;
  }
  .search-wrap input {
    width: 100%;
    padding: 8px 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-elev);
    color: var(--text);
    font-size: 13px;
    outline: none;
  }
  .search-wrap input:focus { border-color: var(--accent); }
  .search-results {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    right: 0;
    max-height: 420px;
    overflow-y: auto;
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 14px 40px rgba(0,0,0,0.55);
    display: none;
    z-index: 60;
  }
  .search-results.open { display: block; }
  .search-item {
    padding: 8px 12px;
    border-bottom: 1px solid rgba(39,52,94,0.5);
    cursor: pointer;
  }
  .search-item:hover { background: var(--bg-hover); }
  .search-item .s-title { font-family: var(--mono); font-size: 12px; color: var(--accent); }
  .search-item .s-desc { font-size: 12px; color: var(--muted); margin-top: 2px; }

  nav.tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 12px;
  }
  nav.tabs button {
    border: 1px solid transparent;
    background: transparent;
    color: var(--muted);
    padding: 6px 12px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 500;
  }
  nav.tabs button:hover { background: var(--bg-elev); color: var(--text); }
  nav.tabs button.active {
    background: rgba(56, 189, 248, 0.14);
    border-color: rgba(56, 189, 248, 0.45);
    color: #fff;
  }

  main {
    padding: 18px 20px 48px;
    max-width: 1680px;
    margin: 0 auto;
  }
  .tab-panel { display: none; }
  .tab-panel.active { display: block; }

  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
    gap: 12px;
    margin-bottom: 18px;
  }
  .kpi {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 12px 14px;
  }
  .kpi .k-label { font-size: 12px; color: var(--muted); }
  .kpi .k-val { font-size: 22px; font-weight: 700; margin-top: 4px; font-family: var(--mono); }
  .kpi .k-sub { font-size: 11px; color: var(--muted); margin-top: 2px; }

  .card {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 16px;
    margin-bottom: 16px;
  }
  .card h2 {
    margin: 0 0 8px;
    font-size: 15px;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .card p.desc { margin: 0 0 12px; color: var(--muted); font-size: 13px; }

  .arch-svg-wrap {
    overflow-x: auto;
    background: #0d1429;
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px;
  }

  .domain-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
    gap: 12px;
  }
  .domain-card {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-top: 3px solid var(--accent);
    border-radius: 10px;
    padding: 14px;
    cursor: pointer;
    transition: transform 0.12s ease, border-color 0.12s ease;
  }
  .domain-card:hover { transform: translateY(-1px); border-color: var(--accent); }
  .domain-card.selected { box-shadow: 0 0 0 2px rgba(56,189,248,0.4); }
  .domain-card .d-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
    margin-bottom: 6px;
  }
  .domain-card .d-title { font-weight: 700; font-size: 14px; }
  .domain-card .d-stats { font-family: var(--mono); font-size: 11px; color: var(--muted); white-space: nowrap; }
  .domain-card .d-summary { font-size: 12.5px; color: #cbd5f5; margin-bottom: 8px; }
  .domain-card .d-logic { font-size: 12px; color: var(--muted); margin-bottom: 8px; }
  .domain-card .d-folders { display: flex; flex-wrap: wrap; gap: 4px; }
  .tag {
    display: inline-block;
    padding: 2px 6px;
    border-radius: 6px;
    background: rgba(148, 163, 184, 0.12);
    color: #cbd5e1;
    font-family: var(--mono);
    font-size: 11px;
  }

  /* Explorer 3-pane layout */
  .explorer-grid {
    display: grid;
    grid-template-columns: 290px 1fr 440px;
    gap: 14px;
    align-items: start;
  }
  @media (max-width: 1280px) {
    .explorer-grid { grid-template-columns: 260px 1fr; }
    .inspector-pane { grid-column: 1 / -1; }
  }
  .pane {
    background: var(--bg-card);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
  }
  .pane-head {
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elev);
    font-weight: 600;
    font-size: 13px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .pane-body {
    max-height: 76vh;
    overflow-y: auto;
    padding: 10px;
  }
  .folder-group-title {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--muted);
    margin: 10px 6px 4px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .folder-item {
    padding: 7px 9px;
    border-radius: 8px;
    cursor: pointer;
    margin-bottom: 2px;
  }
  .folder-item:hover { background: var(--bg-hover); }
  .folder-item.active { background: rgba(56,189,248,0.16); border: 1px solid rgba(56,189,248,0.4); }
  .folder-item .f-name { font-size: 12.5px; font-weight: 600; }
  .folder-item .f-path { font-family: var(--mono); font-size: 11px; color: var(--muted); word-break: break-all; }
  .folder-item .f-meta { font-family: var(--mono); font-size: 11px; color: var(--muted); margin-top: 2px; }

  .folder-banner {
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 12px;
    margin-bottom: 12px;
  }
  .folder-banner h3 { margin: 0 0 4px; font-size: 15px; }
  .folder-banner .fb-path { font-family: var(--mono); font-size: 11.5px; color: var(--accent); margin-bottom: 6px; }
  .folder-banner .fb-desc { font-size: 13px; color: #d8e2ff; margin-bottom: 4px; }
  .folder-banner .fb-logic { font-size: 12px; color: var(--muted); }

  .file-row {
    padding: 9px 10px;
    border: 1px solid rgba(39,52,94,0.7);
    border-radius: 8px;
    margin-bottom: 7px;
    cursor: pointer;
    background: rgba(18, 25, 51, 0.55);
  }
  .file-row:hover { border-color: var(--accent); background: var(--bg-hover); }
  .file-row.active { border-color: var(--accent); background: rgba(56,189,248,0.13); }
  .file-row-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .file-row .fr-name { font-family: var(--mono); font-size: 12.5px; font-weight: 600; color: #fff; }
  .file-row .fr-sum { font-size: 12px; color: #c7d4f4; margin-top: 4px; }
  .file-row .fr-meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; font-size: 11px; color: var(--muted); }

  .insp-sec { margin-bottom: 14px; padding-bottom: 12px; border-bottom: 1px solid rgba(39,52,94,0.6); }
  .insp-sec:last-child { border-bottom: none; }
  .insp-sec h4 { margin: 0 0 6px; font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; }
  .link-list { display: flex; flex-direction: column; gap: 4px; }
  .file-link {
    font-family: var(--mono);
    font-size: 11.5px;
    color: var(--accent);
    cursor: pointer;
    text-decoration: none;
    word-break: break-all;
  }
  .file-link:hover { text-decoration: underline; }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
  }
  th, td {
    text-align: left;
    padding: 8px 10px;
    border-bottom: 1px solid rgba(39,52,94,0.7);
    vertical-align: top;
  }
  th { color: var(--muted); font-weight: 600; background: var(--bg-elev); position: sticky; top: 0; }
  tr:hover td { background: rgba(30, 42, 80, 0.45); }

  .sub-tabs { display: flex; gap: 6px; margin-bottom: 12px; flex-wrap: wrap; }
  .sub-tabs button {
    padding: 5px 10px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg-elev);
    color: var(--muted);
    cursor: pointer;
    font-size: 12px;
  }
  .sub-tabs button.active { background: rgba(56,189,248,0.16); color: #fff; border-color: var(--accent); }

  .bar-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 12px; }
  .bar-track { flex: 1; height: 8px; background: #0d1429; border-radius: 999px; overflow: hidden; }
  .bar-fill { height: 100%; background: linear-gradient(90deg, var(--accent), var(--accent-2)); }

  .btn {
    padding: 6px 11px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg-elev);
    color: var(--text);
    cursor: pointer;
    font-size: 12px;
  }
  .btn:hover { border-color: var(--accent); background: var(--bg-hover); }
  .btn.primary { background: rgba(56,189,248,0.2); border-color: var(--accent); color: #fff; }
  pre.cmd {
    background: #0a0f1f;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
    font-family: var(--mono);
    font-size: 12px;
    overflow-x: auto;
    color: #bae6fd;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .filter-bar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
  .filter-bar input, .filter-bar select {
    padding: 6px 10px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg-elev);
    color: var(--text);
    font-size: 12.5px;
  }
  .empty { color: var(--muted); font-size: 12.5px; padding: 14px 4px; }
</style>
</head>
<body>
<header>
  <div class="header-top">
    <div class="brand">
      <h1>Yep Anywhere 架构与代码图谱控制面板</h1>
      <div class="meta-pills" id="headerMeta"></div>
    </div>
    <div class="search-wrap">
      <input id="globalSearch" type="search" placeholder="搜索文件、文件夹、板块职责、导出符号、API 路由或事件..." autocomplete="off" />
      <div class="search-results" id="searchResults"></div>
    </div>
  </div>
  <nav class="tabs" id="mainTabs">
    <button class="active" data-tab="overview">1. 架构全景与板块地图</button>
    <button data-tab="explorer">2. 目录与文件逻辑透视</button>
    <button data-tab="providers">3. Provider 切面矩阵</button>
    <button data-tab="contracts">4. 契约与存储红线</button>
    <button data-tab="health">5. 重构与健康体检</button>
    <button data-tab="impact">6. 变更影响面模拟器</button>
  </nav>
</header>

<main>
  <!-- TAB 1: OVERVIEW -->
  <section id="tab-overview" class="tab-panel active">
    <div class="kpi-grid" id="kpiGrid"></div>
    <div class="card">
      <h2>
        <span>系统分层拓扑（点击任意板块查看上下游关系与核心逻辑）</span>
        <span class="meta-pills">
          <span class="pill">蓝线：运行期依赖</span>
          <span class="pill">紫虚线：跨端契约 (HTTP/EventBus)</span>
        </span>
      </h2>
      <p class="desc">将全仓代码按真实架构角色归纳为 11 大板块，隐藏文件级毛线球噪声；点击任意板块卡片可直接下钻到对应目录和文件解析。</p>
      <div class="arch-svg-wrap" id="archSvgWrap"></div>
      <div id="selectedDomainDetail" style="margin-top:12px;"></div>
    </div>
    <div class="card">
      <h2>11 大业务板块说明书（一目了然掌握项目全貌）</h2>
      <div class="domain-grid" id="domainGrid"></div>
    </div>
  </section>

  <!-- TAB 2: EXPLORER -->
  <section id="tab-explorer" class="tab-panel">
    <div class="explorer-grid">
      <div class="pane">
        <div class="pane-head">
          <span>板块与目录导航</span>
          <span class="pill" id="folderCountPill"></span>
        </div>
        <div class="pane-body" id="folderTree"></div>
      </div>
      <div class="pane">
        <div class="pane-head">
          <span id="fileListTitle">目录文件与核心逻辑</span>
          <select id="fileSort" style="padding:3px 7px;border-radius:6px;border:1px solid var(--border);background:var(--bg);color:var(--text);font-size:12px;">
            <option value="loc">按代码行数排序</option>
            <option value="importedBy">按被引用数排序</option>
            <option value="churn">按近 90 天变更热度</option>
            <option value="name">按文件名排序</option>
          </select>
        </div>
        <div class="pane-body" id="fileListPane"></div>
      </div>
      <div class="pane inspector-pane">
        <div class="pane-head">
          <span>文件深度解析与局部关系图</span>
          <button class="btn" id="btnAddToImpact">+ 加入影响面模拟</button>
        </div>
        <div class="pane-body" id="fileInspector">
          <div class="empty">点击左侧任意文件，查看它的中文逻辑解析、导出符号、上下游依赖图、契约、Co-change 隐性关联与测试映射。</div>
        </div>
      </div>
    </div>
  </section>

  <!-- TAB 3: PROVIDERS -->
  <section id="tab-providers" class="tab-panel">
    <div class="card">
      <h2>多 Agent Provider 切面覆盖矩阵</h2>
      <p class="desc">接入或修改任意 Provider 时，必须同步检查以下 8 个切面，防止遗漏扫描器、前端注册表、资源脚本或只读存储约束。点击文件名可直接跳转解析。</p>
      <div style="overflow-x:auto;" id="providerMatrixWrap"></div>
    </div>
  </section>

  <!-- TAB 4: CONTRACTS -->
  <section id="tab-contracts" class="tab-panel">
    <div class="card">
      <div class="sub-tabs" id="contractSubTabs">
        <button class="active" data-sub="http">HTTP API 路由配对</button>
        <button data-sub="events">EventBus 异步事件网</button>
        <button data-sub="stores">持久化存储与只读红线</button>
      </div>
      <div id="contractsContent"></div>
    </div>
  </section>

  <!-- TAB 5: HEALTH -->
  <section id="tab-health" class="tab-panel">
    <div class="card">
      <div class="sub-tabs" id="healthSubTabs">
        <button class="active" data-sub="god">巨石文件与拆分聚类</button>
        <button data-sub="redundancy">死代码/冗余候选与双轨白名单</button>
        <button data-sub="drift">hot-apply 分类漂移校验</button>
        <button data-sub="cycles">静态运行时循环依赖</button>
        <button data-sub="mapdrift">docs/project-map 漂移状态</button>
      </div>
      <div id="healthContent"></div>
    </div>
  </section>

  <!-- TAB 6: IMPACT -->
  <section id="tab-impact" class="tab-panel">
    <div class="card">
      <h2>变更影响面与精准验证模拟器</h2>
      <p class="desc">选择准备修改的文件，自动沿着 L1 导入图 + L2 契约 + L3 Co-change 历史计算爆炸半径、hot-apply 档位和建议运行的精准验证命令。</p>
      <div class="filter-bar">
        <input id="impactSearch" type="text" placeholder="输入文件路径关键词添加..." style="min-width:300px;" />
        <button class="btn primary" id="btnLoadDirty">一键导入当前 Git 脏文件</button>
        <button class="btn" id="btnClearImpact">清空</button>
      </div>
      <div id="impactSuggestions" style="margin-bottom:10px;display:flex;flex-wrap:wrap;gap:6px;"></div>
      <div id="impactSelected" style="margin-bottom:14px;display:flex;flex-wrap:wrap;gap:6px;"></div>
      <div id="impactOutput"></div>
    </div>
  </section>
</main>

<script>
const GRAPH = ${payload};

const domainById = new Map(GRAPH.domains.map(d => [d.id, d]));
const folderByPath = new Map(GRAPH.folders.map(f => [f.path, f]));
const fileById = new Map(GRAPH.files.map(f => [f.id, f]));

const outEdges = new Map();
const inEdges = new Map();
for (const f of GRAPH.files) {
  outEdges.set(f.id, []);
  inEdges.set(f.id, []);
}
for (const e of GRAPH.edges) {
  outEdges.get(e.from)?.push(e);
  inEdges.get(e.to)?.push(e);
}

let state = {
  activeTab: "overview",
  selectedDomainId: GRAPH.domains[0]?.id ?? null,
  selectedFolder: GRAPH.folders[0]?.path ?? null,
  selectedFile: "packages/server/src/app.ts",
  fileSort: "loc",
  contractSub: "http",
  healthSub: "god",
  impactFiles: [],
};
if (!fileById.has(state.selectedFile) && GRAPH.files[0]) {
  state.selectedFile = GRAPH.files[0].id;
}

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function tierBadge(tier) {
  const labels = {
    client: "client 零中断",
    shell: "shell 档",
    runtime: "runtime 断会话",
    shared: "shared 三端",
    ignored: "ignored",
  };
  return '<span class="pill tier-' + esc(tier) + '">' + esc(labels[tier] || tier) + "</span>";
}

function sourceBadge(src) {
  if (src === "curated") return '<span class="pill ok">精标语义</span>';
  if (src === "jsdoc") return '<span class="pill">源码注释</span>';
  return '<span class="pill">AST 推断</span>';
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll("#mainTabs button").forEach(b => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  document.querySelectorAll(".tab-panel").forEach(p => {
    p.classList.toggle("active", p.id === "tab-" + tab);
  });
  if (tab === "explorer") {
    renderFolderTree();
    renderFileList();
    renderInspector();
  } else if (tab === "providers") {
    renderProviders();
  } else if (tab === "contracts") {
    renderContracts();
  } else if (tab === "health") {
    renderHealth();
  } else if (tab === "impact") {
    renderImpact();
  }
}

function jumpToFile(fileId) {
  const f = fileById.get(fileId);
  if (!f) return;
  state.selectedDomainId = f.domainId;
  state.selectedFolder = f.folder;
  state.selectedFile = f.id;
  switchTab("explorer");
}

function jumpToFolder(folderPath) {
  const fld = folderByPath.get(folderPath);
  if (!fld) return;
  state.selectedDomainId = fld.domainId;
  state.selectedFolder = fld.path;
  const firstFile = GRAPH.files.find(f => f.folder === fld.path);
  if (firstFile) state.selectedFile = firstFile.id;
  switchTab("explorer");
}

// Header meta & KPIs
function renderHeaderAndKpis() {
  const m = GRAPH.meta;
  const drift = GRAPH.health.projectMapDrift;
  document.getElementById("headerMeta").innerHTML = [
    '<span class="pill">' + esc(m.gitBranch) + "@" + esc(m.gitShortCommit) + "</span>",
    '<span class="pill">生成于 ' + esc(m.generatedAt.slice(0, 16).replace("T", " ")) + "</span>",
    m.gitDirtyFiles.length > 0
      ? '<span class="pill warn">工作区脏文件: ' + m.gitDirtyFiles.length + "</span>"
      : '<span class="pill ok">工作区干净</span>',
    drift.commitsBehind > 0
      ? '<span class="pill warn">docs/project-map 落后 ' + drift.commitsBehind + " commits</span>"
      : '<span class="pill ok">project-map 已同步</span>',
  ].join("");

  const kpis = [
    { label: "手写源码文件", val: m.stats.totalSourceFiles, sub: "另折叠 " + m.stats.generatedCollapsedFiles + " 个生成协议文件" },
    { label: "源码总行数 (LOC)", val: m.stats.totalLoc.toLocaleString(), sub: "覆盖 " + m.stats.totalDomains + " 大板块 / " + m.stats.totalFolders + " 个目录" },
    { label: "测试文件数", val: m.stats.totalTestFiles, sub: "已建立 TESTED_BY 精准映射" },
    { label: "依赖与契约边", val: m.stats.totalEdges.toLocaleString(), sub: m.stats.httpRoutesCount + " 条 HTTP 路由 · " + m.stats.eventTypesCount + " 类事件" },
    { label: "巨石文件 (>=1500行)", val: GRAPH.health.godFiles.length, sub: "Top 1: codex.ts (" + (GRAPH.health.godFiles[0]?.loc || 0) + " 行)" },
    { label: "健康待办提醒", val: GRAPH.health.redundancyCandidates.length + GRAPH.health.classifierDrifts.length, sub: GRAPH.health.redundancyCandidates.length + " 冗余候选 · " + GRAPH.health.classifierDrifts.length + " 档位漂移 · " + GRAPH.health.runtimeCycles.length + " 环" },
  ];
  document.getElementById("kpiGrid").innerHTML = kpis.map(k =>
    '<div class="kpi"><div class="k-label">' + esc(k.label) + '</div><div class="k-val">' + esc(k.val) + '</div><div class="k-sub">' + esc(k.sub) + "</div></div>"
  ).join("");
}

// Architecture SVG layered map
function renderArchitectureSvg() {
  const layout = {
    "client-ui": { x: 40, y: 24, w: 230, h: 66 },
    "client-state": { x: 300, y: 24, w: 240, h: 66 },
    "native-shells": { x: 570, y: 24, w: 220, h: 66 },
    "shared-contracts": { x: 840, y: 24, w: 250, h: 66 },

    "web-shell": { x: 110, y: 145, w: 260, h: 68 },
    "orchestration": { x: 430, y: 145, w: 260, h: 68 },
    "integrations": { x: 760, y: 145, w: 260, h: 68 },

    "runtime-supervisor": { x: 110, y: 270, w: 270, h: 68 },
    "providers": { x: 430, y: 270, w: 270, h: 68 },
    "display-history": { x: 750, y: 270, w: 270, h: 68 },

    "storage-index": { x: 430, y: 392, w: 280, h: 66 },
  };

  const W = 1130;
  const H = 480;
  const sel = state.selectedDomainId;

  const lines = [];
  for (const e of GRAPH.domainEdges) {
    const a = layout[e.from];
    const b = layout[e.to];
    if (!a || !b) continue;
    const weight = e.runtimeCount + e.contractCount;
    if (weight < 2 && e.from !== sel && e.to !== sel) continue;
    const x1 = a.x + a.w / 2;
    const y1 = a.y + a.h / 2;
    const x2 = b.x + b.w / 2;
    const y2 = b.y + b.h / 2;
    const active = !sel || e.from === sel || e.to === sel;
    const isContract = e.contractCount > 0 && e.runtimeCount === 0;
    const stroke = isContract ? "#c084fc" : "#38bdf8";
    const opacity = active ? (e.from === sel || e.to === sel ? 0.85 : 0.25) : 0.06;
    const sw = Math.min(4, 1 + Math.log2(weight + 1));
    const dash = isContract ? ' stroke-dasharray="5,4"' : "";
    lines.push(
      '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="' + stroke + '" stroke-opacity="' + opacity + '" stroke-width="' + sw.toFixed(1) + '"' + dash + " />"
    );
  }

  const boxes = GRAPH.domains.map(d => {
    const p = layout[d.id];
    if (!p) return "";
    const isSel = d.id === sel;
    const stroke = isSel ? "#fff" : d.color;
    const sw = isSel ? 2.5 : 1.4;
    return [
      '<g class="svg-domain" data-domain="' + esc(d.id) + '" style="cursor:pointer;">',
      '<rect x="' + p.x + '" y="' + p.y + '" width="' + p.w + '" height="' + p.h + '" rx="10" fill="#161f3d" stroke="' + stroke + '" stroke-width="' + sw + '" />',
      '<rect x="' + p.x + '" y="' + p.y + '" width="6" height="' + p.h + '" rx="3" fill="' + d.color + '" />',
      '<text x="' + (p.x + 16) + '" y="' + (p.y + 24) + '" fill="#eef2ff" font-size="12.5" font-weight="700">' + esc(d.name.split(" (")[0]) + "</text>",
      '<text x="' + (p.x + 16) + '" y="' + (p.y + 42) + '" fill="#93a3c8" font-size="11" font-family="monospace">' + d.fileCount + " files · " + d.loc.toLocaleString() + " LOC</text>",
      '<text x="' + (p.x + 16) + '" y="' + (p.y + 57) + '" fill="#7dd3fc" font-size="10.5">' + esc(d.folders.slice(0, 2).map(x => x.split("/").pop()).join(", ")) + (d.folders.length > 2 ? " +" + (d.folders.length - 2) : "") + "</text>",
      "</g>",
    ].join("");
  }).join("");

  document.getElementById("archSvgWrap").innerHTML =
    '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" style="max-height:460px;display:block;">' +
    lines.join("") + boxes + "</svg>";

  document.querySelectorAll(".svg-domain").forEach(el => {
    el.addEventListener("click", () => {
      state.selectedDomainId = el.dataset.domain;
      renderArchitectureSvg();
      renderDomainGrid();
      renderSelectedDomainDetail();
    });
  });
}

function renderSelectedDomainDetail() {
  const d = domainById.get(state.selectedDomainId);
  const el = document.getElementById("selectedDomainDetail");
  if (!d) { el.innerHTML = ""; return; }
  const out = GRAPH.domainEdges.filter(e => e.from === d.id).slice(0, 6);
  const inc = GRAPH.domainEdges.filter(e => e.to === d.id).slice(0, 6);
  el.innerHTML = [
    '<div class="folder-banner" style="border-left:4px solid ' + d.color + ';">',
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">',
    '<h3 style="margin:0;">' + esc(d.name) + "</h3>",
    '<div class="meta-pills">',
    '<span class="pill">' + d.fileCount + " 文件</span>",
    '<span class="pill">' + d.loc.toLocaleString() + " LOC</span>",
    d.folders[0] ? '<button class="btn primary" onclick="jumpToFolder(\\'' + esc(d.folders[0]) + '\\')">下钻到该板块目录 →</button>' : "",
    "</div></div>",
    '<div class="fb-desc" style="margin-top:8px;"><b>板块定位：</b>' + esc(d.summary) + "</div>",
    '<div class="fb-logic"><b>核心逻辑：</b>' + esc(d.keyLogic) + "</div>",
    d.invariants.length
      ? '<div style="margin-top:8px;font-size:12px;color:#fcd34d;"><b>架构红线：</b>' + d.invariants.map(esc).join(" ｜ ") + "</div>"
      : "",
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;margin-top:10px;font-size:12px;">',
    '<div><b style="color:var(--muted);">包含目录（点击直达）：</b><div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">' +
      d.folders.map(fp => '<button class="btn" style="padding:3px 7px;font-family:var(--mono);font-size:11px;" onclick="jumpToFolder(\\'' + esc(fp) + '\\')">' + esc(fp.replace(/^packages\\//, "")) + "</button>").join("") +
    "</div></div>",
    '<div><b style="color:var(--muted);">下游依赖板块：</b><div style="margin-top:4px;color:#cbd5f5;">' +
      (out.length ? out.map(e => esc((domainById.get(e.to)?.name || e.to).split(" (")[0]) + " (" + (e.runtimeCount + e.contractCount) + ")").join("、") : "无强下游依赖") +
    "</div></div>",
    '<div><b style="color:var(--muted);">上游调用板块：</b><div style="margin-top:4px;color:#cbd5f5;">' +
      (inc.length ? inc.map(e => esc((domainById.get(e.from)?.name || e.from).split(" (")[0]) + " (" + (e.runtimeCount + e.contractCount) + ")").join("、") : "顶层入口板块") +
    "</div></div>",
    "</div></div>",
  ].join("");
}

function renderDomainGrid() {
  document.getElementById("domainGrid").innerHTML = GRAPH.domains.map(d => {
    const sel = d.id === state.selectedDomainId ? " selected" : "";
    return [
      '<div class="domain-card' + sel + '" style="border-top-color:' + d.color + ';" onclick="selectDomainCard(\\'' + esc(d.id) + '\\')">',
      '<div class="d-head"><div class="d-title">' + esc(d.name) + '</div><div class="d-stats">' + d.fileCount + " 文件 · " + d.loc.toLocaleString() + " 行</div></div>",
      '<div class="d-summary">' + esc(d.summary) + "</div>",
      '<div class="d-logic">' + esc(d.keyLogic) + "</div>",
      '<div class="d-folders">' + d.folders.slice(0, 6).map(fp => '<span class="tag">' + esc(fp.replace(/^packages\\//, "")) + "</span>").join("") + (d.folders.length > 6 ? '<span class="tag">+' + (d.folders.length - 6) + "</span>" : "") + "</div>",
      "</div>",
    ].join("");
  }).join("");
}

window.selectDomainCard = function(id) {
  state.selectedDomainId = id;
  renderArchitectureSvg();
  renderDomainGrid();
  renderSelectedDomainDetail();
};

// TAB 2: Explorer
function renderFolderTree() {
  document.getElementById("folderCountPill").textContent = GRAPH.folders.length + " 目录";
  const byDomain = new Map();
  for (const fld of GRAPH.folders) {
    const list = byDomain.get(fld.domainId) ?? [];
    list.push(fld);
    byDomain.set(fld.domainId, list);
  }
  const html = [];
  for (const d of GRAPH.domains) {
    const list = byDomain.get(d.id) ?? [];
    if (!list.length) continue;
    html.push('<div class="folder-group-title"><span class="dot" style="background:' + d.color + ';"></span>' + esc(d.name.split(" (")[0]) + "</div>");
    for (const fld of list) {
      const act = fld.path === state.selectedFolder ? " active" : "";
      html.push(
        '<div class="folder-item' + act + '" onclick="selectFolder(\\'' + esc(fld.path) + '\\')">' +
        '<div class="f-name">' + esc(fld.title) + "</div>" +
        '<div class="f-path">' + esc(fld.path.replace(/^packages\\//, "")) + "</div>" +
        '<div class="f-meta">' + fld.fileCount + " 文件 · " + fld.loc.toLocaleString() + " LOC</div>" +
        "</div>"
      );
    }
  }
  document.getElementById("folderTree").innerHTML = html.join("");
}

window.selectFolder = function(fp) {
  state.selectedFolder = fp;
  renderFolderTree();
  renderFileList();
};

function renderFileList() {
  const fld = folderByPath.get(state.selectedFolder);
  const pane = document.getElementById("fileListPane");
  if (!fld) { pane.innerHTML = '<div class="empty">请选择目录</div>'; return; }
  const d = domainById.get(fld.domainId);
  document.getElementById("fileListTitle").textContent = fld.title + " (" + fld.fileCount + " 文件)";

  const files = GRAPH.files.filter(f => f.folder === fld.path);
  files.sort((a, b) => {
    if (state.fileSort === "importedBy") return b.importedByCount - a.importedByCount;
    if (state.fileSort === "churn") return b.churn90d - a.churn90d;
    if (state.fileSort === "name") return a.id.localeCompare(b.id);
    return b.loc - a.loc;
  });

  const banner = [
    '<div class="folder-banner" style="border-left:4px solid ' + (d?.color || "#38bdf8") + ';">',
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">',
    "<h3>" + esc(fld.title) + "</h3>",
    '<div class="meta-pills">' + sourceBadge(fld.semanticSource) + '<span class="pill">所属板块: ' + esc((d?.name || "").split(" (")[0]) + "</span></div>",
    "</div>",
    '<div class="fb-path">' + esc(fld.path) + "</div>",
    '<div class="fb-desc"><b>目录职责：</b>' + esc(fld.summary) + "</div>",
    '<div class="fb-logic"><b>主要逻辑：</b>' + esc(fld.keyLogic) + "</div>",
    "</div>",
  ].join("");

  const rows = files.map(f => {
    const act = f.id === state.selectedFile ? " active" : "";
    const shortName = f.id.slice(fld.path.length + 1) || f.id.split("/").pop();
    return [
      '<div class="file-row' + act + '" onclick="selectFile(\\'' + esc(f.id) + '\\')">',
      '<div class="file-row-top">',
      '<span class="fr-name">' + esc(shortName) + "</span>",
      '<span style="display:flex;gap:5px;align-items:center;">' + tierBadge(f.hotApplyTier) + '<span class="pill">' + f.loc + " 行</span></span>",
      "</div>",
      '<div class="fr-sum">' + esc(f.summary) + "</div>",
      '<div class="fr-meta">',
      "<span>被引用 " + f.importedByCount + "</span>",
      "<span>依赖 " + f.importsCount + "</span>",
      "<span>测试 " + f.testFiles.length + "</span>",
      f.churn90d > 0 ? "<span>90天变更 " + f.churn90d + " 次" + (f.bugfix90d ? " (fix " + f.bugfix90d + ")" : "") + "</span>" : "",
      f.contracts.httpRoutes.length ? '<span style="color:#c4b5fd;">HTTP 路由 ' + f.contracts.httpRoutes.length + "</span>" : "",
      "</div></div>",
    ].join("");
  }).join("");

  pane.innerHTML = banner + rows;
}

window.selectFile = function(id) {
  state.selectedFile = id;
  renderFileList();
  renderInspector();
};

function renderMiniNeighborhoodSvg(fileId) {
  const ins = (inEdges.get(fileId) ?? []).slice(0, 7);
  const outs = (outEdges.get(fileId) ?? []).slice(0, 7);
  const rows = Math.max(ins.length, outs.length, 1);
  const H = Math.max(120, rows * 28 + 24);
  const W = 400;
  const cx = 200, cy = H / 2;

  const parts = [];
  ins.forEach((e, i) => {
    const y = 20 + i * 26;
    const name = e.from.split("/").pop();
    const color = e.kind.startsWith("contract") ? "#c084fc" : (e.kind === "type-import" ? "#64748b" : "#38bdf8");
    parts.push('<line x1="120" y1="' + y + '" x2="155" y2="' + cy + '" stroke="' + color + '" stroke-opacity="0.7" />');
    parts.push('<g style="cursor:pointer;" onclick="jumpToFile(\\'' + esc(e.from) + '\\')"><rect x="4" y="' + (y - 10) + '" width="116" height="20" rx="5" fill="#121933" stroke="' + color + '" /><text x="10" y="' + (y + 3) + '" fill="#dbeafe" font-size="10" font-family="monospace">' + esc(name.slice(0, 17)) + "</text></g>");
  });
  outs.forEach((e, i) => {
    const y = 20 + i * 26;
    const name = e.to.split("/").pop();
    const color = e.kind.startsWith("contract") ? "#c084fc" : (e.kind === "type-import" ? "#64748b" : "#34d399");
    parts.push('<line x1="245" y1="' + cy + '" x2="280" y2="' + y + '" stroke="' + color + '" stroke-opacity="0.7" />');
    parts.push('<g style="cursor:pointer;" onclick="jumpToFile(\\'' + esc(e.to) + '\\')"><rect x="280" y="' + (y - 10) + '" width="116" height="20" rx="5" fill="#121933" stroke="' + color + '" /><text x="286" y="' + (y + 3) + '" fill="#d1fae5" font-size="10" font-family="monospace">' + esc(name.slice(0, 17)) + "</text></g>");
  });
  const selfName = fileId.split("/").pop();
  parts.push('<rect x="155" y="' + (cy - 16) + '" width="90" height="32" rx="7" fill="#1e3a8a" stroke="#38bdf8" stroke-width="1.8" />');
  parts.push('<text x="200" y="' + (cy + 3) + '" text-anchor="middle" fill="#fff" font-size="10" font-weight="700" font-family="monospace">' + esc(selfName.slice(0, 13)) + "</text>");
  return '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" style="background:#0d1429;border:1px solid var(--border);border-radius:8px;display:block;">' + parts.join("") + "</svg>";
}

function renderInspector() {
  const f = fileById.get(state.selectedFile);
  const el = document.getElementById("fileInspector");
  if (!f) { el.innerHTML = '<div class="empty">未选中文件</div>'; return; }
  const d = domainById.get(f.domainId);
  const ins = inEdges.get(f.id) ?? [];
  const outs = outEdges.get(f.id) ?? [];

  el.innerHTML = [
    '<div class="insp-sec">',
    '<div style="font-family:var(--mono);font-size:12.5px;font-weight:700;color:#fff;word-break:break-all;">' + esc(f.id) + "</div>",
    '<div class="meta-pills" style="margin-top:6px;">',
    tierBadge(f.hotApplyTier),
    sourceBadge(f.semanticSource),
    '<span class="pill">' + f.loc + " 行</span>",
    '<span class="pill">' + esc((d?.name || "").split(" (")[0]) + "</span>",
    "</div>",
    '<p style="margin:8px 0 4px;font-size:13px;color:#e2e8f0;"><b>核心职责：</b>' + esc(f.summary) + "</p>",
    '<p style="margin:0;font-size:12px;color:var(--muted);"><b>主要逻辑：</b>' + esc(f.keyLogic) + "</p>",
    "</div>",

    '<div class="insp-sec">',
    "<h4>局部 1-Hop 上下游关系（左:调用者 / 右:依赖项）</h4>",
    renderMiniNeighborhoodSvg(f.id),
    "</div>",

    '<div class="insp-sec">',
    "<h4>导出符号 (" + f.exports.length + ")</h4>",
    f.exports.length
      ? '<div style="display:flex;flex-wrap:wrap;gap:4px;">' + f.exports.slice(0, 28).map(s => '<span class="tag">' + esc(s.kind) + " " + esc(s.name) + ":" + s.line + "</span>").join("") + (f.exports.length > 28 ? '<span class="tag">+' + (f.exports.length - 28) + "</span>" : "") + "</div>"
      : '<div class="empty" style="padding:0;">无显式命名导出</div>',
    "</div>",

    '<div class="insp-sec">',
    "<h4>谁依赖我 (" + ins.length + ") · 我依赖谁 (" + outs.length + ")</h4>",
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">',
    '<div><div style="font-size:11px;color:var(--muted);margin-bottom:4px;">上游调用者</div><div class="link-list">' +
      (ins.slice(0, 12).map(e => '<a class="file-link" onclick="jumpToFile(\\'' + esc(e.from) + '\\')">' + esc(e.from.replace(/^packages\\//, "")) + "</a>").join("") || '<span class="empty" style="padding:0;">无</span>') +
    "</div></div>",
    '<div><div style="font-size:11px;color:var(--muted);margin-bottom:4px;">下游依赖</div><div class="link-list">' +
      (outs.slice(0, 12).map(e => '<a class="file-link" onclick="jumpToFile(\\'' + esc(e.to) + '\\')">' + esc(e.to.replace(/^packages\\//, "")) + "</a>").join("") || '<span class="empty" style="padding:0;">无</span>') +
    "</div></div>",
    "</div></div>",

    (f.contracts.httpRoutes.length || f.contracts.eventsEmitted.length || f.contracts.eventsListened.length || f.contracts.storesAccessed.length) ? [
      '<div class="insp-sec"><h4>运行时契约与存储访问</h4>',
      f.contracts.httpRoutes.length ? '<div style="font-size:12px;margin-bottom:4px;"><b>注册路由：</b>' + f.contracts.httpRoutes.slice(0, 8).map(r => '<span class="tag">' + esc(r) + "</span> ").join("") + "</div>" : "",
      f.contracts.eventsEmitted.length ? '<div style="font-size:12px;margin-bottom:4px;"><b>发布事件：</b>' + f.contracts.eventsEmitted.map(r => '<span class="tag">' + esc(r) + "</span> ").join("") + "</div>" : "",
      f.contracts.eventsListened.length ? '<div style="font-size:12px;margin-bottom:4px;"><b>监听事件：</b>' + f.contracts.eventsListened.map(r => '<span class="tag">' + esc(r) + "</span> ").join("") + "</div>" : "",
      f.contracts.storesAccessed.length ? '<div style="font-size:12px;"><b>访问存储：</b>' + f.contracts.storesAccessed.map(r => '<span class="tag">' + esc(r) + "</span> ").join("") + "</div>" : "",
      "</div>",
    ].join("") : "",

    '<div class="insp-sec">',
    "<h4>Git 演化 & Co-change 隐性共变</h4>",
    '<div class="meta-pills" style="margin-bottom:6px;"><span class="pill">90天变更: ' + f.churn90d + '</span><span class="pill">Bugfix: ' + f.bugfix90d + '</span>' + (f.lastModified ? '<span class="pill">最近修改: ' + esc(f.lastModified) + "</span>" : "") + "</div>",
    f.coChanges.length
      ? '<div class="link-list">' + f.coChanges.map(c => '<div><a class="file-link" onclick="jumpToFile(\\'' + esc(c.file) + '\\')">' + esc(c.file.replace(/^packages\\//, "")) + '</a> <span class="pill">共变 ' + c.count + " 次 (" + Math.round(c.ratio * 100) + "%)</span></div>").join("") + "</div>"
      : '<div class="empty" style="padding:0;">近 90 天无高频共变文件</div>',
    "</div>",

    '<div class="insp-sec">',
    "<h4>关联测试 (" + f.testFiles.length + ")</h4>",
    f.testFiles.length
      ? '<div class="link-list">' + f.testFiles.slice(0, 10).map(t => '<span class="tag">' + esc(t) + "</span>").join("") + "</div>"
      : '<div class="empty" style="padding:0;">未检测到直接导入该文件的单测</div>',
    "</div>",
  ].join("");
}

// TAB 3: Providers
function renderProviders() {
  const renderList = (arr) => {
    if (!arr.length) return '<span style="color:var(--muted);">—</span>';
    return arr.slice(0, 4).map(f =>
      fileById.has(f)
        ? '<div><a class="file-link" onclick="jumpToFile(\\'' + esc(f) + '\\')">' + esc(f.split("/").pop()) + "</a></div>"
        : '<div class="tag">' + esc(f.split("/").pop()) + "</div>"
    ).join("") + (arr.length > 4 ? '<div style="font-size:11px;color:var(--muted);">+' + (arr.length - 4) + " 文件</div>" : "");
  };

  document.getElementById("providerMatrixWrap").innerHTML = [
    "<table><thead><tr>",
    "<th>Provider</th><th>状态 & 协议</th><th>Server Adapter</th><th>Session Reader</th><th>Project Scanner</th><th>Client Registry</th><th>Shared Schema</th><th>Resources</th><th>Side Conv / Smoke</th><th>缺失检查</th>",
    "</tr></thead><tbody>",
    GRAPH.providers.map(p => [
      "<tr>",
      "<td><b>" + esc(p.displayName) + '</b><div style="font-family:var(--mono);font-size:11px;color:var(--muted);">' + esc(p.providerId) + "</div></td>",
      '<td><span class="pill ' + (p.status === "active" ? "ok" : "warn") + '">' + esc(p.status) + '</span><div style="font-size:11.5px;color:var(--muted);margin-top:4px;">' + esc(p.protocol) + "</div></td>",
      "<td>" + renderList(p.serverAdapter) + "</td>",
      "<td>" + renderList(p.sessionReader) + "</td>",
      "<td>" + renderList(p.projectScanner) + "</td>",
      "<td>" + renderList(p.clientRegistry) + "</td>",
      "<td>" + renderList(p.sharedSchema) + "</td>",
      "<td>" + renderList(p.runtimeResources) + "</td>",
      "<td>" + renderList([...p.sideConversation, ...p.smokeScripts]) + "</td>",
      "<td>" + (p.missingAspects.length ? p.missingAspects.map(x => '<span class="pill warn">' + esc(x) + "</span> ").join("") : '<span class="pill ok">完整</span>') + "</td>",
      "</tr>",
    ].join("")).join(""),
    "</tbody></table>",
  ].join("");
}

// TAB 4: Contracts
function renderContracts() {
  const el = document.getElementById("contractsContent");
  if (state.contractSub === "http") {
    el.innerHTML = [
      '<div class="filter-bar"><input id="httpFilter" type="text" placeholder="按路径或路由文件过滤（如 /api/sessions）..." style="min-width:300px;" /></div>',
      '<div id="httpTableWrap" style="max-height:70vh;overflow:auto;"></div>',
    ].join("");
    const draw = (q = "") => {
      const list = GRAPH.contracts.httpRoutes.filter(r =>
        !q || r.path.toLowerCase().includes(q) || r.serverFile.toLowerCase().includes(q)
      );
      document.getElementById("httpTableWrap").innerHTML = [
        "<table><thead><tr><th>Method</th><th>路径</th><th>服务端路由文件</th><th>前端调用方 (Client Callers)</th></tr></thead><tbody>",
        list.map(r =>
          '<tr><td><span class="pill">' + esc(r.method) + '</span></td><td style="font-family:var(--mono);font-size:12px;">' + esc(r.path) + "</td>" +
          '<td><a class="file-link" onclick="jumpToFile(\\'' + esc(r.serverFile) + '\\')">' + esc(r.serverFile.replace("packages/server/src/", "")) + ":" + r.line + "</a></td>" +
          "<td>" + (r.clientCallers.length ? r.clientCallers.map(c => '<div><a class="file-link" onclick="jumpToFile(\\'' + esc(c.file) + '\\')">' + esc(c.file.replace("packages/client/src/", "")) + ":" + c.line + "</a></div>").join("") : '<span style="color:var(--muted);">未静态匹配到直连（可能经动态拼接/外部调用）</span>') + "</td></tr>"
        ).join(""),
        "</tbody></table>",
      ].join("");
    };
    draw();
    document.getElementById("httpFilter").addEventListener("input", e => draw(e.target.value.trim().toLowerCase()));
  } else if (state.contractSub === "events") {
    el.innerHTML = [
      "<table><thead><tr><th>EventBus 事件类型</th><th>发布者 (Emitters)</th><th>订阅/处理者 (Listeners)</th></tr></thead><tbody>",
      GRAPH.contracts.events.map(ev =>
        '<tr><td><span class="pill">' + esc(ev.eventType) + "</span></td>" +
        "<td>" + (ev.emitters.map(x => '<div><a class="file-link" onclick="jumpToFile(\\'' + esc(x.file) + '\\')">' + esc(x.file.replace("packages/server/src/", "")) + ":" + x.line + "</a></div>").join("") || '<span class="muted">—</span>') + "</td>" +
        "<td>" + (ev.listeners.map(x => '<div><a class="file-link" onclick="jumpToFile(\\'' + esc(x.file) + '\\')">' + esc(x.file.replace("packages/server/src/", "")) + ":" + x.line + "</a></div>").join("") || '<span class="muted">—</span>') + "</td></tr>"
      ).join(""),
      "</tbody></table>",
    ].join("");
  } else {
    el.innerHTML = [
      "<table><thead><tr><th>存储名称 & 位置</th><th>权限红线</th><th>风险与约束说明</th><th>Writers</th><th>Readers</th></tr></thead><tbody>",
      GRAPH.contracts.stores.map(s => {
        const badge = s.authority === "external-readonly"
          ? '<span class="pill danger">外部只读红线</span>'
          : (s.authority === "yep-writable" ? '<span class="pill ok">Yep 可写存储</span>' : '<span class="pill warn">内存派生缓存</span>');
        return "<tr>" +
          "<td><b>" + esc(s.name) + '</b><div style="font-family:var(--mono);font-size:11px;color:var(--muted);">' + esc(s.location) + "</div></td>" +
          "<td>" + badge + "</td>" +
          '<td style="font-size:12px;">' + esc(s.riskNote) + "</td>" +
          "<td>" + (s.writers.map(f => '<div><a class="file-link" onclick="jumpToFile(\\'' + esc(f) + '\\')">' + esc(f.split("/").pop()) + "</a></div>").join("") || "—") + "</td>" +
          "<td>" + (s.readers.slice(0, 6).map(f => '<div><a class="file-link" onclick="jumpToFile(\\'' + esc(f) + '\\')">' + esc(f.split("/").pop()) + "</a></div>").join("") || "—") + "</td>" +
          "</tr>";
      }).join(""),
      "</tbody></table>",
    ].join("");
  }
}

// TAB 5: Health
function renderHealth() {
  const el = document.getElementById("healthContent");
  const h = GRAPH.health;
  if (state.healthSub === "god") {
    el.innerHTML = h.godFiles.map(g => {
      const maxLoc = Math.max(...g.clusters.map(c => c.locEstimate), 1);
      return [
        '<div class="folder-banner">',
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">',
        '<a class="file-link" style="font-size:13.5px;font-weight:700;" onclick="jumpToFile(\\'' + esc(g.file) + '\\')">' + esc(g.file) + "</a>",
        '<div class="meta-pills"><span class="pill danger">' + g.loc.toLocaleString() + ' 行</span><span class="pill">' + g.functionCount + " 个函数/方法</span></div>",
        "</div>",
        '<div style="font-size:12.5px;color:#cbd5f5;margin:6px 0 10px;">' + esc(g.summary) + "</div>",
        g.clusters.slice(0, 6).map(c =>
          '<div class="bar-row">' +
          '<div style="width:230px;flex-shrink:0;">' + esc(c.name) + ' <span style="color:var(--muted);">(' + c.symbolCount + ")</span></div>" +
          '<div class="bar-track"><div class="bar-fill" style="width:' + Math.max(4, Math.round((c.locEstimate / maxLoc) * 100)) + '%;"></div></div>' +
          '<div style="width:76px;text-align:right;font-family:var(--mono);font-size:11px;color:var(--muted);">~' + c.locEstimate + " 行</div>" +
          "</div>" +
          '<div style="margin:-2px 0 7px 238px;font-family:var(--mono);font-size:11px;color:var(--muted);">示例: ' + esc(c.sampleSymbols.join(", ")) + "</div>"
        ).join(""),
        "</div>",
      ].join("");
    }).join("");
  } else if (state.healthSub === "redundancy") {
    el.innerHTML = [
      '<h3 style="margin-top:0;">孤立 / 疑似冗余文件候选 (' + h.redundancyCandidates.length + ")</h3>",
      '<p class="desc">已自动排除主入口、HTTP 路由、资源脚本与受保护双轨路径；删除前仍需人工核对动态加载或脚本引用。</p>',
      h.redundancyCandidates.length
        ? "<table><thead><tr><th>置信度</th><th>文件</th><th>行数</th><th>判定原因</th></tr></thead><tbody>" +
          h.redundancyCandidates.map(r =>
            '<tr><td><span class="pill ' + (r.confidence === "high" ? "danger" : "warn") + '">' + esc(r.confidence) + '</span></td><td><a class="file-link" onclick="jumpToFile(\\'' + esc(r.file) + '\\')">' + esc(r.file) + "</a></td><td>" + r.loc + "</td><td>" + esc(r.reason) + "</td></tr>"
          ).join("") + "</tbody></table>"
        : '<div class="empty">未发现明显孤立文件候选。</div>',
      '<h3 style="margin-top:20px;">受保护双轨与动态入口白名单 (' + h.protectedDualPaths.length + ")</h3>",
      "<table><thead><tr><th>文件</th><th>保护原因（禁止盲删）</th></tr></thead><tbody>",
      h.protectedDualPaths.map(r =>
        '<tr><td><a class="file-link" onclick="jumpToFile(\\'' + esc(r.file) + '\\')">' + esc(r.file) + "</a></td><td>" + esc(r.protectionNote || r.reason) + "</td></tr>"
      ).join(""),
      "</tbody></table>",
    ].join("");
  } else if (state.healthSub === "drift") {
    el.innerHTML = [
      '<p class="desc">对比 scripts/runtime-reload-classifier.js 手工前缀表与外部 Runtime 控制面 / Supervisor 真实运行时传递依赖闭包，找出可能影响活跃会话但被误判为 shell 档的文件。</p>',
      h.classifierDrifts.length
        ? "<table><thead><tr><th>文件</th><th>当前分类</th><th>图谱推导</th><th>风险说明</th></tr></thead><tbody>" +
          h.classifierDrifts.map(d =>
            '<tr><td><a class="file-link" onclick="jumpToFile(\\'' + esc(d.file) + '\\')">' + esc(d.file) + "</a></td><td>" + tierBadge(d.declaredTier) + "</td><td>" + tierBadge(d.graphDerivedTier) + "</td><td>" + esc(d.reason) + "</td></tr>"
          ).join("") + "</tbody></table>"
        : '<div class="pill ok">runtime-reload-classifier.js 与真实运行时依赖闭包完全一致！</div>',
    ].join("");
  } else if (state.healthSub === "cycles") {
    el.innerHTML = [
      '<p class="desc">检测全仓静态运行时 import 环（已排除纯 import type 边）。</p>',
      h.runtimeCycles.length
        ? h.runtimeCycles.map((cyc, idx) =>
            '<div class="folder-banner"><b>环 #' + (idx + 1) + '</b><div style="margin-top:4px;font-family:var(--mono);font-size:12px;">' +
            cyc.map(f => '<a class="file-link" onclick="jumpToFile(\\'' + esc(f) + '\\')">' + esc(f.replace(/^packages\\//, "")) + "</a>").join(" → ") +
            "</div></div>"
          ).join("")
        : '<div class="pill ok">未检测到静态运行时循环依赖！</div>',
    ].join("");
  } else {
    const md = h.projectMapDrift;
    el.innerHTML = [
      '<div class="folder-banner">',
      '<div class="meta-pills"><span class="pill">docs/project-map 基线: ' + esc(md.baselineCommit) + '</span><span class="pill warn">落后 ' + md.commitsBehind + ' commits</span><span class="pill">变更源码文件数: ' + md.changedFilesSinceBaseline + "</span></div>",
      '<p class="desc" style="margin-top:8px;">以下为自基线以来新增的部分源码文件（旧手工地图尚未覆盖）：</p>',
      '<div class="link-list">' + md.newFilesSinceBaseline.map(f =>
        fileById.has(f)
          ? '<a class="file-link" onclick="jumpToFile(\\'' + esc(f) + '\\')">' + esc(f) + "</a>"
          : '<span class="tag">' + esc(f) + "</span>"
      ).join("") + "</div></div>",
    ].join("");
  }
}

// TAB 6: Impact Simulator
function computeImpact(selectedIds) {
  const direct = new Set();
  const transitive = new Set();
  const coChangeSet = new Map();
  const tests = new Set();
  const routes = new Set();
  const events = new Set();
  const tierOrder = { ignored: 0, client: 1, shell: 2, runtime: 3, shared: 4 };
  let maxTier = "ignored";

  const visitUp = (start) => {
    const q = [{ id: start, depth: 0 }];
    const seen = new Set([start]);
    while (q.length) {
      const cur = q.shift();
      for (const e of inEdges.get(cur.id) ?? []) {
        if (seen.has(e.from)) continue;
        seen.add(e.from);
        if (cur.depth === 0) direct.add(e.from);
        else if (cur.depth === 1) transitive.add(e.from);
        if (cur.depth < 1) q.push({ id: e.from, depth: cur.depth + 1 });
      }
    }
  };

  for (const id of selectedIds) {
    const f = fileById.get(id);
    if (!f) continue;
    if ((tierOrder[f.hotApplyTier] ?? 0) > (tierOrder[maxTier] ?? 0)) {
      maxTier = f.hotApplyTier;
    }
    f.testFiles.forEach(t => tests.add(t));
    f.contracts.httpRoutes.forEach(r => routes.add(r));
    f.contracts.eventsEmitted.forEach(ev => events.add(ev));
    f.contracts.eventsListened.forEach(ev => events.add(ev));
    f.coChanges.forEach(c => {
      if (!selectedIds.includes(c.file)) {
        coChangeSet.set(c.file, Math.max(coChangeSet.get(c.file) ?? 0, c.count));
      }
    });
    visitUp(id);
  }

  for (const id of direct) {
    const f = fileById.get(id);
    if (!f) continue;
    f.testFiles.forEach(t => tests.add(t));
    f.contracts.httpRoutes.forEach(r => routes.add(r));
    if ((tierOrder[f.hotApplyTier] ?? 0) > (tierOrder[maxTier] ?? 0)) {
      maxTier = f.hotApplyTier;
    }
  }

  return {
    maxTier,
    direct: [...direct].filter(x => !selectedIds.includes(x)),
    transitive: [...transitive].filter(x => !selectedIds.includes(x) && !direct.has(x)),
    coChanges: [...coChangeSet.entries()].sort((a, b) => b[1] - a[1]),
    tests: [...tests],
    routes: [...routes],
    events: [...events],
  };
}

function renderImpact() {
  const selWrap = document.getElementById("impactSelected");
  selWrap.innerHTML = state.impactFiles.map(id =>
    '<span class="pill" style="gap:6px;">' + esc(id.replace(/^packages\\//, "")) + ' <span style="cursor:pointer;color:var(--red);" onclick="removeImpactFile(\\'' + esc(id) + '\\')">×</span></span>'
  ).join("") || '<span class="empty" style="padding:0;">尚未选择文件，请在上方搜索添加或从透视器点击“+ 加入影响面模拟”。</span>';

  const outEl = document.getElementById("impactOutput");
  if (!state.impactFiles.length) { outEl.innerHTML = ""; return; }

  const res = computeImpact(state.impactFiles);
  const serverTests = res.tests.filter(t => t.startsWith("packages/server/"));
  const clientTests = res.tests.filter(t => t.startsWith("packages/client/"));
  const sharedTests = res.tests.filter(t => t.startsWith("packages/shared/"));
  const cmds = [];
  if (sharedTests.length) cmds.push("pnpm --filter @yep-anywhere/shared test -- " + sharedTests.map(t => t.replace("packages/shared/", "")).slice(0, 8).join(" "));
  if (serverTests.length) cmds.push("pnpm --filter @yep-anywhere/server test -- " + serverTests.map(t => t.replace("packages/server/", "")).slice(0, 8).join(" "));
  if (clientTests.length) cmds.push("pnpm --filter @yep-anywhere/client test -- " + clientTests.map(t => t.replace("packages/client/", "")).slice(0, 8).join(" "));
  if (state.impactFiles.some(f => f.startsWith("packages/client/src/"))) cmds.push("pnpm lint:typography");
  cmds.push("pnpm typecheck");

  outEl.innerHTML = [
    '<div class="kpi-grid">',
    '<div class="kpi"><div class="k-label">推导最高 hot-apply 档位</div><div class="k-val" style="font-size:16px;margin-top:8px;">' + tierBadge(res.maxTier) + "</div></div>",
    '<div class="kpi"><div class="k-label">1-Hop 直接影响文件</div><div class="k-val">' + res.direct.length + "</div></div>",
    '<div class="kpi"><div class="k-label">2-Hop 传递影响文件</div><div class="k-val">' + res.transitive.length + "</div></div>",
    '<div class="kpi"><div class="k-label">命中精准测试数</div><div class="k-val">' + res.tests.length + "</div></div>",
    "</div>",
    '<div class="folder-banner"><h3 style="margin:0 0 6px;">推荐精准验证命令</h3><pre class="cmd">' + esc(cmds.join("\\n")) + "</pre></div>",
    '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;">',
    '<div class="folder-banner"><h4>直接影响文件 (' + res.direct.length + ')</h4><div class="link-list">' + (res.direct.slice(0, 20).map(f => '<a class="file-link" onclick="jumpToFile(\\'' + esc(f) + '\\')">' + esc(f) + "</a>").join("") || "无") + "</div></div>",
    '<div class="folder-banner"><h4>Co-change 隐性共变提醒 (' + res.coChanges.length + ')</h4><div class="link-list">' + (res.coChanges.slice(0, 15).map(([f, c]) => '<div><a class="file-link" onclick="jumpToFile(\\'' + esc(f) + '\\')">' + esc(f) + '</a> <span class="pill">历史共变 ' + c + " 次</span></div>").join("") || "无") + "</div></div>",
    '<div class="folder-banner"><h4>波及契约</h4><div style="font-size:12px;"><b>HTTP 路由:</b> ' + (res.routes.slice(0, 12).map(r => '<span class="tag">' + esc(r) + "</span> ").join("") || "无") + '</div><div style="font-size:12px;margin-top:6px;"><b>EventBus:</b> ' + (res.events.map(ev => '<span class="tag">' + esc(ev) + "</span> ").join("") || "无") + "</div></div>",
    "</div>",
  ].join("");
}

window.addImpactFile = function(id) {
  if (!state.impactFiles.includes(id)) state.impactFiles.push(id);
  renderImpact();
};
window.removeImpactFile = function(id) {
  state.impactFiles = state.impactFiles.filter(x => x !== id);
  renderImpact();
};

// Event bindings
document.querySelectorAll("#mainTabs button").forEach(btn => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});
document.getElementById("fileSort").addEventListener("change", e => {
  state.fileSort = e.target.value;
  renderFileList();
});
document.getElementById("btnAddToImpact").addEventListener("click", () => {
  if (state.selectedFile) {
    addImpactFile(state.selectedFile);
    switchTab("impact");
  }
});
document.querySelectorAll("#contractSubTabs button").forEach(btn => {
  btn.addEventListener("click", () => {
    state.contractSub = btn.dataset.sub;
    document.querySelectorAll("#contractSubTabs button").forEach(b => b.classList.toggle("active", b === btn));
    renderContracts();
  });
});
document.querySelectorAll("#healthSubTabs button").forEach(btn => {
  btn.addEventListener("click", () => {
    state.healthSub = btn.dataset.sub;
    document.querySelectorAll("#healthSubTabs button").forEach(b => b.classList.toggle("active", b === btn));
    renderHealth();
  });
});
document.getElementById("btnLoadDirty").addEventListener("click", () => {
  const dirty = GRAPH.meta.gitDirtyFiles.filter(f => fileById.has(f));
  state.impactFiles = [...new Set([...state.impactFiles, ...dirty])];
  renderImpact();
});
document.getElementById("btnClearImpact").addEventListener("click", () => {
  state.impactFiles = [];
  renderImpact();
});
document.getElementById("impactSearch").addEventListener("input", e => {
  const q = e.target.value.trim().toLowerCase();
  const wrap = document.getElementById("impactSuggestions");
  if (!q) { wrap.innerHTML = ""; return; }
  const hits = GRAPH.files.filter(f => f.id.toLowerCase().includes(q) || f.summary.toLowerCase().includes(q)).slice(0, 8);
  wrap.innerHTML = hits.map(f =>
    '<button class="btn" style="font-family:var(--mono);font-size:11px;" onclick="addImpactFile(\\'' + esc(f.id) + '\\')">+ ' + esc(f.id.replace(/^packages\\//, "")) + "</button>"
  ).join("");
});

// Global Search
const searchInput = document.getElementById("globalSearch");
const searchBox = document.getElementById("searchResults");
searchInput.addEventListener("input", () => {
  const q = searchInput.value.trim().toLowerCase();
  if (!q) { searchBox.classList.remove("open"); return; }
  const items = [];
  for (const f of GRAPH.files) {
    if (
      f.id.toLowerCase().includes(q) ||
      f.summary.toLowerCase().includes(q) ||
      f.exports.some(s => s.name.toLowerCase().includes(q)) ||
      f.contracts.httpRoutes.some(r => r.toLowerCase().includes(q))
    ) {
      items.push({ type: "file", id: f.id, title: f.id, desc: f.summary });
      if (items.length >= 16) break;
    }
  }
  for (const fld of GRAPH.folders) {
    if (fld.path.toLowerCase().includes(q) || fld.title.toLowerCase().includes(q) || fld.summary.toLowerCase().includes(q)) {
      items.push({ type: "folder", id: fld.path, title: "[目录] " + fld.title + " · " + fld.path, desc: fld.summary });
    }
  }
  searchBox.innerHTML = items.slice(0, 18).map(it =>
    '<div class="search-item" data-type="' + it.type + '" data-id="' + esc(it.id) + '"><div class="s-title">' + esc(it.title) + '</div><div class="s-desc">' + esc(it.desc) + "</div></div>"
  ).join("") || '<div class="search-item"><div class="s-desc">无匹配结果</div></div>';
  searchBox.classList.add("open");
  searchBox.querySelectorAll(".search-item[data-id]").forEach(el => {
    el.addEventListener("click", () => {
      searchBox.classList.remove("open");
      if (el.dataset.type === "folder") jumpToFolder(el.dataset.id);
      else jumpToFile(el.dataset.id);
    });
  });
});
document.addEventListener("click", e => {
  if (!e.target.closest(".search-wrap")) searchBox.classList.remove("open");
});

// Initial render
renderHeaderAndKpis();
renderArchitectureSvg();
renderSelectedDomainDetail();
renderDomainGrid();
</script>
</body>
</html>`;
}
