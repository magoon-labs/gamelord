import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { ScreenScraperSettings } from "./ScreenScraperSettings";

const meta = {
  args: {
    error: null,
    isConnecting: false,
    onConnect: fn(),
    onDisconnect: fn(),
    showDeveloperHelp: false,
    status: "disconnected",
  },
  component: ScreenScraperSettings,
  decorators: [
    (Story) => (
      <div className="w-[460px] rounded-md border bg-background p-6">
        <Story />
      </div>
    ),
  ],
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  title: "Components/ScreenScraperSettings",
} satisfies Meta<typeof ScreenScraperSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Disconnected: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByLabelText("Username")).toBeVisible();
    // Nothing to cancel: the form is part of the page
    await expect(canvas.queryByRole("button", { name: "Cancel" })).toBeNull();
  },
};

export const Connected: Story = {
  args: { status: "connected" },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText("Account connected")).toBeVisible());
    await userEvent.click(canvas.getByRole("button", { name: "Disconnect" }));
    await expect(args.onDisconnect).toHaveBeenCalledOnce();
  },
};

export const Unavailable: Story = {
  args: { status: "unavailable" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/can't download cover art/)).toBeVisible();
    await expect(canvas.queryByText(/\.env/)).toBeNull();
    // Never ask for a login that can't work
    await expect(canvas.queryByLabelText("Password")).toBeNull();
  },
};

export const UnavailableInDevelopment: Story = {
  args: { showDeveloperHelp: true, status: "unavailable" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/\.env/)).toBeVisible();
  },
};
