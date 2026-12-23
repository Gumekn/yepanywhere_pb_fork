import type { DomainInfo, SemanticSource } from "./types.js";

export type DomainTemplate = Omit<
  DomainInfo,
  "fileCount" | "loc" | "folders" | "entryFiles" | "tiers"
>;

export const DOMAIN_TEMPLATES: DomainTemplate[] = [
  {
    id: "client-ui",
    name: "前端视图与组件 (Client UI)",
    layer: "presentation",
    color: "#38bdf8",
    summary:
      "移动端优先的 React 界面：会话主视图、工具结果渲染器、审批面板、侧栏、设置页、报告页与排版主题系统。",
    keyLogic:
      "以 SessionPage 为中心渲染投影消息流（RenderItemComponent）与旧消息回退（ContentBlockRenderer），工具卡片通过 ToolRendererRegistry 路由并按需加载完整详情；字号与字体严格统一在 typography.css。",
    invariants: [
      "界面文案仅维护 en 与 zh-CN 双语包",
      "字体与字号仅在 styles/typography.css 定义，修改 UI 需过 lint:typography",
      "工具 summary/metadata 禁止反向依赖 JSX renderers",
    ],
  },
  {
    id: "client-state",
    name: "前端数据流与通信 (Client State & API)",
    layer: "presentation",
    color: "#60a5fa",
    summary:
      "浏览器侧 HTTP/WS 客户端、流式消息投影 Hook、待确认消息队列、文件预览状态与 Provider 元数据注册表。",
    keyLogic:
      "常规查询与命令经 api/client.ts 走 HTTP fetchJSON，实时会话流经 useSessionStream / useProjectedSessionMessages 走 WebSocket 增量 patch，并与 usePendingMessages 做去重确认。",
    invariants: [
      "client 严禁直接导入 @yep-anywhere/server",
      "client 静态运行时 import 图禁止出现循环依赖",
    ],
  },
  {
    id: "web-shell",
    name: "Web Shell 路由与网关 (Hono API & WS)",
    layer: "gateway",
    color: "#a78bfa",
    summary:
      "主服务入口、Hono HTTP 路由装配、WebSocket 多路复用转发、认证与安全中间件、部署与维护服务。",
    keyLogic:
      "index.ts 装配全量服务并挂载 /api/ws 与静态前端，app.ts 注册 40+ Hono 路由组；ws-handlers 复用 app.fetch 转发请求并把实时订阅桥接到 runtime/display/activity。",
    invariants: [
      "写操作请求需经 Host/CORS/X-Yep-Anywhere 中间件校验",
      "external runtime 模式下 web shell 重启不得中断运行中的 agent turn",
    ],
  },
  {
    id: "orchestration",
    name: "核心业务编排 (Services & Interactions)",
    layer: "orchestration",
    color: "#c084fc",
    summary:
      "会话命令统一入口、工具审批与提问仲裁（InteractionBroker）、旁路对话、文件预览/上传、报告与会话分享。",
    keyLogic:
      "SessionCommandService 统一处理 start/create/resume/queue/send/interrupt 参数与凭据继承；SessionInteractionService + InteractionBroker 负责审批归属选择、CAS 原子防重与操作持久化。",
    invariants: [
      "services 层严禁反向导入 routes 层",
      "新增审批/提问回答入口必须复用 SessionInteractionService，禁止私自直调 provider",
    ],
  },
  {
    id: "runtime-supervisor",
    name: "Agent 运行时与进程监管 (Runtime & Supervisor)",
    layer: "runtime",
    color: "#f97316",
    summary:
      "Embedded/External 双形态运行时控制面、Supervisor 进程调度与排队、单会话 Process 状态机与 EventBus 事件总线。",
    keyLogic:
      "RuntimeController（协议 v6）屏蔽 embedded 直调与 external HTTP/SSE 控制面差异；Supervisor 管理 worker admission、排队与空闲回收；Process 维护单 turn 生命周期与消息缓冲。",
    invariants: [
      "改动 runtime/supervisor/shared 属于 runtime 档，会中断活跃 turn",
      "web shell 在 external 模式下必须通过 RuntimeController 查询 ownership",
    ],
  },
  {
    id: "providers",
    name: "多 Agent Provider 适配与桥接 (Providers & Bridge)",
    layer: "providers",
    color: "#fb7185",
    summary:
      "接入 Claude、Codex（含 4510 bridge）、Gemini/ACP、Antigravity(agy)、Pi、MiniMax(mcode)、DeepSeek(dsh)、Cursor 的执行与协议适配。",
    keyLogic:
      "通过统一 AgentProvider 接口驱动各 CLI/SDK/ACP/app-server 子进程，并挂载 packages/server/resources/*.mjs 扩展桥接脚本，将原生流式事件归一为 Yep 统一消息。",
    invariants: [
      "新增/调整 provider 需同步检查 6 切面（adapter/reader/scanner/client/shared/resources）",
      "smoke-*.ts 会发起真实模型请求，未获用户授权禁止自动运行",
    ],
  },
  {
    id: "display-history",
    name: "历史读取与展示投影 (Sessions, Display & Augments)",
    layer: "data",
    color: "#34d399",
    summary:
      "各 Provider 原生会话历史读取器、消息归一化、服务端 Display 内存投影（snapshot/patch）与代码高亮/增强。",
    keyLogic:
      "provider-resolution 按来源路由到对应 ISessionReader 读取原生文件；SessionDisplayService 融合历史与实时事件维护增量投影与按需工具详情缓存，避免整页传输巨量原始 JSONL。",
    invariants: [
      "外部 provider 原生 SQLite/JSONL/zstd 严格只读，禁止写入或普通 sqlite3 触发 WAL checkpoint",
      "SessionDisplayService 是有界派生缓存，不是原生持久化 writer",
    ],
  },
  {
    id: "storage-index",
    name: "自有存储、索引与扫描 (Storage, Index & Watchers)",
    layer: "data",
    color: "#2dd4bf",
    summary:
      "项目目录发现扫描、会话元数据（标题/置顶/分叉关系）、摘要与全文双索引、文件快照、冷归档与文件监听。",
    keyLogic:
      "ProjectScanner 聚合多 provider 项目目录；SessionMetadataService 与 NotificationService 维护 Yep 自有 JSON 状态；SessionIndexService / SessionContentIndexService 加速列表与搜索。",
    invariants: [
      "元数据写盘需防 fs.watch 自触发竞态并保证原子落盘",
      "全文索引仅用于搜索，不可替代实时运行态",
    ],
  },
  {
    id: "integrations",
    name: "外部通道与通知集成 (Feishu, Push & Webhooks)",
    layer: "integrations",
    color: "#facc15",
    summary:
      "飞书机器人双向会话与用户 OAuth 授权、Web Push / 原生推送决策与去重、生命周期 Webhook、模型网关密钥管理。",
    keyLogic:
      "Feishu channel runtime 持久化收件箱与绑定关系，并复用 SessionCommandService / SessionInteractionService；PushNotifier 监听 EventBus 过滤活跃浏览器后按策略推送。",
    invariants: [
      "通道层只编排入站/出站，不独立持有主会话生命周期或绕过中央 broker",
    ],
  },
  {
    id: "shared-contracts",
    name: "跨端共享契约与 Schema (@yep-anywhere/shared)",
    layer: "shared",
    color: "#818cf8",
    summary:
      "前后端共用的 Zod Schema、消息身份与工具别名规则、WS/HTTP 协议类型、文件操作模型与安全工具函数。",
    keyLogic:
      "以 claude-sdk-schema 等 Zod 定义为类型单一事实源，提供 nonEmptyMessageId、SHARED_RENDERER_TOOL_ALIASES 等跨端一致规范。",
    invariants: [
      "shared 严禁反向导入 server 或 client",
      "修改 shared 后需先构建 shared，并同时触发 client + shell + runtime 影响",
    ],
  },
  {
    id: "native-shells",
    name: "桌面与移动端外壳 (Desktop & Mobile Shells)",
    layer: "shells",
    color: "#94a3b8",
    summary:
      "基于 Tauri 的 macOS/桌面管理壳与 Android/iOS 移动 WebView 外壳（含安装向导、Sidecar 与 Deep Link）。",
    keyLogic:
      "将 Yep Web/Server 包装为原生桌面/移动应用，提供桌面 token 鉴权、原生推送与快捷连接入口。",
    invariants: ["不依赖已移除的 Go device-bridge 或 Android 远程串流服务"],
  },
];

