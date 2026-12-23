import type {
  ReportComment,
  ReportCommentAnchor,
  ReportDocument,
  ReportDocumentResponse,
} from "@yep-anywhere/shared";
import {
  type CSSProperties,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { api, getDesktopAuthToken } from "../api/client";
import { useFilePreview } from "../components/FilePreviewPanel";
import {
  NewSessionForm,
  type NewSessionFormStartedInfo,
} from "../components/NewSessionForm";
import { PageHeader } from "../components/PageHeader";
import { Skeleton } from "../components/Skeleton";
import { Modal } from "../components/ui/Modal";
import { PanelResizeHandle } from "../components/ui/PanelResizeHandle";
import { useToastContext } from "../contexts/ToastContext";
import { useHideSplashOnReady } from "../hooks/useHideSplashOnReady";
import { isModifiedClick, isSelectingWithin } from "../hooks/useLocalFileLinks";
import {
  MIN_SESSION_WIDTH,
  useResizablePanel,
} from "../hooks/useResizablePanel";
import { useI18n } from "../i18n";
import { useNavigationLayout } from "../layouts";
import { writeClipboardText } from "../lib/clipboard";
import { formatSmartTime } from "../lib/datetime";
import {
  extractFileLinkTarget,
  filePageUrl,
  fileRefFromPath,
  hydrateLocalFileLinks,
} from "../lib/fileRef";
import {
  buildReportAnalysisPrompt,
  resolveReportAnalysisProjectId,
} from "../lib/reportAnalysis";
import {
  applyReportCommentHighlights,
  createReportCommentAnchor,
  resolveReportCommentAnchor,
} from "../lib/reportComments";
import { enhanceReportImages } from "../lib/reportImages";
import { UI_KEYS } from "../lib/storageKeys";
import type { SessionNavigationState } from "../types";
import { type EmbeddedSessionChange, EmbeddedSessionView } from "./SessionPage";

interface HeadingItem {
  id: string;
  depth: number;
  text: string;
}

interface ReportSelectionDraft {
  anchor: ReportCommentAnchor;
  top: number;
  left: number;
}

interface ReportCommentEditorState {
  reportPath: string;
  anchor: ReportCommentAnchor;
  commentId?: string;
  body: string;
}

interface ReportAnalysisDialogState {
  projectId: string;
  document: ReportDocument;
  anchor: ReportCommentAnchor;
}

interface ReportAnalysisSessionState {
  projectId: string;
  sessionId: string;
  branchId?: string;
  navigationState?: SessionNavigationState | null;
}

const MIN_ANALYSIS_PANEL_WIDTH = 340;
const MAX_ANALYSIS_PANEL_RATIO = 0.65;
const defaultAnalysisPanelWidth = (viewportWidth: number) =>
  Math.min(Math.max(viewportWidth * 0.36, 400), 560);

type ReportReadingSize = "small" | "compact" | "default" | "large" | "xlarge";
type ReportLineSpacing = "compact" | "normal" | "relaxed" | "loose";

const REPORT_READING_SIZES: readonly ReportReadingSize[] = [
  "small",
  "compact",
  "default",
  "large",
  "xlarge",
];
const REPORT_LINE_SPACINGS: readonly ReportLineSpacing[] = [
  "compact",
  "normal",
  "relaxed",
  "loose",
];
const DEFAULT_REPORT_READING_SIZE: ReportReadingSize = "default";
const DEFAULT_REPORT_LINE_SPACING: ReportLineSpacing = "relaxed";

const HEADING_PATTERN = /^(#{1,4})\s+(.+?)\s*#*$/;

function loadDocumentPanelExpanded(): boolean {
  if (typeof window === "undefined") return true;

  try {
    const stored = window.localStorage.getItem(
      UI_KEYS.reportsDocumentPanelExpanded,
    );
    return stored === null ? true : stored === "true";
  } catch {
    return true;
  }
}

function saveDocumentPanelExpanded(expanded: boolean): void {
  try {
    window.localStorage.setItem(
      UI_KEYS.reportsDocumentPanelExpanded,
      String(expanded),
    );
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
}

function loadTocPanelExpanded(): boolean {
  if (typeof window === "undefined") return true;

  try {
    const stored = window.localStorage.getItem(UI_KEYS.reportsTocPanelExpanded);
    return stored === null ? true : stored === "true";
  } catch {
    return true;
  }
}

function saveTocPanelExpanded(expanded: boolean): void {
  try {
    window.localStorage.setItem(
      UI_KEYS.reportsTocPanelExpanded,
      String(expanded),
    );
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
}

function loadReportReadingSize(): ReportReadingSize {
  if (typeof window === "undefined") return DEFAULT_REPORT_READING_SIZE;

  try {
    const stored = window.localStorage.getItem(UI_KEYS.reportsReadingSize);
    if (
      stored &&
      (REPORT_READING_SIZES as readonly string[]).includes(stored)
    ) {
      return stored as ReportReadingSize;
    }
    return DEFAULT_REPORT_READING_SIZE;
  } catch {
    return DEFAULT_REPORT_READING_SIZE;
  }
}

function saveReportReadingSize(size: ReportReadingSize): void {
  try {
    window.localStorage.setItem(UI_KEYS.reportsReadingSize, size);
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
}

function loadReportLineSpacing(): ReportLineSpacing {
  if (typeof window === "undefined") return DEFAULT_REPORT_LINE_SPACING;

  try {
    const stored = window.localStorage.getItem(UI_KEYS.reportsLineSpacing);
    if (
      stored &&
      (REPORT_LINE_SPACINGS as readonly string[]).includes(stored)
    ) {
      return stored as ReportLineSpacing;
    }
    return DEFAULT_REPORT_LINE_SPACING;
  } catch {
    return DEFAULT_REPORT_LINE_SPACING;
  }
}

function saveReportLineSpacing(spacing: ReportLineSpacing): void {
  try {
    window.localStorage.setItem(UI_KEYS.reportsLineSpacing, spacing);
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
}

function DocumentPanelToggleIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="9" y1="3" x2="9" y2="21" />
      <polyline points={expanded ? "16 9 13 12 16 15" : "13 9 16 12 13 15"} />
    </svg>
  );
}

function TocPanelToggleIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="15" y1="3" x2="15" y2="21" />
      <polyline points={expanded ? "8 9 11 12 8 15" : "11 9 8 12 11 15"} />
    </svg>
  );
}

function parseHeadings(markdown: string): HeadingItem[] {
  const seen = new Map<string, number>();
  const headings: HeadingItem[] = [];
  let inFence = false;

  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = HEADING_PATTERN.exec(trimmed);
    if (!match?.[1] || !match[2]) continue;

    const text = cleanHeadingText(match[2]);
    if (!text) continue;

    const baseId = slugify(text) || `section-${headings.length + 1}`;
    const count = seen.get(baseId) ?? 0;
    seen.set(baseId, count + 1);
    headings.push({
      id: count === 0 ? baseId : `${baseId}-${count + 1}`,
      depth: match[1].length,
      text,
    });
  }

  return headings;
}

function cleanHeadingText(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_~#]/g, "")
    .trim();
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function countMarkdownLines(markdown: string): number {
  if (!markdown) return 0;
  return markdown.split(/\r?\n/).length;
}

function getDisplayPath(document: ReportDocument): string {
  return document.absolutePath || document.path;
}

function readReportSelection(
  article: HTMLElement,
): ReportSelectionDraft | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) {
    return null;
  }

  const range = selection.getRangeAt(0);
  const anchor = createReportCommentAnchor(article, range);
  if (!anchor || anchor.exact.length > 4_000) return null;

  const rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;

  const horizontalMargin = 116;
  const left = Math.min(
    Math.max(horizontalMargin, rect.left + rect.width / 2),
    Math.max(horizontalMargin, window.innerWidth - horizontalMargin),
  );
  const top =
    rect.bottom + 52 <= window.innerHeight
      ? rect.bottom + 8
      : Math.max(8, rect.top - 44);

  return { anchor, top, left };
}

