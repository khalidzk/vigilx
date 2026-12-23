import { describe, expect, it } from "vitest";
import { findViolations } from "./check-core-purity.mjs";

describe("findViolations", () => {
  it("accepts a core crate that only depends on protocol and utility crates", () => {
    const tree = ["serde v1.0.230", "russh v0.66.2", "tokio v1.55.0", "thiserror v2.0.17 (proc-macro)"];
    expect(findViolations(tree)).toEqual([]);
  });

  it("rejects shell or desktop-only crates reached through normal dependencies", () => {
    const tree = ["serde v1.0.230", "tauri v2.13.1", "tauri-plugin-sql v2.9.0", "wry v0.58.2", "tokio v1.55.0"];
    expect(findViolations(tree)).toEqual(["tauri v2.13.1", "tauri-plugin-sql v2.9.0", "wry v0.58.2"]);
  });
});
