import { useCallback, useEffect, useState } from "react";
import { LINK_LAUNCH_REQUESTED_CHANNEL, type LinkLaunchRequest } from "../../types/deepLinks";
import type { GamelordAPI } from "../types/global";

/**
 * The `gamelord://launch` link waiting for the user's answer, if any. While a
 * game is already launching the request stays in the main process, so its dialog
 * can't cover the launch's own.
 */
export function useLinkLaunch(api: GamelordAPI, isLaunching: boolean) {
  const [request, setRequest] = useState<LinkLaunchRequest | null>(null);

  useEffect(() => {
    if (isLaunching) {
      return undefined;
    }
    let isCurrent = true;
    const fetchRequest = async () => {
      const waiting = await api.deepLinks.getLaunchRequest();
      if (isCurrent) {
        setRequest(waiting);
      }
    };
    // The link may have arrived before this window could listen for it.
    void fetchRequest();
    api.on(LINK_LAUNCH_REQUESTED_CHANNEL, () => void fetchRequest());
    return () => {
      isCurrent = false;
      api.removeAllListeners(LINK_LAUNCH_REQUESTED_CHANNEL);
    };
  }, [api, isLaunching]);

  /** Closes the dialog. Resolves once any running games are closed, when accepted. */
  const answer = useCallback(
    (accepted: boolean) => {
      setRequest(null);
      return api.deepLinks.answerLaunchRequest(accepted);
    },
    [api],
  );

  return { answer, request };
}
