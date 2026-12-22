import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ResumeGameDialog } from "./ResumeGameDialog";

function renderDialog() {
  const props = {
    gameTitle: "Super Mario Bros. 3",
    onCancel: vi.fn(),
    onResume: vi.fn(),
    onStartFresh: vi.fn(),
    open: true,
  };
  const result = render(<ResumeGameDialog {...props} />);
  return { ...result, props };
}

describe("ResumeGameDialog", () => {
  it("calls only onCancel, once, when Escape is pressed", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    await user.keyboard("{Escape}");

    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onResume).not.toHaveBeenCalled();
    expect(props.onStartFresh).not.toHaveBeenCalled();
  });

  it("calls only onCancel, once, when Cancel is clicked", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(props.onCancel).toHaveBeenCalledTimes(1);
    expect(props.onResume).not.toHaveBeenCalled();
    expect(props.onStartFresh).not.toHaveBeenCalled();
  });

  it("calls only onResume, once, when Resume is clicked", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    await user.click(screen.getByRole("button", { name: "Resume" }));

    expect(props.onResume).toHaveBeenCalledTimes(1);
    expect(props.onResume).toHaveBeenCalledWith(false);
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it("ignores Escape while the close animation plays", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderDialog();

    rerender(<ResumeGameDialog {...props} open={false} />);
    expect(screen.getByText("Resume Game?")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    expect(props.onCancel).not.toHaveBeenCalled();
  });
});
