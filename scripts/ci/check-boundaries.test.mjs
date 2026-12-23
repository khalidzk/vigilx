import { describe, expect, it } from "vitest";
import { findViolations } from "./check-boundaries.mjs";

describe("findViolations", () => {
  it("allows clean platform services and app composition", () => {
    const violations = findViolations(
      ["src/lib/i18n/runtime.ts", "src/app/register-core-contributions.tsx"],
      {
        readFile: (file) =>
          file.includes("i18n")
            ? 'import { createContext } from "solid-js";'
            : 'import AppShell from "../components/AppShell/AppShell";',
      },
    );
    expect(violations).toEqual([]);
  });

  it("flags components importing tauri api directly", () => {
    const violations = findViolations(["src/components/Terminal/TerminalPane.tsx"], {
      readFile: () => 'import { invoke } from "@tauri-apps/api/core";',
    });
    expect(violations).toEqual([
      expect.objectContaining({ file: "src/components/Terminal/TerminalPane.tsx", specifier: "@tauri-apps/api/core" }),
    ]);
  });

  it("flags dynamic imports of tauri api from components", () => {
    const violations = findViolations(["src/components/Terminal/TerminalPane.tsx"], {
      readFile: () => 'const core = await import("@tauri-apps/api/core");',
    });
    expect(violations).toEqual([
      expect.objectContaining({ file: "src/components/Terminal/TerminalPane.tsx", specifier: "@tauri-apps/api/core" }),
    ]);
  });

  it("flags plugin layer reaching ipc and platform services reaching components", () => {
    const violations = findViolations(
      ["src/lib/plugins/host.ts", "src/lib/theme/theme.ts"],
      {
        readFile: (file) =>
          file.includes("plugins")
            ? 'import { invokeCommand } from "../../lib/ipc/client";'
            : 'import { Thing } from "../../components/Thing";',
      },
    );
    expect(violations).toHaveLength(2);
    expect(violations[0].specifier).toContain("lib/ipc/");
    expect(violations[1].specifier).toContain("components/");
  });
});
