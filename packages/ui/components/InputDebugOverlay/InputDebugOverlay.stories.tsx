import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { STANDARD_GAMEPAD_MAPPING } from "../../gamepad/mappings";
import { getButtonLabel } from "../ControllerConfig";
import { InputDebugOverlay, type DebugController } from "./InputDebugOverlay";

/** A controller with the given button values, by Gamepad API index. */
function controller(
  index: number,
  values: Record<number, number> = {},
  overrides: Partial<DebugController> = {},
): DebugController {
  return {
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => {
      const retroId = STANDARD_GAMEPAD_MAPPING[i];
      const value = values[i] ?? 0;
      return {
        gameButton: typeof retroId === "number" ? getButtonLabel(retroId, "generic") : null,
        pressed: value > 0,
        value,
      };
    }),
    index,
    mapping: "standard",
    name: "Xbox Wireless Controller",
    player: index + 1,
    ...overrides,
  };
}

const meta: Meta<typeof InputDebugOverlay> = {
  args: {
    controllers: [],
    coreId: "fceumm",
    isPaused: false,
    keys: [],
    speedMultiplier: 1,
    system: "Nintendo Entertainment System",
  },
  component: InputDebugOverlay,
  decorators: [
    (Story) => (
      <div style={{ background: "#2b5a8c", minHeight: "100vh", padding: 16 }}>
        <Story />
      </div>
    ),
  ],
  parameters: { layout: "fullscreen" },
  tags: ["autodocs"],
  title: "Components/InputDebugOverlay",
};

export default meta;
type Story = StoryObj<typeof InputDebugOverlay>;

export const NoController: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("fceumm · Playing")).toBeVisible();
    await expect(canvas.getByText("No keys pressed")).toBeVisible();
    await expect(canvas.getByText(/None found/)).toBeVisible();

    // Clicks must reach the game window, and focus must stay out of the overlay.
    const overlay = canvas.getByRole("region", { name: "Input debug" });
    await expect(getComputedStyle(overlay).pointerEvents).toBe("none");
    await expect(overlay.querySelector("a, button, input, [tabindex]")).toBeNull();
  },
};

export const KeysPressed: Story = {
  args: {
    keys: [
      { code: "ArrowRight", gameButton: "D-Pad Right" },
      { code: "KeyX", gameButton: "B" },
      { code: "KeyP", gameButton: null },
    ],
    speedMultiplier: 2,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("fceumm · Fast-forward 2x")).toBeVisible();
    const items = within(canvas.getByRole("list", { name: "Pressed keys" })).getAllByRole(
      "listitem",
    );
    await expect(items.map((item) => item.textContent)).toEqual([
      "ArrowRight → D-Pad Right",
      "KeyX → B",
      "KeyP → not mapped",
    ]);
  },
};

export const OneController: Story = {
  args: {
    controllers: [controller(0, { 0: 1, 7: 0.42, 16: 1 }, { axes: [-0.5, 0.25, 0, 1] })],
  },
  play: async ({ canvasElement }) => {
    const pad = within(within(canvasElement).getByRole("region", { name: "Controller 1" }));
    await expect(pad.getByText("Player 1 · Standard layout")).toBeVisible();
    const buttons = within(pad.getByRole("list", { name: "Buttons" })).getAllByRole("listitem");
    await expect(buttons).toHaveLength(17);
    await expect(buttons[0]).toHaveTextContent("01");
    await expect(buttons[7]).toHaveTextContent("7.42");
    await expect(pad.getByRole("list", { name: "Axes" })).toHaveTextContent(
      "LX-0.50LY0.25RX0.00RY1.00",
    );
    await expect(pad.getByText("0 → B")).toBeVisible();
    await expect(pad.getByText("7 → R2")).toBeVisible();
    await expect(pad.getByText("16 → not mapped")).toBeVisible();
  },
};

/** Players 1 and 2, a third controller games don't use, and one with an unknown layout. */
export const SeveralControllers: Story = {
  args: {
    controllers: [
      controller(0, { 12: 1 }),
      controller(1, { 1: 1 }, { mapping: "remapped", name: "DualSense Wireless Controller" }),
      controller(2, {}, { player: null }),
      controller(
        3,
        {},
        {
          axes: [0, 0],
          buttons: Array.from({ length: 10 }, () => ({
            gameButton: null,
            pressed: false,
            value: 0,
          })),
          mapping: "unsupported",
          name: "USB Gamepad",
          player: null,
        },
      ),
    ],
    isPaused: true,
    speedMultiplier: 2,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("fceumm · Paused")).toBeVisible();
    await expect(canvas.getByText("Player 2 · Standard layout, remapped")).toBeVisible();
    await expect(canvas.getByText("Not used · Standard layout")).toBeVisible();
    await expect(canvas.getByText("Not used · Unknown layout")).toBeVisible();
  },
};
