import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { checkForUpdates, installUpdate } from "./updater";

describe("updater client", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("checks a channel and returns typed update info", async () => {
    invokeMock.mockResolvedValue({
      channel: "daily",
      currentVersion: "0.1.0",
      available: true,
      version: "0.1.12",
      notes: "",
    });
    const info = await checkForUpdates("daily");
    expect(invokeMock).toHaveBeenCalledWith("check_for_updates", { channel: "daily" });
    expect(info.available).toBe(true);
    expect(info.version).toBe("0.1.12");
  });

  it("installs updates through the same channel contract", async () => {
    invokeMock.mockResolvedValue(undefined);
    await expect(installUpdate("stable")).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith("install_update", { channel: "stable" });
  });
});
