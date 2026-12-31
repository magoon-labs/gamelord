import React, { useState } from "react";
import { LaunchPowerOn } from "@gamelord/ui";
import type { DisplayType } from "../../../types/displayType";
import { LCDHandheldAnimation } from "./LCDHandheldAnimation";
import { LCDPortableAnimation } from "./LCDPortableAnimation";

interface PowerOnAnimationProps {
  coverArt?: string;
  /** The display technology of the original hardware. */
  displayType: DisplayType;
  onComplete: () => void;
  onCoverPainted: () => void;
  /** The launch art covers the game until this is true. */
  started: boolean;
  title: string;
}

/**
 * Covers the game with its launch art, then powers on in the style of the
 * original system's display. Reduced motion gets a plain fade.
 */
export const PowerOnAnimation: React.FC<PowerOnAnimationProps> = ({
  displayType,
  onComplete,
  started,
  ...cover
}) => {
  const [reducedMotion] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  if (reducedMotion || displayType === "crt") {
    return (
      <LaunchPowerOn
        {...cover}
        onComplete={onComplete}
        started={started}
        variant={reducedMotion ? "fade" : "crt"}
      />
    );
  }

  const LCDAnimation = displayType === "lcd-handheld" ? LCDHandheldAnimation : LCDPortableAnimation;
  return (
    <>
      {started && <LCDAnimation direction="on" onComplete={onComplete} />}
      <LaunchPowerOn {...cover} started={started} variant="crossfade" />
    </>
  );
};