export interface SemanticNote {
  title?: string;
  summary: string;
  keyLogic: string;
}

export const FOLDER_SEMANTICS: Record<string, SemanticNote> = {
  "packages/client/src/pages": {
    title: "客户端页面路由层",
    summary:
      "应用一级页面（会话页、收件箱、项目列表、全局搜索、报告页、设置页等）。",
    keyLogic:
      "承接路由参数、组合 Hook 数据流与页面级布局，并将操作委托给 api/client 或上下文。",
  },
  "packages/client/src/components": {
    title: "客户端核心 UI 组件",
    summary:
      "会话消息流、输入框 Composer、审批/提问面板、文件预览、侧栏与工具渲染组件。",
    keyLogic:
      "围绕 MessageList、RenderItemComponent、ToolRendererRegistry 和 NewSessionForm 组织可复用交互单元。",
  },
  "packages/client/src/components/tools": {
    title: "工具调用渲染器体系",
    summary:
      "针对 Read/Edit/Bash/Search/Fetch/Subagent/Swarm 等工具结果的折叠预览与详情展示。",
    keyLogic:
      "摘要与元数据（summaries/metadata）与 JSX renderers 解耦，通过注册表统一分发并按需拉取详情。",
  },
  "packages/client/src/hooks": {
    title: "客户端状态与流式 Hooks",
    summary:
      "会话流订阅、投影消息组装、待确认消息、草稿、字体字号、快捷键与通知权限等业务 Hook。",
    keyLogic:
      "将 WebSocket 增量 patch 与 HTTP 快照融合为稳定的 React 渲染状态，是前端性能热路径核心。",
  },
  "packages/client/src/api": {
    title: "前端 API 与连接客户端",
    summary:
      "封装全部 HTTP REST 请求、错误重试、上传通道与 DirectConnection 管理。",
    keyLogic:
      "client.ts 统一附带 X-Yep-Anywhere 头和 basePath，是前端到 Web Shell 的主要契约面。",
  },
  "packages/client/src/lib": {
    title: "前端纯逻辑与投影工具库",
    summary:
      "消息预处理缓存、Display 渲染项构建、Markdown/代码解析、工具名归一与本地存储工具。",
    keyLogic: "无 UI 副作用的纯函数层，适合高频单测与增量缓存优化。",
  },
  "packages/client/src/contexts": {
    title: "React 全局上下文层",
    summary: "认证状态、活跃会话元数据、草稿、连接状态、主题与全局弹窗上下文。",
    keyLogic:
      "跨层级共享状态；需注意 Context value 引用稳定性，避免引发大面积无谓重渲染。",
  },
  "packages/client/src/providers": {
    title: "前端 Provider 能力注册表",
    summary:
      "声明各 Agent Provider 的前端显示名、能力标记（DAG/克隆）、图标与说明。",
    keyLogic:
      "registry.ts 区分 activeProviders 与历史只读 provider（如 claude），驱动设置页与新建会话选择器。",
  },
  "packages/client/src/i18n": {
    title: "双语国际化语言包",
    summary: "维护 en 与 zh-CN 两套客户端界面文案。",
    keyLogic: "通过强类型 key 保证中英文文案同步，禁止新增未授权 locale。",
  },
  "packages/client/src/styles": {
    title: "全局样式与排版规范",
    summary: "主题配色变量、移动端响应式布局与唯一字号/字体源 typography.css。",
    keyLogic: "所有 UI 字体字号受 scripts/check-typography.mjs 静态守卫校验。",
  },
  "packages/server/src": {
    title: "服务端启动与装配根",
    summary:
      "CLI 入口（主服务 / 独立 runtime / Codex bridge）、应用依赖注入装配（app.ts）与全局配置。",
    keyLogic:
      "index.ts 启动存储与监听，createApp() 注入所有服务并挂载 Hono 路由，cli.ts 分发三种进程角色。",
  },
  "packages/server/src/routes": {
    title: "Hono HTTP & WebSocket 路由层",
    summary:
      "暴露全部 /api/* REST 接口、/api/ws 多路复用协议、文件预览与会话流接口。",
    keyLogic:
      "薄路由工厂模式，负责参数校验、响应组装与流式转发，核心业务下沉至 services/display/interactions。",
  },
  "packages/server/src/middleware": {
    title: "安全与认证中间件",
    summary:
      "Host 校验、CORS、防 CSRF 自定义头、Cookie/Desktop Token 认证与允许主机动态更新。",
    keyLogic:
      "统一守卫主 API 与 WS upgrade 请求，区分公开分享路径与受保护管理接口。",
  },
  "packages/server/src/services": {
    title: "核心业务编排服务层",
    summary:
      "会话命令编排、标题生成、模型信息、CLI 更新、浏览器档案、网络绑定与服务端配置。",
    keyLogic:
      "集中复用业务规则与参数继承，禁止反向依赖 routes 层，供 HTTP API 与飞书通道共同调用。",
  },
  "packages/server/src/interactions": {
    title: "审批与提问仲裁层",
    summary: "统一管理待审批工具调用、结构化提问与多端并发回答冲突解决。",
    keyLogic:
      "InteractionBroker 用操作版本与 CAS 保证同一请求只被解决一次，兼容进程内与 bridge 持有者。",
  },
  "packages/server/src/runtime": {
    title: "Embedded/External 运行时抽象层",
    summary:
      "隔离 Web Shell 与 Agent Runtime 进程，支持外置独立运行态以实现 Web 零中断更新。",
    keyLogic:
      "EmbeddedRuntimeController 直接委托本地 Supervisor，HttpRuntimeController 通过 Bearer Token HTTP/SSE 通信。",
  },
  "packages/server/src/supervisor": {
    title: "Agent 进程监管与调度器",
    summary:
      "管理活跃 Agent 子进程池、并发排队（WorkerQueue）、空闲回收与外部会话追踪。",
    keyLogic:
      "Supervisor 维护 sessionId↔Process 映射与 admission 策略，Process 管理单会话 turn 状态机与消息队列。",
  },
  "packages/server/src/sdk/providers": {
    title: "多 Provider 执行适配器",
    summary:
      "对接 Claude、Codex、Gemini/ACP、Agy、Pi、Mcode、Dsh、Cursor 的具体运行与流式协议。",
    keyLogic:
      "封装 CLI 启动参数、JSON-RPC/ACP/SDK 帧解析、审批回调、分叉/回滚与模型/用量查询。",
  },
  "packages/server/src/codex-bridge": {
    title: "Codex 4510 外部桥接与账号层",
    summary:
      "对接外部 Codex app-server（4510）、多账号 Profile 管理与外部会话接管控制。",
    keyLogic:
      "CodexBridgeService 维护上游连接与观测事件，与原生子进程模式共享统一交互边界。",
  },
  "packages/server/src/codex-history": {
    title: "Codex 语义历史与目录服务",
    summary:
      "基于 app-server 与 rollout fallback 的 Codex 会话目录及按语义回合分页读取。",
    keyLogic:
      "优化超大 Codex 会话的翻页加载速度，维护 revision 一致性与回退路径。",
  },
  "packages/server/src/codex-events": {
    title: "Codex 事件日志与归并层",
    summary:
      "Codex 实时事件 journal 落盘、截断与回放，支撑断线重连和混合展示。",
    keyLogic: "按有界缓冲策略记录事件，防止长会话内存膨胀。",
  },
  "packages/server/src/sessions": {
    title: "多 Provider 会话读取与归一化层",
    summary:
      "各 provider 专属只读 reader（JSONL/SQLite/zstd）、provider 路由解析与消息格式归一化。",
    keyLogic:
      "统一实现 ISessionReader 接口，把不同 CLI 的原始存储格式归一化为 Yep 标准消息流与摘要。",
  },
  "packages/server/src/display": {
    title: "服务端会话展示投影引擎",
    summary:
      "合并静态历史与实时流式事件，产出有界 snapshot/patch 与按需工具详情缓存。",
    keyLogic:
      "SessionDisplayService + SessionDisplayReducer 将高频流式碎片聚合为紧凑渲染树推送给客户端。",
  },
  "packages/server/src/augments": {
    title: "消息增强与语法高亮层",
    summary:
      "服务端 Markdown/Diff/代码块预处理与结构化增强，减轻移动端主线程渲染负担。",
    keyLogic: "在投影阶段或按需接口中生成可缓存的增强内容块。",
  },
  "packages/server/src/projects": {
    title: "多源项目发现扫描器",
    summary: "扫描各 provider 磁盘目录并按规范化项目路径聚合项目列表与缓存。",
    keyLogic:
      "ProjectScanner 协调各 *-scanner.ts，以只读方式识别本机及外部工具的工作目录。",
  },
  "packages/server/src/indexes": {
    title: "会话摘要与全文检索索引",
    summary:
      "维护持久化 JSON 摘要缓存（SessionIndexService）与全文倒排搜索索引。",
    keyLogic:
      "基于文件 mtime/size 增量校验避免每次全量解析原始 JSONL，显著加速全局列表和搜索。",
  },
  "packages/server/src/metadata": {
    title: "Yep 自有元数据存储",
    summary:
      "持久化自定义标题、置顶、归档、分叉血缘与项目配置等 Yep 侧附加信息。",
    keyLogic:
      "独立于 provider 原生文件，通过原子写盘与 watcher 去重防止并发丢数据。",
  },
  "packages/server/src/session-files": {
    title: "会话文件快照与变更追踪",
    summary:
      "捕获工具执行前后的文件操作记录与内容哈希快照，支撑“本次会话改了哪些文件”视图。",
    keyLogic: "按内容哈希去重存储，区分 live 捕获与历史导入覆盖度。",
  },
  "packages/server/src/watcher": {
    title: "文件监听与进程内事件总线",
    summary:
      "全局 provider 目录监听、聚焦会话高频监听（FocusedSessionWatchManager）与 EventBus。",
    keyLogic:
      "驱动列表实时刷新、WS 广播与推送通知；EventBus 是核心异步解耦枢纽。",
  },
  "packages/server/src/channels": {
    title: "外部 IM 通道（飞书）",
    summary:
      "飞书长连接/事件收件箱、会话绑定、交互卡片审批、入站消息调度与用户 OAuth 授权。",
    keyLogic:
      "将飞书群/私聊映射为 Yep 会话，底层复用 SessionCommandService 与 UploadManager。",
  },
  "packages/server/src/push": {
    title: "Web Push 与原生推送服务",
    summary:
      "基于 VAPID / FCM 的订阅管理、通知触发决策（PushNotifier）与重启去重。",
    keyLogic:
      "监听 EventBus 的审批/完成/失败事件，过滤掉当前已活跃查看的浏览器后发送提醒。",
  },
  "packages/server/src/notifications": {
    title: "未读与已读水位服务",
    summary: "跨设备持久化会话最后已读时间与 needsReview 标记。",
    keyLogic: "供收件箱分层排序、红点提示和跨标签页同步消费。",
  },
  "packages/server/src/side-conversations": {
    title: "旁路对话子系统",
    summary:
      "在不污染主会话上下文的前提下，围绕当前代码/会话发起轻量旁路问答。",
    keyLogic: "按 provider（如 agy/pi 等）复用独立轻量通道与保活状态管理。",
  },
  "packages/server/src/uploads": {
    title: "附件上传与路径隔离管理",
    summary:
      "处理 WebSocket/通道附件上传、大小限制与目录 containment 安全检查。",
    keyLogic: "确保上传附件落盘在受控目录内并可供 agent 读取或前端预览。",
  },
  "packages/server/src/file-preview": {
    title: "统一文件预览核心",
    summary:
      "为 /api/fs、/api/local-file、/api/local-image 提供统一的文件类型检测、文本/图片/视频安全读取。",
    keyLogic: "收敛历史分散的预览接口，统一路径解析与 MIME 判定。",
  },
  "packages/server/src/llm-gateways": {
    title: "模型网关与密钥路由",
    summary: "管理多模型代理网关（如 OhMyRouter 等）密钥配置与基准测速支持。",
    keyLogic: "为支持自定义端点的 provider 提供统一凭据注入。",
  },
  "packages/server/src/maintenance": {
    title: "本地维护服务 (PORT+1)",
    summary: "独立维护端口提供进程状态查询、动态日志级别调整与调试开关。",
    keyLogic: "与主 Hono API 隔离，便于线上问题无侵入诊断。",
  },
  "packages/server/resources": {
    title: "运行时外挂桥接脚本 (Resources)",
    summary:
      "随 server 打包、在启动子进程时注入给 dsh / pi / codex-model-proxy 的原生扩展脚本。",
    keyLogic:
      "不在 TS 静态 import 图中，由对应 provider spawn 时按磁盘路径挂载，改动属 runtime 档。",
  },
  "packages/shared/src": {
    title: "跨端共享协议、类型与核心工具",
    summary:
      "前后端共用消息身份、工具别名、WS 帧类型、文件操作与展示投影契约。",
    keyLogic:
      "整个 Monorepo 的语义基石，任何字段变动都会波及 client、shell 与 runtime。",
  },
  "packages/shared/src/claude-sdk-schema": {
    title: "核心 Zod 消息与工具 Schema",
    summary:
      "以 Zod 定义会话消息、内容块、工具输入输出及权限事件的单一事实源。",
    keyLogic: "同时承担运行期 schema 校验与 TypeScript 静态类型推导。",
  },
  "packages/desktop/src": {
    title: "Tauri 桌面管理壳前端",
    summary: "桌面端安装向导、服务状态与本地运行控制界面。",
    keyLogic: "通过 tauri.ts 调用 Rust 侧 sidecar/installer/pty 命令。",
  },
  "packages/mobile/src": {
    title: "Tauri 移动端壳前端",
    summary: "移动 WebView 壳与服务器连接配置入口。",
    keyLogic: "配合 static-shim 与原生插件提供移动端持久化通知与深链。",
  },
};

