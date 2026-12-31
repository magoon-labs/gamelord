/** Tells the game window to use a plain fade instead of the power-on animation. */
export const REDUCED_MOTION_ARG = "--gamelord-reduced-motion";

export interface LaunchFlightBounds {
  height: number;
  width: number;
  x: number;
  y: number;
}

/** What the launch flight window needs to animate. Bounds are relative to that window. */
export interface LaunchFlightPlan {
  coverArt?: string;
  from: LaunchFlightBounds;
  title: string;
  to: LaunchFlightBounds;
}
