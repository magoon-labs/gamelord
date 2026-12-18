import { useRef } from "react";
import { render, act } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { useScrollPositionMemory } from "./useScrollPositionMemory";

/**
 * happy-dom does no layout, so the container gets a fake content height, and
 * its scrollTop is a plain field that the browser would otherwise clamp.
 */
function fakeLayout(element: HTMLElement, scrollHeight: number, clientHeight = 500) {
  let scrollTop = 0;
  Object.defineProperty(element, "scrollHeight", {
    configurable: true,
    get: () => scrollHeight,
  });
  Object.defineProperty(element, "clientHeight", { configurable: true, get: () => clientHeight });
  Object.defineProperty(element, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  return {
    setScrollHeight(next: number) {
      scrollHeight = next;
    },
  };
}

function Harness({
  onRestore,
  positions,
  ready = true,
  scrollKey,
}: {
  onRestore?: () => void;
  positions: Map<string, number>;
  ready?: boolean;
  scrollKey: string | undefined;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useScrollPositionMemory({
    onRestore,
    positions,
    ready,
    scrollContainerRef: scrollRef,
    scrollKey,
  });
  return <div data-testid="scroll" ref={scrollRef} />;
}

/** User scroll: set scrollTop, then fire the scroll event that saves it. */
function userScroll(element: HTMLElement, top: number) {
  act(() => {
    element.scrollTop = top;
    element.dispatchEvent(new Event("scroll"));
  });
}

describe("useScrollPositionMemory", () => {
  it("restores each key's offset when switching back", () => {
    const positions = new Map<string, number>();
    const { getByTestId, rerender } = render(<Harness positions={positions} scrollKey="all" />);
    const container = getByTestId("scroll");
    fakeLayout(container, 10_000);

    userScroll(container, 3000);
    rerender(<Harness positions={positions} scrollKey="nes" />);
    expect(container.scrollTop).toBe(0);

    userScroll(container, 400);
    rerender(<Harness positions={positions} scrollKey="all" />);
    expect(container.scrollTop).toBe(3000);

    rerender(<Harness positions={positions} scrollKey="nes" />);
    expect(container.scrollTop).toBe(400);
  });

  it("clamps a saved offset that is past the new content height", () => {
    const positions = new Map<string, number>();
    const { getByTestId, rerender } = render(<Harness positions={positions} scrollKey="all" />);
    const container = getByTestId("scroll");
    const layout = fakeLayout(container, 10_000);

    userScroll(container, 9000);
    rerender(<Harness positions={positions} scrollKey="nes" />);

    // "all" lost games while "nes" was shown: max scrollTop is 2000 - 500.
    layout.setScrollHeight(2000);
    rerender(<Harness positions={positions} scrollKey="all" />);
    expect(container.scrollTop).toBe(1500);
    expect(positions.get("all")).toBe(1500);
  });

  it("waits for the content to be ready before restoring", () => {
    const positions = new Map([["all", 3000]]);
    const { getByTestId, rerender } = render(
      <Harness positions={positions} ready={false} scrollKey="all" />,
    );
    const container = getByTestId("scroll");
    fakeLayout(container, 10_000);

    // A scroll event before the restore (e.g. the browser clamping against the
    // unmeasured grid) must not overwrite the saved offset.
    userScroll(container, 0);
    expect(positions.get("all")).toBe(3000);

    rerender(<Harness positions={positions} ready scrollKey="all" />);
    expect(container.scrollTop).toBe(3000);
  });

  it("calls onRestore after each restore so dependents can sync", () => {
    const onRestore = vi.fn();
    const positions = new Map<string, number>();
    const { getByTestId, rerender } = render(
      <Harness onRestore={onRestore} positions={positions} scrollKey="all" />,
    );
    fakeLayout(getByTestId("scroll"), 10_000);
    expect(onRestore).toHaveBeenCalledTimes(1);

    rerender(<Harness onRestore={onRestore} positions={positions} scrollKey="all" />);
    expect(onRestore).toHaveBeenCalledTimes(1);

    rerender(<Harness onRestore={onRestore} positions={positions} scrollKey="nes" />);
    expect(onRestore).toHaveBeenCalledTimes(2);
  });

  it("leaves scrolling alone without a key", () => {
    const positions = new Map<string, number>();
    const { getByTestId } = render(<Harness positions={positions} scrollKey={undefined} />);
    const container = getByTestId("scroll");
    fakeLayout(container, 10_000);

    userScroll(container, 700);
    expect(container.scrollTop).toBe(700);
    expect(positions.size).toBe(0);
  });
});