export const FILE_SEMANTICS: Record<string, SemanticNote> = {
  "packages/server/src/index.ts": {
    summary:
      "服务端主入口（startServer）：初始化全部持久化服务、选择 Embedded/External Runtime、挂载 /api/ws 与飞书运行时。",
    keyLogic:
      "决定进程生命周期、监听端口（PORT+0/+1）、watcher 启动和优雅关闭顺序。",
  },
  "packages/server/src/app.ts": {
    summary:
      "Hono 应用工厂（createApp）：完成全部 Service 依赖注入与 40+ 组 HTTP API 路由注册。",
    keyLogic:
      "排查任意 HTTP 路由挂载前缀、认证例外与服务注入关系的唯一总入口。",
  },
  "packages/server/src/cli.ts": {
    summary:
      "命令行进程分发入口：支持主 Web 服务、独立外置 Agent Runtime 进程与纯 Codex Bridge 三种模式。",
    keyLogic:
      "定义 runServer / runAgentRuntimeOnlyProcess / runCodexBridgeOnly 三条进程启动边界。",
  },
  "packages/server/src/services/SessionCommandService.ts": {
    summary:
      "会话控制中枢：统一承接 start / create / resume / queue / send / interrupt 命令与分叉编辑逻辑。",
    keyLogic:
      "校验 provider 策略、继承凭据与配置、写元数据/recents 后委托 RuntimeController 执行。",
  },
  "packages/server/src/interactions/SessionInteractionService.ts": {
    summary:
      "审批与结构化提问统一处理服务：仲裁 pending-input 持有者并转发用户响应。",
    keyLogic:
      "协调本地 Process 与 Codex Bridge 两类审批来源，经 InteractionBroker 保证幂等与防重。",
  },
  "packages/server/src/interactions/InteractionBroker.ts": {
    summary:
      "交互请求状态机与 CAS 仲裁器：维护 pending 请求的注册、版本号与持久化解决状态。",
    keyLogic:
      "防止手机端、Web 端与飞书端并发点击同一审批导致重复执行或状态错乱。",
  },
  "packages/server/src/supervisor/Supervisor.ts": {
    summary:
      "Worker 进程总管：管理会话与 Process 映射、并发上限排队、抢占与空闲回收。",
    keyLogic:
      "协调 WorkerQueue、ExternalSessionTracker 与 EventBus，向外广播 ownership 变化。",
  },
  "packages/server/src/supervisor/Process.ts": {
    summary:
      "单个活跃会话的运行态状态机：管理当前 turn、等待输入态、消息缓冲与异常退出清理。",
    keyLogic:
      "消费 AgentSession 异步迭代器，把底层 provider 事件转为统一的进程状态与输出流。",
  },
  "packages/server/src/display/SessionDisplayService.ts": {
    summary:
      "会话展示投影服务：维护活跃会话/分支的内存投影树、定时同步、25ms patch 合并与工具详情缓存。",
    keyLogic:
      "连接历史源与运行态事件，向 HTTP/WS 提供轻量 snapshot 与增量 patch。",
  },
  "packages/server/src/display/SessionDisplayReducer.ts": {
    summary:
      "展示投影纯函数归约器：将历史消息与实时流式 delta 折叠为有序展示节点与工具组。",
    keyLogic:
      "决定前端看到的回合状态、工具折叠分组、思考块与错误结果呈现，是核心状态机。",
  },
  "packages/server/src/routes/sessions.ts": {
    summary:
      "会话主路由大总管（巨石文件）：覆盖会话启停、消息发送、审批回答、元数据、子 agent 与克隆。",
    keyLogic: "高扇出路由集合，是优先建议按子域拆分的重构目标之一。",
  },
  "packages/server/src/routes/session-display.ts": {
    summary:
      "会话展示投影与工具详情路由：提供 display snapshot/view、按需详情、输出流与文件变更查询。",
    keyLogic:
      "装配历史 source 与 file operation store，注意部分查询会顺带导入派生 operation 记录。",
  },
  "packages/server/src/routes/ws-handlers.ts": {
    summary:
      "WebSocket 多路复用核心处理器：将 WS request 转发回 Hono app.fetch，并管理实时订阅通道。",
    keyLogic:
      "负责 runtime/display/activity/focused watcher 四类订阅与发送队列背压控制。",
  },
  "packages/server/src/sdk/providers/codex.ts": {
    summary:
      "Codex Provider 核心实现（7,000+ 行巨石文件）：封装 app-server 交互、审批、分叉、回滚与模型控制。",
    keyLogic:
      "仓库最大单文件，聚合了进程管理、协议转换、事件缓冲与兼容分支，是头号模块化拆分对象。",
  },
  "packages/server/src/codex-bridge/CodexBridgeService.ts": {
    summary:
      "Codex 4510 Bridge 服务（4,200+ 行）：管理上游外部 app-server 进程、会话接管与事件桥接。",
    keyLogic:
      "支撑外部 Codex 会话实时同步与控制权移交，需重点关注启动失败时的子进程组清理策略。",
  },
  "packages/server/src/sdk/providers/agy.ts": {
    summary:
      "Antigravity CLI (agy) 原生 Provider：通过 ACP 与热 Language Server 池驱动对话、审批、/swarm 与 Artifact。",
    keyLogic:
      "严格只读 ~/.gemini/antigravity-cli，配合 agy-ls-pool 实现快速预热与子会话工具流隔离。",
  },
  "packages/server/src/sdk/providers/pi.ts": {
    summary:
      "Pi Coding Agent Provider：以 RPC 模式挂载 pi-yep-extension.mjs 实现流式执行与原生会话树分叉。",
    keyLogic: "同步支持 Google AI Ultra 代理分流、模型兼容与扩展工具桥接。",
  },
  "packages/server/src/sdk/providers/dsh.ts": {
    summary:
      "DeepSeek Harness (dsh) 全功能原生 Provider：通过 --patch 挂载 dsh-yep-bridge.mjs 实现完整交互。",
    keyLogic:
      "已取代早期内嵌 dsh web 代理方案，支持 steer、审批、结构化提问、目标与编辑分支。",
  },
  "packages/server/src/sdk/providers/mcode.ts": {
    summary:
      "MiniMax Code (mcode) Provider：通过 mcode acp 对接 CLI，并只读共享 ~/.minimax 历史。",
    keyLogic: "兼容 CLI 与桌面 App 的共享会话目录，避免写库冲突。",
  },
  "packages/server/src/sdk/providers/cursor.ts": {
    summary:
      "Cursor Provider：支持 CLI/App 原生会话只读发现、接管与 Keychain 登录态解耦。",
    keyLogic: "只读读取 ~/.cursor/acp-sessions/*/store.db，防探测超时误降级。",
  },
  "packages/server/src/sessions/normalization.ts": {
    summary:
      "跨 Provider 消息归一化核心（3,500+ 行）：把各家原始记录转为统一的 Yep 消息与内容块结构。",
    keyLogic:
      "决定历史展示与流式展示的一致性，改动会影响所有 provider 历史回放。",
  },
  "packages/server/src/sessions/codex-reader.ts": {
    summary:
      "Codex Rollout/JSONL 历史读取器（3,500+ 行）：解析 Codex 磁盘轨迹、分叉边界与工具结果。",
    keyLogic: "为 CodexSessionCatalog 和历史回放提供底层解析与兼容回退。",
  },
  "packages/server/src/watcher/EventBus.ts": {
    summary:
      "服务端进程内事件总线：定义全部实时事件联合类型并向 WS、推送、Webhook 广播。",
    keyLogic:
      "解耦状态变更生产者与下游通知消费者，是跨模块异步影响面的核心枢纽。",
  },
  "packages/client/src/pages/SessionPage.tsx": {
    summary:
      "会话主界面（3,000+ 行巨石组件）：统筹消息列表、流状态、审批条、输入框、工具详情抽屉与旁路面板。",
    keyLogic: "前端状态汇聚点，渲染性能高度依赖子组件 memo 稳定性与引用缓存。",
  },
  "packages/client/src/api/client.ts": {
    summary:
      "前端 HTTP API 客户端（2,800+ 行）：集中定义全站 REST 调用方法与类型签名。",
    keyLogic:
      "前端侧最完整的 API 契约清单，直接映射到 packages/server/src/routes/*。",
  },
  "packages/client/src/hooks/useSession.ts": {
    summary:
      "会话总控 Hook（2,200+ 行）：串联流订阅、消息合并、待确认队列、输入提交与模式切换。",
    keyLogic:
      "协调投影流与旧消息回退，管理实时回显确认（confirmPendingMessage）与重连恢复。",
  },
  "packages/client/src/hooks/useProjectedSessionMessages.ts": {
    summary:
      "投影消息流 Hook：维护服务端下发的 Display snapshot/patch 并转为客户端渲染列表。",
    keyLogic:
      "高频更新路径，需重点关注数组不可变引用与增量计算避免 O(M×N) 抖动。",
  },
  "packages/client/src/components/NewSessionForm.tsx": {
    summary:
      "新建会话与主输入框表单（2,500+ 行）：整合 Provider/模型/思考强度切换、附件与斜杠命令。",
    keyLogic: "移动端高频交互入口，需同步遵守字体字号规范与双语约束。",
  },
  "packages/client/src/components/SessionInspector.tsx": {
    summary:
      "会话诊断检查器（2,000+ 行）：透视原始消息、事件流、状态来源与存储细节。",
    keyLogic: "排查“显示异常/状态分歧”时的一手前端调试视图。",
  },
  "packages/server/src/channels/feishu/inbound-processor.ts": {
    summary:
      "飞书入站消息编排器（1,900+ 行）：解析群聊/私聊命令、路由绑定会话并驱动执行与卡片回传。",
    keyLogic: "衔接飞书事件流与 SessionCommandService，保障消息幂等消费。",
  },
  "packages/server/src/uploads/manager.ts": {
    summary:
      "上传文件管理器（1,900+ 行）：处理分片上传、路径安全隔离、清理策略与元数据索引。",
    keyLogic: "服务 Web WS 上传与飞书附件入站两条通道。",
  },
};

