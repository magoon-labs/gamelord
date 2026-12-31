import React, { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, waitFor } from "storybook/test";
import { LaunchFlight } from "./LaunchFlight";
import { LaunchPowerOn, type LaunchPowerOnProps } from "./LaunchPowerOn";

const COVER_ART = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 420"><rect width="300" height="420" fill="#2b1d5c"/><circle cx="150" cy="170" r="90" fill="#ff8a3d"/><path d="M0 300L110 200L190 280L300 170V420H0Z" fill="#12b5a5"/></svg>',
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

export const HandheldCrossfade: Story = { args: { variant: "crossfade" }, play: leavesTheGame };

export const ReducedMotion: Story = { args: { variant: "fade" }, play: leavesTheGame };

const onLanded = fn();
const onStarted = fn();

export const ArtFlight: Story = {
  args: { variant: "crossfade" },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(onLanded).toHaveBeenCalledOnce(), { timeout: 2000 });
    await expect(onStarted).toHaveBeenCalledOnce();
    const art = canvasElement.querySelector("[data-flight] > div");
    const stage = canvasElement.querySelector("[data-flight]");
    const landed = art?.getBoundingClientRect();
    const origin = stage?.getBoundingClientRect();
    await expect(landed?.width).toBeCloseTo(TO.width);
    await expect(landed?.height).toBeCloseTo(TO.height);
    await expect((landed?.x ?? 0) - (origin?.x ?? 0)).toBeCloseTo(TO.x);
  },
  render: ({ coverArt, title, variant }) => {
    onLanded.mockClear();
    onStarted.mockClear();
    return (
      <div className="relative bg-neutral-800" data-flight style={{ height: 540, width: 900 }}>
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

/** On CRT systems the art has fully become dark glass by the time it lands. */
export const ArtFlightToGlass: Story = {
  ...ArtFlight,
  args: { ...ArtFlight.args, variant: "crt" },
  play: async (context) => {
    const glass = context.canvas.getByTestId("crt-glass");
    await expect(getComputedStyle(glass).opacity).toBe("0");
    await ArtFlight.play?.(context);
    await expect(getComputedStyle(glass).opacity).toBe("1");
  },
};
