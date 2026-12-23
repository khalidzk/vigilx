import { describe, expect, it } from "vitest";
import { isInternalPr, parseLabels, validatePrTrace } from "./check-pr-trace.mjs";

const internalBody = "## PRD 追溯表\n\n| PRD-M0-008 | specs/0001 §3.5 | plan §3 | test | code | verification |\n";
const harmBody = "- [x] 已逐项核对「先查伤害」清单，本 PR 不改 .github/、不加依赖 / 遥测 / 凭据访问 / 二进制";

describe("validatePrTrace", () => {
  it("requires a PRD trace table from maintainers and collaborators", () => {
    expect(validatePrTrace({ body: internalBody, association: "OWNER" })).toMatchObject({ ok: true, audience: "internal" });
    expect(validatePrTrace({ body: "just a fix", association: "MEMBER" })).toMatchObject({ ok: false, audience: "internal" });
    expect(validatePrTrace({ body: internalBody, association: "CONTRIBUTOR", labels: ["internal"] })).toMatchObject({ ok: true, audience: "internal" });
  });

  it("accepts an internal PR that names a PRD id without a full table (table is recommended, not required)", () => {
    const result = validatePrTrace({ body: "修复 PRD-M0-008 的 Edge 上传问题", association: "OWNER" });
    expect(result.ok).toBe(true);
    expect(result.reason).toContain("建议补追溯表");
  });

  it("asks outside contributors for the harm checklist instead of a local PRD id", () => {
    expect(validatePrTrace({ body: harmBody, association: "NONE" })).toMatchObject({ ok: true, audience: "external" });
    expect(validatePrTrace({ body: internalBody, association: "FIRST_TIME_CONTRIBUTOR" })).toMatchObject({ ok: false, audience: "external" });
    expect(validatePrTrace({ body: "- [ ] 已逐项核对「先查伤害」清单", association: "CONTRIBUTOR" }).ok).toBe(false);
  });

  it("exempts dependency bots and rejects empty bodies", () => {
    expect(validatePrTrace({ body: "", association: "CONTRIBUTOR", labels: ["dependencies"] })).toMatchObject({ ok: true, audience: "bot" });
    expect(validatePrTrace({ body: "", association: "OWNER" }).ok).toBe(false);
  });

  it("parses label lists case-insensitively", () => {
    expect(parseLabels("Feature\nInternal\n")).toEqual(["feature", "internal"]);
    expect(isInternalPr({ association: "none", labels: ["internal"] })).toBe(true);
    expect(isInternalPr({ association: "owner", labels: [] })).toBe(true);
  });
});
