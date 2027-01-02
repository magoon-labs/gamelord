import type { ArtworkSyncBlockingErrorCode } from "@gamelord/ui";
import type { ArtworkErrorCode } from "../../types/artwork";

/** How a failed artwork sync is surfaced in the library window. */
export type ArtworkSyncErrorPresentation =
  | { errorCode: ArtworkSyncBlockingErrorCode; kind: "dialog" }
  | { kind: "banner"; message: string };

/** Errors that mean sync can't work at all, so the user must acknowledge them. */
export function isBlockingSyncError(
  errorCode: string | undefined,
): errorCode is ArtworkSyncBlockingErrorCode {
  return errorCode === "auth-failed" || errorCode === "config-error";
}

/**
 * Map a blocking error to its presentation. Missing developer credentials are
 * only fixable from a source checkout, so other builds get a plain banner
 * instead of the dialog's `.env` instructions.
 */
export function presentBlockingSyncError(
  errorCode: ArtworkSyncBlockingErrorCode,
  isDevBuild = process.env.NODE_ENV === "development",
): ArtworkSyncErrorPresentation {
  if (errorCode === "config-error" && !isDevBuild) {
    return { kind: "banner", message: "Artwork sync is unavailable in this build." };
  }
  return { errorCode, kind: "dialog" };
}

/**
 * Map an `artwork:syncError` payload to a dialog (blocking errors) or a
 * banner message (everything else).
 */
export function presentSyncError(
  errorCode: string | undefined,
  error: string,
): ArtworkSyncErrorPresentation {
  if (isBlockingSyncError(errorCode)) {
    return presentBlockingSyncError(errorCode);
  }

  switch (errorCode) {
    case "rate-limited":
      return {
        kind: "banner",
        message: "Artwork sync stopped: ScreenScraper is rate limiting requests. Try again later.",
      };
    case "timeout":
      return {
        kind: "banner",
        message: "Artwork sync stopped: ScreenScraper is not responding. Try again later.",
      };
    case "network-error":
      return {
        kind: "banner",
        message:
          "Artwork sync stopped: could not connect to ScreenScraper. Check your internet connection.",
      };
    case "service-unavailable":
      return {
        kind: "banner",
        message:
          "Artwork sync stopped: ScreenScraper is busy or closed right now. Try again in a few minutes.",
      };
    case "quota-exceeded":
      return {
        kind: "banner",
        message:
          "Artwork sync stopped: you've reached today's ScreenScraper limit. Open GameLord tomorrow to get the rest.",
      };
    case "app-rejected":
      return {
        kind: "banner",
        message:
          "Artwork sync stopped: ScreenScraper isn't accepting requests from this version of GameLord. This isn't a problem with your account.",
      };
    default:
      return { kind: "banner", message: `Artwork sync failed: ${error}` };
  }
}

/** A sync result to show, with the banner style to use. */
export type ArtworkSyncOutcome = ArtworkSyncErrorPresentation & {
  variant: "error" | "success" | "warning";
};

/** What the library window counted during a sync, plus why it stopped early (if it did). */
export interface ArtworkSyncResults {
  errors: number;
  found: number;
  /** Message of the last game that failed. */
  lastError?: string;
  notFound: number;
  stoppedBy?: ArtworkErrorCode;
}

/** Describe a finished sync, or return null when there was nothing to sync. */
export function presentSyncSummary({
  errors,
  found,
  lastError,
  notFound,
  stoppedBy,
}: ArtworkSyncResults): ArtworkSyncOutcome | null {
  if (stoppedBy) {
    return { ...presentSyncError(stoppedBy, lastError ?? stoppedBy), variant: "error" };
  }
  if (errors > 0) {
    return {
      kind: "banner",
      message: `Artwork sync finished with errors: ${found} found, ${errors} failed${lastError ? ` (${lastError})` : ""}, ${notFound} not in database.`,
      variant: "warning",
    };
  }
  if (found > 0) {
    return {
      kind: "banner",
      message: `Downloaded artwork for ${found} game${found === 1 ? "" : "s"}.${notFound > 0 ? ` ${notFound} not found.` : ""}`,
      variant: "success",
    };
  }
  if (notFound > 0) {
    return {
      kind: "banner",
      message: `No artwork found. ${notFound} game${notFound === 1 ? "" : "s"} not recognized by ScreenScraper.`,
      variant: "warning",
    };
  }
  return null;
}

/** Describe the result of downloading artwork for a single game. */
export function presentGameSync(
  title: string,
  result: { error?: string; errorCode?: string; success: boolean },
): ArtworkSyncOutcome {
  if (result.success) {
    return {
      kind: "banner",
      message: `Downloaded artwork for ${title}.`,
      variant: "success",
    };
  }
  if (result.error !== undefined) {
    return { ...presentSyncError(result.errorCode, result.error), variant: "error" };
  }
  return {
    kind: "banner",
    message: `ScreenScraper has no artwork for ${title}.`,
    variant: "warning",
  };
}
