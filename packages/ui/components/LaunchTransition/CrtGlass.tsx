import React from "react";
import { cn } from "../../utils";

export interface CrtGlassProps {
  className?: string;
  ref?: React.Ref<HTMLDivElement>;
  style?: React.CSSProperties;
}

/** Sized in percentages, so it looks the same in the flight window and the game window. */
const GLASS = [
  // Reflected window light: a slanted band with one crisp edge
  "linear-gradient(112deg, transparent 12%, rgba(205,225,245,.08) 34%, transparent 34.4%)",
  // Room light on the bulge of the tube
  "radial-gradient(ellipse 85% 60% at 50% 0%, rgba(190,210,235,.1), transparent)",
  // The tube falling away at the edges
  "radial-gradient(ellipse 75% 75% at 50% 50%, #0b0e11, #020303)",
].join(", ");

/** The face of a switched-off CRT: black glass with a faint, still reflection. */
export const CrtGlass: React.FC<CrtGlassProps> = ({ className, ref, style }) => (
  <div
    className={cn("absolute inset-0", className)}
    data-testid="crt-glass"
    ref={ref}
    style={{ background: GLASS, ...style }}
  />
);
