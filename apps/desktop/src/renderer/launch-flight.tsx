import React from "react";
import { createRoot } from "react-dom/client";
import { LaunchFlight } from "@gamelord/ui/components/LaunchTransition/LaunchFlight";
import type { LaunchFlightPlan } from "../types/launchFlight";
import type { GamelordAPI } from "./types/global";
import "../game-window.css";

const { gamelord } = window as unknown as { gamelord: GamelordAPI };
const rootElement = document.getElementById("root");

if (rootElement) {
  const root = createRoot(rootElement);
  gamelord.on("launch-flight:start", (raw: unknown) => {
    root.render(
      <LaunchFlight
        {...(raw as LaunchFlightPlan)}
        onLanded={gamelord.launchFlight.landed}
        onStarted={gamelord.launchFlight.started}
      />,
    );
  });
  gamelord.launchFlight.ready();
}
