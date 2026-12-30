import { describe, expect, it } from "vitest";
import { requiresApproval, toolSide } from "./tools";
import type { ToolSpec } from "../ipc/bindings/ToolSpec";

describe("ai tools metadata", () => {
  it("routes screen and host selection to the UI side, everything else to host", () => {
    expect(toolSide("terminal.screen.read")).toBe("ui");
    expect(toolSide("hosts.select")).toBe("ui");
    for (const name of ["host.facts.get", "monitor.snapshot", "logs.tail", "shell.exec", "sftp.read", "sftp.write"]) {
      expect(toolSide(name)).toBe("host");
    }
  });

  it("flags approval risk only for mutating tools", () => {
    const spec = (risk: ToolSpec["risk"]): ToolSpec => ({
      name: "x",
      description: "",
      risk,
      parameters: {},
    });
    expect(requiresApproval(spec("approval"))).toBe(true);
    expect(requiresApproval(spec("readOnly"))).toBe(false);
  });
});
