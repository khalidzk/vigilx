import { describe, expect, it } from "vitest";
import { validateUpdaterConfig } from "./check-updater-config.mjs";

// minisign 公钥文件 = 注释行 + RW 开头的密钥行；tauri.conf.json 里存的是该文件的 base64。
const key = Buffer.from("untrusted comment: minisign public key: DEADBEEF\nRWTtU8vSx7LV3vV3m1n0f5Nfmn2X3LUom7buv8o7RpVsDdGHCqvnJzUV\n").toString("base64");

describe("validateUpdaterConfig", () => {
  it("accepts a configured updater with channels endpoints", () => {
    const violations = validateUpdaterConfig({
      plugins: { updater: { pubkey: key, endpoints: ["https://raw.githubusercontent.com/khalidzk/vigilx/channels/daily.json"] } },
    });
    expect(violations).toEqual([]);
  });

  it("fails on empty pubkey (unsigned updates are forbidden)", () => {
    const violations = validateUpdaterConfig({
      plugins: { updater: { pubkey: "", endpoints: ["https://raw.githubusercontent.com/khalidzk/vigilx/channels/daily.json"] } },
    });
    expect(violations[0]).toContain("pubkey 为空");
  });

  it("fails on non-channels endpoints and malformed keys", () => {
    const violations = validateUpdaterConfig({
      plugins: { updater: { pubkey: "not-base64!!", endpoints: ["https://example.com/update.json"] } },
    });
    expect(violations.some(v => v.includes("channels 分支"))).toBe(true);
    expect(violations.some(v => v.includes("minisign") || v.includes("base64"))).toBe(true);
  });
});
