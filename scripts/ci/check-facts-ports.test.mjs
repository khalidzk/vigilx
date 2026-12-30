import { describe, expect, it } from "vitest";
import { extractProgram, SS_SAMPLE, NETSTAT_SAMPLE } from "./check-facts-ports.mjs";

describe("facts ports extraction fixtures", () => {
  it("extracts the ss awk program from collect.sh (same source, no copy)", () => {
    const program = extractProgram("ss");
    expect(program).toContain("users:");
    expect(program).toContain("ports:%s=%s");
  });

  it("extracts the netstat awk program with header skip", () => {
    const program = extractProgram("netstat");
    expect(program).toContain("NR > 2");
    expect(program).toContain("$NF");
  });

  it("samples cover the drift cases: ss peer column, non-root, udp; netstat udp without state", () => {
    expect(SS_SAMPLE).toContain("*:*");
    expect(SS_SAMPLE).toContain("0.0.0.0:22 0.0.0.0:*");
    expect(SS_SAMPLE).toContain("udp UNCONN");
    expect(NETSTAT_SAMPLE).toContain("99/dhcpcd");
  });
});
