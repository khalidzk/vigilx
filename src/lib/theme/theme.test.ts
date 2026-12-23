import { describe, expect, it, vi } from "vitest";
import { createSignal, flush } from "solid-js";
import { createThemeController, resolveTheme } from "./theme";

describe("theme", () => {
  it("resolves auto by the system preference", () => {
    expect(resolveTheme("auto", true)).toBe("light");
    expect(resolveTheme("auto", false)).toBe("dark");
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("dark", true)).toBe("dark");
  });

  it("applies every mode change and tracks the system preference", () => {
    const [prefersLight, setPrefersLight] = createSignal(false);
    const apply = vi.fn();
    const controller = createThemeController("auto", apply, prefersLight);
    flush();
    expect(controller.resolved()).toBe("dark");
    controller.setMode("light");
    flush();
    expect(apply).toHaveBeenLastCalledWith("light");
    setPrefersLight(true);
    controller.setMode("auto");
    flush();
    expect(controller.resolved()).toBe("light");
    expect(apply).toHaveBeenCalledTimes(3);
  });
});
