import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";
import { LinkLaunchDialog } from "./LinkLaunchDialog";

const meta: Meta<typeof LinkLaunchDialog> = {
  component: LinkLaunchDialog,
  parameters: {
    layout: "centered",
  },
  tags: ["autodocs"],
  title: "Components/LinkLaunchDialog",
  args: {
    launch: { gameTitle: "Super Mario Bros. 3", runningGameTitles: [] },
    onCancel: fn(),
    onLaunch: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof LinkLaunchDialog>;

export const Default: Story = {
  play: async ({ args }) => {
    const dialog = await screen.findByRole("alertdialog");
    await expect(dialog).toHaveTextContent("A link wants to launch Super Mario Bros. 3.");
    await expect(dialog).not.toHaveTextContent("will be closed");
    await expect(args.onLaunch).not.toHaveBeenCalled();
  },
};

export const GameRunning: Story = {
  args: {
    launch: { gameTitle: "Super Mario Bros. 3", runningGameTitles: ["Chrono Trigger"] },
  },
  play: async () => {
    await expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Chrono Trigger is running and will be closed.",
    );
  },
};

export const SeveralGamesRunning: Story = {
  args: {
    launch: {
      gameTitle: "Super Mario Bros. 3",
      runningGameTitles: ["Chrono Trigger", "Panel de Pon"],
    },
  },
  play: async () => {
    await expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "The 2 games that are running will be closed.",
    );
  },
};

export const LongTitle: Story = {
  args: {
    launch: {
      gameTitle: "The Legend of Zelda: A Link to the Past — Four Swords Anniversary Edition",
      runningGameTitles: ["Castlevania: Symphony of the Night — Limited Collector's Edition"],
    },
  },
};

export const LaunchClicked: Story = {
  play: async ({ args }) => {
    await userEvent.click(await screen.findByRole("button", { name: "Launch" }));
    await expect(args.onLaunch).toHaveBeenCalledOnce();
    await expect(args.onCancel).not.toHaveBeenCalled();
  },
};

/** A key pressed just as the dialog appears must not launch the game. */
export const EnterCancels: Story = {
  play: async ({ args }) => {
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    await userEvent.keyboard("{Enter}");
    await expect(args.onCancel).toHaveBeenCalledOnce();
    await expect(args.onLaunch).not.toHaveBeenCalled();
  },
};

export const EscapeCancels: Story = {
  play: async ({ args }) => {
    await screen.findByRole("alertdialog");
    await userEvent.keyboard("{Escape}");
    await expect(args.onCancel).toHaveBeenCalledOnce();
    await expect(args.onLaunch).not.toHaveBeenCalled();
  },
};
