import { describe, expect, it } from "vitest";
import { describeError, getErrorCode, parseHostKeyChanged } from "./errors";

describe("host key errors", () => {
  it("returns the stable IPC code", () => {
    expect(getErrorCode({ code: "ssh.host_key_changed" })).toBe("ssh.host_key_changed");
  });

  it("parses stored and presented keys from the technical message", () => {
    const report = parseHostKeyChanged({
      code: "ssh.host_key_changed",
      message: "ssh error: stored AAAA, server presented BBBB",
    });
    expect(report).toEqual({ stored: "AAAA", presented: "BBBB" });
  });

  it("parses complete OpenSSH public keys containing spaces", () => {
    expect(parseHostKeyChanged({
      code: "ssh.host_key_changed",
      message: "ssh error: stored ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAOld, server presented ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAANew",
    })).toEqual({
      stored: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAOld",
      presented: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAANew",
    });
  });

  it("returns null for a malformed message instead of pretending both keys exist", () => {
    expect(parseHostKeyChanged({ code: "ssh.host_key_changed", message: "changed" })).toBeNull();
  });

  it("localizes bare i18n-key errors instead of showing the raw key", () => {
    const messages = new Set(["ai.error.apiKeyRequired"]);
    const text = describeError(
      new Error("ai.error.apiKeyRequired"),
      (key) => (key === "ai.error.apiKeyRequired" ? "请输入 API 密钥" : String(key)),
      (key) => messages.has(String(key)),
    );
    expect(text).toBe("请输入 API 密钥");
  });

  it("falls back to the raw message when it is not a known key", () => {
    const text = describeError(new Error("boom"), (key) => String(key), () => false);
    expect(text).toBe("boom");
  });
});
