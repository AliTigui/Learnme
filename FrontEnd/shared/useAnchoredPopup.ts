import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";

export interface AnchoredPopupOptions {
  open: boolean;
  onClose: () => void;
  /** Minimum panel width in px (falls back to trigger width if larger). */
  minWidth?: number;
  /** Desired maximum panel height in px; shrinks to fit the viewport side. */
  preferredMaxHeight?: number;
  /** Gap between trigger and panel in px. */
  gap?: number;
  /** Minimum margin from viewport edges in px. */
  margin?: number;
  /** Stacking order above modals and sticky bars. */
  zIndex?: number;
}

export interface AnchoredPopupResult {
  triggerRef: RefObject<HTMLButtonElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
  panelStyle: CSSProperties;
  listStyle: CSSProperties;
  placement: "bottom" | "top";
  updatePosition: () => void;
}

/**
 * Anchors a body-portalled dropdown panel to its trigger button.
 *
 * - Uses `position: fixed` with viewport coordinates, immune to ancestor
 *   overflow, transforms and sticky headers.
 * - Below the trigger: pins `top` to `rect.bottom + gap`.
 * - Above the trigger: pins `bottom` to `viewportHeight - rect.top + gap` so the
 *   bottom edge never detaches from the trigger, regardless of panel content
 *   height (no guessed pixel offsets).
 * - Scroll events coming from *inside* the panel are ignored, so scrolling
 *   options never repositions or closes the dropdown.
 * - Closes on outside pointerdown, Escape (captured so an underlying modal does
 *   not close at the same time), or when the trigger leaves the viewport.
 */
export function useAnchoredPopup({
  open,
  onClose,
  minWidth = 200,
  preferredMaxHeight = 300,
  gap = 6,
  margin = 8,
  zIndex = 4000,
}: AnchoredPopupOptions): AnchoredPopupResult {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const frameRef = useRef<number | null>(null);

  const [pos, setPos] = useState<{
    left: number;
    top: number | null;
    bottom: number | null;
    width: number;
    maxHeight: number;
    placement: "bottom" | "top";
  } | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || !trigger.isConnected) {
      onCloseRef.current();
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.visualViewport?.height || window.innerHeight;

    // Trigger is hidden or scrolled far outside the viewport -> close cleanly.
    if ((rect.width === 0 && rect.height === 0) || rect.bottom < -20 || rect.top > viewportHeight + 20) {
      onCloseRef.current();
      return;
    }

    const width = Math.min(viewportWidth - margin * 2, Math.max(rect.width, minWidth));
    const left = Math.max(margin, Math.min(rect.left, viewportWidth - width - margin));
    const spaceBelow = viewportHeight - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;

    const placement: "bottom" | "top" =
      spaceBelow < Math.min(preferredMaxHeight, 200) && spaceAbove > spaceBelow ? "top" : "bottom";

    const available = placement === "top" ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(48, Math.min(preferredMaxHeight, available, viewportHeight - margin * 2));

    setPos({
      left,
      top: placement === "bottom" ? rect.bottom + gap : null,
      bottom: placement === "top" ? viewportHeight - rect.top + gap : null,
      width,
      maxHeight,
      placement,
    });
  }, [gap, margin, minWidth, preferredMaxHeight]);

  const scheduleUpdate = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      updatePosition();
    });
  }, [updatePosition]);

  // Compute position synchronously before paint when opening so there is no flash.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    updatePosition();
    // Re-measure one frame after mount to catch post-mount layout shifts
    // (modal entrance, fonts/images settling, parent reflows).
    scheduleUpdate();
  }, [open, updatePosition, scheduleUpdate]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      onCloseRef.current();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
      triggerRef.current?.focus();
    };

    // Attach on document in the capture phase so open dropdowns consume Escape
    // before window-level modal Escape handlers (which run on bubble) see it.
    document.addEventListener("keydown", onKeyDown, true);

    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && panelRef.current && panelRef.current.contains(target)) {
        // Scrolling inside the options list should never move the panel.
        return;
      }
      scheduleUpdate();
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", scheduleUpdate);
    window.visualViewport?.addEventListener("resize", scheduleUpdate);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("animationend", scheduleUpdate, true);
    document.addEventListener("transitionend", scheduleUpdate, true);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", scheduleUpdate);
      window.visualViewport?.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("animationend", scheduleUpdate, true);
      document.removeEventListener("transitionend", scheduleUpdate, true);
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [open, scheduleUpdate]);

  const panelStyle = useMemo<CSSProperties>(() => ({
    position: "fixed",
    left: pos ? pos.left : -10000,
    right: "auto",
    top: pos ? (pos.top ?? "auto") : -10000,
    bottom: pos ? (pos.bottom ?? "auto") : "auto",
    width: pos?.width,
    maxHeight: pos?.maxHeight,
    minWidth: 0,
    margin: 0,
    transform: "none",
    boxSizing: "border-box",
    zIndex,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    visibility: pos ? "visible" : "hidden",
  }), [pos, zIndex]);

  const listStyle = useMemo<CSSProperties>(() => ({
    flex: "1 1 auto",
    minHeight: 0,
    maxHeight: "none",
    overflowY: "auto",
    overflowX: "hidden",
  }), []);

  return {
    triggerRef,
    panelRef,
    panelStyle,
    listStyle,
    placement: pos?.placement ?? "bottom",
    updatePosition,
  };
}