export function classifyDomain(filePath: string): string {
  const p = filePath.replaceAll("\\", "/");
  if (p.startsWith("packages/shared/")) return "shared-contracts";
  if (p.startsWith("packages/desktop/") || p.startsWith("packages/mobile/")) {
    return "native-shells";
  }
  if (p.startsWith("packages/client/src/")) {
    if (
      p.startsWith("packages/client/src/api/") ||
      p.startsWith("packages/client/src/hooks/") ||
      p.startsWith("packages/client/src/lib/") ||
      p.startsWith("packages/client/src/contexts/") ||
      p.startsWith("packages/client/src/providers/") ||
      p.startsWith("packages/client/src/types")
    ) {
      return "client-state";
    }
    return "client-ui";
  }
  if (p.startsWith("packages/server/resources/")) return "providers";
  if (p.startsWith("packages/server/src/")) {
    const rest = p.slice("packages/server/src/".length);
    const top = rest.includes("/") ? rest.split("/")[0] : "";
    if (
      top === "" ||
      top === "routes" ||
      top === "middleware" ||
      top === "auth" ||
      top === "frontend" ||
      top === "https" ||
      top === "network" ||
      top === "maintenance" ||
      top === "logging"
    ) {
      return "web-shell";
    }
    if (
      top === "services" ||
      top === "interactions" ||
      top === "side-conversations" ||
      top === "uploads" ||
      top === "file-preview" ||
      top === "session-shares" ||
      top === "terminal" ||
      top === "agent-commands" ||
      top === "utils"
    ) {
      return "orchestration";
    }
    if (top === "runtime" || top === "supervisor") {
      return "runtime-supervisor";
    }
    if (
      top === "sdk" ||
      top === "codex-bridge" ||
      top === "codex" ||
      top === "bridge-common"
    ) {
      return "providers";
    }
    if (
      top === "sessions" ||
      top === "display" ||
      top === "augments" ||
      top === "codex-history" ||
      top === "codex-events" ||
      top === "highlighting"
    ) {
      return "display-history";
    }
    if (
      top === "projects" ||
      top === "indexes" ||
      top === "metadata" ||
      top === "session-files" ||
      top === "watcher" ||
      top === "archive" ||
      top === "recents" ||
      top === "sqlite"
    ) {
      return "storage-index";
    }
    if (
      top === "channels" ||
      top === "push" ||
      top === "notifications" ||
      top === "webhooks" ||
      top === "llm-gateways"
    ) {
      return "integrations";
    }
  }
  return "web-shell";
}

