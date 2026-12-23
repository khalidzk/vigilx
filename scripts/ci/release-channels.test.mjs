import { describe, expect, it } from "vitest";
import { buildChannelManifest } from "./release-channels.mjs";

const artifacts = [
  { platform: "windows-x86_64", file: "VigilX_0.1.12_x64-setup.exe", signature: "RWQwZW..." },
  { platform: "darwin-aarch64", file: "VigilX_0.1.12_aarch64.app.tar.gz", signature: "RWQwZ..." },
  { platform: "linux-x86_64", file: "VigilX_0.1.12_amd64.AppImage.tar.gz", signature: "RWQx..." },
];

describe("buildChannelManifest", () => {
  it("builds the tauri updater manifest with signatures", () => {
    const manifest = buildChannelManifest({
      version: "0.1.12",
      tag: "v0.1.12",
      repo: "khalidzk/vigilx",
      notes: "VigilX v0.1.12",
      pubDate: "2026-12-22T12:00:00Z",
      artifacts,
    });
    expect(manifest.version).toBe("0.1.12");
    expect(manifest.platforms["windows-x86_64"].url).toContain("/releases/download/v0.1.12/");
    expect(manifest.platforms["darwin-aarch64"].signature).toBeTruthy();
    expect(Object.keys(manifest.platforms)).toHaveLength(3);
  });

  it("refuses unsigned artifacts and unknown platforms", () => {
    expect(() => buildChannelManifest({ version: "1", tag: "t", repo: "r", pubDate: "x", artifacts: [{ platform: "windows-x86_64", file: "a.exe", signature: "" }] }))
      .toThrow(/缺少签名/);
    expect(() => buildChannelManifest({ version: "1", tag: "t", repo: "r", pubDate: "x", artifacts: [{ platform: "ios-arm64", file: "a", signature: "s" }] }))
      .toThrow(/非法 platform/);
  });
});
