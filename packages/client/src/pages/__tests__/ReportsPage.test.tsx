import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type {
  ProviderInfo,
  ReportCommentAnchor,
  ReportDocument,
} from "@yep-anywhere/shared";
import { toUrlProjectId } from "@yep-anywhere/shared";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../../contexts/ToastContext";
import { I18nProvider } from "../../i18n";
import { UI_KEYS } from "../../lib/storageKeys";
import { ReportsPage } from "../ReportsPage";

const testProviders: ProviderInfo[] = [
  {
    name: "codex",
    displayName: "Codex",
    installed: true,
    authenticated: true,
    enabled: true,
    supportsPermissionMode: true,
    supportsThinkingToggle: false,
    models: [{ id: "gpt-5.6-sol", name: "GPT-5.6 Sol" }],
  },
  {
    name: "dsh",
    displayName: "DeepSeek",
    installed: true,
    authenticated: true,
    enabled: true,
    supportsPermissionMode: true,
    supportsThinkingToggle: false,
    models: [{ id: "deepseek-chat", name: "DeepSeek Chat" }],
  },
];

const mocks = vi.hoisted(() => ({
  getReports: vi.fn(),
  getReport: vi.fn(),
  getFilePreview: vi.fn(),
  createReportComment: vi.fn(),
  updateReportComment: vi.fn(),
  uploadReport: vi.fn(),
  uploadReportImage: vi.fn(),
  loadReportImage: vi.fn(),
  getServerSettings: vi.fn(),
  getProvider: vi.fn(),
  getCodexAccounts: vi.fn(),
  getAgentCommands: vi.fn(),
  startSession: vi.fn(),
  cancelQueuedRequest: vi.fn(),
  writeClipboardText: vi.fn(),
  isWideScreen: true,
}));

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return {
    ...actual,
    getDesktopAuthToken: () => null,
    api: {
      ...actual.api,
      getReports: mocks.getReports,
      getReport: mocks.getReport,
      getFilePreview: mocks.getFilePreview,
      createReportComment: mocks.createReportComment,
      updateReportComment: mocks.updateReportComment,
      uploadReport: mocks.uploadReport,
      uploadReportImage: mocks.uploadReportImage,
      loadReportImage: mocks.loadReportImage,
      getServerSettings: mocks.getServerSettings,
      getProvider: mocks.getProvider,
      getCodexAccounts: mocks.getCodexAccounts,
      getAgentCommands: mocks.getAgentCommands,
      startSession: mocks.startSession,
      cancelQueuedRequest: mocks.cancelQueuedRequest,
    },
  };
});

