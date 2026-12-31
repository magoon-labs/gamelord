import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { ArtworkSetupBanner } from "./ArtworkSetupBanner";

const meta = {
  args: { missingCount: 3, onDismiss: fn(), onSetUp: fn(), open: true },
  component: ArtworkSetupBanner,
  decorators: [
    (Story) => (
      <div className="w-[640px] overflow-hidden rounded-md border bg-background">
        <Story />
      </div>
    ),
  ],
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  title: "Components/ArtworkSetupBanner",
} satisfies Meta<typeof ArtworkSetupBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("3 games have no cover art.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Set up artwork" }));
    await expect(args.onSetUp).toHaveBeenCalledOnce();
    await expect(args.onDismiss).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "Don't show again" }));
    await expect(args.onDismiss).toHaveBeenCalledOnce();
  },
};

export const OneGame: Story = {
  args: { missingCount: 1 },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("1 game has no cover art.")).toBeVisible();
  },
};

export const Closed: Story = {
  args: { open: false },
  play: async ({ canvasElement }) => {
    // Collapsed: takes no space and can't be reached with the keyboard.
    const button = canvasElement.querySelector("button");
    await waitFor(() => expect(button).not.toBeVisible());
    await expect(canvasElement.querySelector("[inert]")?.getBoundingClientRect().height).toBe(0);
  },
};
