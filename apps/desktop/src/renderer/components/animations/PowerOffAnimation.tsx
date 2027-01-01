import React from "react";
import type { DisplayType } from "../../../types/displayType";
import { CRTPowerOff } from "./CRTPowerOff";
import { LCDHandheldAnimation } from "./LCDHandheldAnimation";
import { LCDPortableAnimation } from "./LCDPortableAnimation";

interface PowerOffAnimationProps {
  /** The display technology of the original hardware. */
  displayType: DisplayType;
  /** Called when the animation completes. */
  onComplete: () => void;
}

/**
 * Factory component that selects the appropriate power-off animation based on
 * the original system's display technology.
 */
export const PowerOffAnimation: React.FC<PowerOffAnimationProps> = ({
  displayType,
  onComplete,
}) => {
  switch (displayType) {
    case "crt":
      return <CRTPowerOff onComplete={onComplete} />;
    case "lcd-handheld":
      return <LCDHandheldAnimation direction="off" onComplete={onComplete} />;
    case "lcd-portable":
      return <LCDPortableAnimation direction="off" onComplete={onComplete} />;
  }
};
