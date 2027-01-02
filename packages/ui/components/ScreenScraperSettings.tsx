import React from "react";
import { Check, Trash2 } from "lucide-react";
import {
  ScreenScraperAccountForm,
  type ScreenScraperAccountFormProps,
} from "./ScreenScraperAccountForm";
import { Button } from "./ui/button";

export interface ScreenScraperSettingsProps extends Omit<
  ScreenScraperAccountFormProps,
  "onCancel"
> {
  onDisconnect: () => void;
  /** Explains how to add developer credentials. Only useful in a source checkout. */
  showDeveloperHelp: boolean;
  /** `unavailable` means this build has no developer credentials, so no account can work. */
  status: "connected" | "disconnected" | "unavailable";
}

/** ScreenScraper section of the settings dialog. */
export const ScreenScraperSettings: React.FC<ScreenScraperSettingsProps> = ({
  onDisconnect,
  showDeveloperHelp,
  status,
  ...formProps
}) => {
  if (status === "unavailable") {
    return (
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>This build can&apos;t download cover art.</p>
        {showDeveloperHelp && (
          <p>
            Add SCREENSCRAPER_DEV_ID and SCREENSCRAPER_DEV_PASSWORD to apps/desktop/.env, then
            restart GameLord.
          </p>
        )}
      </div>
    );
  }

  if (status === "connected") {
    return (
      <div className="flex items-center justify-between opacity-100 transition-opacity duration-200 starting:opacity-0">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Check className="h-4 w-4 text-green-500" />
          Account connected
        </div>
        <Button onClick={onDisconnect} size="sm" variant="outline">
          <Trash2 className="mr-1.5 h-3.5 w-3.5" />
          Disconnect
        </Button>
      </div>
    );
  }

  return <ScreenScraperAccountForm {...formProps} />;
};
