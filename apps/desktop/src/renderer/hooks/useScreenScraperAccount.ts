import { useRef, useState } from "react";
import type { GamelordAPI } from "../types/global";

const ERROR_MESSAGES: Record<string, string> = {
  "auth-failed": "ScreenScraper didn't accept that username or password.",
  "network-error": "Couldn't reach ScreenScraper. Check your internet connection and try again.",
  "quota-exceeded": "You've reached today's limit on ScreenScraper. Try again tomorrow.",
  "rate-limited": "ScreenScraper is getting too many requests. Wait a moment and try again.",
  "service-unavailable":
    "ScreenScraper is busy right now, so your login couldn't be checked. Try again in a few minutes.",
  timeout: "ScreenScraper didn't answer, so your login couldn't be checked. Try again later.",
};

/**
 * State for connecting a ScreenScraper account. A login that works is saved and
 * starts an artwork sync.
 */
export function useScreenScraperAccount({
  artwork,
  onConnected,
}: {
  artwork: Pick<GamelordAPI["artwork"], "clearCredentials" | "setCredentials" | "syncAll">;
  onConnected: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  /** Identifies the current attempt. Cancelling makes any earlier one stale. */
  const attempt = useRef(0);

  const connect = async (userId: string, password: string): Promise<void> => {
    attempt.current++;
    const thisAttempt = attempt.current;
    setError(null);
    setIsConnecting(true);
    try {
      const result = await artwork.setCredentials(userId, password);
      if (thisAttempt !== attempt.current) {
        // Cancelled while ScreenScraper was still answering, so don't keep the login
        if (result.success) {
          await artwork.clearCredentials();
        }
        return;
      }
      if (result.success) {
        onConnected();
        await artwork.syncAll();
      } else {
        setError(
          ERROR_MESSAGES[result.errorCode ?? ""] ??
            result.error ??
            "Couldn't check your login. Try again.",
        );
      }
    } catch (error_) {
      if (thisAttempt === attempt.current) {
        setError(error_ instanceof Error ? error_.message : String(error_));
      }
    } finally {
      if (thisAttempt === attempt.current) {
        setIsConnecting(false);
      }
    }
  };

  /** Forget the current attempt and its error. */
  const cancel = (): void => {
    attempt.current++;
    setError(null);
    setIsConnecting(false);
  };

  return { cancel, connect, error, isConnecting };
}
