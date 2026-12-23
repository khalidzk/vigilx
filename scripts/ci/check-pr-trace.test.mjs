import { describe, expect, it } from "vitest";
import { validatePrTrace } from "./check-pr-trace.mjs";

const featureBody = "实现 PRD-M0-008 的 CI 首跑\n\n| PRD-M0-008 | specs/0001 §3.5 | plan §3 | test | code | verification |";
const harmBody = "- [x] 已逐项核对「先查伤害」清单，本 PR 不改 .github/、不加依赖 / 遥测 / 凭据访问 / 二进制";

describe("validatePrTrace", () => {
  it("requires a PRD id from feat PRs but not from fix / ci / docs / chore", () => {
    expect(validatePrTrace({ title: "feat(terminal): 多会话分屏", body: featureBody, association: "OWNER" }).ok).toBe(true);
    expect(validatePrTrace({ title: "feat(terminal): 多会话分屏", body: "新功能但没写需求", association: "OWNER" }).ok).toBe(false);
    expect(validatePrTrace({ title: "fix(ci): Edge 上传用 find -type f", body: "修了一下", association: "MEMBER" }).ok).toBe(true);
    expect(validatePrTrace({ title: "docs: 更新贡献者规范", body: "更新了", association: "MEMBER" }).ok).toBe(true);
    expect(validatePrTrace({ title: "chore(deps): bump russh", body: "升级了", association: "OWNER" }).ok).toBe(true);
  });

  it("accepts an internal feat PR that names a PRD id without a full table (table is recommended, not required)", () => {
    const r = validatePrTrace({ title: "feat(terminal): 多会话分屏", body: "实现 PRD-M0-008", association: "OWNER" });
    expect(r.ok).toBe(true);
    expect(r.reason).toContain("建议补追溯表");
  });

  it("asks outside contributors for the harm checklist regardless of type", () => {
    expect(validatePrTrace({ title: "fix(terminal): resize keeps the prompt", body: harmBody, association: "NONE" }).ok).toBe(true);
    expect(validatePrTrace({ title: "fix(terminal): resize keeps the prompt", body: "修好了", association: "FIRST_TIME_CONTRIBUTOR" }).ok).toBe(false);
    expect(validatePrTrace({ title: "feat(gui): new page", body: featureBody, association: "CONTRIBUTOR" }).ok).toBe(false);
  });

  it("exempts dependency bots", () => {
    expect(validatePrTrace({ title: "chore(deps-dev): bump typescript", body: "", association: "CONTRIBUTOR", labels: ["dependencies"] }).ok).toBe(true);
  });
});