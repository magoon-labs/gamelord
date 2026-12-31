import React, { useEffect, useState } from "react";

interface CRTPowerOffProps {
  /** Total duration of the animation in ms. */
  duration?: number;
  /** Called when the animation completes. */
  onComplete: () => void;
}

type PowerOffPhase = "shrink" | "line" | "dot" | "black" | "done";

/**
 * CRT television power-off: the screen collapses to a bright horizontal line,
 * the line shrinks to a glowing dot, then fades to black.
 */
export const CRTPowerOff: React.FC<CRTPowerOffProps> = ({ duration = 500, onComplete }) => {
  const [phase, setPhase] = useState<PowerOffPhase>("shrink");

  useEffect(() => {
    const timings = {
      black: duration * 0.2,
      dot: duration * 0.2,
      line: duration * 0.25,
      shrink: duration * 0.35,
    };

    const lineTimer = setTimeout(() => setPhase("line"), timings.shrink);
    const dotTimer = setTimeout(() => setPhase("dot"), timings.shrink + timings.line);
    const blackTimer = setTimeout(
      () => setPhase("black"),
      timings.shrink + timings.line + timings.dot,
    );
    const doneTimer = setTimeout(() => {
      setPhase("done");
      onComplete();
    }, duration);

    return () => {
      clearTimeout(lineTimer);
      clearTimeout(dotTimer);
      clearTimeout(blackTimer);
      clearTimeout(doneTimer);
    };
  }, [duration, onComplete]);

  return (
    <div className="absolute inset-0 z-[100] pointer-events-none overflow-hidden">
      {/* Black background — stays fully opaque throughout all phases so the
          game canvas never shows through */}
      <div className="absolute inset-0 bg-black" />

      {/* Screen shrinking to a horizontal line — a bright phosphor glow strip
          collapses on top of the solid black background */}
      {phase === "shrink" && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div
            className="relative overflow-hidden"
            style={{
              animation: `crt-screen-shrink ${duration * 0.35}ms ease-in forwards`,
            }}
          >
            {/* Phosphor glow intensifies as screen collapses */}
            <div
              className="absolute inset-0"
              style={{
                background:
                  "radial-gradient(ellipse at center, rgba(100, 200, 255, 0.25) 0%, rgba(60, 140, 200, 0.1) 40%, transparent 70%)",
              }}
            />
            {/* Scanlines */}
            <div
              className="absolute inset-0 opacity-40"
              style={{
                backgroundImage:
                  "repeating-linear-gradient(0deg, transparent, transparent 1px, rgba(0, 0, 0, 0.3) 1px, rgba(0, 0, 0, 0.3) 2px)",
                backgroundSize: "100% 4px",
              }}
            />
          </div>
        </div>
      )}

      {/* Horizontal line collapsing to center */}
      {phase === "line" && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div
            className="h-[2px] bg-white"
            style={{
              animation: `crt-line-collapse ${duration * 0.25}ms ease-in forwards`,
              boxShadow:
                "0 0 15px 4px rgba(255, 255, 255, 0.7), 0 0 30px 8px rgba(100, 200, 255, 0.4)",
            }}
          />
        </div>
      )}

      {/* Bright dot fading out */}
      {phase === "dot" && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div
            className="rounded-full bg-white"
            style={{
              animation: `crt-dot-fade ${duration * 0.2}ms ease-out forwards`,
              boxShadow:
                "0 0 20px 10px rgba(255, 255, 255, 0.6), 0 0 40px 20px rgba(100, 200, 255, 0.3)",
              height: 6,
              width: 6,
            }}
          />
        </div>
      )}

      {/* Final black — held until onComplete fires */}

      <style>{`
        @keyframes crt-screen-shrink {
          0% { width: 100%; height: 100%; box-shadow: 0 0 30px 5px rgba(100, 200, 255, 0.1); }
          60% { width: 100%; height: 8px; box-shadow: 0 0 20px 4px rgba(255, 255, 255, 0.5), 0 0 40px 8px rgba(100, 200, 255, 0.3); }
          100% { width: 100%; height: 2px; box-shadow: 0 0 15px 4px rgba(255, 255, 255, 0.7), 0 0 30px 8px rgba(100, 200, 255, 0.4); }
        }
        @keyframes crt-line-collapse {
          0% { width: 100%; opacity: 1; }
          100% { width: 6px; opacity: 1; }
        }
        @keyframes crt-dot-fade {
          0% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.8; transform: scale(0.8); }
          100% { opacity: 0; transform: scale(0); }
        }
      `}</style>
    </div>
  );
};
