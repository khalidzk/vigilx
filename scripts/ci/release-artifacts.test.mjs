import { describe, expect, it } from "vitest";
import { mapArtifacts } from "./release-artifacts.mjs";

const files = [
  "VigilX_0.1.12_x64-setup.exe",
  "VigilX_0.1.12_x64-setup.exe.sig",
  "VigilX_0.1.12_aarch64.app.tar.gz",
  "VigilX_0.1.12_aarch64.app.tar.gz.sig",
  "VigilX_0.1.12_amd64.AppImage.tar.gz",
  "VigilX_0.1.12_amd64.AppImage.tar.gz.sig",
  "VigilX_0.1.12_amd64.deb",
];

describe("mapArtifacts", () => {
  it("maps updater artifacts to platforms with their signatures", () => {
    const artifacts = mapArtifacts(files, (name) => `sig:${name}`);
    expect(artifacts.map((a) => a.platform)).toEqual(["windows-x86_64", "darwin-aarch64", "linux-x86_64"]);
    expect(artifacts[0].signature).toBe("sig:VigilX_0.1.12_x64-setup.exe.sig");
    expect(artifacts.some((a) => a.file.endsWith(".deb"))).toBe(false);
  });

  it("refuses to publish when a signature is missing", () => {
    expect(() => mapArtifacts(files.filter((f) => !f.endsWith(".exe.sig")), () => "x")).toThrow(/缺少签名文件/);
  });
});
