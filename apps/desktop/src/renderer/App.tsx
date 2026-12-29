import React, { useState, useCallback, useEffect, useRef, useMemo } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  COMPLETION_STATUS_OPTIONS,
  UpdateNotification,
  Game as UiGame,
  cn,
  type GameCardMenuItem,
  type CommandAction,
  type UpdateStatus,
  type UpdateProgress,
} from "@gamelord/ui";
import { useSfx } from "./hooks/useSfx";
import {
  AlertTriangle,
  Check,
  Cpu,
  Heart,
  ImageDown,
  Settings,
  SunMoon,
  Moon,
  Sun,
} from "lucide-react";
import { DevAgentation } from "./components/DevAgentation";
import { DevBranchBadge } from "./components/DevBranchBadge";
import { LibraryView } from "./components/LibraryView";
import { ResumeGameDialog } from "./components/ResumeGameDialog";
import { CoreSelectDialog } from "./components/CoreSelectDialog";
import { SettingsDialog } from "./components/Settings/SettingsDialog";
import { SystemDisambiguationDialog } from "./components/SystemDisambiguationDialog";
import type { GamelordAPI, CoreInfo } from "./types/global";

interface ResumeDialogState {
  open: boolean;
  requestId: string;
  gameId: string;
  gameTitle: string;
}

interface CardBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CoreSelectDialogState {
  open: boolean;
  systemId: string;
  systemName: string;
  cores: Array<CoreInfo>;
  /** The game that triggered the core selection dialog. */
  pendingGame: UiGame | null;
  /** True when the dialog was opened from a dropdown menu (suppresses overlay animation). */
  fromDropdown: boolean;
}

