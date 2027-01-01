import React from "react";
import { LaunchPowerOn } from "@gamelord/ui";
import type { DisplayType } from "../../../types/displayType";
import { LCDHandheldAnimation } from "./LCDHandheldAnimation";
import { LCDPortableAnimation } from "./LCDPortableAnimation";

interface PowerOnAnimationProps {
  coverArt?: string;
  /** The display technology of the original hardware. */
  displayType: DisplayType;
  isPictureBlack: () => boolean;
  onComplete: () => void;
  onCoverPainted: () => void;
  /** The screen comes to life: when the power-on sound should play. */
  onIgnite: () => void;
  reducedMotion: boolean;
  /** The launch art covers the game until this is true. */
  started: boolean;
  title: string;
}

/**
 * Covers the game with its launch art (or dark glass, for a CRT), then powers on in the style of the
 * original system's display. Reduced motion gets a plain fade.
 */
export const PowerOnAnimation: React.FC<PowerOnAnimationProps> = ({
  displayType,
  onComplete,
  reducedMotion,
  started,
  ...cover
}) => {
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

  // Shorter than their defaults: the art flight has already used part of the time.
  const [LCDAnimation, duration] =
    displayType === "lcd-handheld"
      ? ([LCDHandheldAnimation, 480] as const)
      : ([LCDPortableAnimation, 300] as const);
  return (
    <>
      {started && <LCDAnimation direction="on" duration={duration} onComplete={onComplete} />}
      <LaunchPowerOn {...cover} started={started} variant="crossfade" />
    </>
  );
};
