import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, userEvent } from "storybook/test";
import { ResumeGameDialog } from "./ResumeGameDialog";

const meta: Meta<typeof ResumeGameDialog> = {
  component: ResumeGameDialog,
  parameters: {
    layout: "centered",
  },
  tags: ["autodocs"],
  title: "Components/ResumeGameDialog",
  args: {
    gameTitle: "Super Mario Bros. 3",
    onCancel: fn(),
    onResume: fn(),
    onStartFresh: fn(),
    open: true,
  },
};

export default meta;
type Story = StoryObj<typeof ResumeGameDialog>;

export const Default: Story = {};

export const LongTitle: Story = {
  args: {
    gameTitle: "The Legend of Zelda: A Link to the Past — Four Swords Anniversary Edition",
  },
};

export const EscapeCancels: Story = {
  play: async ({ args }) => {
    await screen.findByRole("alertdialog");
    await userEvent.keyboard("{Escape}");
    await expect(args.onCancel).toHaveBeenCalledOnce();
    await expect(args.onResume).not.toHaveBeenCalled();
    await expect(args.onStartFresh).not.toHaveBeenCalled();
  },
};