export function getFolderKey(filePath: string): string {
  const parts = filePath.split("/");
  if (parts.length <= 2) return parts[0] ?? ".";
  if (parts[0] === "packages" && parts[2] === "src") {
    if (parts.length === 4) return parts.slice(0, 3).join("/");
    if (parts[3] === "components" && parts[4] === "tools") {
      return "packages/client/src/components/tools";
    }
    if (parts[3] === "sdk" && parts[4] === "providers") {
      return "packages/server/src/sdk/providers";
    }
    return parts.slice(0, 4).join("/");
  }
  if (parts[0] === "packages" && parts[2] === "resources") {
    return "packages/server/resources";
  }
  return parts.slice(0, 3).join("/");
}

export function resolveFolderSemantic(folderPath: string): {
  title: string;
  summary: string;
  keyLogic: string;
  source: SemanticSource;
} {
  const exact = FOLDER_SEMANTICS[folderPath];
  if (exact) {
    return {
      title: exact.title ?? folderPath.split("/").pop() ?? folderPath,
      summary: exact.summary,
      keyLogic: exact.keyLogic,
      source: "curated",
    };
  }
  const leaf = folderPath.split("/").pop() ?? folderPath;
  return {
    title: leaf,
    summary: `位于 ${folderPath} 的子模块目录。`,
    keyLogic: "点击下方具体文件查看导出符号、依赖上下游与源码注释解析。",
    source: "inferred",
  };
}

