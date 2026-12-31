import React from "react";
import type { DisplayType } from "../../../types/displayType";
import { CRTPowerOff } from "./CRTPowerOff";
import { LCDHandheldAnimation } from "./LCDHandheldAnimation";
import { LCDPortableAnimation } from "./LCDPortableAnimation";

interface PowerOffAnimationProps {
  /** The display technology of the original hardware. */
  displayType: DisplayType;
  /** Total duration override in ms. Each animation type has its own default. */
  duration?: number;
  /** Called when the animation completes. */
  onComplete: () => void;
}

/**
 * Factory component that selects the appropriate power-off animation based on
 * the original system's display technology.
 */
export const PowerOffAnimation: React.FC<PowerOffAnimationProps> = ({
  displayType,
  duration,
  onComplete,
}) => {
  switch (displayType) {
    case "crt":
      return <CRTPowerOff duration={duration} onComplete={onComplete} />;
    case "lcd-handheld":
      return <LCDHandheldAnimation direction="off" duration={duration} onComplete={onComplete} />;
    case "lcd-portable":
      return <LCDPortableAnimation direction="off" duration={duration} onComplete={onComplete} />;
  }
};