function App() {
  const api = (window as unknown as { gamelord: GamelordAPI }).gamelord;
  const { play: playSfx } = useSfx();
  const playSfxRef = useRef(playSfx);
  playSfxRef.current = playSfx;
  type ThemeMode = "system" | "dark" | "light";
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem("gamelord:theme");
    if (saved === "dark" || saved === "light") {
      return saved;
    }
    return "system";
  });
  const [resumeDialog, setResumeDialog] = useState<ResumeDialogState>({
    open: false,
    requestId: "",
    gameId: "",
    gameTitle: "",
  });
  const [coreSelectDialog, setCoreSelectDialog] = useState<CoreSelectDialogState>({
    open: false,
    systemId: "",
    systemName: "",
    cores: [],
    pendingGame: null,
    fromDropdown: false,
  });
  /** Stashed card bounds from the last game card click (for hero transition). */
  const pendingCardBoundsRef = useRef<CardBounds | null>(null);
  /** Tracks which game is currently being launched (shimmer + disable other cards). */
  const [launchingGameId, setLaunchingGameId] = useState<string | null>(null);
  /** Error dialog state for launch/IPC failures. */
  const [launchError, setLaunchError] = useState<string | null>(null);
  /** Settings dialog state. */
  const [settingsOpen, setSettingsOpen] = useState(false);

  /** System disambiguation dialog state. */
  const [disambiguationDialog, setDisambiguationDialog] = useState<{
    open: boolean;
    requestId: string;
    files: Array<{
      ext: string;
      fullPath: string;
      matchingSystems: Array<{ id: string; name: string; shortName: string }>;
      mtimeMs: number;
    }>;
  }>({ open: false, requestId: "", files: [] });

  /** Auto-update notification state. */
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>("idle");
  const [updateVersion, setUpdateVersion] = useState<string | undefined>();
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | undefined>();
  const [updateError, setUpdateError] = useState<string | undefined>();

  // Listen for auto-update events from the main process
  useEffect(() => {
    // api.on is only available when running inside Electron (preload bridge).
    // In the Vite dev server (browser), skip IPC event registration.
    if (!api?.on) {
      return undefined;
    }

    const onChecking = () => {
      setUpdateStatus("checking");
    };
    const onAvailable = (raw: unknown) => {
      const data = raw as { version: string };
      setUpdateStatus("available");
      setUpdateVersion(data.version);
    };
    const onNotAvailable = () => {
      setUpdateStatus("idle");
    };
    const onProgress = (raw: unknown) => {
      const data = raw as UpdateProgress;
      setUpdateStatus("downloading");
      setUpdateProgress(data);
    };
    const onDownloaded = (raw: unknown) => {
      const data = raw as { version: string };
      setUpdateStatus("downloaded");
      setUpdateVersion(data.version);
      setUpdateProgress(undefined);
    };
    const onError = (raw: unknown) => {
      const data = raw as { message: string };
      setUpdateStatus("error");
      setUpdateError(data.message);
    };

    api.on("updates:checking", onChecking);
    api.on("updates:available", onAvailable);
    api.on("updates:not-available", onNotAvailable);
    api.on("updates:download-progress", onProgress);
    api.on("updates:downloaded", onDownloaded);
    api.on("updates:error", onError);

    return () => {
      api.removeAllListeners("updates:checking");
      api.removeAllListeners("updates:available");
      api.removeAllListeners("updates:not-available");
      api.removeAllListeners("updates:download-progress");
      api.removeAllListeners("updates:downloaded");
      api.removeAllListeners("updates:error");
    };
  }, [api]);

  // Cmd+, / Ctrl+, keyboard shortcut for settings
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Listen for resume game dialog requests from main process
  useEffect(() => {
    const handleShowResumeDialog = (raw: unknown) => {
      const data = raw as { requestId: string; gameId: string; gameTitle: string };

      // Check for a saved resume preference (skip dialog if found)
      const saved = localStorage.getItem(`gamelord:resume-preference:${data.gameId}`);
      if (saved === "resume" || saved === "start-fresh") {
        api.dialog.respondResumeGame(data.requestId, { action: saved, remember: true });
        return;
      }

      playSfxRef.current("dialogOpen");
      setResumeDialog({
        open: true,
        requestId: data.requestId,
        gameId: data.gameId,
        gameTitle: data.gameTitle,
      });
    };

    api.on("dialog:showResumeGame", handleShowResumeDialog);

    return () => {
      api.removeAllListeners("dialog:showResumeGame");
    };
  }, [api]);

  const handleResumeDialogResponse = useCallback(
    (action: "resume" | "start-fresh" | "cancel", remember: boolean) => {
      playSfx(action === "cancel" ? "dialogClose" : "confirm");

      if (remember && action !== "cancel") {
        localStorage.setItem(`gamelord:resume-preference:${resumeDialog.gameId}`, action);
      }

      api.dialog.respondResumeGame(resumeDialog.requestId, { action, remember });

      if (action === "cancel") {
        setLaunchingGameId(null);
      }

      // Only set open to false — keep data intact so the close animation
      // doesn't show blank content. Data is overwritten on next open.
      setResumeDialog((previous) => ({ ...previous, open: false }));
    },
    [api, resumeDialog.requestId, resumeDialog.gameId, playSfx],
  );

  // Listen for system disambiguation dialog requests from main process
  useEffect(() => {
    if (!api?.on) {
      return undefined;
    }

    const handleScanAmbiguous = (raw: unknown) => {
      const data = raw as {
        requestId: string;
        files: Array<{
          ext: string;
          fullPath: string;
          matchingSystems: Array<{ id: string; name: string; shortName: string }>;
          mtimeMs: number;
        }>;
      };

      playSfxRef.current("dialogOpen");
      setDisambiguationDialog({
        open: true,
        requestId: data.requestId,
        files: data.files,
      });
    };

    api.on("library:scanAmbiguous", handleScanAmbiguous);

    return () => {
      api.removeAllListeners("library:scanAmbiguous");
    };
  }, [api]);

  const handleDisambiguationResolve = useCallback(
    (resolved: Array<{ fullPath: string; systemId: string; mtimeMs: number }>) => {
      playSfx(resolved.length > 0 ? "confirm" : "dialogClose");
      api.dialog.respondDisambiguate(disambiguationDialog.requestId, resolved);
      setDisambiguationDialog((previous) => ({ ...previous, open: false }));
    },
    [api, disambiguationDialog.requestId, playSfx],
  );

  /** Applies the dark class to <html> with a smooth crossfade transition. */
  const applyDarkClass = useCallback((shouldBeDark: boolean) => {
    document.body.classList.add("theme-transitioning");
    document.documentElement.classList.toggle("dark", shouldBeDark);
    setTimeout(() => {
      document.body.classList.remove("theme-transitioning");
    }, 200);
  }, []);

  // Listen for OS theme changes via IPC so "system" mode updates live.
  // Electron's Chromium doesn't reliably fire matchMedia change events for
  // prefers-color-scheme, so the main process forwards nativeTheme updates.
  useEffect(() => {
    if (themeMode !== "system") {
      return;
    }

    const handleSystemThemeChange = (raw: unknown) => {
      applyDarkClass(raw as boolean);
    };

    api.on("theme:systemChanged", handleSystemThemeChange);
    return () => api.removeAllListeners("theme:systemChanged");
  }, [api, themeMode, applyDarkClass]);

  const setTheme = useCallback(
    (mode: ThemeMode) => {
      setThemeMode(mode);
      localStorage.setItem("gamelord:theme", mode);

      const shouldBeDark =
        mode === "dark" ||
        (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);

      applyDarkClass(shouldBeDark);
    },
    [applyDarkClass],
  );

  /** Resolves the machine-readable system ID from a UiGame. */
  const getSystemId = (game: UiGame) => game.systemId ?? game.platform;

  /**
   * Launches a game with an explicit core name, downloading the core first
   * if it isn't installed yet.
   */
  const launchGameWithCore = async (game: UiGame, coreName?: string) => {
    const systemId = getSystemId(game);
    // Consume stashed card bounds (one-shot for this launch)
    const cardBounds = pendingCardBoundsRef.current;
    pendingCardBoundsRef.current = null;
    try {
      // If a specific core was requested and it isn't installed, download it
      if (coreName) {
        const cores = await api.emulator.getCoresForSystem(systemId);
        const selectedCore = cores.find((core) => core.name === coreName);
        if (selectedCore && !selectedCore.installed) {
          const downloadResult = await api.emulator.downloadCore(coreName, systemId);
          if (!downloadResult.success) {
            setLaunchError(downloadResult.error ?? "Failed to download core");
            setLaunchingGameId(null);
            return;
          }
        }
      }

      const result = await api.emulator.launch(
        game.romPath,
        systemId,
        undefined,
        coreName,
        cardBounds ?? undefined,
      );

      if (!result.success && result.error !== "cancelled") {
        console.error("Failed to launch emulator:", result.error);
        setLaunchError(result.error ?? "Failed to launch game");
      }
    } catch (error) {
      console.error("Error launching game:", error);
      setLaunchError(error instanceof Error ? error.message : String(error));
    } finally {
      setLaunchingGameId(null);
    }
  };

  const handlePlayGame = async (game: UiGame, cardRect?: DOMRect) => {
    // Prevent double-launches
    if (launchingGameId) {
      return;
    }

    playSfx("cardLaunch");
    const systemId = getSystemId(game);
    setLaunchingGameId(game.id);

    // Stash card bounds for the hero transition (consumed by launchGameWithCore)
    if (cardRect) {
      pendingCardBoundsRef.current = {
        x: Math.round(cardRect.x),
        y: Math.round(cardRect.y),
        width: Math.round(cardRect.width),
        height: Math.round(cardRect.height),
      };
    }
    try {
      const cores = await api.emulator.getCoresForSystem(systemId);

      // If there are 0 or 1 cores, launch directly (no selection needed)
      if (cores.length <= 1) {
        await launchGameWithCore(game, cores[0]?.name);
        return;
      }

      // Check for a saved core preference
      const preferenceKey = `gamelord:core-preference:${systemId}`;
      const savedCoreName = localStorage.getItem(preferenceKey);

      if (savedCoreName) {
        await launchGameWithCore(game, savedCoreName);
        return;
      }

      // Multiple cores available and no preference saved — show the dialog
      playSfx("dialogOpen");
      setCoreSelectDialog({
        open: true,
        systemId,
        systemName: systemId.toUpperCase(),
        cores,
        pendingGame: game,
        fromDropdown: false,
      });
    } catch (error) {
      console.error("Error launching game:", error);
      setLaunchError(error instanceof Error ? error.message : String(error));
      setLaunchingGameId(null);
    }
  };

  const handleCoreSelect = async (coreName: string, remember: boolean) => {
    const { pendingGame, systemId } = coreSelectDialog;

    // Close the dialog immediately
    playSfx("confirm");
    setCoreSelectDialog((previous) => ({ ...previous, open: false }));

    if (remember) {
      localStorage.setItem(`gamelord:core-preference:${systemId}`, coreName);
    }

    if (pendingGame) {
      await launchGameWithCore(pendingGame, coreName);
    }
  };

  const handleCoreSelectCancel = () => {
    // Only set open to false — keep data intact so the close animation
    // doesn't show blank content. Data is overwritten on next open.
    playSfx("dialogClose");
    setCoreSelectDialog((previous) => ({ ...previous, open: false }));
    setLaunchingGameId(null);
  };

  /**
   * Opens the core selection dialog for a game, clearing any saved preference
   * so the user can pick a different core.
   */
  const handleChangeCore = async (game: UiGame) => {
    const systemId = getSystemId(game);

    // Show the dialog immediately (with an empty cores list so it displays a
    // loading state) and suppress the overlay animation so there's no flash
    // between the dropdown menu closing and this dialog opening.
    setCoreSelectDialog({
      open: true,
      systemId,
      systemName: systemId.toUpperCase(),
      cores: [],
      pendingGame: game,
      fromDropdown: true,
    });

    try {
      const cores = await api.emulator.getCoresForSystem(systemId);
      if (cores.length <= 1) {
        // Nothing to change — close the dialog
        setCoreSelectDialog((previous) => ({ ...previous, open: false }));
        return;
      }

      // Clear any saved preference so the dialog doesn't auto-skip
      localStorage.removeItem(`gamelord:core-preference:${systemId}`);

      // Populate the dialog with the fetched cores
      setCoreSelectDialog((previous) => ({ ...previous, cores }));
    } catch (error) {
      console.error("Error fetching cores:", error);
      setCoreSelectDialog((previous) => ({ ...previous, open: false }));
    }
  };

  /** Returns dropdown menu items for a game card. */
  const getMenuItems = useCallback(
    (game: UiGame): Array<GameCardMenuItem> => {
      const items: Array<GameCardMenuItem> = [];

      items.push(
        {
          label: game.favorite ? "Unfavorite" : "Favorite",
          icon: <Heart className={cn("h-4 w-4", game.favorite && "fill-current")} />,
          onClick: () => {
            api.library.updateGame(game.id, { favorite: !game.favorite });
          },
        },
        ...COMPLETION_STATUS_OPTIONS.map((option) => {
          const isActive = (game.completionStatus ?? "not_started") === option.value;
          return {
            label: `Status: ${option.label}`,
            icon: <Check className={cn("h-4 w-4", !isActive && "opacity-0")} />,
            onClick: () => {
              api.library.updateGame(game.id, { completionStatus: option.value });
            },
          };
        }),
        {
          label: "Change Core",
          icon: <Cpu className="h-4 w-4" />,
          onClick: () => void handleChangeCore(game),
        },
      );

      if (!game.coverArt) {
        items.push({
          label: "Download Artwork",
          icon: <ImageDown className="h-4 w-4" />,
          onClick: () => {
            void api.artwork.syncGame(game.id);
          },
        });
      }

      return items;
    },
    [api],
  );

  // Theme actions for the command palette
  const themeActions = useMemo<Array<CommandAction>>(
    () => [
      {
        id: "theme-system",
        label: "Theme: System",
        group: "Settings",
        icon: <SunMoon className="h-4 w-4 mr-3 shrink-0 text-muted-foreground" />,
        onSelect: () => setTheme("system"),
        keywords: ["theme", "auto", "system", "os"],
      },
      {
        id: "theme-dark",
        label: "Theme: Dark",
        group: "Settings",
        icon: <Moon className="h-4 w-4 mr-3 shrink-0 text-muted-foreground" />,
        onSelect: () => setTheme("dark"),
        keywords: ["theme", "dark", "night"],
      },
      {
        id: "theme-light",
        label: "Theme: Light",
        group: "Settings",
        icon: <Sun className="h-4 w-4 mr-3 shrink-0 text-muted-foreground" />,
        onSelect: () => setTheme("light"),
        keywords: ["theme", "light", "bright"],
      },
    ],
    [setTheme],
  );

  return (
    <div className="relative min-h-screen bg-background">
      {/* pointer-events-auto keeps the library interactive while a menu is open,
          when Radix sets pointer-events: none on the body. */}
      <div className="pointer-events-auto absolute inset-0 flex flex-col">
        <div
          className={`drag-region h-10 border-b flex items-center justify-end gap-2 px-4 ${api.platform === "darwin" ? "titlebar-inset" : "pr-36"}`}
        >
          <DevBranchBadge />
          <Button
            variant="ghost"
            size="icon"
            className="no-drag h-7 w-7"
            onClick={() => {
              playSfx("dialogOpen");
              setSettingsOpen(true);
            }}
            aria-label="Settings"
          >
            <Settings className="h-4 w-4" />
          </Button>
        </div>
        <UpdateNotification
          status={updateStatus}
          version={updateVersion}
          progress={updateProgress}
          error={updateError}
          onRestart={() => api.updates.quitAndInstall()}
          onDismiss={() => setUpdateStatus("idle")}
        />
        <div className="flex-1 overflow-hidden">
          <LibraryView
            onPlayGame={handlePlayGame}
            getMenuItems={getMenuItems}
            launchingGameId={launchingGameId}
            commandPaletteActions={themeActions}
          />
        </div>

        {/* Resume game dialog */}
        <ResumeGameDialog
          open={resumeDialog.open}
          gameTitle={resumeDialog.gameTitle}
          onResume={(remember) => handleResumeDialogResponse("resume", remember)}
          onStartFresh={(remember) => handleResumeDialogResponse("start-fresh", remember)}
          onCancel={() => handleResumeDialogResponse("cancel", false)}
        />

        {/* Core selection dialog */}
        <CoreSelectDialog
          open={coreSelectDialog.open}
          systemName={coreSelectDialog.systemName}
          cores={coreSelectDialog.cores}
          onSelect={handleCoreSelect}
          onCancel={handleCoreSelectCancel}
          suppressOverlayAnimation={coreSelectDialog.fromDropdown}
        />

        {/* System disambiguation dialog */}
        <SystemDisambiguationDialog
          open={disambiguationDialog.open}
          files={disambiguationDialog.files}
          onResolve={handleDisambiguationResolve}
        />
      </div>

      {/* Launch error dialog */}
      <AlertDialog open={launchError !== null}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-destructive/10">
                <AlertTriangle className="h-5 w-5 text-destructive" />
              </div>
              <AlertDialogTitle>Launch Failed</AlertDialogTitle>
            </div>
            <AlertDialogDescription className="pt-2">{launchError}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setLaunchError(null)}>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Settings dialog */}
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={(open) => {
          if (!open) {
            playSfx("dialogClose");
          }
          setSettingsOpen(open);
        }}
        themeMode={themeMode}
        onThemeChange={setTheme}
      />

      <DevAgentation />
    </div>
  );
}

export default App;
