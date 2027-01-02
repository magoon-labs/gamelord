import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { ExperimentalSettings } from "./ExperimentalSettings";

// Made-up features, so the stories don't depend on which flags exist.
const meta = {
  title: "Components/ExperimentalSettings",
  component: ExperimentalSettings,
  parameters: {
    layout: "centered",
  },
  tags: ["autodocs"],
  args: {
    features: [
      {
        id: "sampleLibrary",
        name: "Sample library feature",
        description: "Changes something in the library right away",
        enabled: false,
      },
      {
        id: "sampleGame",
        name: "Sample game feature",
        description: "Changes something in the emulator",
        enabled: true,
        appliesOnNextLaunch: true,
      },
    ],
    onChange: fn(),
  },
  decorators: [
    (Story) => (
      <div style={{ width: 420 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ExperimentalSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const library = canvas.getByRole("switch", { name: "Sample library feature" });
    const game = canvas.getByRole("switch", { name: "Sample game feature" });

    await expect(library).not.toBeChecked();
    await expect(game).toBeChecked();
    await expect(library).not.toHaveAccessibleDescription(/next time you launch/);
    await expect(game).toHaveAccessibleDescription(/Applies the next time you launch a game/);
  },
};

export const Toggling: Story = {
  render: function Render(args) {
    const [features, setFeatures] = React.useState(args.features);
    return (
      <ExperimentalSettings
        features={features}
        onChange={(id, enabled) => {
          args.onChange(id, enabled);
          setFeatures(features.map((f) => (f.id === id ? { ...f, enabled } : f)));
        }}
      />
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const library = canvas.getByRole("switch", { name: "Sample library feature" });

    await userEvent.click(library);
    await expect(args.onChange).toHaveBeenCalledWith("sampleLibrary", true);
    await expect(library).toBeChecked();
    await expect(canvas.getByRole("switch", { name: "Sample game feature" })).toBeChecked();

    await userEvent.keyboard(" ");
    await expect(args.onChange).toHaveBeenLastCalledWith("sampleLibrary", false);
    await expect(library).not.toBeChecked();
  },
};

export const SaveFailed: Story = {
  args: { error: "Couldn't save that change. Try again." },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(
      "Couldn't save that change",
    );
  },
};
