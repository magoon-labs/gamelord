import React from "react";
import { ImageDown, X } from "lucide-react";
import { cn } from "../utils";
import { Button } from "./ui/button";

export interface ArtworkSetupBannerProps {
  /** Number of games without cover art. */
  missingCount: number;
  /** Called when the user closes the banner for good. */
  onDismiss: () => void;
  onSetUp: () => void;
  /** Slides the banner in and out. Keep it mounted so both directions animate. */
  open: boolean;
}

/** One-line offer to set up cover art downloads, shown above the library. */
export const ArtworkSetupBanner: React.FC<ArtworkSetupBannerProps> = ({
  missingCount,
  onDismiss,
  onSetUp,
  open,
}) => (
  <div
    className={cn(
      "grid shrink-0 transition-[grid-template-rows,opacity,visibility] duration-300 ease-out",
      open ? "visible grid-rows-[1fr] opacity-100" : "invisible grid-rows-[0fr] opacity-0",
    )}
    inert={!open}
  >
    <div className="min-h-0 overflow-hidden">
      <div className="flex items-center gap-3 border-b bg-muted/50 px-4 py-2 text-sm">
        <ImageDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="flex-1">
          {missingCount === 1
            ? "1 game has no cover art."
            : `${missingCount} games have no cover art.`}
        </span>
        <Button onClick={onSetUp} size="sm" variant="outline">
          Set up artwork
        </Button>
        <button
          aria-label="Don't show again"
          className="text-muted-foreground transition-colors hover:text-foreground"
          onClick={onDismiss}
          title="Don't show again"
          type="button"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  </div>
);
