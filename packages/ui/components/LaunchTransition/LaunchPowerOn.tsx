import React, { useEffect, useRef } from "react";
import { LaunchArt, whenArtPainted } from "./LaunchArt";

/**
 * - `crt`: a bright line ignites across the art, then opens to the live game.
 * - `crossfade`: the art fades out over whatever is behind it (the LCD power-on).
 * - `fade`: a plain fade from black, for reduced motion.
 */
export type LaunchPowerOnVariant = "crt" | "crossfade" | "fade";

export interface LaunchPowerOnProps {
  coverArt?: string;
  onComplete?: () => void;
  /** Called when the cover has painted, so the window can be shown. */
  onCoverPainted?: () => void;
  /** The cover holds still until this is true. */
  started: boolean;
  title: string;
  variant: LaunchPowerOnVariant;
}

const DURATION: Record<LaunchPowerOnVariant, number> = { crossfade: 220, crt: 640, fade: 200 };

/** The part of the CRT power-on when the beam draws its line, before the picture opens. */
const IGNITE_MS = 110;
const OPEN_MS = 300;

/** Covers the game with its launch art, then gives way to the live game behind it. */
export const LaunchPowerOn: React.FC<LaunchPowerOnProps> = ({
  coverArt,
  onComplete,
  onCoverPainted,
  started,
  title,
  variant,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef({ onComplete, onCoverPainted });
  callbacksRef.current = { onComplete, onCoverPainted };

  useEffect(() => {
    let cancelled = false;
    if (rootRef.current) {
      void whenArtPainted(rootRef.current).then(() => {
        if (!cancelled) {
          callbacksRef.current.onCoverPainted?.();
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!started) {
      return;
    }
    const timer = setTimeout(() => callbacksRef.current.onComplete?.(), DURATION[variant]);
    return () => clearTimeout(timer);
  }, [started, variant]);

  const isCrt = variant === "crt";
  const play = (animation: string) => (started ? `${animation} both` : undefined);
  const fadeOut = play(`launch-fade-out ${DURATION[variant]}ms ease-out`);
  const edgeTiming = `${OPEN_MS}ms cubic-bezier(.2,.8,.2,1) ${IGNITE_MS}ms`;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-[100] overflow-hidden"
      data-testid="launch-power-on"
      ref={rootRef}
    >
      {/* Picture settling: overbright glow and scanlines over the live game */}
      {isCrt && started && (
        <div
          className="absolute inset-0"
          style={{
            animation: play(
              `launch-fade-out ${DURATION.crt - IGNITE_MS}ms ease-out ${IGNITE_MS}ms`,
            ),
            background:
              "repeating-linear-gradient(0deg, transparent 0 2px, rgba(0,0,0,.35) 2px 4px), radial-gradient(ellipse at center, rgba(190,225,255,.6), rgba(60,130,200,.2) 75%)",
          }}
        />
      )}

      {variant === "fade" ? (
        <div className="absolute inset-0 bg-black" style={{ animation: fadeOut }} />
      ) : (
        <LaunchArt
          className="absolute inset-0"
          coverArt={coverArt}
          style={{ animation: isCrt ? play(`launch-crt-open ${edgeTiming}`) : fadeOut }}
          title={title}
        />
      )}

      {/* Beam: one line that ignites, then splits into the two edges of the opening */}
      {isCrt &&
        started &&
        [-50, 50].map((edge) => (
          <div
            className="absolute inset-0"
            key={edge}
            style={
              {
                "--launch-edge": `${edge}%`,
                animation: play(`launch-crt-edge ${edgeTiming}`),
              } as React.CSSProperties
            }
          >
            <div
              className="absolute inset-x-0 top-1/2 -mt-px h-[2px] bg-white"
              style={{
                animation: play(`launch-crt-ignite ${IGNITE_MS}ms ease-out`),
                boxShadow: "0 0 20px 5px rgba(255,255,255,.8), 0 0 40px 10px rgba(100,200,255,.5)",
              }}
            />
          </div>
        ))}

      <style>{`
        @keyframes launch-fade-out { from { opacity: 1; } to { opacity: 0; } }
        @keyframes launch-crt-ignite {
          from { transform: scaleX(0); }
          to { transform: scaleX(1); }
        }
        @keyframes launch-crt-edge {
          from { transform: translateY(0); opacity: 1; }
          70% { opacity: 1; }
          to { transform: translateY(var(--launch-edge)); opacity: 0; }
        }
        @keyframes launch-crt-open {
          from { clip-path: polygon(0 0, 100% 0, 100% 50%, 0 50%, 0 50%, 100% 50%, 100% 100%, 0 100%); }
          to { clip-path: polygon(0 0, 100% 0, 100% 0, 0 0, 0 100%, 100% 100%, 100% 100%, 0 100%); }
        }
      `}</style>
    </div>
  );
};
