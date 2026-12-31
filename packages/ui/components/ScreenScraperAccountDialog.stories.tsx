import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, userEvent } from "storybook/test";
import { ScreenScraperAccountDialog } from "./ScreenScraperAccountDialog";

const meta = {
  args: { error: null, isConnecting: false, onClose: fn(), onConnect: fn(), open: true },
  component: ScreenScraperAccountDialog,
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  title: "Components/ScreenScraperAccountDialog",
} satisfies Meta<typeof ScreenScraperAccountDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {
  play: async ({ args }) => {
    await screen.findByRole("dialog", { name: "Connect ScreenScraper" });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

export const EscapeCloses: Story = {
  play: async ({ args }) => {
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

/** A slow check must never trap the user in the dialog. */
export const CanCancelWhileConnecting: Story = {
  args: { isConnecting: true },
  play: async ({ args }) => {
    await screen.findByRole("dialog");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(args.onClose).toHaveBeenCalledOnce();
  },
};

export const WithError: Story = {
  args: {
    error:
      "ScreenScraper is busy right now, so your login couldn't be checked. Try again in a few minutes.",
  },
  play: async () => {
    await expect(await screen.findByRole("alert")).toHaveTextContent(/busy right now/);
  },
};

export const Closed: Story = {
  args: { open: false },
  play: async () => {
    await expect(screen.queryByRole("dialog")).toBeNull();
  },
};
