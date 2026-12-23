import {
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useI18n } from "../../i18n";

const MOBILE_MODAL_QUERY = "(max-width: 600px)";
const DRAG_VIEWPORT_MARGIN = 8;
const DRAG_MIN_VISIBLE_X = 120;
const DRAG_MIN_VISIBLE_Y = 48;

interface ModalOffset {
  x: number;
  y: number;
}

interface DragBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function computeDragBounds(
  modalEl: HTMLElement | null,
  headerEl: HTMLElement | null,
  currentOffset: ModalOffset,
): DragBounds {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const rect = modalEl?.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    return {
      minX: -viewportWidth,
      maxX: viewportWidth,
      minY: -viewportHeight,
      maxY: viewportHeight,
    };
  }

  const baseLeft = rect.left - currentOffset.x;
  const baseTop = rect.top - currentOffset.y;
  const keepVisibleX = Math.min(
    DRAG_MIN_VISIBLE_X,
    Math.max(48, rect.width * 0.25),
  );
  const headerHeight = headerEl?.getBoundingClientRect().height || 0;
  const keepVisibleY = Math.max(DRAG_MIN_VISIBLE_Y, headerHeight);

  const minLeft = keepVisibleX - rect.width;
  const maxLeft = Math.max(minLeft, viewportWidth - keepVisibleX);
  const minTop = DRAG_VIEWPORT_MARGIN;
  const maxTop = Math.max(minTop, viewportHeight - keepVisibleY);

  return {
    minX: minLeft - baseLeft,
    maxX: maxLeft - baseLeft,
    minY: minTop - baseTop,
    maxY: maxTop - baseTop,
  };
}

interface ModalProps {
  title: ReactNode;
  children: ReactNode;
  onClose: () => void;
  /**
   * Show a "back" button on the left side of the header. When provided, the
   * label is shown next to a left-arrow icon and clicking it triggers
   * onClose. Use this on mobile-facing modals so users have an obvious
   * way to dismiss the modal — the right-side × button is small and easily
   * missed on touch.
   */
  backLabel?: string;
  /**
   * Allow dragging the modal by its header on desktop viewports (> 600px).
   * In this mode the backdrop becomes transparent and passes pointer/scroll
   * events through so the user can inspect underlying content while keeping
   * the dialog open. Falls back to the full-screen modal on mobile.
   */
  draggable?: boolean;
}

/**
 * Reusable modal component with overlay, header, and scrollable content area.
 * Renders via portal to avoid event bubbling issues.
 * Closes on Escape key, clicking the overlay, or the browser back button
 * (including Android swipe-back, which triggers popstate).
 */
