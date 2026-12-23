import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { getAppInfo } from "./system";

describe("getAppInfo", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("calls app_info without args and returns typed payload", async () => {
    invokeMock.mockResolvedValue({
      name: "vigilx",
      version: "0.0.1",
      platform: "windows",
      profile: "debug",
    });
    const info = await getAppInfo();
    expect(invokeMock).toHaveBeenCalledWith("app_info", undefined);
    expect(info.version).toBe("0.0.1");
    expect(info.profile).toBe("debug");
  });
});
