import { describe, expect, it } from "vitest";
import { evaluatePreflight } from "./pr-preflight-core.mjs";

const dependabot = {
  title: "chore(deps-dev): bump typescript from 5.9.3 to 6.0.3",
  body: "",
  association: "CONTRIBUTOR",
  labels: ["dependencies", "javascript"],
  changedFiles: ["package.json", "pnpm-lock.yaml"],
};

describe("evaluatePreflight", () => {
  it("lets dependency bots through without a PRD trace", () => {
    expect(evaluatePreflight(dependabot).ok).toBe(true);
  });

  it("catches the three hygiene failures we hit in the first CI runs, locally", () => {
    const missingLabel = evaluatePreflight({
      title: "fix(release): Edge desktop 补 checkout",
      body: "| PRD-M0-008 | specs/0001 | plan | test | code | verification |",
      association: "OWNER",
      labels: ["ci"],
      changedFiles: [".github/workflows/release-edge.yml"],
    });
    expect(missingLabel.failures.map((failure) => failure.gate)).toEqual(["security-review"]);

    const insiderTitle = evaluatePreflight({
      title: "[M0][PRD-M0-008] ci: Edge desktop 补 checkout",
      body: "| PRD-M0-008 | specs/0001 | plan | test | code | verification |",
      association: "OWNER",
      labels: ["security-reviewed"],
      changedFiles: ["README.md"],
    });
    expect(insiderTitle.failures.map((failure) => failure.gate)).toEqual(["pr-title"]);

    const outsideWithoutChecklist = evaluatePreflight({
      title: "fix(terminal): resize keeps the prompt",
      body: "修好了",
      association: "NONE",
      labels: [],
      changedFiles: ["src/components/Terminal/TerminalPane.tsx"],
    });
    expect(outsideWithoutChecklist.failures.map((failure) => failure.gate)).toEqual(["pr-trace"]);
  });
});
