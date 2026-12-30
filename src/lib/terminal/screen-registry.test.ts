import { describe, expect, it } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { readScreen, registerTerminal, unregisterTerminal } from "./screen-registry";

function fakeTerminal(lines: string[]): Terminal {
  const buffer = {
    active: {
      length: lines.length,
      getLine: (index: number) => {
        const text = lines[index];
        if (text === undefined) return undefined;
        return { translateToString: () => text };
      },
    },
  };
  return { buffer } as unknown as Terminal;
}

describe("screen registry", () => {
  it("returns null when no terminal is registered for the session", () => {
    expect(readScreen("missing", 10)).toBeNull();
  });

  it("reads the last N lines from the registered terminal, trimming trailing blanks", () => {
    const terminal = fakeTerminal(["$ uptime", " 12:00  up 3 days", "", ""]);
    registerTerminal("s-1", terminal);
    expect(readScreen("s-1", 10)).toBe("$ uptime\n 12:00  up 3 days");
    expect(readScreen("s-1", 1)).toBe(" 12:00  up 3 days");
    unregisterTerminal("s-1");
  });

  it("bounds lines to 1..2000 and tolerates disposed terminals", () => {
    registerTerminal("s-2", fakeTerminal(["a", "b", "c"]));
    expect(readScreen("s-2", 0)).toBe("c");
    expect(readScreen("s-2", 5000)).toBe("a\nb\nc");
    const broken = {
      buffer: {
        active: {
          length: 2,
          getLine: () => {
            throw new Error("disposed");
          },
        },
      },
    } as unknown as Terminal;
    registerTerminal("s-3", broken);
    expect(readScreen("s-3", 5)).toBeNull();
    unregisterTerminal("s-2");
    unregisterTerminal("s-3");
  });

  it("re-registering the same session replaces the previous terminal", () => {
    registerTerminal("s-4", fakeTerminal(["old"]));
    registerTerminal("s-4", fakeTerminal(["new"]));
    expect(readScreen("s-4", 5)).toBe("new");
    unregisterTerminal("s-4");
    expect(readScreen("s-4", 5)).toBeNull();
  });
});
