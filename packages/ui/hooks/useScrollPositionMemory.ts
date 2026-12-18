import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export interface UseScrollPositionMemoryOptions {
  /**
   * Identifies the current view (e.g. a library system tab). Each key keeps
   * its own saved scrollTop. When undefined, the hook does nothing.
   */
  scrollKey: string | undefined;
  /** The scrollable element whose scrollTop is saved and restored. */
  scrollContainerRef: RefObject<HTMLElement | null> | undefined;
  /** Saved offsets by key. Owned by the caller so it can outlive this component. */
  positions: Map<string, number>;
  /**
   * True once the content for the current key has its final height. A restore
   * waits for this, so it is never clamped against a grid that has not laid out.
   */
  ready: boolean;
  /** Called right after a restore sets scrollTop, still before paint. */
  onRestore?: () => void;
}

/**
 * Remembers a scroll container's scrollTop per key, and restores it when the
 * key comes back.
 *
 * Offsets are saved from scroll events, so the saved value is the one the user
 * last saw, before the new content can clamp it. The restore runs in a layout
 * effect, so the browser never paints the new content at the old offset or at
 * the top first. Saved offsets are clamped to the new content height. A key
 * seen for the first time starts at the top.
 */
export function useScrollPositionMemory({
  scrollKey,
  scrollContainerRef,
  positions,
  ready,
  onRestore,
}: UseScrollPositionMemoryOptions): void {
  /** The key whose offset scroll events are saved under. */
  const activeKeyRef = useRef<string | undefined>(undefined);
  /** True between a key change and its restore; scroll events are ignored meanwhile. */
  const pendingRestoreRef = useRef(false);

  useLayoutEffect(() => {
    if (scrollKey === undefined) {
      activeKeyRef.current = undefined;
      pendingRestoreRef.current = false;
      return;
    }
    if (activeKeyRef.current !== scrollKey) {
      activeKeyRef.current = scrollKey;
      pendingRestoreRef.current = true;
    }
    const container = scrollContainerRef?.current;
    if (!pendingRestoreRef.current || !ready || !container) {
      return;
    }
    pendingRestoreRef.current = false;

    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const target = Math.min(positions.get(scrollKey) ?? 0, maxScrollTop);
    positions.set(scrollKey, target);
    if (container.scrollTop !== target) {
      container.scrollTop = target;
    }
    onRestore?.();
  }, [scrollKey, ready, scrollContainerRef, positions, onRestore]);

  useEffect(() => {
    const container = scrollContainerRef?.current;
    if (!container) {
      return;
    }
    const onScroll = () => {
      const key = activeKeyRef.current;
      if (key === undefined || pendingRestoreRef.current) {
        return;
      }
      positions.set(key, container.scrollTop);
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => container.removeEventListener("scroll", onScroll);
  }, [scrollContainerRef, positions]);
}
