import { useState, useEffect, useCallback, type RefObject } from "react";

export interface ScrollContainerState {
  scrollTop: number;
  viewportHeight: number;
}

export interface ScrollContainerResult extends ScrollContainerState {
  /**
   * Reads the container's scrollTop right away instead of waiting for the next
   * scroll event's animation frame. Call it after setting scrollTop in a layout
   * effect so a virtualized grid renders the right rows before paint.
   */
  syncScrollTop: () => void;
}

/**
 * Tracks scroll position (RAF-throttled) and viewport height of a scroll container.
 * Returns `{ scrollTop, viewportHeight }` that update reactively.
 */
export function useScrollContainer(
  scrollRef: RefObject<HTMLElement | null> | undefined,
): ScrollContainerResult {
  const [state, setState] = useState<ScrollContainerState>({
    scrollTop: 0,
    viewportHeight: 0,
  });

  const syncScrollTop = useCallback(() => {
    const element = scrollRef?.current;
    if (!element) {
      return;
    }
    const { scrollTop } = element;
    setState((prev) => (prev.scrollTop === scrollTop ? prev : { ...prev, scrollTop }));
  }, [scrollRef]);

  useEffect(() => {
    const element = scrollRef?.current;
    if (!element) {
      return;
    }

    // Measure initial viewport height
    setState((prev) => ({ ...prev, viewportHeight: element.clientHeight }));

    // Track viewport height changes
    const ro = new ResizeObserver(() => {
      setState((prev) => ({ ...prev, viewportHeight: element.clientHeight }));
    });
    ro.observe(element);

    // Track scroll position, throttled to one update per animation frame
    let rafId = 0;
    const onScroll = () => {
      if (rafId) {
        return;
      }
      rafId = requestAnimationFrame(() => {
        setState((prev) => ({ ...prev, scrollTop: element.scrollTop }));
        rafId = 0;
      });
    };
    element.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      ro.disconnect();
      element.removeEventListener("scroll", onScroll);
      if (rafId) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [scrollRef]);

  return { ...state, syncScrollTop };
}