vi.mock("../../hooks/useProviders", async (original) => ({
  ...(await original<typeof import("../../hooks/useProviders")>()),
  useProviders: () => ({
    providers: testProviders,
    loading: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock("../../components/VoiceInputButton", () => ({
  VoiceInputButton: () => null,
}));

vi.mock("../../lib/clipboard", () => ({
  writeClipboardText: mocks.writeClipboardText,
}));

vi.mock("../../hooks/useHideSplashOnReady", () => ({
  useHideSplashOnReady: () => {},
}));

vi.mock("../../layouts", () => ({
  useNavigationLayout: () => ({
    openSidebar: vi.fn(),
    isWideScreen: mocks.isWideScreen,
  }),
}));

vi.mock("../SessionPage", () => ({
  EmbeddedSessionView: ({
    projectId,
    sessionId,
    onSessionChange,
    onClose,
    closeLabel,
    openFullSessionLabel,
  }: {
    projectId: string;
    sessionId: string;
    onSessionChange?: (change: { sessionId: string }) => void;
    onClose?: () => void;
    closeLabel?: string;
    openFullSessionLabel?: string;
  }) => (
    <div
      data-testid="embedded-analysis-session"
      data-project-id={projectId}
      data-session-id={sessionId}
    >
      <Link to={`/projects/${projectId}/sessions/${sessionId}`}>
        {openFullSessionLabel ?? "Open full session"}
      </Link>
      {onSessionChange && (
        <button
          type="button"
          onClick={() => onSessionChange({ sessionId: "session-ai-resolved" })}
        >
          Switch embedded session
        </button>
      )}
      {onClose && (
        <button type="button" onClick={onClose}>
          {closeLabel ?? "Close"}
        </button>
      )}
    </div>
  ),
}));

const report: ReportDocument = {
  path: "alpha.md",
  absolutePath: "/reports/alpha.md",
  title: "Alpha report",
  kind: "markdown",
  size: 128,
  modifiedAt: "2026-07-20T12:00:00.000Z",
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="session-route">{location.pathname}</div>;
}

function renderPage(path = "/reports?path=alpha.md") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <I18nProvider>
        <ToastProvider>
          <Routes>
            <Route path="/reports" element={<ReportsPage />} />
            <Route
              path="/projects/:projectId/sessions/:sessionId"
              element={<LocationProbe />}
            />
          </Routes>
        </ToastProvider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

describe("ReportsPage document panel", () => {
  beforeEach(() => {
    vi.stubGlobal("PointerEvent", MouseEvent);
    window.localStorage.clear();
    window.localStorage.setItem(UI_KEYS.locale, "en");
    mocks.isWideScreen = true;
    mocks.getReports.mockReset();
    mocks.getReport.mockReset();
    mocks.createReportComment.mockReset();
    mocks.updateReportComment.mockReset();
    mocks.uploadReport.mockReset();
    mocks.uploadReportImage.mockReset();
    mocks.loadReportImage.mockReset();
    mocks.getServerSettings.mockReset();
    mocks.getProvider.mockReset();
    mocks.getCodexAccounts.mockReset();
    mocks.getAgentCommands.mockReset();
    mocks.startSession.mockReset();
    mocks.cancelQueuedRequest.mockReset();
    mocks.writeClipboardText.mockReset();
    mocks.writeClipboardText.mockResolvedValue(undefined);
    mocks.getServerSettings.mockResolvedValue({
      settings: {
        newSessionDefaults: {
          provider: "codex",
          model: "gpt-5.6-sol",
          permissionMode: "default",
        },
      },
    });
    mocks.getProvider.mockImplementation(async (name: string) => ({
      provider:
        testProviders.find((candidate) => candidate.name === name) ??
        testProviders[0],
    }));
    mocks.getCodexAccounts.mockResolvedValue({
      accounts: [],
      defaultAccountId: "default",
    });
    mocks.getAgentCommands.mockResolvedValue({ commands: [] });
    mocks.startSession.mockResolvedValue({
      sessionId: "session-ai-1",
      processId: "proc-ai-1",
      permissionMode: "default",
      modeVersion: 0,
    });
    mocks.getReports.mockResolvedValue({
      rootPath: "/reports",
      documents: [report],
    });
    mocks.getReport.mockResolvedValue({
      metadata: report,
      content: "# Alpha report\n\nReport body",
      renderedHtml: "<h1>Alpha report</h1><p>Report body</p>",
      comments: [],
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("collapses the desktop document panel and persists the preference", async () => {
    const firstRender = renderPage();
    const panel = await screen.findByRole("complementary", {
      name: "Documents",
    });
    await waitFor(() => expect(mocks.getReport).toHaveBeenCalledTimes(1));

    const collapseButton = screen.getByRole("button", {
      name: "Collapse document list",
    });
    expect(collapseButton.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(collapseButton);

    const expandButton = screen.getByRole("button", {
      name: "Expand document list",
    });
    const content = firstRender.container.querySelector(
      ".reports-content-inner",
    );
    expect(expandButton.getAttribute("aria-expanded")).toBe("false");
    expect(panel.classList.contains("is-collapsed")).toBe(true);
    expect(content?.classList.contains("documents-collapsed")).toBe(true);
    expect(screen.queryByPlaceholderText("Filter reports...")).toBeNull();
    expect(
      firstRender.container.querySelector(".reports-markdown")?.textContent,
    ).toContain("Report body");
    expect(mocks.getReport).toHaveBeenCalledTimes(1);
    expect(
      window.localStorage.getItem(UI_KEYS.reportsDocumentPanelExpanded),
    ).toBe("false");

    firstRender.unmount();
    const secondRender = renderPage();
    await screen.findByRole("button", { name: "Expand document list" });
    expect(
      secondRender.container
        .querySelector(".reports-content-inner")
        ?.classList.contains("documents-collapsed"),
    ).toBe(true);

    fireEvent.click(
      screen.getByRole("button", { name: "Expand document list" }),
    );
    expect(
      screen
        .getByRole("button", { name: "Collapse document list" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      window.localStorage.getItem(UI_KEYS.reportsDocumentPanelExpanded),
    ).toBe("true");
  });

  it("collapses the desktop table of contents and persists the preference", async () => {
    const firstRender = renderPage();
    const tocPanel = await screen.findByRole("complementary", {
      name: "Contents",
    });
    await waitFor(() => expect(mocks.getReport).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Alpha report" })).toBeTruthy();

    const collapseButton = screen.getByRole("button", {
      name: "Collapse table of contents",
    });
    expect(collapseButton.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(collapseButton);

    const expandButton = screen.getByRole("button", {
      name: "Expand table of contents",
    });
    const content = firstRender.container.querySelector(
      ".reports-content-inner",
    );
    expect(expandButton.getAttribute("aria-expanded")).toBe("false");
    expect(tocPanel.classList.contains("is-collapsed")).toBe(true);
    expect(content?.classList.contains("toc-collapsed")).toBe(true);
    expect(screen.queryByRole("navigation", { name: "Contents" })).toBeNull();
    expect(window.localStorage.getItem(UI_KEYS.reportsTocPanelExpanded)).toBe(
      "false",
    );

    firstRender.unmount();
    const secondRender = renderPage();
    await screen.findByRole("button", { name: "Expand table of contents" });
    expect(
      secondRender.container
        .querySelector(".reports-content-inner")
        ?.classList.contains("toc-collapsed"),
    ).toBe(true);

    fireEvent.click(
      screen.getByRole("button", { name: "Expand table of contents" }),
    );
    expect(
      screen
        .getByRole("button", { name: "Collapse table of contents" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(window.localStorage.getItem(UI_KEYS.reportsTocPanelExpanded)).toBe(
      "true",
    );
  });

  it("adjusts report body reading size and line spacing, persists them, and resets to defaults", async () => {
    const firstRender = renderPage();
    await screen.findByText("Report body");
    const article = firstRender.container.querySelector(
      ".reports-markdown",
    ) as HTMLElement;
    expect(article.dataset.readingSize).toBe("default");
    expect(article.dataset.lineSpacing).toBe("relaxed");

    fireEvent.click(screen.getByRole("button", { name: "Reading typography" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Reading typography",
    });
    expect(dialog).toBeTruthy();
    const resetButton = screen.getByRole("button", { name: "Reset" });
    expect(resetButton.hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "M-" }));
    fireEvent.click(screen.getByRole("button", { name: "Loose" }));

    expect(article.dataset.readingSize).toBe("compact");
    expect(article.dataset.lineSpacing).toBe("loose");
    expect(window.localStorage.getItem(UI_KEYS.reportsReadingSize)).toBe(
      "compact",
    );
    expect(window.localStorage.getItem(UI_KEYS.reportsLineSpacing)).toBe(
      "loose",
    );
    expect(resetButton.hasAttribute("disabled")).toBe(false);

    firstRender.unmount();
    const secondRender = renderPage();
    await screen.findByText("Report body");
    const restoredArticle = secondRender.container.querySelector(
      ".reports-markdown",
    ) as HTMLElement;
    expect(restoredArticle.dataset.readingSize).toBe("compact");
    expect(restoredArticle.dataset.lineSpacing).toBe("loose");

    fireEvent.click(screen.getByRole("button", { name: "Reading typography" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reset" }));

    expect(restoredArticle.dataset.readingSize).toBe("default");
    expect(restoredArticle.dataset.lineSpacing).toBe("relaxed");
    expect(window.localStorage.getItem(UI_KEYS.reportsReadingSize)).toBe(
      "default",
    );
    expect(window.localStorage.getItem(UI_KEYS.reportsLineSpacing)).toBe(
      "relaxed",
    );
  });

  it("keeps the mobile document selector unchanged", async () => {
    mocks.isWideScreen = false;
    window.localStorage.setItem(UI_KEYS.reportsDocumentPanelExpanded, "false");

    const view = renderPage();

    expect(await screen.findByLabelText("Document")).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: "Expand document list" }),
    ).toBeNull();
    expect(view.container.querySelector("#reports-document-panel")).toBeNull();
    expect(
      view.container
        .querySelector(".reports-content-inner")
        ?.classList.contains("documents-collapsed"),
    ).toBe(false);
  });

  it("renders a report when the server normalizes its requested path", async () => {
    const view = renderPage("/reports?path=.%2Falpha.md");
    expect(await screen.findByText("Report body")).toBeTruthy();
    expect(mocks.getReport).toHaveBeenCalledWith("./alpha.md");
    expect(view.container.querySelector(".reports-reader-skeleton")).toBeNull();
  });

  it("reserves the mobile reader through both list and document requests", async () => {
    mocks.isWideScreen = false;
    let resolveList!: (value: unknown) => void;
    let resolveDocument!: (value: unknown) => void;
    mocks.getReports.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );
    mocks.getReport.mockReturnValue(
      new Promise((resolve) => {
        resolveDocument = resolve;
      }),
    );
    const view = renderPage("/reports");
    const selector = screen.getByLabelText("Document");
    expect(selector.hasAttribute("disabled")).toBe(true);
    expect(view.container.querySelector(".reports-reader-header")).toBeTruthy();
    expect(view.container.querySelector(".reports-mobile-toc")).toBeTruthy();
    expect(
      view.container.querySelector(".reports-reader-skeleton"),
    ).toBeTruthy();
    await act(async () => {
      resolveList({ rootPath: "/reports", documents: [report] });
    });
    await waitFor(() =>
      expect(mocks.getReport).toHaveBeenCalledWith("alpha.md"),
    );
    expect(screen.getByLabelText("Document")).toBe(selector);
    expect(
      view.container.querySelector(".reports-reader-skeleton"),
    ).toBeTruthy();
    await act(async () => {
      resolveDocument({
        metadata: report,
        content: "# Alpha report\n\nReport body",
        renderedHtml: "<h1>Alpha report</h1><p>Report body</p>",
        comments: [],
      });
    });
    expect(screen.getByLabelText("Document")).toBe(selector);
    expect(selector.hasAttribute("disabled")).toBe(false);
    expect(screen.getByText("Report body")).toBeTruthy();
    expect(view.container.querySelector(".reports-reader-skeleton")).toBeNull();
  });

  it("creates and edits a comment from selected report text", async () => {
    let savedAnchor: ReportCommentAnchor | null = null;
    mocks.createReportComment.mockImplementation(
      async (path: string, anchor: ReportCommentAnchor, body: string) => {
        savedAnchor = anchor;
        return {
          comment: {
            id: "comment-1",
            reportPath: path,
            anchor,
            body,
            createdAt: "2026-07-21T00:00:00.000Z",
            updatedAt: "2026-07-21T00:00:00.000Z",
          },
        };
      },
    );
    mocks.updateReportComment.mockImplementation(
      async (path: string, id: string, body: string) => {
        if (!savedAnchor) throw new Error("Missing saved anchor");
        return {
          comment: {
            id,
            reportPath: path,
            anchor: savedAnchor,
            body,
            createdAt: "2026-07-21T00:00:00.000Z",
            updatedAt: "2026-07-21T00:05:00.000Z",
          },
        };
      },
    );

    const view = renderPage();
    const body = await screen.findByText("Report body");
    await waitFor(() => expect(mocks.getReport).toHaveBeenCalledTimes(1));

    const range = document.createRange();
    range.selectNodeContents(body);
    Object.defineProperty(range, "getBoundingClientRect", {
      value: () =>
        ({
          top: 100,
          right: 200,
          bottom: 120,
          left: 100,
          width: 100,
          height: 20,
          x: 100,
          y: 100,
          toJSON: () => ({}),
        }) satisfies DOMRect,
    });
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent.mouseUp(
      view.container.querySelector(".reports-markdown") as Element,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Add comment" }));
    const commentInput = await screen.findByLabelText("Comment");
    fireEvent.change(commentInput, { target: { value: "Check this section" } });
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));

    await waitFor(() =>
      expect(mocks.createReportComment).toHaveBeenCalledWith(
        "alpha.md",
        expect.objectContaining({ exact: "Report body" }),
        "Check this section",
      ),
    );
    const highlight = await waitFor(() => {
      const node = view.container.querySelector<HTMLElement>(
        ".report-comment-highlight",
      );
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });

    fireEvent.click(highlight);
    const editInput = await screen.findByLabelText("Comment");
    expect((editInput as HTMLTextAreaElement).value).toBe("Check this section");
    fireEvent.change(editInput, { target: { value: "Updated comment" } });
    fireEvent.click(screen.getByRole("button", { name: "Save comment" }));

    await waitFor(() =>
      expect(mocks.updateReportComment).toHaveBeenCalledWith(
        "alpha.md",
        "comment-1",
        "Updated comment",
      ),
    );
  });

  it("uploads a report image and copies its Markdown reference", async () => {
    mocks.uploadReportImage.mockResolvedValue({
      path: "assets/alpha/image.png",
      markdown: "![chart](assets/alpha/image.png)",
      url: "/api/reports/image?path=alpha.md&image=assets%2Falpha%2Fimage.png",
    });
    const view = renderPage();
    await screen.findByText("Report body");

    const input = view.container.querySelector<HTMLInputElement>(
      'input[accept*=".png"]',
    );
    expect(input).not.toBeNull();
    const image = new File([new Uint8Array([1, 2, 3])], "chart.png", {
      type: "image/png",
    });
    fireEvent.change(input as HTMLInputElement, {
      target: { files: [image] },
    });

    await waitFor(() =>
      expect(mocks.uploadReportImage).toHaveBeenCalledWith("alpha.md", image),
    );
    expect(mocks.writeClipboardText).toHaveBeenCalledWith(
      "![chart](assets/alpha/image.png)",
    );
  });

  it("rewrites local file link hrefs and opens them in the preview panel", async () => {
    const pdfPath = "/Users/me/outputs/resume.pdf";
    mocks.getReport.mockResolvedValue({
      metadata: report,
      content: `[resume.pdf](file://${pdfPath})`,
      renderedHtml: `<p><a href="/api/local-file?path=${encodeURIComponent(pdfPath)}" class="local-file-link" data-file-path="${pdfPath}">resume.pdf</a></p>`,
      comments: [],
    });
    mocks.getFilePreview.mockResolvedValue({
      kind: "pdf",
      metadata: {
        path: pdfPath,
        absolutePath: pdfPath,
        size: 1024,
        mimeType: "application/pdf",
        isText: false,
      },
      rawUrl: `/api/fs/raw?path=${encodeURIComponent(pdfPath)}`,
    });

    renderPage();
    const link = await screen.findByRole("link", { name: "resume.pdf" });
    await waitFor(() => {
      expect(link.getAttribute("href")).toBe(
        `/file?path=${encodeURIComponent(pdfPath)}`,
      );
    });

    fireEvent.click(link);
    await waitFor(() => {
      expect(mocks.getFilePreview).toHaveBeenCalledWith(
        { path: pdfPath },
        true,
      );
    });
  });

  it("starts an AI analysis session directly from selected report text with a chosen agent", async () => {
    const view = renderPage();
    const body = await screen.findByText("Report body");
    await waitFor(() => expect(mocks.getReport).toHaveBeenCalledTimes(1));

    const range = document.createRange();
    range.selectNodeContents(body);
    Object.defineProperty(range, "getBoundingClientRect", {
      value: () =>
        ({
          top: 100,
          right: 200,
          bottom: 120,
          left: 100,
          width: 100,
          height: 20,
          x: 100,
          y: 100,
          toJSON: () => ({}),
        }) satisfies DOMRect,
    });
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent.mouseUp(
      view.container.querySelector(".reports-markdown") as Element,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Analyze with AI" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeTruthy();
    expect(dialog.classList.contains("modal--draggable")).toBe(true);
    expect(screen.getByText("/reports/alpha.md")).toBeTruthy();

    // Drag the floating dialog by its header so underlying report text stays visible.
    const modalHeader = dialog.querySelector(".modal-header") as HTMLElement;
    fireEvent.pointerDown(modalHeader, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.pointerMove(modalHeader, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 260,
      clientY: 160,
    });
    fireEvent.pointerUp(modalHeader, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 260,
      clientY: 160,
    });
    expect(dialog.style.transform).toBe("translate3d(160px, 60px, 0)");

    // Switch agent from default Codex to DeepSeek (dsh) and add a custom question
    const dshButton = await screen.findByRole("button", { name: "DeepSeek" });
    fireEvent.click(dshButton);

    const composer = screen.getByRole("textbox");
    composer.textContent = "Verify this claim against context";
    fireEvent.input(composer);

    fireEvent.click(screen.getByRole("button", { name: "Start session" }));

    const expectedProjectId = toUrlProjectId("/reports");
    await waitFor(() =>
      expect(mocks.startSession).toHaveBeenCalledWith(
        expectedProjectId,
        [
          "Verify this claim against context",
          "",
          "Document path: `/reports/alpha.md`",
          "Selected passage:",
          "> Report body",
        ].join("\n"),
        expect.objectContaining({
          provider: "dsh",
        }),
      ),
    );

    // Stay on the report page and render the new analysis session in the right sidebar.
    expect(screen.queryByTestId("session-route")).toBeNull();
    expect(screen.getByText("Report body")).toBeTruthy();
    const sidebarPanel = await screen.findByRole("complementary", {
      name: "AI analysis",
    });
    expect(sidebarPanel).toBeTruthy();
    const embedded = screen.getByTestId("embedded-analysis-session");
    expect(embedded.getAttribute("data-project-id")).toBe(expectedProjectId);
    expect(embedded.getAttribute("data-session-id")).toBe("session-ai-1");

    // In-sidebar session ID updates (e.g. temp ID -> real session ID) stay docked.
    fireEvent.click(
      screen.getByRole("button", { name: "Switch embedded session" }),
    );
    expect(embedded.getAttribute("data-session-id")).toBe(
      "session-ai-resolved",
    );

    // Closing the sidebar hides it while keeping a header toggle to reopen it.
    fireEvent.click(
      screen.getByRole("button", { name: "Close AI analysis panel" }),
    );
    expect(
      screen.queryByRole("complementary", { name: "AI analysis" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "AI analysis" }));
    expect(
      await screen.findByRole("complementary", { name: "AI analysis" }),
    ).toBeTruthy();

    // Users can still jump to the full session page when desired.
    fireEvent.click(screen.getByRole("link", { name: "Open full session" }));
    expect((await screen.findByTestId("session-route")).textContent).toBe(
      `/projects/${expectedProjectId}/sessions/session-ai-resolved`,
    );
  });

  it("allows one-click AI analysis submission without typing a custom question", async () => {
    const view = renderPage();
    const body = await screen.findByText("Report body");

    const range = document.createRange();
    range.selectNodeContents(body);
    Object.defineProperty(range, "getBoundingClientRect", {
      value: () =>
        ({
          top: 100,
          right: 200,
          bottom: 120,
          left: 100,
          width: 100,
          height: 20,
          x: 100,
          y: 100,
          toJSON: () => ({}),
        }) satisfies DOMRect,
    });
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent.mouseUp(
      view.container.querySelector(".reports-markdown") as Element,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Analyze with AI" }),
    );
    const startButton = await screen.findByRole("button", {
      name: "Start session",
    });
    await waitFor(() =>
      expect(startButton.hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(startButton);

    const expectedProjectId = toUrlProjectId("/reports");
    await waitFor(() =>
      expect(mocks.startSession).toHaveBeenCalledWith(
        expectedProjectId,
        [
          "Please read `/reports/alpha.md` for full context and analyze the following selected passage in detail:",
          "",
          "> Report body",
        ].join("\n"),
        expect.objectContaining({
          provider: "codex",
        }),
      ),
    );
  });
});
