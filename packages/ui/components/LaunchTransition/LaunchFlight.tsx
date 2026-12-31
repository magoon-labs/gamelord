import React, { useEffect, useRef } from "react";
import { LaunchArt, whenArtPainted } from "./LaunchArt";

export interface FlightRect {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface LaunchFlightProps {
  coverArt?: string;
  /** Flight time in ms. */
  duration?: number;
  /** Where the card is, relative to this component's container. */
  from: FlightRect;
  onLanded?: () => void;
  /** Called when the art has painted over the card, so the card can be hidden. */
  onStarted?: () => void;
  title: string;
  /** Where the game window will be, relative to this component's container. */
  to: FlightRect;
}

export const LAUNCH_FLIGHT_DURATION = 460;

/** Matches the rounded corners macOS gives the game window. */
const WINDOW_RADIUS = "16px";
const LIFT_SCALE = 1.08;
const LIFT_HEIGHT = 12;

function frame({ x, y, width, height }: FlightRect) {
  return { height: `${height}px`, left: `${x}px`, top: `${y}px`, width: `${width}px` };
}

function lifted({ x, y, width, height }: FlightRect): FlightRect {
  return {
    height: height * LIFT_SCALE,
    width: width * LIFT_SCALE,
    x: x - (width * (LIFT_SCALE - 1)) / 2,
    y: y - (height * (LIFT_SCALE - 1)) / 2 - LIFT_HEIGHT,
  };
}

/** Cover art that lifts off its library card, then grows into the game window's place. */
export const LaunchFlight: React.FC<LaunchFlightProps> = ({
  coverArt,
  duration = LAUNCH_FLIGHT_DURATION,
  from,
  onLanded,
  onStarted,
  title,
  to,
}) => {
  const artRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef({ onLanded, onStarted });
  callbacksRef.current = { onLanded, onStarted };

  useEffect(() => {
    const art = artRef.current;
    if (!art) {
      return;
    }
    let animation: Animation | undefined;
    let cancelled = false;

    void whenArtPainted(art).then(() => {
      if (cancelled) {
        return;
      }
      callbacksRef.current.onStarted?.();
      animation = art.animate(
        [
          {
            ...frame(from),
            borderRadius: "0px",
            boxShadow: "0 0 0 rgba(0,0,0,0)",
            easing: "cubic-bezier(.3,0,.5,1)",
          },
          {
            ...frame(lifted(from)),
            borderRadius: "4px",
            boxShadow: "0 24px 48px rgba(0,0,0,.5)",
            easing: "cubic-bezier(.6,0,.1,1)",
            offset: 0.25,
          },
          { ...frame(to), borderRadius: WINDOW_RADIUS, boxShadow: "0 16px 40px rgba(0,0,0,.4)" },
        ],
        { duration, fill: "forwards" },
      );
      animation.onfinish = () => callbacksRef.current.onLanded?.();
    });

    return () => {
      cancelled = true;
      animation?.cancel();
    };
  }, [duration, from, to]);

  return (
    <LaunchArt
      className="absolute"
      coverArt={coverArt}
      ref={artRef}
      style={frame(from)}
      title={title}
    />
  );
};
