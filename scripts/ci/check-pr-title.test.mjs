import { describe, expect, it } from "vitest";
import { validatePrTitle } from "./check-pr-title.mjs";

describe("validatePrTitle", () => {
  it("accepts conventional commits with or without scope, including breaking marks", () => {
    expect(validatePrTitle("feat(terminal): 多会话分屏").ok).toBe(true);
    expect(validatePrTitle("fix(ci)!: 补齐 rust-toolchain 输入").ok).toBe(true);
    expect(validatePrTitle("docs: 更新贡献者规范").ok).toBe(true);
    expect(validatePrTitle("chore(deps): bump russh").ok).toBe(true);
  });

  it("rejects titles that only insiders could satisfy or that carry no type", () => {
    expect(validatePrTitle("[M0][PRD-M0-008] ci: Edge desktop 补 checkout").ok).toBe(false);
    expect(validatePrTitle("Edge desktop 补 checkout").ok).toBe(false);
    expect(validatePrTitle("feature(gui): wrong type name").ok).toBe(false);
    expect(validatePrTitle("fix(CI): uppercase scope").ok).toBe(false);
    expect(validatePrTitle("").ok).toBe(false);
  });

  it("accepts the titles dependency bots actually open (first CI: 5 Dependabot PRs failed here)", () => {
    expect(validatePrTitle("chore(deps): bump base64 from 0.22.1 to 0.23.1 in /src-tauri").ok).toBe(true);
    expect(validatePrTitle("chore(deps-dev): bump @types/node from 22.15.30 to 26.6.12").ok).toBe(true);
    expect(validatePrTitle("ci: bump the github_actions group with 2 updates").ok).toBe(true);
  });

  it("rejects titles longer than 72 characters", () => {
    expect(validatePrTitle(`fix(ci): ${"很".repeat(70)}`).ok).toBe(false);
  });
});
