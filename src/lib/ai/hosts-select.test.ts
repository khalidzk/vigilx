import { describe, expect, it } from "vitest";
import { selectHosts } from "./hosts-select";
import type { HostRecord } from "../hosts/model";

function host(id: string, name: string, address: string): HostRecord {
  return {
    id, name, address, port: 22, user: "root",
    groupId: "g1", authKind: "key", credentialRef: null, keyPath: null,
    jumpHostId: null, proxyKind: null, proxyAddress: null, proxyPort: null, sortOrder: 0,
  };
}

const hosts = [host("1", "web-1", "10.0.0.1"), host("2", "db-prod", "10.0.0.2"), host("3", "db-stage", "192.168.1.2")];

describe("selectHosts", () => {
  it("returns all hosts when query is empty", () => {
    expect(selectHosts(hosts)).toHaveLength(3);
    expect(selectHosts(hosts, "")).toHaveLength(3);
    expect(selectHosts(hosts, "  ")).toHaveLength(3);
  });

  it("matches name case-insensitively", () => {
    expect(selectHosts(hosts, "DB").map((h) => h.id)).toEqual(["2", "3"]);
  });

  it("matches address", () => {
    expect(selectHosts(hosts, "192.168").map((h) => h.id)).toEqual(["3"]);
  });

  it("returns empty for no match and bounds results to 32", () => {
    expect(selectHosts(hosts, "no-such")).toEqual([]);
    const many = Array.from({ length: 40 }, (_, index) => host(String(index), `node-${index}`, `10.0.1.${index}`));
    expect(selectHosts(many)).toHaveLength(32);
  });
});
