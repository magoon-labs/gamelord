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
