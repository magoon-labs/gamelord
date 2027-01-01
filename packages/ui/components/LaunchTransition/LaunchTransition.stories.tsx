import React, { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import { LaunchFlight } from "./LaunchFlight";
import { LaunchPowerOn, type LaunchPowerOnProps } from "./LaunchPowerOn";

const COVER_ART = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 420"><rect width="300" height="420" fill="#2b1d5c"/><circle cx="150" cy="170" r="90" fill="#ff8a3d"/><path d="M0 300L110 200L190 280L300 170V420H0Z" fill="#12b5a5"/></svg>',
)}`;

/** Box art at real 2:3 proportions. */
const TALL_ART = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600"><rect width="400" height="600" fill="#7a2f5c"/><circle cx="250" cy="280" r="95" fill="#ffd23f"/><path d="M0 430L100 330L180 420L300 300L400 410V600H0Z" fill="#0d1b2a"/><rect width="400" height="34" fill="#111"/><text x="200" y="120" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="64" fill="#fff">SAMPLE</text></svg>',
)}`;

const FROM = { height: 210, width: 150, x: 40, y: 60 };
const TO = { height: 450, width: 600, x: 240, y: 40 };

/** Stands in for the live game behind the cover. */
const Game: React.FC = () => (
  <div
    className="absolute inset-0"
    data-testid="game"
    style={{
      background: "repeating-conic-gradient(#3aa657 0 25%, #2f8a48 0 50%) 0 0 / 80px 80px",
    }}
  />
);

const PowerOn: React.FC<LaunchPowerOnProps> = (args) => {
  const [done, setDone] = useState(false);
  const complete = () => {
    setDone(true);
    args.onComplete?.();
  };
  return (
    <div className="relative overflow-hidden bg-black" style={{ height: 450, width: 600 }}>
      <Game />
      {!done && <LaunchPowerOn {...args} onComplete={complete} />}
    </div>
  );
};

const meta: Meta<typeof LaunchPowerOn> = {
  args: {
    coverArt: COVER_ART,
    onComplete: fn(),
    onIgnite: fn(),
    started: true,
    title: "Sample Game",
  },
  component: LaunchPowerOn,
  render: (args) => <PowerOn {...args} />,
  title: "Components/LaunchTransition",
};
export default meta;

type Story = StoryObj<typeof LaunchPowerOn>;

const leavesTheGame: Story["play"] = async ({ args, canvas }) => {
  await waitFor(() => expect(args.onComplete).toHaveBeenCalledOnce(), { timeout: 2000 });
  await expect(args.onIgnite).toHaveBeenCalledOnce();
  await expect(canvas.queryByTestId("launch-power-on")).toBeNull();
};

/** The cover holds until the window is ready to power on. */
export const CoverWaiting: Story = {
  args: { onCoverPainted: fn(), started: false, variant: "crossfade" },
  play: async ({ args, canvas }) => {
    await waitFor(() => expect(args.onCoverPainted).toHaveBeenCalledOnce());
    await expect(args.onComplete).not.toHaveBeenCalled();
    await expect(args.onIgnite).not.toHaveBeenCalled();
    await expect(canvas.getByTestId("launch-power-on")).toBeVisible();
  },
};

export const CoverWaitingWithoutArt: Story = {
  ...CoverWaiting,
  args: { ...CoverWaiting.args, coverArt: undefined },
};

/** Art of a very different shape from the screen is shown whole. */
export const CoverWaitingTallArt: Story = {
  args: { ...CoverWaiting.args, coverArt: TALL_ART },
  play: async (context) => {
    await CoverWaiting.play?.(context);
    const image = context.canvasElement.querySelector("img");
    await expect(image && getComputedStyle(image).objectFit).toBe("contain");
  },
};

