import React, { useEffect, useId, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const SIGN_UP_URL = "https://www.screenscraper.fr/membreinscription.php";

/** How long a login check may run before the form says it's slow. */
const SLOW_CHECK_MS = 4000;

export interface ScreenScraperAccountFormProps {
  /** Why the last attempt failed. */
  error: string | null;
  isConnecting: boolean;
  /** Shows a Cancel button. It stays usable while connecting. */
  onCancel?: () => void;
  onConnect: (userId: string, password: string) => void;
}

/** Username and password form for connecting a ScreenScraper account. */
export const ScreenScraperAccountForm: React.FC<ScreenScraperAccountFormProps> = ({
  error,
  isConnecting,
  onCancel,
  onConnect,
}) => {
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [isSlow, setIsSlow] = useState(false);
  const errorId = useId();

  useEffect(() => {
    if (!isConnecting) {
      return undefined;
    }
    const timer = setTimeout(() => setIsSlow(true), SLOW_CHECK_MS);
    return () => {
      clearTimeout(timer);
      setIsSlow(false);
    };
  }, [isConnecting]);

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        onConnect(userId.trim(), password);
      }}
    >
      <p className="text-sm text-muted-foreground">
        Downloads covers and game details. Needs a free account.{" "}
        <a
          className="text-foreground underline underline-offset-4 transition-opacity hover:opacity-70"
          href={SIGN_UP_URL}
          rel="noopener noreferrer"
          target="_blank"
        >
          Create one at screenscraper.fr
        </a>
      </p>
      <Input
        aria-label="Username"
        autoComplete="username"
        disabled={isConnecting}
        onChange={(event) => setUserId(event.target.value)}
        placeholder="Username"
        value={userId}
      />
      <Input
        aria-describedby={error ? errorId : undefined}
        aria-label="Password"
        autoComplete="current-password"
        disabled={isConnecting}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="Password"
        type="password"
        value={password}
      />
      {error && !isConnecting && (
        <p
          className="text-sm text-destructive opacity-100 transition-opacity duration-200 starting:opacity-0"
          id={errorId}
          role="alert"
        >
          {error}
        </p>
      )}
      {isSlow && (
        <p
          className="text-sm text-muted-foreground opacity-100 transition-opacity duration-200 starting:opacity-0"
          role="status"
        >
          ScreenScraper is taking longer than usual to answer.
        </p>
      )}
      <div className="flex justify-end gap-2 pt-1">
        {onCancel && (
          <Button onClick={onCancel} type="button" variant="outline">
            Cancel
          </Button>
        )}
        <Button disabled={isConnecting || !userId.trim() || !password} type="submit">
          {isConnecting ? (
            <>
              <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              Checking...
            </>
          ) : (
            "Connect"
          )}
        </Button>
      </div>
    </form>
  );
};