export function Modal({
  title,
  children,
  onClose,
  backLabel,
  draggable = false,
}: ModalProps) {
  const { t } = useI18n();
  const isMobileViewport = useMediaQuery(MOBILE_MODAL_QUERY);
  const isDraggable = Boolean(draggable && !isMobileViewport);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState<ModalOffset>({ x: 0, y: 0 });
  const offsetRef = useRef<ModalOffset>(offset);
  offsetRef.current = offset;
  const [isDragging, setIsDragging] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    bounds: DragBounds;
  } | null>(null);

  // Keep a stable ref to onClose so the history-binding effect can fire once
  // per mount without re-running every time the parent re-renders.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  // Prevent body scroll when modal blocks the page underneath.
  // Draggable desktop modals intentionally keep underlying content readable
  // and scrollable.
  useEffect(() => {
    if (isDraggable) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [isDraggable]);

  // Reset offset on mobile switch and keep a dragged dialog inside the
  // viewport when the window resizes.
  useEffect(() => {
    if (!isDraggable) {
      dragStateRef.current = null;
      setIsDragging(false);
      setOffset({ x: 0, y: 0 });
      return;
    }

    const handleResize = () => {
      const current = offsetRef.current;
      if (current.x === 0 && current.y === 0) return;
      const bounds = computeDragBounds(
        modalRef.current,
        headerRef.current,
        current,
      );
      const nextX = clamp(current.x, bounds.minX, bounds.maxX);
      const nextY = clamp(current.y, bounds.minY, bounds.maxY);
      if (nextX !== current.x || nextY !== current.y) {
        setOffset({ x: nextX, y: nextY });
      }
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [isDraggable]);

  // Push a history entry so the browser back button (and Android edge-swipe
  // back gesture, which fires popstate) closes the modal instead of
  // navigating away from the underlying page. Without this, opening a modal
  // on the session page and swiping back drops the user on the home screen
  // — confusing, because they expected to return to the conversation.
  useEffect(() => {
    window.history.pushState({ yepModalOpen: true }, "");
    // Tracks whether the marker we pushed is still on top of the history
    // stack. Becomes false once popstate fires (browser already popped it).
    let markerOnStack = true;

    const handlePopState = () => {
      markerOnStack = false;
      onCloseRef.current();
    };

    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener("popstate", handlePopState);
      if (markerOnStack && window.history.state?.yepModalOpen) {
        // The user closed the modal some other way (× / Escape / overlay /
        // backLabel button). Pop the marker we pushed so we don't leave a
        // dead entry on the history stack. Listener is already removed, so
        // this won't recurse. If navigation already replaced the entry, leave
        // the new destination intact.
        window.history.back();
      }
    };
  }, []);

  // Focus the close button on mount for accessibility. preventScroll keeps
  // the viewport stable: without it the WebView may scroll the focused
  // button into view, which can interact badly with the soft keyboard
  // closing right after a click on the input toolbar.
  useEffect(() => {
    closeButtonRef.current?.focus({ preventScroll: true });
  }, []);

  const handleHeaderPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!isDraggable) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, a, input, select, textarea")) return;

      e.preventDefault();
      const current = offsetRef.current;
      dragStateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: current.x,
        originY: current.y,
        bounds: computeDragBounds(modalRef.current, headerRef.current, current),
      };
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setIsDragging(true);
    },
    [isDraggable],
  );

  const handleHeaderPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
      e.preventDefault();
      const nextX = clamp(
        drag.originX + (e.clientX - drag.startX),
        drag.bounds.minX,
        drag.bounds.maxX,
      );
      const nextY = clamp(
        drag.originY + (e.clientY - drag.startY),
        drag.bounds.minY,
        drag.bounds.maxY,
      );
      setOffset({ x: Math.round(nextX), y: Math.round(nextY) });
    },
    [],
  );

  const finishDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setIsDragging(false);
  }, []);

  const handleHeaderDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!isDraggable) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("button, a, input, select, textarea")) return;
      setOffset({ x: 0, y: 0 });
    },
    [isDraggable],
  );

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (isDraggable) return;
    // Only close if clicking directly on the overlay, not its children
    if (e.target === e.currentTarget) {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const handleModalClick = (e: React.MouseEvent) => {
    // Stop propagation to prevent overlay click handler
    e.stopPropagation();
  };

  const modalStyle: CSSProperties | undefined =
    isDraggable && (offset.x !== 0 || offset.y !== 0)
      ? { transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }
      : undefined;

  const modalContent = (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape key handled globally, click is for overlay dismiss
    <div
      className={`modal-overlay${isDraggable ? " modal-overlay--draggable" : ""}`}
      onClick={handleOverlayClick}
      onMouseDown={(e) => {
        if (!isDraggable) e.stopPropagation();
      }}
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: click only stops propagation, keyboard handled globally */}
      <div
        ref={modalRef}
        className={`modal${isDraggable ? " modal--draggable" : ""}${isDragging ? " modal--dragging" : ""}`}
        style={modalStyle}
        role="dialog"
        aria-modal={isDraggable ? undefined : "true"}
        onClick={handleModalClick}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          ref={headerRef}
          className={`modal-header${backLabel ? " modal-header--with-back" : ""}${isDraggable ? " modal-header--draggable" : ""}${isDragging ? " modal-header--dragging" : ""}`}
          title={isDraggable ? t("modalDragHint") : undefined}
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onDoubleClick={handleHeaderDoubleClick}
        >
          {backLabel && (
            <button
              type="button"
              className="modal-back"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }}
              aria-label={backLabel}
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
                <line x1="19" y1="12" x2="5" y2="12" />
                <polyline points="12 19 5 12 12 5" />
              </svg>
              <span className="modal-back-label">{backLabel}</span>
            </button>
          )}
          <span className="modal-title">
            {isDraggable && (
              <svg
                className="modal-drag-grip"
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="currentColor"
                aria-hidden="true"
              >
                <circle cx="3.5" cy="2.5" r="1" />
                <circle cx="8.5" cy="2.5" r="1" />
                <circle cx="3.5" cy="6" r="1" />
                <circle cx="8.5" cy="6" r="1" />
                <circle cx="3.5" cy="9.5" r="1" />
                <circle cx="8.5" cy="9.5" r="1" />
              </svg>
            )}
            <span className="modal-title-text">{title}</span>
          </span>
          <button
            ref={closeButtonRef}
            type="button"
            className="modal-close"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }}
            aria-label={t("modalClose")}
          >
            ×
          </button>
        </div>
        <div className="modal-content">{children}</div>
      </div>
    </div>
  );

  // Use portal to render at document body level
  return createPortal(modalContent, document.body);
}
