import { useRef, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { GameLibrary } from "./GameLibrary";

const meta = {
  title: "Components/GameLibrary",
  component: GameLibrary,
  parameters: {
    layout: "fullscreen",
  },
  tags: ["autodocs"],
  argTypes: {
    onPlayGame: { action: "play" },
    onGameOptions: { action: "options" },
  },
} satisfies Meta<typeof GameLibrary>;

export default meta;
type Story = StoryObj<typeof meta>;

const sampleGames = [
  {
    id: "1",
    title: "Super Mario Bros.",
    platform: "NES",
    genre: "Platform",
    coverArtAspectRatio: 0.714,
    romPath: "/roms/smb.nes",
    lastPlayed: new Date("2024-01-15"),
  },
  {
    id: "2",
    title: "The Legend of Zelda",
    platform: "NES",
    genre: "Adventure",
    coverArt: "https://via.placeholder.com/300x400",
    coverArtAspectRatio: 0.75,
    romPath: "/roms/zelda.nes",
    lastPlayed: new Date("2024-01-20"),
  },
  {
    id: "3",
    title: "Sonic the Hedgehog",
    platform: "Genesis",
    genre: "Platform",
    coverArt: "https://via.placeholder.com/400x300",
    coverArtAspectRatio: 1.33,
    romPath: "/roms/sonic.md",
  },
  {
    id: "4",
    title: "Super Metroid",
    platform: "SNES",
    genre: "Action",
    coverArt: "https://via.placeholder.com/300x400",
    coverArtAspectRatio: 0.667,
    romPath: "/roms/metroid.smc",
    lastPlayed: new Date("2024-01-10"),
  },
  {
    id: "5",
    title: "Mega Man X",
    platform: "SNES",
    genre: "Action",
    coverArtAspectRatio: 0.8,
    romPath: "/roms/mmx.smc",
  },
  {
    id: "6",
    title: "Street Fighter II",
    platform: "SNES",
    genre: "Fighting",
    coverArt: "https://via.placeholder.com/400x300",
    coverArtAspectRatio: 1.4,
    romPath: "/roms/sf2.smc",
  },
  {
    id: "7",
    title: "Pokemon Red",
    platform: "GB",
    genre: "RPG",
    coverArtAspectRatio: 0.9,
    romPath: "/roms/pokemon_red.gb",
  },
  {
    id: "8",
    title: "Castlevania",
    platform: "NES",
    genre: "Action",
    coverArt: "https://via.placeholder.com/300x400",
    coverArtAspectRatio: 0.714,
    romPath: "/roms/castlevania.nes",
  },
];

export const Default: Story = {
  args: {
    games: sampleGames,
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
};

/**
 * Choosing "Last Played" orders played games most-recent-first, then unplayed
 * games by title. The fixture lists unplayed games out of title order so an
 * inconsistent comparator can't pass by preserving input order.
 */
export const SortByLastPlayed: Story = {
  args: {
    games: sampleGames,
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cardTitles = () =>
      canvas
        .getAllByRole("button", { name: /^Play / })
        .map((card) => card.getAttribute("aria-label")?.replace(/^Play /, ""));

    // Default sort is by title
    await expect(cardTitles()[0]).toBe("Castlevania");

    const sortTrigger = canvas
      .getAllByRole("combobox")
      .find((trigger) => trigger.textContent === "Title");
    await expect(sortTrigger).toBeDefined();
    await userEvent.click(sortTrigger!);
    // Select content renders in a portal outside the canvas
    await userEvent.click(
      await within(document.body).findByRole("option", { name: "Last Played" }),
    );

    await waitFor(() =>
      expect(cardTitles()).toEqual([
        "The Legend of Zelda",
        "Super Mario Bros.",
        "Super Metroid",
        "Castlevania",
        "Mega Man X",
        "Pokemon Red",
        "Sonic the Hedgehog",
        "Street Fighter II",
      ]),
    );
  },
};

/**
 * Ratings for a subset of `sampleGames` (0–1 scale, as stored from ScreenScraper).
 * Super Metroid ties The Legend of Zelda but comes later in the fixture, and the
 * unrated games are listed out of title order, so an inconsistent comparator or a
 * missing title tiebreak can't pass by preserving input order.
 */
const sampleRatings: Record<string, number> = {
  "The Legend of Zelda": 0.9,
  "Sonic the Hedgehog": 0.7,
  "Super Metroid": 0.9,
  "Mega Man X": 0.85,
  Castlevania: 0.8,
};

/**
 * Choosing "Rating" orders rated games highest-first (ties by title), then
 * unrated games by title.
 */
export const SortByRating: Story = {
  args: {
    games: sampleGames.map((game) => ({ ...game, rating: sampleRatings[game.title] })),
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cardTitles = () =>
      canvas
        .getAllByRole("button", { name: /^Play / })
        .map((card) => card.getAttribute("aria-label")?.replace(/^Play /, ""));

    // Default sort is by title
    await expect(cardTitles()[0]).toBe("Castlevania");

    const sortTrigger = canvas
      .getAllByRole("combobox")
      .find((trigger) => trigger.textContent === "Title");
    await expect(sortTrigger).toBeDefined();
    await userEvent.click(sortTrigger!);
    // Select content renders in a portal outside the canvas
    await userEvent.click(await within(document.body).findByRole("option", { name: "Rating" }));

    await waitFor(() =>
      expect(cardTitles()).toEqual([
        "Super Metroid",
        "The Legend of Zelda",
        "Mega Man X",
        "Castlevania",
        "Sonic the Hedgehog",
        "Pokemon Red",
        "Street Fighter II",
        "Super Mario Bros.",
      ]),
    );
  },
};

/** Sample library plus a game ScreenScraper returned no genre for. */
const gamesWithUngenred = [
  ...sampleGames,
  {
    id: "9",
    title: "Tetris",
    platform: "GB",
    coverArtAspectRatio: 0.9,
    romPath: "/roms/tetris.gb",
  },
];

/** Reads the visible card titles in grid order. */
const getCardTitles = (canvasElement: HTMLElement) =>
  within(canvasElement)
    .getAllByRole("button", { name: /^Play / })
    .map((card) => card.getAttribute("aria-label")?.replace(/^Play /, ""));

/** Opens a toolbar Select and picks an option (Select content renders in a portal). */
const chooseOption = async (trigger: HTMLElement, option: string) => {
  await userEvent.click(trigger);
  await userEvent.click(await within(document.body).findByRole("option", { name: option }));
};

/**
 * The genre Select lists distinct genres alphabetically and narrows the grid.
 * It combines with the platform filter, and the active genre gets a removable
 * chip. Games without a genre (Tetris) only appear under "All Genres". Ends
 * with the "Action" genre active.
 */
export const FilterByGenre: Story = {
  args: {
    games: gamesWithUngenred,
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cardTitles = () => getCardTitles(canvasElement);
    const genreTrigger = canvas.getByRole("combobox", { name: "Filter by genre" });
    const platformTrigger = canvas
      .getAllByRole("combobox")
      .find((trigger) => trigger.textContent === "All Platforms");
    await expect(platformTrigger).toBeDefined();

    await expect(cardTitles()).toHaveLength(9);
    await expect(cardTitles()).toContain("Tetris");

    // Options: "All Genres" then distinct genres, alphabetically
    await userEvent.click(genreTrigger);
    const options = await within(document.body).findAllByRole("option");
    await expect(options.map((option) => option.textContent)).toEqual([
      "All Genres",
      "Action",
      "Adventure",
      "Fighting",
      "Platform",
      "RPG",
    ]);
    await userEvent.click(within(document.body).getByRole("option", { name: "Action" }));

    const actionGames = ["Castlevania", "Mega Man X", "Super Metroid"];
    await waitFor(() => expect(cardTitles()).toEqual(actionGames));
    await expect(canvas.getByText("Action ✕")).toBeInTheDocument();

    // Combines with the platform filter
    await chooseOption(platformTrigger!, "NES");
    await waitFor(() => expect(cardTitles()).toEqual(["Castlevania"]));

    // Removing the genre chip keeps the platform filter
    await userEvent.click(canvas.getByText("Action ✕"));
    await waitFor(() =>
      expect(cardTitles()).toEqual(["Castlevania", "Super Mario Bros.", "The Legend of Zelda"]),
    );
    await expect(genreTrigger).toHaveTextContent("All Genres");
    await waitFor(() => expect(canvas.queryByText("Action ✕")).not.toBeInTheDocument());

    // Re-select the genre, then drop the platform: only Action games remain
    await chooseOption(genreTrigger, "Action");
    await userEvent.click(canvas.getByText("NES ✕"));
    await waitFor(() => expect(cardTitles()).toEqual(actionGames));
  },
};

/**
 * The genre filter ANDs with search and the favorites toggle.
 */
export const FilterByGenreWithSearchAndFavorites: Story = {
  args: {
    games: gamesWithUngenred.map((game) => ({
      ...game,
      favorite: ["Super Metroid", "Castlevania", "Super Mario Bros."].includes(game.title),
    })),
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cardTitles = () => getCardTitles(canvasElement);
    const searchInput = canvas.getByPlaceholderText("Search games...");

    await chooseOption(canvas.getByRole("combobox", { name: "Filter by genre" }), "Action");
    await waitFor(() =>
      expect(cardTitles()).toEqual(["Castlevania", "Mega Man X", "Super Metroid"]),
    );

    // Genre + search
    await userEvent.type(searchInput, "Super");
    await waitFor(() => expect(cardTitles()).toEqual(["Super Metroid"]));
    await userEvent.clear(searchInput);

    // Genre + favorites
    await userEvent.click(canvas.getByRole("button", { name: "Show favorites only" }));
    await waitFor(() => expect(cardTitles()).toEqual(["Castlevania", "Super Metroid"]));
  },
};

/**
 * Search fuzzy-matches titles, so abbreviations and partial words work. While
 * a query is active, the best match comes first: "Zelda II" starts with
 * "zelda", so it leads even though it sorts last by title. Clearing the query
 * restores the selected sort.
 */
export const FuzzySearch: Story = {
  args: {
    games: [
      ...sampleGames,
      {
        id: "9",
        title: "The Legend of Zelda: A Link to the Past",
        platform: "SNES",
        genre: "Adventure",
        coverArtAspectRatio: 0.714,
        romPath: "/roms/alttp.smc",
      },
      {
        id: "10",
        title: "Zelda II: The Adventure of Link",
        platform: "NES",
        genre: "Adventure",
        coverArtAspectRatio: 0.714,
        romPath: "/roms/zelda2.nes",
      },
    ],
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cardTitles = () => getCardTitles(canvasElement);
    const searchInput = canvas.getByPlaceholderText("Search games...");

    // Abbreviation
    await userEvent.type(searchInput, "lttp");
    await waitFor(() => expect(cardTitles()[0]).toBe("The Legend of Zelda: A Link to the Past"));
    await userEvent.clear(searchInput);

    // Partial words
    await userEvent.type(searchInput, "mega x");
    await waitFor(() => expect(cardTitles()).toEqual(["Mega Man X"]));
    await userEvent.clear(searchInput);

    // Best match first, not title order
    await userEvent.type(searchInput, "zelda");
    await waitFor(() =>
      expect(cardTitles()).toEqual([
        "Zelda II: The Adventure of Link",
        "The Legend of Zelda",
        "The Legend of Zelda: A Link to the Past",
      ]),
    );

    // No match
    await userEvent.clear(searchInput);
    await userEvent.type(searchInput, "xyzzy");
    await waitFor(() => expect(canvas.queryAllByRole("button", { name: /^Play / })).toEqual([]));

    // Empty query restores the title sort
    await userEvent.clear(searchInput);
    await waitFor(() => expect(cardTitles()).toHaveLength(10));
    await expect(cardTitles()[0]).toBe("Castlevania");
  },
};

/** No game has a genre (e.g. artwork never synced), so the genre Select is hidden. */
export const NoGenres: Story = {
  args: {
    games: sampleGames.map(({ genre: _genre, ...game }) => game),
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("combobox", { name: "Filter by genre" })).toBeNull();
    await expect(getCardTitles(canvasElement)).toHaveLength(8);
  },
};

/** One game per real system name, so the platform filter shows what users actually see. */
const realSystemNames = [
  "Arcade",
  "Game Boy",
  "Game Boy Advance",
  "Game Boy Color",
  "Nintendo 64",
  "Nintendo DS",
  "Nintendo Entertainment System",
  "Nintendo GameCube",
  "PlayStation",
  "PlayStation Portable",
  "Sega Genesis",
  "Sega Saturn",
  "Super Nintendo Entertainment System",
];

const gamesOnRealSystems = realSystemNames.map((platform, index) => ({
  id: `real-${index}`,
  title: `${platform} Game`,
  platform,
  genre: index % 2 === 0 ? "Action" : "RPG",
  favorite: index % 3 === 0,
  coverArtAspectRatio: 0.75,
  romPath: `/roms/real-${index}.rom`,
}));

export const RealSystemNames: Story = {
  args: {
    games: gamesOnRealSystems,
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
};

/**
 * Filter chips are real buttons: selecting a filter adds one, and removing it
 * by mouse or keyboard clears the filter. Removal waits out the exit animation.
 */
export const FilterChips: Story = {
  args: {
    games: gamesOnRealSystems,
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const platformTrigger = canvas.getAllByRole("combobox")[0];
    const genreTrigger = canvas.getByRole("combobox", { name: "Filter by genre" });
    const chip = (label: string) =>
      canvas.queryByRole("button", { name: `Remove ${label} filter` });
    const expectChipGone = (label: string) =>
      waitFor(() => expect(chip(label)).not.toBeInTheDocument());
    const longestSystem = "Super Nintendo Entertainment System";

    // The trigger's tooltip and the chip both carry a long system name in full
    await chooseOption(platformTrigger, longestSystem);
    await expect(chip(longestSystem)).toBeInTheDocument();
    await expect(chip(longestSystem)).toHaveTextContent(longestSystem);
    await expect(platformTrigger).toHaveAttribute("title", longestSystem);

    // Removing with the mouse clears the filter
    await userEvent.click(chip(longestSystem)!);
    await expectChipGone(longestSystem);
    await expect(platformTrigger).toHaveTextContent("All Platforms");
    await expect(getCardTitles(canvasElement)).toHaveLength(13);

    // Chips keep filter order however they were added
    await userEvent.click(canvas.getByRole("button", { name: "Show favorites only" }));
    await chooseOption(genreTrigger, "Action");
    await chooseOption(platformTrigger, "Arcade");
    const chipLabels = () =>
      within(canvas.getByRole("group", { name: "Active filters" }))
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"));
    await expect(chipLabels()).toEqual([
      "Remove Arcade filter",
      "Remove Action filter",
      "Remove Favorites filter",
    ]);

    // Enter removes the focused chip, and focus moves to the next one
    chip("Action")!.focus();
    await expect(chip("Action")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(chip("Favorites")).toHaveFocus();
    await expectChipGone("Action");
    await expect(genreTrigger).toHaveTextContent("All Genres");

    // Space works too, and focus falls back to the previous chip
    await userEvent.keyboard(" ");
    await expect(chip("Arcade")).toHaveFocus();
    await expectChipGone("Favorites");
    await expect(canvas.getByRole("button", { name: "Show favorites only" })).toBeInTheDocument();

    // Removing the last chip leaves focus on the group, not lost on the body
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByRole("group", { name: "Active filters" })).toHaveFocus();
    await expectChipGone("Arcade");
    await expect(platformTrigger).toHaveTextContent("All Platforms");
  },
};

/**
 * The decade Select lists distinct release decades chronologically ("1980s",
 * "1990s", "2000s") and narrows the grid to matching games.
 */
export const FilterByDecade: Story = {
  args: {
    games: [
      { ...sampleGames[0], releaseDate: "1985-10-18" },
      { ...sampleGames[1], releaseDate: "1986-02-21" },
      { ...sampleGames[2], releaseDate: "1991" },
      { ...sampleGames[3], releaseDate: "1994-03-19" },
      { ...sampleGames[4], releaseDate: "2001-11-18" },
      { ...sampleGames[5] },
    ],
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const cardTitles = () => getCardTitles(canvasElement);
    const decadeTrigger = canvas.getByRole("combobox", { name: "Filter by decade" });

    await expect(cardTitles()).toHaveLength(6);

    await userEvent.click(decadeTrigger);
    const options = await within(document.body).findAllByRole("option");
    await expect(options.map((option) => option.textContent)).toEqual([
      "All Eras",
      "1980s",
      "1990s",
      "2000s",
    ]);
    await userEvent.click(within(document.body).getByRole("option", { name: "1990s" }));

    await waitFor(() => expect(cardTitles()).toEqual(["Sonic the Hedgehog", "Super Metroid"]));
    const decadeChip = canvas.getByRole("button", { name: "Remove 1990s filter" });
    await expect(decadeChip).toBeInTheDocument();

    await userEvent.click(decadeChip);
    await expect(decadeTrigger).toHaveTextContent("All Eras");
    await waitFor(() => expect(cardTitles()).toHaveLength(6));
  },
};

export const Empty: Story = {
  args: {
    games: [],
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
};

export const SinglePlatform: Story = {
  args: {
    games: sampleGames.filter((game) => game.platform === "NES"),
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
};

// Generate a large library for virtualization testing
const platforms = ["NES", "SNES", "Genesis", "GB", "GBA", "N64", "PS1"];
const genres = ["Platform", "Action", "RPG", "Adventure", "Fighting", "Puzzle", "Sports"];
const aspectRatios = [0.667, 0.714, 0.75, 0.8, 0.9, 1.0, 1.2, 1.33, 1.4];

// Alphabetically diverse game title prefixes for testing the scroll letter indicator
const gamePrefixes = [
  "Armored",
  "Astro",
  "Battle",
  "Blaster",
  "Brave",
  "Castlevania",
  "Chrono",
  "Crystal",
  "Dark",
  "Dragon",
  "Emerald",
  "Excite",
  "Final",
  "Fire",
  "Galactic",
  "Golden",
  "Hyper",
  "Ice",
  "Iron",
  "Jet",
  "Kingdom",
  "Knight",
  "Legend",
  "Lunar",
  "Mega",
  "Metal",
  "Ninja",
  "Nova",
  "Omega",
  "Outrun",
  "Phantom",
  "Pixel",
  "Quest",
  "Radiant",
  "Rocket",
  "Shadow",
  "Star",
  "Thunder",
  "Turbo",
  "Ultra",
  "Vanguard",
  "Warp",
  "Xenon",
  "Yoshi",
  "Zero",
];

const largeLibrary = Array.from({ length: 500 }, (_, i) => ({
  id: `large-${i}`,
  title: `${gamePrefixes[i % gamePrefixes.length]} ${genres[i % genres.length]} ${Math.floor(i / gamePrefixes.length) + 1}`,
  platform: platforms[i % platforms.length],
  genre: genres[i % genres.length],
  coverArtAspectRatio: aspectRatios[i % aspectRatios.length],
  romPath: `/roms/game_${i}.rom`,
}));

/**
 * Large library story (500 items) to test virtualization.
 * Uses a scroll container wrapper to simulate the real LibraryView layout.
 */
function LargeLibraryRenderer() {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={scrollRef} className="bg-background h-screen overflow-auto p-4">
      <GameLibrary
        games={largeLibrary}
        onPlayGame={() => {
          /* storybook action placeholder */
        }}
        scrollContainerRef={scrollRef}
      />
    </div>
  );
}

export const MultiDiscComplete: Story = {
  args: {
    games: [
      {
        id: "ff7-disc1",
        title: "Final Fantasy VII",
        platform: "PS1",
        genre: "RPG",
        coverArtAspectRatio: 0.714,
        romPath: "/roms/ff7-disc1.bin",
        discGroup: "final-fantasy-vii",
        discNumber: 1,
        discTotal: 3,
      },
      {
        id: "ff7-disc2",
        title: "Final Fantasy VII",
        platform: "PS1",
        genre: "RPG",
        coverArtAspectRatio: 0.714,
        romPath: "/roms/ff7-disc2.bin",
        discGroup: "final-fantasy-vii",
        discNumber: 2,
        discTotal: 3,
      },
      {
        id: "ff7-disc3",
        title: "Final Fantasy VII",
        platform: "PS1",
        genre: "RPG",
        coverArtAspectRatio: 0.714,
        romPath: "/roms/ff7-disc3.bin",
        discGroup: "final-fantasy-vii",
        discNumber: 3,
        discTotal: 3,
      },
      ...sampleGames,
    ],
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
};

export const MultiDiscIncomplete: Story = {
  args: {
    games: [
      {
        id: "re2-disc1",
        title: "Resident Evil 2",
        platform: "PS1",
        genre: "Action",
        coverArtAspectRatio: 0.714,
        romPath: "/roms/re2-disc1.bin",
        discGroup: "resident-evil-2",
        discNumber: 1,
        discTotal: 3,
      },
      {
        id: "re2-disc3",
        title: "Resident Evil 2",
        platform: "PS1",
        genre: "Action",
        coverArtAspectRatio: 0.714,
        romPath: "/roms/re2-disc3.bin",
        discGroup: "resident-evil-2",
        discNumber: 3,
        discTotal: 3,
      },
      ...sampleGames,
    ],
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  decorators: [
    (Story) => (
      <div className="p-8 bg-background min-h-screen">
        <Story />
      </div>
    ),
  ],
};

export const LargeLibrary: Story = {
  args: {
    games: largeLibrary,
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  render: () => <LargeLibraryRenderer />,
};

/**
 * Host harness with system-style tabs above one scroll container, like
 * LibraryView. "All" holds the 500-game library (virtualized grid); each
 * platform tab holds about 70 games (FLIP grid). "Drop to 100 games" shrinks
 * the library, to show clamping.
 */
function TabbedLibraryRenderer() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollPositions] = useState(() => new Map<string, number>());
  const [tab, setTab] = useState<string | null>(null);
  const [library, setLibrary] = useState(largeLibrary);
  const tabGames = tab ? library.filter((game) => game.platform === tab) : library;

  return (
    <div className="bg-background flex h-screen flex-col">
      <div className="flex gap-2 border-b p-4">
        {[null, "NES", "PS1"].map((key) => (
          <button
            aria-pressed={tab === key}
            className="rounded border px-3 py-1 text-sm"
            key={key ?? "all"}
            onClick={() => setTab(key)}
            type="button"
          >
            {key ?? "All"}
          </button>
        ))}
        <button
          className="ml-auto rounded border px-3 py-1 text-sm"
          onClick={() => setLibrary((games) => games.slice(0, 100))}
          type="button"
        >
          Drop to 100 games
        </button>
      </div>
      <div
        className="relative z-0 flex-1 overflow-auto p-4"
        data-testid="library-scroll"
        ref={scrollRef}
      >
        <GameLibrary
          games={tabGames}
          onPlayGame={() => {
            /* storybook action placeholder */
          }}
          scrollContainerRef={scrollRef}
          scrollKey={tab ?? "all"}
          scrollPositions={scrollPositions}
        />
      </div>
    </div>
  );
}

/** Sets scrollTop and waits for the scroll event that saves it. */
const scrollContainerTo = async (container: HTMLElement, top: number) => {
  const scrolled = new Promise((resolve) => {
    container.addEventListener("scroll", resolve, { once: true });
  });
  container.scrollTop = top;
  await scrolled;
  await expect(container.scrollTop).toBeCloseTo(top, 0);
};

/**
 * Clicks a tab. Returns the state right after React commits, before the next
 * frame can paint (`cardsInViewBeforeFrame`), and every scrollTop the container
 * reports while switching (`seen`).
 */
const switchTab = async (canvasElement: HTMLElement, container: HTMLElement, name: string) => {
  const seen: Array<number> = [];
  const record = () => seen.push(container.scrollTop);
  container.addEventListener("scroll", record);
  // A plain click, so no animation frame can run between the click and the
  // check below. React flushes the click's update in a microtask.
  within(canvasElement).getByRole("button", { name, exact: true }).click();
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  const cardsInViewBeforeFrame = hasCardInView(canvasElement, container);
  // Let the browser dispatch any scroll events from the switch.
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  container.removeEventListener("scroll", record);
  return { cardsInViewBeforeFrame, seen };
};

/** True if some game card overlaps the scroll container's viewport. */
const hasCardInView = (canvasElement: HTMLElement, container: HTMLElement) => {
  const view = container.getBoundingClientRect();
  return within(canvasElement)
    .queryAllByRole("button", { name: /^Play / })
    .some((card) => {
      const rect = card.getBoundingClientRect();
      return rect.bottom > view.top && rect.top < view.bottom;
    });
};

/**
 * Each tab keeps its own scroll position. Scroll "All" (the virtualized
 * 500-game grid), switch to "NES" (starts at the top on its first visit),
 * scroll it, then switch back: each tab returns to its offset, with no scroll
 * event at another offset on the way, and cards rendered in view.
 */
export const RetainScrollPerTab: Story = {
  args: {
    games: largeLibrary,
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  render: () => <TabbedLibraryRenderer />,
  play: async ({ canvasElement }) => {
    const container = within(canvasElement).getByTestId("library-scroll");
    await waitFor(() => expect(hasCardInView(canvasElement, container)).toBe(true));

    await scrollContainerTo(container, 3000);
    await waitFor(() => expect(hasCardInView(canvasElement, container)).toBe(true));

    // First visit to NES starts at the top.
    await switchTab(canvasElement, container, "NES");
    await expect(container.scrollTop).toBe(0);
    await scrollContainerTo(container, 400);

    // Back to All: restored, with the virtualized rows for that offset already
    // rendered before the next frame, and never reported at another offset.
    const toAll = await switchTab(canvasElement, container, "All");
    await expect(Math.abs(container.scrollTop - 3000)).toBeLessThanOrEqual(1);
    await expect(toAll.cardsInViewBeforeFrame).toBe(true);
    for (const top of toAll.seen) {
      await expect(Math.abs(top - 3000)).toBeLessThanOrEqual(1);
    }

    // Back to NES: its own offset.
    const toNes = await switchTab(canvasElement, container, "NES");
    await expect(Math.abs(container.scrollTop - 400)).toBeLessThanOrEqual(1);
    await expect(toNes.cardsInViewBeforeFrame).toBe(true);
  },
};

/**
 * A saved offset past the end of a tab's new content is clamped. Scroll "All"
 * near the bottom of 500 games, switch to "NES", shrink the library to 100
 * games, then return to "All": it lands at the new bottom.
 */
export const RetainScrollPerTabClamped: Story = {
  args: {
    games: largeLibrary,
    onPlayGame() {
      /* storybook action placeholder */
    },
  },
  render: () => <TabbedLibraryRenderer />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const container = canvas.getByTestId("library-scroll");
    await waitFor(() => expect(hasCardInView(canvasElement, container)).toBe(true));

    const savedTop = container.scrollHeight - container.clientHeight - 10;
    await scrollContainerTo(container, savedTop);

    await switchTab(canvasElement, container, "NES");
    await userEvent.click(canvas.getByRole("button", { name: "Drop to 100 games" }));

    const toAll = await switchTab(canvasElement, container, "All");
    await expect(toAll.cardsInViewBeforeFrame).toBe(true);
    const maxTop = container.scrollHeight - container.clientHeight;
    await expect(maxTop).toBeGreaterThan(0);
    await expect(maxTop).toBeLessThan(savedTop);
    await expect(Math.abs(container.scrollTop - maxTop)).toBeLessThanOrEqual(1);
    await expect(hasCardInView(canvasElement, container)).toBe(true);
  },
};
