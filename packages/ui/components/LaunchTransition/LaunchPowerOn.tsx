import React, { useEffect, useRef } from "react";
import { CrtGlass } from "./CrtGlass";
import { LaunchArt, whenArtDecoded, whenPainted } from "./LaunchArt";

/**
 * - `crt`: black glass holds for a moment, then a bright line ignites on it and opens to the live game.
 * - `crossfade`: the art fades out over whatever is behind it (the LCD power-on).
 * - `fade`: a plain fade from black, for reduced motion.
 */
export type LaunchPowerOnVariant = "crt" | "crossfade" | "fade";

export interface LaunchPowerOnProps {
  coverArt?: string;
  /** Asked as a CRT opens. The overbright glow is left out over a black picture, where it looks like a fault. */
  isPictureBlack?: () => boolean;
  onComplete?: () => void;
  /** Called when the cover has painted, so the window can be shown. */
  onCoverPainted?: () => void;
  /** Called when the screen comes to life: as the bright line ignites, or right away without one. */
  onIgnite?: () => void;
  /** The cover holds still until this is true. */
  started: boolean;
  title: string;
  variant: LaunchPowerOnVariant;
}

/** How long the glass stays dark after the window is ready, so it registers as a switched-off TV. */
const GLASS_HOLD_MS = 140;
/** The part of the CRT power-on when the beam draws its line, before the picture opens. */
const IGNITE_MS = 110;
const OPEN_MS = 300;
/** The overbright picture settling, which starts as the glass opens. */
const SETTLE_MS = 530;
const OPEN_AT_MS = GLASS_HOLD_MS + IGNITE_MS;

const DURATION: Record<LaunchPowerOnVariant, number> = {
  crossfade: 220,
  crt: OPEN_AT_MS + SETTLE_MS,
  fade: 200,
};

/** Covers the game with its launch art, or with dark glass on a CRT, then gives way to the live game behind it. */
export const LaunchPowerOn: React.FC<LaunchPowerOnProps> = ({
  coverArt,
  isPictureBlack,
  onComplete,
  onCoverPainted,
  onIgnite,
  started,
  title,
  variant,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef({ isPictureBlack, onComplete, onCoverPainted, onIgnite });
  callbacksRef.current = { isPictureBlack, onComplete, onCoverPainted, onIgnite };

  useEffect(() => {
    let cancelled = false;
    if (rootRef.current) {
      void whenArtDecoded(rootRef.current)
        .then(whenPainted)
        .then(() => {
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
    const timers = [
      setTimeout(() => callbacksRef.current.onIgnite?.(), variant === "crt" ? GLASS_HOLD_MS : 0),
      setTimeout(() => {
        if (glowRef.current && callbacksRef.current.isPictureBlack?.()) {
          glowRef.current.style.display = "none";
        }
      }, OPEN_AT_MS),
      setTimeout(() => callbacksRef.current.onComplete?.(), DURATION[variant]),
    ];
    return () => timers.forEach(clearTimeout);
  }, [started, variant]);

  const isCrt = variant === "crt";
  const play = (animation: string) => (started ? `${animation} both` : undefined);
  const fadeOut = play(`launch-fade-out ${DURATION[variant]}ms ease-out`);
  const edgeTiming = `${OPEN_MS}ms cubic-bezier(.2,.8,.2,1) ${OPEN_AT_MS}ms`;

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
          data-testid="launch-glow"
          ref={glowRef}
          style={{
            animation: play(`launch-fade-out ${SETTLE_MS}ms ease-out ${OPEN_AT_MS}ms`),
            background:
              "repeating-linear-gradient(0deg, transparent 0 2px, rgba(0,0,0,.35) 2px 4px), radial-gradient(ellipse at center, rgba(190,225,255,.6), rgba(60,130,200,.2) 75%)",
          }}
        />
      )}

      {isCrt && <CrtGlass style={{ animation: play(`launch-crt-open ${edgeTiming}`) }} />}
      {variant === "fade" && (
        <div className="absolute inset-0 bg-black" style={{ animation: fadeOut }} />
      )}
      {variant === "crossfade" && (
        <LaunchArt
          className="absolute inset-0"
          coverArt={coverArt}
          onScreen
          style={{ animation: fadeOut }}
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
                animation: play(`launch-crt-ignite ${IGNITE_MS}ms ease-out ${GLASS_HOLD_MS}ms`),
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
