import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../i18n";
import type { Project } from "../../types";
import { NewSessionPage } from "../NewSessionPage";

const mocks = vi.hoisted(() => ({
  projects: [] as Project[],
  projectsLoading: false,
  fetchedProject: null as Project | null,
  projectError: null as Error | null,
  recentProjectId: null as string | null,
  useHideSplashOnReady: vi.fn(),
}));

vi.mock("../../hooks/useProjects", () => ({
  useProjects: () => ({
    projects: mocks.projects,
    loading: mocks.projectsLoading,
  }),
  useProject: () => ({
    project: mocks.fetchedProject,
    loading: false,
    error: mocks.projectError,
  }),
}));

vi.mock("../../hooks/useRecentProject", () => ({
  getRecentProjectId: () => mocks.recentProjectId,
  resolvePreferredProjectId: (projects: Project[], recent: string | null) =>
    projects.find((p) => p.id === recent)?.id ?? projects[0]?.id ?? null,
}));

vi.mock("../../hooks/useHideSplashOnReady", () => ({
  useHideSplashOnReady: mocks.useHideSplashOnReady,
}));

vi.mock("../../layouts", () => ({
  useNavigationLayout: () => ({ openSidebar: vi.fn(), isWideScreen: false }),
}));

vi.mock("../../components/NewSessionForm", () => ({
  NewSessionForm: ({ projectId }: { projectId: string }) => (
    <div data-testid="new-session-form">{projectId}</div>
  ),
}));

vi.mock("../../components/PageHeader", () => ({
  PageHeader: () => null,
}));

function renderAt(path: string) {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/new-session" element={<NewSessionPage />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe("NewSessionPage", () => {
  beforeEach(() => {
    mocks.projects = [];
    mocks.projectsLoading = false;
    mocks.fetchedProject = null;
    mocks.projectError = null;
    mocks.recentProjectId = null;
    mocks.useHideSplashOnReady.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("dismisses splash immediately when opened directly with a projectId", () => {
    mocks.projectsLoading = true;

    renderAt("/new-session?projectId=proj-1");

    expect(screen.getByTestId("new-session-form").textContent).toBe("proj-1");
    expect(mocks.useHideSplashOnReady).toHaveBeenCalledWith(true);
  });

  it("holds splash while resolving fallback projects and dismisses once loaded", () => {
    mocks.projectsLoading = true;

    const { rerender } = renderAt("/new-session");
    expect(mocks.useHideSplashOnReady).toHaveBeenLastCalledWith(false);

    mocks.projectsLoading = false;
    mocks.projects = [
      {
        id: "proj-fallback",
        path: "/tmp/proj",
        name: "proj",
        sessionCount: 0,
        activeOwnedCount: 0,
        activeExternalCount: 0,
        lastActivity: null,
      },
    ];

    rerender(
      <I18nProvider>
        <MemoryRouter initialEntries={["/new-session"]}>
          <Routes>
            <Route path="/new-session" element={<NewSessionPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>,
    );

    expect(screen.getByTestId("new-session-form").textContent).toBe(
      "proj-fallback",
    );
    expect(mocks.useHideSplashOnReady).toHaveBeenLastCalledWith(true);
  });
});
