import { beforeEach, describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GameCard, Game } from "./GameCard";
import { ArtworkSyncStore } from "../hooks/useArtworkSyncStore";
import type { ArtworkSyncPhase } from "./TVStatic";

const mockGame: Game = {
  genre: "Platform",
  id: "1",
  platform: "NES",
  romPath: "/roms/smb.nes",
  title: "Super Mario Bros.",
};

/** Creates a store with a preset phase for the mock game. */
function storeWithPhase(phase: ArtworkSyncPhase): ArtworkSyncStore {
  const store = new ArtworkSyncStore();
  if (phase !== null) {
    store.setPhase(mockGame.id, phase);
  }
  return store;
}

describe("GameCard", () => {
  describe("accessibility", () => {
    it('card has role="button" and aria-label with game title', () => {
      const onPlay = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} />);

      const card = screen.getByRole("button", { name: /play super mario bros/i });
      expect(card).toBeInTheDocument();
    });

    it("card has title attribute for tooltip", () => {
      const onPlay = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} />);

      const card = screen.getByRole("button", { name: /play super mario bros/i });
      expect(card).toHaveAttribute("title", "Super Mario Bros.");
    });

    it("renders Options button with aria-label containing game title when onOptions is provided", () => {
      const onPlay = vi.fn();
      const onOptions = vi.fn();
      render(<GameCard game={mockGame} onOptions={onOptions} onPlay={onPlay} />);

      const optionsButton = screen.getByRole("button", { name: /options for super mario bros/i });
      expect(optionsButton).toBeInTheDocument();
    });

    it("does not render Options button when onOptions is not provided", () => {
      const onPlay = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} />);

      const optionsButton = screen.queryByRole("button", { name: /options for/i });
      expect(optionsButton).not.toBeInTheDocument();
    });

    it("Options button container uses focus-within to reveal on keyboard focus", () => {
      const onPlay = vi.fn();
      const onOptions = vi.fn();
      render(<GameCard game={mockGame} onOptions={onOptions} onPlay={onPlay} />);

      const optionsButton = screen.getByRole("button", { name: /options for super mario bros/i });
      const container = optionsButton.parentElement!;
      expect(container.className).toContain("focus-within:opacity-100");
    });

    it("card is keyboard focusable and options button follows in tab order", async () => {
      const user = userEvent.setup();
      const onPlay = vi.fn();
      const onOptions = vi.fn();
      render(<GameCard game={mockGame} onOptions={onOptions} onPlay={onPlay} />);

      // Tab to card
      await user.tab();
      expect(screen.getByRole("button", { name: /play super mario bros/i })).toHaveFocus();

      // Tab to options button
      await user.tab();
      expect(screen.getByRole("button", { name: /options for super mario bros/i })).toHaveFocus();
    });
  });

  describe("interactions", () => {
    it("calls onPlay when card is clicked", async () => {
      const user = userEvent.setup();
      const onPlay = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} />);

      await user.click(screen.getByRole("button", { name: /play super mario bros/i }));
      expect(onPlay).toHaveBeenCalledWith(mockGame, expect.any(DOMRect));
    });

    it("calls onPlay when Enter is pressed on focused card", async () => {
      const user = userEvent.setup();
      const onPlay = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} />);

      await user.tab();
      await user.keyboard("{Enter}");
      expect(onPlay).toHaveBeenCalledWith(mockGame, expect.any(DOMRect));
    });

    it("calls onPlay when Space is pressed on focused card", async () => {
      const user = userEvent.setup();
      const onPlay = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} />);

      await user.tab();
      await user.keyboard(" ");
      expect(onPlay).toHaveBeenCalledWith(mockGame, expect.any(DOMRect));
    });

    it("calls onOptions when Options button is clicked without triggering onPlay", async () => {
      const user = userEvent.setup();
      const onPlay = vi.fn();
      const onOptions = vi.fn();
      render(<GameCard game={mockGame} onOptions={onOptions} onPlay={onPlay} />);

      await user.click(screen.getByRole("button", { name: /options for super mario bros/i }));
      expect(onOptions).toHaveBeenCalledWith(mockGame);
      expect(onPlay).not.toHaveBeenCalled();
    });

    it("calls onPlay when the cover image inside the card is clicked", async () => {
      const user = userEvent.setup();
      const onPlay = vi.fn();
      const gameWithArt = { ...mockGame, coverArt: "artwork://test.png" };
      const { container } = render(<GameCard game={gameWithArt} onPlay={onPlay} />);

      const img = container.querySelector("img");
      if (!img) {
        throw new Error("expected the card to render a cover image");
      }
      await user.click(img);
      expect(onPlay).toHaveBeenCalledTimes(1);
    });
  });

  describe("controls do not start the game (#629)", () => {
    const menuItem = { label: "Favorite", onClick: vi.fn() };

    beforeEach(() => {
      menuItem.onClick.mockClear();
    });

    function renderCardWithControls() {
      const onPlay = vi.fn();
      const onToggleFavorite = vi.fn();
      render(
        <GameCard
          game={mockGame}
          getMenuItems={() => [menuItem]}
          onPlay={onPlay}
          onToggleFavorite={onToggleFavorite}
        />,
      );
      return { onPlay, onToggleFavorite };
    }

    const cardName = /play super mario bros/i;
    const optionsName = /options for super mario bros/i;
    const favoriteName = /favorite super mario bros/i;

    async function openOptionsMenu(
      user: ReturnType<typeof userEvent.setup>,
      how: "mouse" | "Enter" | "Space",
    ) {
      if (how === "mouse") {
        await user.click(screen.getByRole("button", { name: optionsName }));
      } else {
        screen.getByRole("button", { name: optionsName }).focus();
        await user.keyboard(how === "Space" ? " " : "{Enter}");
      }
      return screen.findByRole("menuitem", { name: /favorite/i });
    }

    it.each(["mouse", "Enter", "Space"] as const)(
      "runs a menu item chosen with %s without calling onPlay",
      async (how) => {
        const user = userEvent.setup();
        const { onPlay } = renderCardWithControls();

        const item = await openOptionsMenu(user, how);
        if (how === "mouse") {
          await user.click(item);
        } else {
          await user.keyboard(how === "Space" ? " " : "{Enter}");
        }

        expect(menuItem.onClick).toHaveBeenCalledTimes(1);
        expect(onPlay).not.toHaveBeenCalled();
      },
    );

    it.each(["Enter", "Space"] as const)(
      "opens the options menu with %s without calling onPlay",
      async (how) => {
        const user = userEvent.setup();
        const { onPlay } = renderCardWithControls();

        await openOptionsMenu(user, how);

        expect(screen.getByRole("menu")).toBeInTheDocument();
        expect(onPlay).not.toHaveBeenCalled();
      },
    );

    it.each(["Enter", "Space"] as const)(
      "calls onOptions with %s on the options button without calling onPlay",
      async (how) => {
        const user = userEvent.setup();
        const onPlay = vi.fn();
        const onOptions = vi.fn();
        render(<GameCard game={mockGame} onOptions={onOptions} onPlay={onPlay} />);

        screen.getByRole("button", { name: optionsName }).focus();
        await user.keyboard(how === "Space" ? " " : "{Enter}");

        expect(onOptions).toHaveBeenCalledTimes(1);
        expect(onPlay).not.toHaveBeenCalled();
      },
    );

    it.each(["Enter", "Space"] as const)(
      "toggles the favorite with %s without calling onPlay",
      async (how) => {
        const user = userEvent.setup();
        const { onPlay, onToggleFavorite } = renderCardWithControls();

        screen.getByRole("button", { name: favoriteName }).focus();
        await user.keyboard(how === "Space" ? " " : "{Enter}");

        expect(onToggleFavorite).toHaveBeenCalledTimes(1);
        expect(onPlay).not.toHaveBeenCalled();
      },
    );

    it("does not call onPlay when the open options menu itself is clicked", async () => {
      const user = userEvent.setup();
      const { onPlay } = renderCardWithControls();

      await openOptionsMenu(user, "mouse");
      await user.click(screen.getByRole("menu"));

      expect(menuItem.onClick).not.toHaveBeenCalled();
      expect(onPlay).not.toHaveBeenCalled();
    });

    it("still starts the game from the focused card after tabbing back from a control", async () => {
      const user = userEvent.setup();
      const { onPlay } = renderCardWithControls();

      // Tab order: card, favorite, options.
      await user.tab();
      expect(screen.getByRole("button", { name: cardName })).toHaveFocus();
      await user.tab();
      await user.tab();
      expect(screen.getByRole("button", { name: optionsName })).toHaveFocus();
      await user.tab({ shift: true });
      await user.tab({ shift: true });
      expect(screen.getByRole("button", { name: cardName })).toHaveFocus();
      await user.keyboard("{Enter}");

      expect(onPlay).toHaveBeenCalledTimes(1);
    });

    it("keeps arrow keys, Escape and focus return working in the options menu", async () => {
      const user = userEvent.setup();
      const { onPlay } = renderCardWithControls();

      await openOptionsMenu(user, "mouse");
      await user.keyboard("{ArrowDown}");
      await user.keyboard("{Escape}");

      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: optionsName })).toHaveFocus();
      expect(menuItem.onClick).not.toHaveBeenCalled();
      expect(onPlay).not.toHaveBeenCalled();
    });
  });

  describe("artworkSyncPhase", () => {
    it("shows TV static with sync pulse during hashing phase", () => {
      const onPlay = vi.fn();
      const { container } = render(
        <GameCard artworkSyncStore={storeWithPhase("hashing")} game={mockGame} onPlay={onPlay} />,
      );

      const staticWrapper = container.querySelector(".absolute.inset-0.transition-opacity");
      expect(staticWrapper).not.toBeNull();
      expect(staticWrapper!.className).toContain("animate-card-sync-pulse");
      expect(screen.getByLabelText(/loading artwork/i)).toBeInTheDocument();
    });

    it("shows TV static with sync pulse during querying phase", () => {
      const onPlay = vi.fn();
      const { container } = render(
        <GameCard artworkSyncStore={storeWithPhase("querying")} game={mockGame} onPlay={onPlay} />,
      );

      const staticWrapper = container.querySelector(".absolute.inset-0.transition-opacity");
      expect(staticWrapper!.className).toContain("animate-card-sync-pulse");
    });

    it("shows TV static with sync pulse during downloading phase", () => {
      const onPlay = vi.fn();
      const { container } = render(
        <GameCard
          artworkSyncStore={storeWithPhase("downloading")}
          game={mockGame}
          onPlay={onPlay}
        />,
      );

      const staticWrapper = container.querySelector(".absolute.inset-0.transition-opacity");
      expect(staticWrapper!.className).toContain("animate-card-sync-pulse");
    });

    it("does not show sync pulse when not actively syncing", () => {
      const onPlay = vi.fn();
      const { container } = render(<GameCard game={mockGame} onPlay={onPlay} />);

      const staticWrapper = container.querySelector(".absolute.inset-0.transition-opacity");
      expect(staticWrapper!.className).not.toContain("animate-card-sync-pulse");
    });

    it('shows "Artwork not found" label and game title during not-found phase', () => {
      const onPlay = vi.fn();
      render(
        <GameCard artworkSyncStore={storeWithPhase("not-found")} game={mockGame} onPlay={onPlay} />,
      );

      expect(screen.getByText("Artwork not found")).toBeInTheDocument();
      expect(screen.getByText("Super Mario Bros.")).toBeInTheDocument();
    });

    it("shows TV static as fallback when no sync phase and no cover art", () => {
      const onPlay = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} />);

      // Fallback static is active (aria-label from TVStatic)
      expect(screen.getByLabelText(/loading artwork/i)).toBeInTheDocument();
    });

    it("shows game title on fallback card without cover art", () => {
      const onPlay = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} />);

      expect(screen.getByText("Super Mario Bros.")).toBeInTheDocument();
    });

    it("does not show fallback title when cover art exists", () => {
      const onPlay = vi.fn();
      const gameWithArt = { ...mockGame, coverArt: "artwork://test.png" };
      render(<GameCard game={gameWithArt} onPlay={onPlay} />);

      // The title text overlay should not be rendered (game name only in aria-label/title)
      const titleOverlay = screen.queryByText("Super Mario Bros.");
      // The title exists as aria-label and title attribute, but not as visible text content
      expect(titleOverlay).not.toBeInTheDocument();
    });

    it("cross-fades from static to artwork when done phase fires", async () => {
      const onPlay = vi.fn();
      const gameWithArt = { ...mockGame, coverArt: "artwork://test.png" };
      const { container } = render(
        <GameCard artworkSyncStore={storeWithPhase("done")} game={gameWithArt} onPlay={onPlay} />,
      );

      const img = container.querySelector("img");
      expect(img).not.toBeNull();

      // The useEffect fires image decode (microtask) → setCrossFadeReady(true).
      // Flush microtasks so the state update propagates.
      await act(async () => {
        await Promise.resolve();
      });

      // Image becomes visible, static wrapper fades out
      expect(img!.className).toContain("opacity-100");

      const staticWrapper = container.querySelector(".absolute.inset-0.transition-opacity");
      expect(staticWrapper).not.toBeNull();
      expect(staticWrapper!.className).toContain("opacity-0");
    });

    it("does not show dissolve animation class when no sync phase", () => {
      const onPlay = vi.fn();
      const gameWithArt = { ...mockGame, coverArt: "artwork://test.png" };
      const { container } = render(<GameCard game={gameWithArt} onPlay={onPlay} />);

      const img = container.querySelector("img");
      expect(img).not.toBeNull();
      expect(img!.className).not.toContain("animate-artwork-dissolve-in");
    });
  });

  describe("favorite heart", () => {
    it("renders heart button with correct aria-label when onToggleFavorite is provided", () => {
      const onPlay = vi.fn();
      const onToggleFavorite = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} onToggleFavorite={onToggleFavorite} />);

      const heartButton = screen.getByRole("button", { name: /favorite super mario bros/i });
      expect(heartButton).toBeInTheDocument();
    });

    it("does not render heart button when onToggleFavorite is not provided", () => {
      const onPlay = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} />);

      const heartButton = screen.queryByRole("button", { name: /favorite/i });
      expect(heartButton).not.toBeInTheDocument();
    });

    it("calls onToggleFavorite without triggering onPlay when heart is clicked", async () => {
      const user = userEvent.setup();
      const onPlay = vi.fn();
      const onToggleFavorite = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} onToggleFavorite={onToggleFavorite} />);

      await user.click(screen.getByRole("button", { name: /favorite super mario bros/i }));
      expect(onToggleFavorite).toHaveBeenCalledWith(mockGame);
      expect(onPlay).not.toHaveBeenCalled();
    });

    it("shows filled heart with fill-current class when game is favorited", () => {
      const onPlay = vi.fn();
      const onToggleFavorite = vi.fn();
      const favGame = { ...mockGame, favorite: true };
      const { container } = render(
        <GameCard game={favGame} onPlay={onPlay} onToggleFavorite={onToggleFavorite} />,
      );

      const heartSvg = container.querySelector(".fill-current");
      expect(heartSvg).not.toBeNull();
    });

    it("heart container is always visible when game is favorited", () => {
      const onPlay = vi.fn();
      const onToggleFavorite = vi.fn();
      const favGame = { ...mockGame, favorite: true };
      render(<GameCard game={favGame} onPlay={onPlay} onToggleFavorite={onToggleFavorite} />);

      const heartButton = screen.getByRole("button", { name: /unfavorite super mario bros/i });
      const container = heartButton.parentElement!;
      // Favorited games show the heart always (opacity-100), not just on hover
      expect(container.className).toContain("opacity-100");
      expect(container.className).not.toContain("opacity-0");
    });

    it("heart container is hidden by default for non-favorited games (hover to reveal)", () => {
      const onPlay = vi.fn();
      const onToggleFavorite = vi.fn();
      render(<GameCard game={mockGame} onPlay={onPlay} onToggleFavorite={onToggleFavorite} />);

      const heartButton = screen.getByRole("button", { name: /favorite super mario bros/i });
      const container = heartButton.parentElement!;
      expect(container.className).toContain("opacity-0");
      expect(container.className).toContain("group-hover:opacity-100");
    });
  });

  describe("community rating", () => {
    it("shows a 5-star pill when a rating is known", () => {
      const onPlay = vi.fn();
      render(
        <GameCard game={{ ...mockGame, coverArt: "/cover.png", rating: 0.84 }} onPlay={onPlay} />,
      );

      const pill = screen.getByRole("img", { name: /rated 4\.2 out of 5/i });
      expect(pill).toBeInTheDocument();
      // 0.84 * 5 = 4.2, rounds to 4 filled stars
      expect(pill.querySelectorAll(".fill-amber-400")).toHaveLength(4);
    });

    it("clamps out-of-range ratings", () => {
      const onPlay = vi.fn();
      render(
        <GameCard game={{ ...mockGame, coverArt: "/cover.png", rating: 1.4 }} onPlay={onPlay} />,
      );

      const pill = screen.getByRole("img", { name: /rated 5\.0 out of 5/i });
      expect(pill.querySelectorAll(".fill-amber-400")).toHaveLength(5);
    });

    it("hides the pill when the rating is unknown", () => {
      const onPlay = vi.fn();
      render(<GameCard game={{ ...mockGame, coverArt: "/cover.png" }} onPlay={onPlay} />);

      expect(screen.queryByRole("img", { name: /rated/i })).not.toBeInTheDocument();
    });

    it("hides the pill without cover art so it cannot cover the title", () => {
      const onPlay = vi.fn();
      const title = "Super Mario World 2: Yoshi's Island - Special Edition";
      render(<GameCard game={{ ...mockGame, rating: 0.84, title }} onPlay={onPlay} />);

      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.queryByRole("img", { name: /rated/i })).not.toBeInTheDocument();
    });
  });

  describe("mosaic layout", () => {
    it("card and inner container both use h-full to fill grid area", () => {
      const onPlay = vi.fn();
      const { container } = render(<GameCard game={mockGame} onPlay={onPlay} />);

      // The outer Card element
      const card = screen.getByRole("button", { name: /play super mario bros/i });
      expect(card.className).toContain("h-full");

      // Overflow is handled by the inner game-card-inner element
      const cardInner = card.querySelector(".game-card-inner");
      expect(cardInner).not.toBeNull();

      // The inner container fills the card
      const innerContainer = container.querySelector(".bg-muted");
      expect(innerContainer).not.toBeNull();
      expect(innerContainer!.className).toContain("h-full");
    });
  });
});
