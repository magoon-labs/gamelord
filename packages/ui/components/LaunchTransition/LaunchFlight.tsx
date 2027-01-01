import React, { useEffect, useRef } from "react";
import { CrtGlass } from "./CrtGlass";
import { fitArt, type Rect } from "./fitArt";
import { LaunchArt, whenArtDecoded, whenPainted } from "./LaunchArt";

export interface LaunchFlightProps {
  coverArt?: string;
  /** Where the card is, relative to this component's container. */
  from: Rect;
  /** The art darkens into a switched-off CRT as it lands. */
  landsAsGlass?: boolean;
  onLanded?: () => void;
  /** Called when the art has painted over the card, so the card can be hidden. */
  onStarted?: () => void;
  title: string;
  /** Where the game window will be, relative to this component's container. */
  to: Rect;
}

const FLIGHT_MS = 460;
/** How long before landing the art starts to darken into glass. */
const GLASS_FADE_MS = 140;
const LIFT_OFFSET = 0.25;
const LIFT_EASING = "cubic-bezier(.3,0,.5,1)";
const GROW_EASING = "cubic-bezier(.6,0,.1,1)";
/** Matches the rounded corners macOS gives the game window. */
const WINDOW_RADIUS = "16px";
const LIFT_SCALE = 1.08;
const LIFT_HEIGHT = 12;

function frame({ x, y, width, height }: Rect) {
  return { height: `${height}px`, left: `${x}px`, top: `${y}px`, width: `${width}px` };
}

function lifted({ x, y, width, height }: Rect): Rect {
  return {
    height: height * LIFT_SCALE,
    width: width * LIFT_SCALE,
    x: x - (width * (LIFT_SCALE - 1)) / 2,
    y: y - (height * (LIFT_SCALE - 1)) / 2 - LIFT_HEIGHT,
  };
}

/**
 * Cover art that lifts off its library card, then grows into the game window's
 * place. The art travels in a screen that starts as the card and ends as the
 * window, so tall art keeps its shape while the screen widens around it.
 * It must land looking exactly like the waiting `LaunchPowerOn` cover.
 */
export const LaunchFlight: React.FC<LaunchFlightProps> = ({
  coverArt,
  from,
  landsAsGlass = false,
  onLanded,
  onStarted,
  title,
  to,
}) => {
  const screenRef = useRef<HTMLDivElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef({ onLanded, onStarted });
  callbacksRef.current = { onLanded, onStarted };

  useEffect(() => {
    const screen = screenRef.current;
    const art = artRef.current;
    if (!screen || !art) {
      return;
    }
    let animations: Array<Animation> = [];
    let cancelled = false;

    const takeOff = async () => {
      // Until the art can paint, this would cover the card with a black box.
      await whenArtDecoded(art);
      screen.style.opacity = "1";
      await whenPainted();
      if (cancelled) {
        return;
      }
      callbacksRef.current.onStarted?.();
      const lift = lifted(from);
      const image = art.querySelector("img");
      const landing = image
        ? fitArt({ height: image.naturalHeight, width: image.naturalWidth }, to)
        : { ...to, x: 0, y: 0 };
      const timing: KeyframeAnimationOptions = { duration: FLIGHT_MS, fill: "forwards" };

      const flight = screen.animate(
        [
          {
            ...frame(from),
            borderRadius: "0px",
            boxShadow: "0 0 0 rgba(0,0,0,0)",
            easing: LIFT_EASING,
          },
          {
            ...frame(lift),
            borderRadius: "4px",
            boxShadow: "0 24px 48px rgba(0,0,0,.5)",
            easing: GROW_EASING,
            offset: LIFT_OFFSET,
          },
          { ...frame(to), borderRadius: WINDOW_RADIUS, boxShadow: "0 16px 40px rgba(0,0,0,.4)" },
        ],
        timing,
      );
      flight.onfinish = () => callbacksRef.current.onLanded?.();
      animations = [
        flight,
        art.animate(
          [
            { ...frame({ ...from, x: 0, y: 0 }), easing: LIFT_EASING },
            { ...frame({ ...lift, x: 0, y: 0 }), easing: GROW_EASING, offset: LIFT_OFFSET },
            frame(landing),
          ],
          timing,
        ),
      ];
      if (landsAsGlass) {
        animations.push(
          art.animate(
            [
              { opacity: 1 },
              { easing: "ease-in-out", offset: 1 - GLASS_FADE_MS / FLIGHT_MS, opacity: 1 },
              { opacity: 0 },
            ],
            timing,
          ),
        );
      }
    };
    void takeOff();

    return () => {
      cancelled = true;
      for (const animation of animations) {
        animation.cancel();
      }
    };
  }, [from, landsAsGlass, to]);

  return (
    <div
      className="absolute overflow-hidden bg-black opacity-0"
      data-testid="launch-flight"
      ref={screenRef}
      style={frame(from)}
    >
      {landsAsGlass && <CrtGlass />}
      <LaunchArt
        className="absolute"
        coverArt={coverArt}
        ref={artRef}
        style={frame({ ...from, x: 0, y: 0 })}
        title={title}
      />
    </div>
  );
};
