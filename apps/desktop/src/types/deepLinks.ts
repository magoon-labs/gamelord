import type { Game } from "./library";

/** A `gamelord://launch` link waiting for the user's answer. */
export interface LinkLaunchRequest {
  game: Game;
  /** Titles of the games that launching it would close. */
  runningGameTitles: Array<string>;
}

/** Tells the library window to fetch the waiting request. */
export const LINK_LAUNCH_REQUESTED_CHANNEL = "deep-link:launch-requested";