function ReportCommentEditor({
  editor,
  saving,
  onBodyChange,
  onClose,
  onSubmit,
}: {
  editor: ReportCommentEditorState;
  saving: boolean;
  onBodyChange: (body: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { t } = useI18n();
  const editing = Boolean(editor.commentId);

  return (
    <Modal
      title={editing ? t("reportsEditComment") : t("reportsAddComment")}
      onClose={onClose}
      draggable
    >
      <form className="report-comment-editor" onSubmit={onSubmit}>
        <blockquote className="report-comment-quote">
          {editor.anchor.exact}
        </blockquote>
        <label className="report-comment-label" htmlFor="report-comment-body">
          {t("reportsCommentLabel")}
        </label>
        <textarea
          id="report-comment-body"
          value={editor.body}
          onChange={(event) => onBodyChange(event.target.value)}
          placeholder={t("reportsCommentPlaceholder")}
          maxLength={10_000}
          rows={6}
          required
        />
        <div className="report-comment-editor-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            disabled={saving}
          >
            {t("reportsCommentCancel")}
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={saving || !editor.body.trim()}
          >
            {saving ? t("reportsCommentSaving") : t("reportsCommentSave")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ReportAnalysisModal({
  dialog,
  locale,
  onClose,
  onStarted,
}: {
  dialog: ReportAnalysisDialogState;
  locale: string;
  onClose: () => void;
  onStarted: (info: NewSessionFormStartedInfo) => void;
}) {
  const { t } = useI18n();
  const displayPath = getDisplayPath(dialog.document);
  const buildPrompt = useCallback(
    (typedMessage: string) =>
      buildReportAnalysisPrompt({
        document: dialog.document,
        anchor: dialog.anchor,
        question: typedMessage,
        locale,
      }),
    [dialog.anchor, dialog.document, locale],
  );

  return (
    <Modal title={t("reportsAnalyzeModalTitle")} onClose={onClose} draggable>
      <div className="report-analysis-dialog">
        <div className="report-analysis-context">
          <div className="report-analysis-doc-meta" title={displayPath}>
            <span className="report-analysis-doc-title">
              {dialog.document.title}
            </span>
            <code className="report-analysis-doc-path">{displayPath}</code>
          </div>
          <blockquote className="report-comment-quote">
            {dialog.anchor.exact}
          </blockquote>
        </div>
        <NewSessionForm
          variant="dialog"
          projectId={dialog.projectId}
          rows={4}
          allowEmptyMessage
          placeholder={t("reportsAnalyzePlaceholder")}
          draftKeySuffix={`report-analysis:${dialog.document.path}`}
          buildSubmitMessage={buildPrompt}
          onSessionStarted={onStarted}
        />
      </div>
    </Modal>
  );
}

function ReportAnalysisSessionPanel({
  session,
  mobile,
  onSessionChange,
  onClose,
}: {
  session: ReportAnalysisSessionState;
  mobile: boolean;
  onSessionChange: (change: EmbeddedSessionChange) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const panelRef = useRef<HTMLElement>(null);
  const resize = useResizablePanel({
    storageKey: UI_KEYS.reportsAnalysisPanelWidthRatio,
    defaultWidth: defaultAnalysisPanelWidth,
    minWidth: MIN_ANALYSIS_PANEL_WIDTH,
    maxRatio: MAX_ANALYSIS_PANEL_RATIO,
    enabled: !mobile,
    getLayout: () => {
      const row = panelRef.current?.parentElement?.getBoundingClientRect();
      return row && row.width > 0
        ? { availableWidth: row.width - MIN_SESSION_WIDTH, right: row.right }
        : null;
    },
  });

  const panelStyle = !mobile
    ? ({
        "--reports-analysis-panel-width": `${resize.width}px`,
      } as CSSProperties)
    : undefined;

  return (
    <aside
      ref={panelRef}
      id="reports-analysis-panel"
      className={`reports-analysis-panel${
        mobile ? " reports-analysis-panel--mobile" : ""
      }${resize.isResizing ? " reports-analysis-panel--resizing" : ""}`}
      aria-label={t("reportsAnalysisPanelLabel")}
      style={panelStyle}
    >
      {!mobile && (
        <PanelResizeHandle
          panel={resize}
          label={t("actionResizeAnalysisPanel")}
          hint={t("actionResizeAnalysisPanelHint")}
        />
      )}
      <EmbeddedSessionView
        projectId={session.projectId}
        sessionId={session.sessionId}
        branchId={session.branchId}
        initialNavigationState={session.navigationState}
        onSessionChange={onSessionChange}
        onClose={onClose}
        closeLabel={t("reportsAnalysisClosePanel")}
        openFullSessionLabel={t("reportsAnalysisOpenFullSession")}
      />
    </aside>
  );
}

function ReportsTypographyControl({
  readingSize,
  lineSpacing,
  onReadingSizeChange,
  onLineSpacingChange,
  onReset,
}: {
  readingSize: ReportReadingSize;
  lineSpacing: ReportLineSpacing;
  onReadingSizeChange: (size: ReportReadingSize) => void;
  onLineSpacingChange: (spacing: ReportLineSpacing) => void;
  onReset: () => void;
}) {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const [popoverPosition, setPopoverPosition] = useState<{
    top: number;
    left?: number;
    right?: number;
  } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const isCustomized =
    readingSize !== DEFAULT_REPORT_READING_SIZE ||
    lineSpacing !== DEFAULT_REPORT_LINE_SPACING;

  useEffect(() => {
    if (!isOpen) return;

    const close = () => {
      setIsOpen(false);
      setPopoverPosition(null);
      triggerRef.current?.blur();
    };
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const clickedInWrapper = wrapperRef.current?.contains(target);
      const clickedInPopover = popoverRef.current?.contains(target);
      if (!clickedInWrapper && !clickedInPopover) {
        close();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", close);
    };
  }, [isOpen]);

  const togglePopover = () => {
    if (isOpen) {
      setIsOpen(false);
      setPopoverPosition(null);
      triggerRef.current?.blur();
      return;
    }

    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const popoverWidth = 288;
      const popoverHeight = 168;
      const margin = 8;
      const top =
        rect.bottom + margin + popoverHeight > window.innerHeight
          ? Math.max(margin, rect.top - popoverHeight - margin)
          : rect.bottom + margin;

      if (rect.right - popoverWidth < margin) {
        setPopoverPosition({ top, left: Math.max(margin, rect.left) });
      } else {
        setPopoverPosition({
          top,
          right: Math.max(margin, window.innerWidth - rect.right),
        });
      }
    }
    setIsOpen(true);
  };

  const readingSizeLabels: Record<ReportReadingSize, string> = {
    small: t("reportsReadingSizeSmall"),
    compact: t("reportsReadingSizeCompact"),
    default: t("reportsReadingSizeDefault"),
    large: t("reportsReadingSizeLarge"),
    xlarge: t("reportsReadingSizeXLarge"),
  };

  const lineSpacingLabels: Record<ReportLineSpacing, string> = {
    compact: t("reportsLineSpacingCompact"),
    normal: t("reportsLineSpacingNormal"),
    relaxed: t("reportsLineSpacingRelaxed"),
    loose: t("reportsLineSpacingLoose"),
  };

  return (
    <div className="reports-typography-control" ref={wrapperRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`reports-typography-trigger${isOpen ? " is-open" : ""}${
          isCustomized ? " is-customized" : ""
        }`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          togglePopover();
        }}
        title={t("reportsReadingSettings")}
        aria-label={t("reportsReadingSettings")}
        aria-expanded={isOpen}
      >
        <span aria-hidden="true">Aa</span>
      </button>
      {isOpen &&
        createPortal(
          <div
            ref={popoverRef}
            className="reports-typography-popover"
            role="dialog"
            aria-label={t("reportsReadingSettings")}
            style={{
              position: "fixed",
              top: popoverPosition?.top ?? 100,
              ...(popoverPosition?.left !== undefined
                ? { left: popoverPosition.left }
                : { right: popoverPosition?.right ?? 20 }),
            }}
          >
            <div className="reports-typography-header">
              <span className="reports-typography-title">
                {t("reportsReadingSettings")}
              </span>
              <button
                type="button"
                className="reports-typography-reset"
                onClick={onReset}
                disabled={!isCustomized}
              >
                {t("reportsReadingReset")}
              </button>
            </div>

            <div className="reports-typography-group">
              <span className="reports-typography-label">
                {t("reportsReadingSizeLabel")}
              </span>
              <div
                className="reports-typography-segmented"
                role="group"
                aria-label={t("reportsReadingSizeLabel")}
              >
                {REPORT_READING_SIZES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={`reports-typography-option${
                      readingSize === option ? " active" : ""
                    }`}
                    aria-pressed={readingSize === option}
                    onClick={() => onReadingSizeChange(option)}
                  >
                    {readingSizeLabels[option]}
                  </button>
                ))}
              </div>
            </div>

            <div className="reports-typography-group">
              <span className="reports-typography-label">
                {t("reportsLineSpacingLabel")}
              </span>
              <div
                className="reports-typography-segmented"
                role="group"
                aria-label={t("reportsLineSpacingLabel")}
              >
                {REPORT_LINE_SPACINGS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={`reports-typography-option${
                      lineSpacing === option ? " active" : ""
                    }`}
                    aria-pressed={lineSpacing === option}
                    onClick={() => onLineSpacingChange(option)}
                  >
                    {lineSpacingLabels[option]}
                  </button>
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

function ReportsDocumentMenu({ report }: { report: ReportDocument }) {
  const { t } = useI18n();
  const { showToast } = useToastContext();
  const [isOpen, setIsOpen] = useState(false);
  const [dropdownPosition, setDropdownPosition] = useState<{
    top: number;
    left?: number;
    right?: number;
  } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const clickedInWrapper = wrapperRef.current?.contains(target);
      const clickedInDropdown = dropdownRef.current?.contains(target);
      if (!clickedInWrapper && !clickedInDropdown) {
        setIsOpen(false);
        setDropdownPosition(null);
        triggerRef.current?.blur();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setIsOpen(false);
      setDropdownPosition(null);
      triggerRef.current?.blur();
    };
    const handleScroll = () => {
      setIsOpen(false);
      setDropdownPosition(null);
      triggerRef.current?.blur();
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("scroll", handleScroll, true);
    };
  }, [isOpen]);

  const closeMenu = () => {
    setIsOpen(false);
    setDropdownPosition(null);
    triggerRef.current?.blur();
  };

  const toggleMenu = () => {
    if (isOpen) {
      closeMenu();
      return;
    }

    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const dropdownWidth = 176;
      const dropdownHeight = 42;
      const margin = 8;
      const top =
        rect.bottom + margin + dropdownHeight > window.innerHeight
          ? Math.max(margin, rect.top - dropdownHeight - margin)
          : rect.bottom + margin;

      if (rect.right - dropdownWidth < margin) {
        setDropdownPosition({ top, left: Math.max(margin, rect.left) });
      } else {
        setDropdownPosition({
          top,
          right: Math.max(margin, window.innerWidth - rect.right),
        });
      }
    }
    setIsOpen(true);
  };

  const handleCopyPath = async () => {
    closeMenu();
    try {
      await writeClipboardText(getDisplayPath(report));
      showToast(t("reportsPathCopied"), "success");
    } catch (error) {
      console.error("Failed to copy report path:", error);
      showToast(t("reportsPathCopyFailed"), "error");
    }
  };

  return (
    <div
      className={`session-menu-wrapper reports-document-menu ${
        isOpen ? "is-open" : ""
      }`}
      ref={wrapperRef}
    >
      <button
        ref={triggerRef}
        type="button"
        className="session-menu-trigger"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          toggleMenu();
        }}
        title={t("reportsDocumentOptions")}
        aria-label={t("reportsDocumentOptions")}
        aria-expanded={isOpen}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="currentColor"
          stroke="none"
          aria-hidden="true"
        >
          <circle cx="5" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="19" cy="12" r="2" />
        </svg>
      </button>
      {isOpen &&
        createPortal(
          <div
            ref={dropdownRef}
            className="session-menu-dropdown reports-document-menu-dropdown"
            style={{
              position: "fixed",
              top: dropdownPosition?.top ?? 100,
              ...(dropdownPosition?.left !== undefined
                ? { left: dropdownPosition.left }
                : { right: dropdownPosition?.right ?? 20 }),
            }}
          >
            <button type="button" onClick={handleCopyPath}>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              {t("reportsCopyPath")}
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function ReportsPage() {
  const { t, locale } = useI18n();
  const { showToast } = useToastContext();
  const { openSidebar, isWideScreen } = useNavigationLayout();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedPath = searchParams.get("path") || "";
  const urlAnalysisProject = searchParams.get("analysisProject") || "";
  const urlAnalysisSession = searchParams.get("analysisSession") || "";

  const [documents, setDocuments] = useState<ReportDocument[]>([]);
  const [rootPath, setRootPath] = useState("");
  const [filter, setFilter] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [documentData, setDocumentData] =
    useState<ReportDocumentResponse | null>(null);
  const [loadedDocumentPath, setLoadedDocumentPath] = useState<string | null>(
    null,
  );
  const [loadingDocument, setLoadingDocument] = useState(false);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [uploadingReport, setUploadingReport] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [selectionDraft, setSelectionDraft] =
    useState<ReportSelectionDraft | null>(null);
  const [commentEditor, setCommentEditor] =
    useState<ReportCommentEditorState | null>(null);
  const [analysisDialog, setAnalysisDialog] =
    useState<ReportAnalysisDialogState | null>(null);
  const [analysisSession, setAnalysisSession] =
    useState<ReportAnalysisSessionState | null>(() =>
      urlAnalysisProject && urlAnalysisSession
        ? {
            projectId: urlAnalysisProject,
            sessionId: urlAnalysisSession,
          }
        : null,
    );
  const [isAnalysisPanelOpen, setIsAnalysisPanelOpen] = useState(() =>
    Boolean(urlAnalysisProject && urlAnalysisSession),
  );
  const [savingComment, setSavingComment] = useState(false);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [isDocumentPanelExpanded, setIsDocumentPanelExpanded] = useState(
    loadDocumentPanelExpanded,
  );
  const [isTocPanelExpanded, setIsTocPanelExpanded] =
    useState(loadTocPanelExpanded);
  const [readingSize, setReadingSize] = useState<ReportReadingSize>(
    loadReportReadingSize,
  );
  const [lineSpacing, setLineSpacing] = useState<ReportLineSpacing>(
    loadReportLineSpacing,
  );
  const articleRef = useRef<HTMLElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  useHideSplashOnReady(!loadingList || listError !== null);

  useEffect(() => {
    let cancelled = false;
    setLoadingList(true);
    setListError(null);

    api
      .getReports()
      .then((res) => {
        if (cancelled) return;
        setRootPath(res.rootPath);
        setDocuments(res.documents);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setListError(err.message || t("reportsLoadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });

    return () => {
      cancelled = true;
    };
  }, [t]);

  useEffect(() => {
    if (!urlAnalysisProject || !urlAnalysisSession) return;
    setAnalysisSession((current) => {
      if (
        current &&
        current.projectId === urlAnalysisProject &&
        current.sessionId === urlAnalysisSession
      ) {
        return current;
      }
      return {
        projectId: urlAnalysisProject,
        sessionId: urlAnalysisSession,
      };
    });
    setIsAnalysisPanelOpen(true);
  }, [urlAnalysisProject, urlAnalysisSession]);

  useEffect(() => {
    const firstDocument = documents[0];
    if (!loadingList && !selectedPath && firstDocument) {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set("path", firstDocument.path);
          return next;
        },
        { replace: true },
      );
    }
  }, [documents, loadingList, selectedPath, setSearchParams]);

  useEffect(() => {
    if (!selectedPath) {
      setDocumentData(null);
      setDocumentError(null);
      setLoadingDocument(false);
      return;
    }

    let cancelled = false;
    setSelectionDraft(null);
    setCommentEditor(null);
    setAnalysisDialog(null);
    setLoadingDocument(true);
    setDocumentError(null);

    api
      .getReport(selectedPath)
      .then((res) => {
        if (cancelled) return;
        setDocumentData(res);
        setLoadedDocumentPath(selectedPath);
        setActiveHeadingId(null);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setDocumentData(null);
        setDocumentError(err.message || t("reportsDocumentLoadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoadingDocument(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPath, t]);

  const headings = useMemo(
    () => parseHeadings(documentData?.content ?? ""),
    [documentData?.content],
  );
  const renderedHtml = documentData?.renderedHtml ?? "";
  const renderedMarkup = useMemo(
    () => ({ __html: renderedHtml }),
    [renderedHtml],
  );
  const comments = useMemo(
    () => documentData?.comments ?? [],
    [documentData?.comments],
  );
  const analysisProjectId = useMemo(
    () => resolveReportAnalysisProjectId(rootPath, documentData?.metadata),
    [documentData?.metadata, rootPath],
  );

  useEffect(() => {
    if (!renderedHtml) return;
    const article = articleRef.current;
    if (!article) return;

    const renderedHeadings = article.querySelectorAll("h1, h2, h3, h4");
    let headingIndex = 0;
    for (const node of renderedHeadings) {
      const heading = headings[headingIndex];
      headingIndex += 1;
      if (!heading) continue;
      node.id = heading.id;
      node.classList.add("report-heading-anchor");
    }

    for (const anchor of article.querySelectorAll<HTMLAnchorElement>(
      'a[href^="http"]',
    )) {
      anchor.target = "_blank";
      anchor.rel = "noreferrer";
    }

    hydrateLocalFileLinks(article);
  }, [headings, renderedHtml]);

  useEffect(() => {
    if (!renderedHtml) return;
    const article = articleRef.current;
    if (!article) return;

    const controller = new AbortController();
    const blobUrls: string[] = [];
    enhanceReportImages(article, {
      signal: controller.signal,
      loadImage: (url, signal) => api.loadReportImage(url, signal),
      // The desktop iframe authenticates with a header, which `<img>` cannot
      // send, so it has to go through fetch from the start. Everywhere else the
      // native load runs first and fetch is only the recovery path.
      preferFetch: Boolean(getDesktopAuthToken()),
      strings: {
        failed: t("reportsImageLoadFailed"),
        retry: t("reportsImageRetry"),
      },
      onBlobUrl: (blobUrl) => blobUrls.push(blobUrl),
    });

    return () => {
      controller.abort();
      for (const blobUrl of blobUrls) URL.revokeObjectURL(blobUrl);
    };
  }, [renderedHtml, t]);

  useEffect(() => {
    if (!renderedHtml) return;
    const article = articleRef.current;
    if (!article) return;
    applyReportCommentHighlights(article, comments, t("reportsOpenComment"));
  }, [comments, renderedHtml, t]);

  useEffect(() => {
    if (!selectionDraft) return;
    const hideSelectionAction = () => setSelectionDraft(null);
    window.addEventListener("scroll", hideSelectionAction, true);
    window.addEventListener("resize", hideSelectionAction);
    return () => {
      window.removeEventListener("scroll", hideSelectionAction, true);
      window.removeEventListener("resize", hideSelectionAction);
    };
  }, [selectionDraft]);

  const filteredDocuments = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter((doc) =>
      `${doc.title} ${doc.path}`.toLowerCase().includes(q),
    );
  }, [documents, filter]);

  // The server normalizes metadata.path (e.g. ./alpha.md -> alpha.md).
  // Match the request identity so valid alternate paths leave the skeleton.
  const documentIsCurrent =
    documentData !== null && loadedDocumentPath === selectedPath;
  const selectedDocument = documentIsCurrent
    ? documentData?.metadata
    : undefined;
  const showReaderSkeleton =
    !documentIsCurrent &&
    (loadingList ||
      loadingDocument ||
      (!selectedPath && documents.length > 0) ||
      (!!selectedPath && !documentError));
  const lineCount = countMarkdownLines(documentData?.content ?? "");
  const metaText = selectedDocument
    ? [
        formatSmartTime(selectedDocument.modifiedAt, locale),
        formatBytes(selectedDocument.size),
        t("reportsLineCount", { count: lineCount }),
      ].join(" · ")
    : "";

  const openComment = useCallback((comment: ReportComment) => {
    setSelectionDraft(null);
    window.getSelection()?.removeAllRanges();
    setCommentEditor({
      reportPath: comment.reportPath,
      anchor: comment.anchor,
      commentId: comment.id,
      body: comment.body,
    });
  }, []);

  const openCommentFromHighlight = useCallback(
    (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false;
      const highlight = target.closest<HTMLElement>(
        ".report-comment-highlight",
      );
      if (!highlight || !articleRef.current?.contains(highlight)) return false;

      const ids = (highlight.dataset.reportCommentIds ?? "").split(",");
      const comment = comments.find((candidate) => ids.includes(candidate.id));
      if (!comment) return false;
      openComment(comment);
      return true;
    },
    [comments, openComment],
  );

  const { openFile, filePreview } = useFilePreview();

  const handleArticleClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (openCommentFromHighlight(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      const anchor = (event.target as HTMLElement).closest?.("a[href]");
      if (anchor && isSelectingWithin(anchor)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const target = extractFileLinkTarget(anchor);
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      const ref = fileRefFromPath(target.path, null, {
        lineNumber: target.lineNumber,
        lineEnd: target.lineEnd,
      });
      if (isModifiedClick(event)) {
        window.open(filePageUrl(ref), "_blank");
        return;
      }
      openFile(ref);
    },
    [openCommentFromHighlight, openFile],
  );

  const handleArticleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (!openCommentFromHighlight(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
    },
    [openCommentFromHighlight],
  );

  const updateSelectionDraft = useCallback(() => {
    if (commentEditor || analysisDialog) return;
    const article = articleRef.current;
    setSelectionDraft(article ? readReportSelection(article) : null);
  }, [analysisDialog, commentEditor]);

  const handleOpenSelectionAnalysis = useCallback(() => {
    if (!selectionDraft || !documentData || !analysisProjectId) return;

    window.getSelection()?.removeAllRanges();
    setSelectionDraft(null);
    setAnalysisDialog({
      projectId: analysisProjectId,
      document: documentData.metadata,
      anchor: selectionDraft.anchor,
    });
  }, [analysisProjectId, documentData, selectionDraft]);

  const handleCloseAnalysisDialog = useCallback(() => {
    setAnalysisDialog(null);
  }, []);

  const syncAnalysisSearchParams = useCallback(
    (
      nextSession: { projectId: string; sessionId: string } | null,
      replace = true,
    ) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (nextSession) {
            next.set("analysisProject", nextSession.projectId);
            next.set("analysisSession", nextSession.sessionId);
          } else {
            next.delete("analysisProject");
            next.delete("analysisSession");
          }
          return next;
        },
        { replace },
      );
    },
    [setSearchParams],
  );

  const handleAnalysisSessionStarted = useCallback(
    ({ projectId, sessionId, navigationState }: NewSessionFormStartedInfo) => {
      setAnalysisDialog(null);
      setAnalysisSession({
        projectId,
        sessionId,
        navigationState,
      });
      setIsAnalysisPanelOpen(true);
      syncAnalysisSearchParams({ projectId, sessionId }, true);
    },
    [syncAnalysisSearchParams],
  );

  const handleAnalysisSessionChange = useCallback(
    (change: EmbeddedSessionChange) => {
      setAnalysisSession((current) => {
        if (!current) return current;
        syncAnalysisSearchParams(
          { projectId: current.projectId, sessionId: change.sessionId },
          change.replace ?? true,
        );
        return {
          ...current,
          sessionId: change.sessionId,
          branchId: change.branchId,
          navigationState:
            change.navigationState !== undefined
              ? change.navigationState
              : current.navigationState,
        };
      });
    },
    [syncAnalysisSearchParams],
  );

  const handleCloseAnalysisPanel = useCallback(() => {
    setIsAnalysisPanelOpen(false);
    syncAnalysisSearchParams(null, true);
  }, [syncAnalysisSearchParams]);

  const handleToggleAnalysisPanel = useCallback(() => {
    if (!analysisSession) return;
    setIsAnalysisPanelOpen((open) => {
      const nextOpen = !open;
      syncAnalysisSearchParams(
        nextOpen
          ? {
              projectId: analysisSession.projectId,
              sessionId: analysisSession.sessionId,
            }
          : null,
        true,
      );
      return nextOpen;
    });
  }, [analysisSession, syncAnalysisSearchParams]);

  const handleOpenSelectionComment = useCallback(() => {
    if (!selectionDraft || !documentData) return;

    const articleText = articleRef.current?.textContent ?? "";
    const overlappingComment = comments.find((comment) => {
      const resolved = resolveReportCommentAnchor(articleText, comment.anchor);
      return (
        resolved !== null &&
        resolved.start < selectionDraft.anchor.end &&
        resolved.end > selectionDraft.anchor.start
      );
    });

    if (overlappingComment) {
      openComment(overlappingComment);
      return;
    }

    window.getSelection()?.removeAllRanges();
    setSelectionDraft(null);
    setCommentEditor({
      reportPath: documentData.metadata.path,
      anchor: selectionDraft.anchor,
      body: "",
    });
  }, [comments, documentData, openComment, selectionDraft]);

  const closeCommentEditor = useCallback(() => {
    if (!savingComment) setCommentEditor(null);
  }, [savingComment]);

  const handleSaveComment = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!commentEditor || savingComment) return;
      const body = commentEditor.body.trim();
      if (!body) return;

      const editorSnapshot = commentEditor;
      setSavingComment(true);
      try {
        const response = editorSnapshot.commentId
          ? await api.updateReportComment(
              editorSnapshot.reportPath,
              editorSnapshot.commentId,
              body,
            )
          : await api.createReportComment(
              editorSnapshot.reportPath,
              editorSnapshot.anchor,
              body,
            );

        setDocumentData((current) => {
          if (!current || current.metadata.path !== editorSnapshot.reportPath) {
            return current;
          }
          const currentComments = current.comments ?? [];
          const index = currentComments.findIndex(
            (comment) => comment.id === response.comment.id,
          );
          const nextComments = [...currentComments];
          if (index >= 0) nextComments[index] = response.comment;
          else nextComments.push(response.comment);
          return { ...current, comments: nextComments };
        });
        setCommentEditor(null);
        showToast(
          t(
            editorSnapshot.commentId
              ? "reportsCommentUpdated"
              : "reportsCommentCreated",
          ),
          "success",
        );
      } catch (error) {
        showToast(
          t("reportsCommentSaveFailed", {
            message:
              error instanceof Error
                ? error.message
                : t("reportsCommentUnknownError"),
          }),
          "error",
        );
      } finally {
        setSavingComment(false);
      }
    },
    [commentEditor, savingComment, showToast, t],
  );

  const handleSelectDocument = useCallback(
    (path: string) => {
      if (!path) return;
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        next.set("path", path);
        return next;
      });
    },
    [setSearchParams],
  );

  const handleUploadFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || uploadingReport) return;

      setUploadingReport(true);
      let uploadedCount = 0;
      let lastUploadedPath = "";

      try {
        for (const file of files) {
          try {
            const res = await api.uploadReport(file);
            uploadedCount += 1;
            lastUploadedPath = res.document.path;
            setDocuments((prev) => [
              res.document,
              ...prev.filter((doc) => doc.path !== res.document.path),
            ]);
          } catch (err) {
            const message =
              err instanceof Error ? err.message : t("reportsUploadFailed");
            showToast(
              t("reportsUploadFileFailed", {
                file: file.name,
                message,
              }),
              "error",
            );
          }
        }

        if (uploadedCount > 0) {
          showToast(
            t("reportsUploadSucceeded", { count: uploadedCount }),
            "success",
          );
          if (lastUploadedPath) {
            setSearchParams((current) => {
              const next = new URLSearchParams(current);
              next.set("path", lastUploadedPath);
              return next;
            });
          }
        }
      } finally {
        setUploadingReport(false);
      }
    },
    [setSearchParams, showToast, t, uploadingReport],
  );

  const handleUploadInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      void handleUploadFiles(files);
    },
    [handleUploadFiles],
  );

  const handleImageInputChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || !selectedDocument || uploadingImage) return;

      setUploadingImage(true);
      try {
        const result = await api.uploadReportImage(selectedDocument.path, file);
        try {
          await writeClipboardText(result.markdown);
          showToast(t("reportsImageUploadedAndCopied"), "success");
        } catch {
          showToast(
            t("reportsImageUploadedCopyFailed", { markdown: result.markdown }),
            "error",
          );
        }
      } catch (error) {
        showToast(
          t("reportsImageUploadFailed", {
            message:
              error instanceof Error
                ? error.message
                : t("reportsCommentUnknownError"),
          }),
          "error",
        );
      } finally {
        setUploadingImage(false);
      }
    },
    [selectedDocument, showToast, t, uploadingImage],
  );

  const toggleDocumentPanel = useCallback(() => {
    setIsDocumentPanelExpanded((expanded) => {
      const next = !expanded;
      saveDocumentPanelExpanded(next);
      return next;
    });
  }, []);

  const toggleTocPanel = useCallback(() => {
    setIsTocPanelExpanded((expanded) => {
      const next = !expanded;
      saveTocPanelExpanded(next);
      return next;
    });
  }, []);

  const handleReadingSizeChange = useCallback((next: ReportReadingSize) => {
    setReadingSize(next);
    saveReportReadingSize(next);
  }, []);

  const handleLineSpacingChange = useCallback((next: ReportLineSpacing) => {
    setLineSpacing(next);
    saveReportLineSpacing(next);
  }, []);

  const handleResetTypography = useCallback(() => {
    setReadingSize(DEFAULT_REPORT_READING_SIZE);
    saveReportReadingSize(DEFAULT_REPORT_READING_SIZE);
    setLineSpacing(DEFAULT_REPORT_LINE_SPACING);
    saveReportLineSpacing(DEFAULT_REPORT_LINE_SPACING);
  }, []);

  const scrollToHeading = useCallback((heading: HeadingItem) => {
    const article = articleRef.current;
    if (!article) return;

    let element: HTMLElement | null = null;
    for (const candidate of article.querySelectorAll<HTMLElement>(
      ".report-heading-anchor",
    )) {
      if (candidate.id === heading.id) {
        element = candidate;
        break;
      }
    }

    if (!element) return;
    element.scrollIntoView({ behavior: "smooth", block: "start" });
    setActiveHeadingId(heading.id);
  }, []);

  const renderUploadButton = (showLabel = false) => (
    <button
      type="button"
      className={`reports-upload-button ${showLabel ? "with-label" : ""}`}
      onClick={() => uploadInputRef.current?.click()}
      disabled={uploadingReport}
      title={t("reportsUpload")}
      aria-label={t("reportsUpload")}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3v12" />
        <path d="m7 8 5-5 5 5" />
        <path d="M5 21h14" />
      </svg>
      {showLabel && <span>{t("reportsUpload")}</span>}
    </button>
  );

  const renderDocumentPanelToggle = () => {
    const label = isDocumentPanelExpanded
      ? t("reportsCollapseDocuments")
      : t("reportsExpandDocuments");

    return (
      <button
        type="button"
        className="reports-document-panel-toggle"
        onClick={toggleDocumentPanel}
        title={label}
        aria-label={label}
        aria-controls="reports-document-panel"
        aria-expanded={isDocumentPanelExpanded}
      >
        <DocumentPanelToggleIcon expanded={isDocumentPanelExpanded} />
      </button>
    );
  };

  const renderDocumentList = () => (
    <aside
      id="reports-document-panel"
      className={`reports-document-panel ${
        isDocumentPanelExpanded ? "" : "is-collapsed"
      }`}
      aria-label={t("reportsDocuments")}
    >
      <div className="reports-document-panel-header">
        {isDocumentPanelExpanded && (
          <div className="reports-document-panel-heading">
            <h2>{t("reportsDocuments")}</h2>
            {rootPath && <p title={rootPath}>{rootPath}</p>}
          </div>
        )}
        <div className="reports-document-panel-actions">
          {renderDocumentPanelToggle()}
          {isDocumentPanelExpanded && renderUploadButton()}
        </div>
      </div>
      {isDocumentPanelExpanded && (
        <>
          <input
            className="reports-filter-input"
            type="search"
            placeholder={t("reportsSearchPlaceholder")}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          />
          <div className="reports-document-list">
            {loadingList && documents.length === 0 && (
              <div
                role="status"
                aria-label={t("reportsLoading")}
                aria-busy="true"
              >
                {[0, 1, 2, 3].map((index) => (
                  <div
                    className="reports-document-item"
                    key={index}
                    aria-hidden="true"
                  >
                    <div className="reports-document-item-main">
                      <span className="reports-document-title">
                        <Skeleton width="70%" />
                      </span>
                      <span className="reports-document-meta">
                        <Skeleton width="50%" />
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!loadingList && listError && (
              <div className="reports-state-inline reports-state-error">
                {listError}
              </div>
            )}
            {!loadingList && !listError && filteredDocuments.length === 0 && (
              <div className="reports-state-inline">
                {t("reportsNoMatches")}
              </div>
            )}
            {filteredDocuments.map((doc) => (
              <div
                key={doc.path}
                className={`reports-document-item ${
                  doc.path === selectedPath ? "active" : ""
                }`}
              >
                <button
                  type="button"
                  className="reports-document-item-main"
                  onClick={() => handleSelectDocument(doc.path)}
                  title={getDisplayPath(doc)}
                >
                  <span className="reports-document-title">{doc.title}</span>
                  <span className="reports-document-meta">
                    {formatSmartTime(doc.modifiedAt, locale)} ·{" "}
                    {formatBytes(doc.size)}
                  </span>
                </button>
                <ReportsDocumentMenu report={doc} />
              </div>
            ))}
          </div>
        </>
      )}
    </aside>
  );

  const renderTocPanelToggle = () => {
    const label = isTocPanelExpanded
      ? t("reportsCollapseToc")
      : t("reportsExpandToc");

    return (
      <button
        type="button"
        className="reports-toc-panel-toggle"
        onClick={toggleTocPanel}
        title={label}
        aria-label={label}
        aria-controls="reports-toc-panel"
        aria-expanded={isTocPanelExpanded}
      >
        <TocPanelToggleIcon expanded={isTocPanelExpanded} />
      </button>
    );
  };

  const renderToc = (mobile = false) => {
    const content = (
      <nav className="reports-toc-list" aria-label={t("reportsToc")}>
        {headings.map((heading) => (
          <button
            key={heading.id}
            type="button"
            className={`reports-toc-item depth-${heading.depth} ${
              activeHeadingId === heading.id ? "active" : ""
            }`}
            onClick={() => scrollToHeading(heading)}
          >
            {heading.text}
          </button>
        ))}
      </nav>
    );

    if (mobile) {
      if (showReaderSkeleton) {
        return (
          <div className="reports-mobile-toc" aria-hidden="true">
            <div className="reports-toc-placeholder">
              <Skeleton width="6em" />
            </div>
          </div>
        );
      }
      return (
        <details className="reports-mobile-toc">
          <summary>{t("reportsToc")}</summary>
          {headings.length === 0 ? (
            <p className="reports-toc-empty">{t("reportsNoToc")}</p>
          ) : (
            content
          )}
        </details>
      );
    }

    return (
      <aside
        id="reports-toc-panel"
        className={`reports-toc-panel ${
          isTocPanelExpanded ? "" : "is-collapsed"
        }`}
        aria-label={t("reportsToc")}
        aria-busy={isTocPanelExpanded && showReaderSkeleton ? true : undefined}
      >
        <div className="reports-toc-panel-header">
          {isTocPanelExpanded && <h2>{t("reportsToc")}</h2>}
          {renderTocPanelToggle()}
        </div>
        {isTocPanelExpanded &&
          (showReaderSkeleton ? (
            <div className="reports-toc-list" aria-hidden="true">
              <Skeleton width="80%" />
              <Skeleton width="60%" />
              <Skeleton width="70%" />
            </div>
          ) : headings.length === 0 ? (
            <p className="reports-toc-empty">{t("reportsNoToc")}</p>
          ) : (
            content
          ))}
      </aside>
    );
  };

  const hasDocuments = documents.length > 0;
  const isAnalysisPanelVisible = Boolean(
    analysisSession && isAnalysisPanelOpen,
  );

  return (
    <div
      className={
        isWideScreen
          ? `main-content-wrapper reports-main-wrapper${
              isAnalysisPanelVisible ? " has-analysis-panel" : ""
            }`
          : "main-content-mobile"
      }
    >
      <div
        inert={isAnalysisPanelVisible && !isWideScreen ? true : undefined}
        className={
          isWideScreen
            ? "main-content-constrained reports-main"
            : "main-content-mobile-inner reports-main"
        }
      >
        <PageHeader
          title={t("reportsTitle")}
          onOpenSidebar={openSidebar}
          isWideScreen={isWideScreen}
        />

        {selectionDraft &&
          createPortal(
            <div
              className="report-selection-actions"
              role="toolbar"
              aria-label={t("reportsSelectionActions")}
              style={{ top: selectionDraft.top, left: selectionDraft.left }}
            >
              {analysisProjectId && (
                <button
                  type="button"
                  className="report-selection-action report-selection-action--primary"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={handleOpenSelectionAnalysis}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3Z" />
                  </svg>
                  <span>{t("reportsAnalyzeSelection")}</span>
                </button>
              )}
              <button
                type="button"
                className={`report-selection-action${
                  analysisProjectId ? "" : " report-selection-action--primary"
                }`}
                onPointerDown={(event) => event.preventDefault()}
                onClick={handleOpenSelectionComment}
              >
                {t("reportsAddComment")}
              </button>
            </div>,
            document.body,
          )}

        {analysisDialog && (
          <ReportAnalysisModal
            dialog={analysisDialog}
            locale={locale}
            onClose={handleCloseAnalysisDialog}
            onStarted={handleAnalysisSessionStarted}
          />
        )}

        {commentEditor && (
          <ReportCommentEditor
            editor={commentEditor}
            saving={savingComment}
            onBodyChange={(body) =>
              setCommentEditor((current) =>
                current ? { ...current, body } : current,
              )
            }
            onClose={closeCommentEditor}
            onSubmit={handleSaveComment}
          />
        )}

        <main className="page-scroll-container reports-scroll-container">
          <input
            ref={uploadInputRef}
            type="file"
            multiple
            accept=".md,.markdown,.txt,text/markdown,text/plain"
            className="reports-upload-input"
            onChange={handleUploadInputChange}
          />
          <input
            ref={imageInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.gif,.webp,.avif,.bmp,.tiff,.tif,.svg,image/*"
            className="reports-upload-input"
            onChange={handleImageInputChange}
          />
          <div
            className={[
              "reports-content-inner",
              isWideScreen && !isDocumentPanelExpanded
                ? "documents-collapsed"
                : "",
              isWideScreen && !isTocPanelExpanded ? "toc-collapsed" : "",
              isWideScreen && isAnalysisPanelVisible ? "analysis-open" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {isWideScreen && renderDocumentList()}

            <section className="reports-reader-column">
              {!isWideScreen && listError && (
                <div
                  className="reports-state-block reports-state-error"
                  role="alert"
                >
                  {listError}
                </div>
              )}
              {!isWideScreen && (loadingList || hasDocuments) && (
                <div className="reports-mobile-selector">
                  <label htmlFor="reports-document-select">
                    {t("reportsSelectDocument")}
                  </label>
                  <div className="reports-mobile-selector-row">
                    <select
                      id="reports-document-select"
                      value={selectedPath}
                      disabled={documents.length === 0}
                      onChange={(event) =>
                        handleSelectDocument(event.target.value)
                      }
                    >
                      {documents.length === 0 && (
                        <option value={selectedPath}>
                          {t("reportsLoading")}
                        </option>
                      )}
                      {documents.map((doc) => (
                        <option key={doc.path} value={doc.path}>
                          {doc.title}
                        </option>
                      ))}
                    </select>
                    {renderUploadButton()}
                  </div>
                </div>
              )}

              {showReaderSkeleton ? (
                <div className="reports-reader-header" aria-hidden="true">
                  <div className="reports-header-skeleton-text">
                    <p className="reports-reader-meta">
                      <Skeleton width="85%" />
                    </p>
                    <p className="reports-comment-hint">
                      <Skeleton width="65%" />
                    </p>
                  </div>
                  <div className="reports-reader-actions">
                    <Skeleton width={32} height={32} />
                    <Skeleton width={32} height={32} />
                  </div>
                </div>
              ) : (
                selectedDocument && (
                  <header className="reports-reader-header">
                    <div>
                      <p className="reports-reader-meta">{metaText}</p>
                      <p className="reports-comment-hint">
                        {comments.length > 0
                          ? t("reportsCommentCount", { count: comments.length })
                          : t("reportsCommentHint")}
                      </p>
                    </div>
                    <div className="reports-reader-actions">
                      {analysisSession && (
                        <button
                          type="button"
                          className={`reports-analysis-toggle${
                            isAnalysisPanelVisible ? " is-active" : ""
                          }`}
                          onClick={handleToggleAnalysisPanel}
                          aria-expanded={isAnalysisPanelVisible}
                          aria-controls="reports-analysis-panel"
                          title={
                            isAnalysisPanelVisible
                              ? t("reportsAnalysisPanelHide")
                              : t("reportsAnalysisPanelShow")
                          }
                        >
                          <svg
                            width="13"
                            height="13"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3Z" />
                          </svg>
                          <span>{t("reportsAnalysisPanelLabel")}</span>
                        </button>
                      )}
                      <ReportsTypographyControl
                        readingSize={readingSize}
                        lineSpacing={lineSpacing}
                        onReadingSizeChange={handleReadingSizeChange}
                        onLineSpacingChange={handleLineSpacingChange}
                        onReset={handleResetTypography}
                      />
                      <button
                        type="button"
                        className="reports-upload-button"
                        onClick={() => imageInputRef.current?.click()}
                        disabled={uploadingImage}
                        title={t("reportsUploadImage")}
                        aria-label={t("reportsUploadImage")}
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <rect x="3" y="3" width="18" height="18" rx="2" />
                          <circle cx="8.5" cy="8.5" r="1.5" />
                          <polyline points="21 15 16 10 5 21" />
                          <line x1="12" y1="5" x2="12" y2="11" />
                          <line x1="9" y1="8" x2="15" y2="8" />
                        </svg>
                      </button>
                      <ReportsDocumentMenu report={selectedDocument} />
                    </div>
                  </header>
                )
              )}

              {!isWideScreen &&
                (showReaderSkeleton || selectedDocument) &&
                renderToc(true)}

              {showReaderSkeleton && (
                <div
                  className="reports-reader-skeleton"
                  role="status"
                  aria-label={t("reportsLoading")}
                  aria-busy="true"
                >
                  <Skeleton width="60%" height="2em" />
                  <Skeleton width="95%" />
                  <Skeleton />
                  <Skeleton width="80%" />
                  <Skeleton width="45%" height="1.5em" />
                  <Skeleton />
                  <Skeleton width="90%" />
                  <Skeleton height="8em" />
                </div>
              )}

              {!loadingDocument && documentError && (
                <div className="reports-state-block reports-state-error">
                  {documentError}
                </div>
              )}

              {!loadingList && !hasDocuments && !listError && (
                <div className="reports-empty-state">
                  <h1>{t("reportsEmptyTitle")}</h1>
                  <p>{t("reportsEmptyDescription")}</p>
                  {rootPath && <code>{rootPath}</code>}
                  <div className="reports-empty-actions">
                    {renderUploadButton(true)}
                  </div>
                </div>
              )}

              {documentIsCurrent && documentData && (
                <article
                  ref={articleRef}
                  aria-busy={loadingDocument}
                  className="reports-markdown"
                  data-reading-size={readingSize}
                  data-line-spacing={lineSpacing}
                  onClick={handleArticleClick}
                  onKeyDown={handleArticleKeyDown}
                  onKeyUp={updateSelectionDraft}
                  onMouseUp={updateSelectionDraft}
                  onTouchEnd={() => {
                    window.setTimeout(updateSelectionDraft, 0);
                  }}
                  // biome-ignore lint/security/noDangerouslySetInnerHtml: server-rendered sanitized markdown HTML
                  dangerouslySetInnerHTML={renderedMarkup}
                />
              )}
            </section>

            {isWideScreen && renderToc()}
          </div>
        </main>
      </div>
      {isAnalysisPanelVisible && analysisSession && (
        <ReportAnalysisSessionPanel
          session={analysisSession}
          mobile={!isWideScreen}
          onSessionChange={handleAnalysisSessionChange}
          onClose={handleCloseAnalysisPanel}
        />
      )}
      {filePreview}
    </div>
  );
}