/** CRT systems wait as a switched-off screen, with no art behind the line. */
export const GlassWaiting: Story = {
  args: { ...CoverWaiting.args, variant: "crt" },
  play: async (context) => {
    await CoverWaiting.play?.(context);
    await expect(context.canvas.getByTestId("crt-glass")).toBeVisible();
    await expect(context.canvasElement.querySelector("img")).toBeNull();
  },
};

export const CrtPowerOn: Story = {
  args: { variant: "crt" },
  play: async (context) => {
    await leavesTheGame(context);
    await expect(context.canvas.queryByTestId("crt-glass")).toBeNull();
  },
};

/** A game still on a black boot screen opens without the glow. */
export const CrtPowerOnBlackPicture: Story = {
  args: { isPictureBlack: () => true, variant: "crt" },
  play: async (context) => {
    const glow = context.canvas.getByTestId("launch-glow");
    await waitFor(() => expect(glow).not.toBeVisible());
    await leavesTheGame(context);
  },
};

export const HandheldCrossfade: Story = { args: { variant: "crossfade" }, play: leavesTheGame };

export const ReducedMotion: Story = { args: { variant: "fade" }, play: leavesTheGame };

const onLanded = fn();
const onStarted = fn();

export const ArtFlight: Story = {
  args: { variant: "crossfade" },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(onLanded).toHaveBeenCalledOnce(), { timeout: 2000 });
    await expect(onStarted).toHaveBeenCalledOnce();
    const screen = canvasElement.querySelector("[data-testid=launch-flight]");
    const landed = screen?.getBoundingClientRect();
    const origin = screen?.parentElement?.getBoundingClientRect();
    await expect(landed?.width).toBeCloseTo(TO.width);
    await expect(landed?.height).toBeCloseTo(TO.height);
    await expect((landed?.x ?? 0) - (origin?.x ?? 0)).toBeCloseTo(TO.x);
  },
  render: ({ coverArt, title, variant }) => {
    onLanded.mockClear();
    onStarted.mockClear();
    return (
      <div className="relative bg-neutral-800" style={{ height: 540, width: 900 }}>
        <LaunchFlight
          coverArt={coverArt}
          from={FROM}
          landsAsGlass={variant === "crt"}
          onLanded={onLanded}
          onStarted={onStarted}
          title={title}
          to={TO}
        />
      </div>
    );
  },
};

export const ArtFlightWithoutArt: Story = {
  ...ArtFlight,
  args: { ...ArtFlight.args, coverArt: undefined },
};

/** The art under the glass, which is the last thing on the flight's screen. */
const flyingArt = (canvasElement: HTMLElement) =>
  canvasElement.querySelector("[data-testid=launch-flight]")?.lastElementChild as HTMLElement;

/** Tall art keeps its proportions, and lands whole in the middle of the screen. */
export const TallArtFlight: Story = {
  ...ArtFlight,
  args: { ...ArtFlight.args, coverArt: TALL_ART },
  play: async (context) => {
    await ArtFlight.play?.(context);
    const { height, width, x } = flyingArt(context.canvasElement).getBoundingClientRect();
    const screen = context.canvas.getByTestId("launch-flight").getBoundingClientRect();
    await expect(height).toBeCloseTo(TO.height);
    await expect(width / height).toBeCloseTo(2 / 3);
    await expect(x - screen.x).toBeCloseTo((TO.width - width) / 2);
  },
};

/** On CRT systems only dark glass is left by the time the art lands. */
export const ArtFlightToGlass: Story = {
  ...ArtFlight,
  args: { ...ArtFlight.args, variant: "crt" },
  play: async (context) => {
    await ArtFlight.play?.(context);
    await expect(context.canvas.getByTestId("crt-glass")).toBeVisible();
    await expect(getComputedStyle(flyingArt(context.canvasElement)).opacity).toBe("0");
  },
};

export const TallArtFlightToGlass: Story = {
  ...ArtFlightToGlass,
  args: { ...ArtFlightToGlass.args, coverArt: TALL_ART },
};
