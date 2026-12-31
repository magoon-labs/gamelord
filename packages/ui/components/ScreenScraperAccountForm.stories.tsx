import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { ScreenScraperAccountForm } from "./ScreenScraperAccountForm";

const meta = {
  args: { error: null, isConnecting: false, onConnect: fn() },
  component: ScreenScraperAccountForm,
  decorators: [
    (Story) => (
      <div className="w-[420px] rounded-md border bg-background p-6">
        <Story />
      </div>
    ),
  ],
  parameters: { layout: "centered" },
  tags: ["autodocs"],
  title: "Components/ScreenScraperAccountForm",
} satisfies Meta<typeof ScreenScraperAccountForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("link", { name: /Create one/ })).toHaveAttribute(
      "target",
      "_blank",
    );

    const connect = canvas.getByRole("button", { name: "Connect" });
    await expect(connect).toBeDisabled();
    await userEvent.type(canvas.getByLabelText("Username"), " player ");
    await expect(connect).toBeDisabled();

    // The password is sent exactly as typed; stray spaces around the name are not.
    await userEvent.type(canvas.getByLabelText("Password"), " p&ss {Enter}");
    await expect(args.onConnect).toHaveBeenCalledExactlyOnceWith("player", " p&ss ");
  },
};

export const Connecting: Story = {
  args: { isConnecting: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Checking..." })).toBeDisabled();
    await expect(canvas.getByLabelText("Username")).toBeDisabled();
    await expect(canvas.queryByText(/taking longer/)).toBeNull();
  },
};

export const SlowToAnswer: Story = {
  args: { isConnecting: true },
  play: async ({ canvasElement }) => {
    const notice = await within(canvasElement).findByText(/taking longer/, undefined, {
      timeout: 6000,
    });
    await waitFor(() => expect(notice).toBeVisible());
  },
};

export const WrongPassword: Story = {
  args: { error: "ScreenScraper didn't accept that username or password." },
  play: async ({ args, canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(args.error ?? "");
  },
};

export const ServiceBusy: Story = {
  args: {
    error:
      "ScreenScraper is busy right now, so your login couldn't be checked. Try again in a few minutes.",
  },
};

export const Offline: Story = {
  args: { error: "Couldn't reach ScreenScraper. Check your internet connection and try again." },
};
