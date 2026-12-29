import { describe, expect, it } from "vitest";
import { mapArtifacts } from "./release-artifacts.mjs";

const files = [
  "VigilX_0.1.12_x64-setup.exe",
  "VigilX_0.1.12_x64-setup.exe.sig",
  "VigilX_0.1.12_aarch64.app.tar.gz",
  "VigilX_0.1.12_aarch64.app.tar.gz.sig",
  "VigilX_0.1.12_amd64.AppImage",
  "VigilX_0.1.12_amd64.AppImage.sig",
  "VigilX_0.1.12_x64.app.tar.gz",
  "VigilX_0.1.12_x64.app.tar.gz.sig",
  "VigilX_0.1.12_amd64.deb",
];

describe("mapArtifacts", () => {
  it("maps updater artifacts to platforms with their signatures", () => {
    const artifacts = mapArtifacts(files, (name) => `sig:${name}`);
    expect(artifacts.map((a) => a.platform)).toEqual(["windows-x86_64", "darwin-aarch64", "darwin-x86_64", "linux-x86_64"]);
    expect(artifacts[0].signature).toBe("sig:VigilX_0.1.12_x64-setup.exe.sig");
    expect(artifacts.some((a) => a.file.endsWith(".deb"))).toBe(false);
  });

  it("refuses to publish when a signature is missing", () => {
    expect(() => mapArtifacts(files.filter((f) => !f.endsWith(".exe.sig")), () => "x")).toThrow(/缺少签名文件/);
  });

  it("maps nested dist paths to flat release asset names", () => {
    // download-artifact merge-multiple 后文件在 nsis/ 等子目录；GitHub release 资产名不含目录，
    // 更新器 URL 若带上子目录前缀就是 404（v0.0.12 起 Windows 自动更新一直坏在这里）。
    const nested = files.map((name) => `nsis/${name}`);
    const artifacts = mapArtifacts(nested, (name) => `sig:${name}`);

    expect(artifacts.map((a) => a.file)).toEqual([
      "VigilX_0.1.12_x64-setup.exe",
      "VigilX_0.1.12_aarch64.app.tar.gz",
      "VigilX_0.1.12_x64.app.tar.gz",
      "VigilX_0.1.12_amd64.AppImage",
    ]);
    expect(artifacts[0].signature).toBe("sig:nsis/VigilX_0.1.12_x64-setup.exe.sig");
  });

  it("uses the AppImage itself as the Tauri v2 linux updater artifact", () => {
    // Tauri v2 (tauri-bundler appimage.rs): "the updater artifact is the AppImage itself"。
    // v1 的 .AppImage.tar.gz 格式不会生成，历史流水线因此从未产出 linux 更新条目。
    const linux = mapArtifacts(
      [
        "VigilX_0.1.29_amd64.AppImage",
        "VigilX_0.1.29_amd64.AppImage.sig",
        "VigilX_0.1.29_amd64.deb",
      ],
      (name) => `sig:${name}`,
    );
    expect(linux).toEqual([
      { platform: "linux-x86_64", file: "VigilX_0.1.29_amd64.AppImage", signature: "sig:VigilX_0.1.29_amd64.AppImage.sig" },
    ]);
  });

  it("matches renamed macOS updater artifacts produced by build-release", () => {
    // bundler 输出 VigilX.app.tar.gz（无版本/架构，双矩阵同名互覆）；build-release 上传前重命名。
    const renamed = [
      "VigilX_0.1.30_aarch64.app.tar.gz",
      "VigilX_0.1.30_aarch64.app.tar.gz.sig",
      "VigilX_0.1.30_x64.app.tar.gz",
      "VigilX_0.1.30_x64.app.tar.gz.sig",
    ];
    const artifacts = mapArtifacts(renamed, (name) => `sig:${name}`);
    expect(artifacts.map((a) => a.platform)).toEqual(["darwin-aarch64", "darwin-x86_64"]);
    expect(artifacts.map((a) => a.file)).toEqual([
      "VigilX_0.1.30_aarch64.app.tar.gz",
      "VigilX_0.1.30_x64.app.tar.gz",
    ]);
  });
});
