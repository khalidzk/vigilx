import { describe, expect, it } from "vitest";
import { contrastRatio, validateThemeContrast, buildTokensCss } from "./build-tokens.mjs";

describe("build-tokens", () => {
  it("computes WCAG contrast ratios correctly", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(contrastRatio("#777777", "#777777")).toBe(1);
  });

  it("fails themes whose text contrast is below 4.5", () => {
    const primitive = { "color-slate-50": "#ffffff" };
    const bad = { "text-primary": "#cccccc", "text-muted": "#dddddd", accent: "#eeeeee", "status-success": "#eeeeee", "status-warn": "#eeeeee", "status-danger": "#eeeeee", "surface-0": "#ffffff", "surface-panel": "#ffffff", "surface-panel2": "#ffffff", "surface-hover": "#ffffff", "border-subtle": "#ffffff" };
    const failures = validateThemeContrast({ ...primitive, ...bad });
    expect(failures.some((f) => f.includes("text-primary"))).toBe(true);
  });

  it("emits :root and per-theme blocks with resolved references", () => {
    const theme = { surface: { "0": { "$value": "{color.slate.950}" } }, accent: { "$value": "{color.blue.500}" } };
    const css = buildTokensCss(
      { color: { slate: { "950": { "$value": "#0b1220" } }, blue: { "500": { "$value": "#3b82f6" } } } },
      { dark: theme, light: theme },
    );
    expect(css).toContain("--color-slate-950: #0b1220;");
    expect(css).toContain("--surface-0: #0b1220;");
    expect(css).toContain("--accent: #3b82f6;");
    expect(css).toContain('[data-theme="light"]');
  });
});