export function inferFileSemantic(params: {
  filePath: string;
  folderSummary: string;
  jsdocSummary?: string;
  exportNames: string[];
  httpRoutes: string[];
  eventsEmitted: string[];
  eventsListened: string[];
}): { summary: string; keyLogic: string; source: SemanticSource } {
  const curated = FILE_SEMANTICS[params.filePath];
  if (curated) {
    return {
      summary: curated.summary,
      keyLogic: curated.keyLogic,
      source: "curated",
    };
  }

  const base = params.filePath.split("/").pop() ?? params.filePath;
  const stem = base.replace(/\.(tsx?|mjs|js|css)$/, "");
  const parts: string[] = [];

  if (params.httpRoutes.length > 0) {
    parts.push(
      `注册 ${params.httpRoutes.length} 条 HTTP 路由（如 ${params.httpRoutes.slice(0, 3).join("、")}）`,
    );
  }
  if (params.eventsEmitted.length > 0) {
    parts.push(`发布事件 ${params.eventsEmitted.slice(0, 3).join(" / ")}`);
  }
  if (params.eventsListened.length > 0) {
    parts.push(`订阅事件 ${params.eventsListened.slice(0, 3).join(" / ")}`);
  }
  if (params.exportNames.length > 0) {
    parts.push(
      `对外导出 ${params.exportNames.slice(0, 5).join("、")}${params.exportNames.length > 5 ? ` 等 ${params.exportNames.length} 个符号` : ""}`,
    );
  }

  if (params.jsdocSummary) {
    return {
      summary: params.jsdocSummary,
      keyLogic:
        parts.length > 0
          ? `${parts.join("；")}。`
          : `所属模块职责：${params.folderSummary}`,
      source: "jsdoc",
    };
  }

  let roleHint = "模块实现文件";
  if (params.filePath.includes("/routes/")) roleHint = "Hono API 路由定义";
  else if (params.filePath.includes("/hooks/"))
    roleHint = "React 状态与副作用 Hook";
  else if (params.filePath.includes("/pages/")) roleHint = "前端页面视图组件";
  else if (params.filePath.includes("/components/tools/"))
    roleHint = "工具调用结果渲染组件";
  else if (params.filePath.includes("/components/")) roleHint = "前端 UI 组件";
  else if (params.filePath.includes("/sdk/providers/"))
    roleHint = "Agent Provider 协议适配模块";
  else if (params.filePath.includes("/sessions/"))
    roleHint = "会话历史读取或消息归一模块";
  else if (params.filePath.includes("/projects/"))
    roleHint = "项目目录扫描与识别模块";
  else if (params.filePath.includes("/services/"))
    roleHint = "服务端业务编排服务";
  else if (params.filePath.startsWith("packages/shared/"))
    roleHint = "跨端共享 Schema 或工具模块";
  else if (params.filePath.endsWith(".css")) roleHint = "样式表定义";

  return {
    summary: `${stem} — ${roleHint}。`,
    keyLogic:
      parts.length > 0
        ? `${parts.join("；")}。`
        : `归属目录职责：${params.folderSummary}`,
    source: "inferred",
  };
}
