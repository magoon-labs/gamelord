import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";
import { HdrCapabilityList } from "./HdrCapabilityList";

const meta = {
  title: "Components/HdrCapabilityList",
  component: HdrCapabilityList,
  parameters: {
    layout: "centered",
  },
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div style={{ width: 420 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof HdrCapabilityList>;

export default meta;
type Story = StoryObj<typeof meta>;

async function expectRows(canvasElement: HTMLElement, rows: Array<[string, string]>) {
  const canvas = within(canvasElement);
  const labels = canvas.getAllByRole("term").map((term) => term.textContent);
  const values = canvas.getAllByRole("definition").map((value) => value.textContent);
  await expect(labels.map((label, index) => [label, values[index]])).toEqual(rows);
}

export const AllSupported: Story = {
  args: { capabilities: { hdrDisplay: true, p3Gamut: true, floatBackbuffer: true } },
  play: async ({ canvasElement }) => {
    await expectRows(canvasElement, [
      ["HDR display", "Yes"],
      ["P3 color", "Yes"],
      ["Float backbuffer", "Yes"],
    ]);
    await expect(within(canvasElement).queryByText(/HDR needs/)).toBeNull();
  },
};

export const SdrDisplay: Story = {
  args: { capabilities: { hdrDisplay: false, p3Gamut: false, floatBackbuffer: true } },
  play: async ({ canvasElement }) => {
    await expectRows(canvasElement, [
      ["HDR display", "No"],
      ["P3 color", "No"],
      ["Float backbuffer", "Yes"],
    ]);
    await expect(
      within(canvasElement).getByText("HDR needs an HDR display and P3 color."),
    ).toBeVisible();
  },
};

export const Partial: Story = {
  args: { capabilities: { hdrDisplay: false, p3Gamut: true, floatBackbuffer: true } },
  play: async ({ canvasElement }) => {
    await expectRows(canvasElement, [
      ["HDR display", "No"],
      ["P3 color", "Yes"],
      ["Float backbuffer", "Yes"],
    ]);
    await expect(within(canvasElement).getByText("HDR needs an HDR display.")).toBeVisible();
  },
};
