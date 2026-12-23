import { describe, expect, it } from "vitest";
import { buildInstallSection, buildNotes } from "./release-notes.mjs";

const assets = [
  "VigilX_0.1.12_x64-setup.exe",
  "VigilX_0.1.12_x64-setup.exe.sig",
  "VigilX_0.1.12_aarch64.dmg",
  "VigilX_0.1.12_amd64.deb",
  "VigilX_0.1.12_amd64.AppImage",
  "VigilX_0.1.12_aarch64.app.tar.gz",
  "VigilX_0.1.12_aarch64.app.tar.gz.sig",
  "SHA256SUMS.txt",
];

describe("release-notes", () => {
  it("lists only installable platform assets with download urls", () => {
    const section = buildInstallSection(assets, { repo: "khalidzk/vigilx", tag: "v0.1.12" });
    expect(section).toContain("Windows x64（安装器）: [VigilX_0.1.12_x64-setup.exe](https://github.com/khalidzk/vigilx/releases/download/v0.1.12/VigilX_0.1.12_x64-setup.exe)");
    expect(section).toContain("macOS Apple Silicon: [VigilX_0.1.12_aarch64.dmg]");
    expect(section).toContain("Linux（deb）");
    expect(section).not.toContain(".sig");
    expect(section).not.toContain("SHA256SUMS.txt");
  });

  it("assembles highlights, install section, generated notes and channel footer", () => {
    const notes = buildNotes({
      version: "0.1.12",
      tag: "v0.1.12",
      repo: "khalidzk/vigilx",
      assets,
      highlights: "## 亮点\n\n- xterm 回显",
      generatedNotes: "## What's Changed\n\n- something #12",
    });
    expect(notes).toContain("# VigilX v0.1.12");
    expect(notes).toContain("## 亮点");
    expect(notes).toContain("## What's Changed");
    expect(notes).toContain("channels/stable.json");
  });
});
