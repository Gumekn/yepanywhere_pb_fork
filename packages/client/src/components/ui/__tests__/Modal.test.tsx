import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../../i18n";
import { UI_KEYS } from "../../../lib/storageKeys";
import { Modal } from "../Modal";

function mockViewport(isMobile: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("max-width: 600px") ? isMobile : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe("Modal draggable mode", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem(UI_KEYS.locale, "en");
    document.body.style.overflow = "";
    vi.stubGlobal("PointerEvent", MouseEvent);
    mockViewport(false);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    document.body.style.overflow = "";
  });

  it("moves when dragged by the header, recenters on double-click, and keeps background readable on desktop", () => {
    const onClose = vi.fn();
    render(
      <I18nProvider>
        <Modal title="Analyze selection with AI" onClose={onClose} draggable>
          <div>Modal body</div>
        </Modal>
      </I18nProvider>,
    );

    const dialog = screen.getByRole("dialog");
    const overlay = dialog.parentElement as HTMLElement;
    const header = dialog.querySelector(".modal-header") as HTMLElement;

    expect(overlay.classList.contains("modal-overlay--draggable")).toBe(true);
    expect(dialog.classList.contains("modal--draggable")).toBe(true);
    expect(dialog.getAttribute("aria-modal")).toBeNull();
    expect(document.body.style.overflow).toBe("");

    // Clicking the transparent backdrop does not dismiss a floating dialog.
    fireEvent.click(overlay);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.pointerDown(header, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 200,
      clientY: 150,
    });
    fireEvent.pointerMove(header, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 340,
      clientY: 220,
    });
    fireEvent.pointerUp(header, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 340,
      clientY: 220,
    });

    expect(dialog.style.transform).toBe("translate3d(140px, 70px, 0)");

    // Double-clicking the header resets the dialog back to center.
    fireEvent.doubleClick(header);
    expect(dialog.style.transform).toBe("");

    // Clicking close button still closes the modal without dragging.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("falls back to non-draggable full-screen modal behavior on mobile viewports", () => {
    mockViewport(true);
    const onClose = vi.fn();
    render(
      <I18nProvider>
        <Modal title="Analyze selection with AI" onClose={onClose} draggable>
          <div>Modal body</div>
        </Modal>
      </I18nProvider>,
    );

    const dialog = screen.getByRole("dialog");
    const overlay = dialog.parentElement as HTMLElement;
    const header = dialog.querySelector(".modal-header") as HTMLElement;

    expect(overlay.classList.contains("modal-overlay--draggable")).toBe(false);
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.body.style.overflow).toBe("hidden");

    fireEvent.pointerDown(header, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 100,
      clientY: 100,
    });
    fireEvent.pointerMove(header, {
      pointerId: 1,
      pointerType: "touch",
      clientX: 220,
      clientY: 180,
    });
    expect(dialog.style.transform).toBe("");
  });
});
