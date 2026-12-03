import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { THEME } from "@excalidraw/excalidraw";

import { AppThemeToggle } from "./AppThemeToggle";

describe("AppThemeToggle", () => {
  it("switches from the default light theme to dark", () => {
    const onChange = vi.fn();

    render(<AppThemeToggle theme={THEME.LIGHT} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /dark mode/i }));

    expect(onChange).toHaveBeenCalledWith(THEME.DARK);
  });

  it("switches back to the light theme from dark", () => {
    const onChange = vi.fn();

    render(<AppThemeToggle theme={THEME.DARK} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: /light mode/i }));

    expect(onChange).toHaveBeenCalledWith(THEME.LIGHT);
  });
});

