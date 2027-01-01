import React, { useState } from "react";
import { Play } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";

export interface LinkLaunch {
  gameTitle: string;
  /** Titles of the games that launching this one will close. */
  runningGameTitles: Array<string>;
}

export interface LinkLaunchDialogProps {
  /** The launch to confirm. `null` closes the dialog. */
  launch: LinkLaunch | null;
  onCancel: () => void;
  onLaunch: () => void;
}

/** Asks before a link opened outside the app launches a game. */
export const LinkLaunchDialog: React.FC<LinkLaunchDialogProps> = ({
  launch,
  onCancel,
  onLaunch,
}) => {
  // Keep showing the last game while the close animation plays.
  const [shown, setShown] = useState(launch);
  if (launch !== null && launch !== shown) {
    setShown(launch);
  }
  if (shown === null) {
    return null;
  }

  const { gameTitle, runningGameTitles } = launch ?? shown;
  const handleEscape = () => {
    if (launch) {
      onCancel();
    }
  };

  return (
    <AlertDialog open={launch !== null}>
      <AlertDialogContent className="sm:max-w-md" onEscapeKeyDown={handleEscape}>
        <AlertDialogHeader>
          <AlertDialogTitle>Launch Game?</AlertDialogTitle>
          <AlertDialogDescription>
            A link wants to launch{" "}
            <span className="font-semibold text-foreground">{gameTitle}</span>.
            {runningGameTitles.length === 1 && (
              <>
                {" "}
                <span className="font-semibold text-foreground">{runningGameTitles[0]}</span> is
                running and will be closed.
              </>
            )}
            {runningGameTitles.length > 1 &&
              ` The ${runningGameTitles.length} games that are running will be closed.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* Cancel has focus first, so a key pressed as the dialog appears can't launch the game. */}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onLaunch}>
            <Play className="h-4 w-4 mr-2" />
            Launch
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
