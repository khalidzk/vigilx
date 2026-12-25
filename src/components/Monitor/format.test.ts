import { describe, expect, it } from "vitest";
import {
  formatBytes,
  formatBytePair,
  formatPercent,
  formatRate,
  netRates,
  primaryDisk,
  splitUptime,
  usagePercent,
} from "./format";

const GIB = 1024 ** 3;

describe("monitor format helpers", () => {
  it("computes disk usage percentages and rejects invalid input", () => {
    expect(usagePercent(120 * GIB, 256 * GIB)).toBe(46.9);
    expect(usagePercent(300, 100)).toBe(100);
    expect(usagePercent(0, 0)).toBeNull();
    expect(usagePercent(-1, 100)).toBeNull();
    expect(usagePercent(Number.NaN, 100)).toBeNull();
  });

  it("prefers the root mount and falls back to the first disk", () => {
    const boot = { mount: "/boot", totalBytes: 1, usedBytes: 0 };
    const root = { mount: "/", totalBytes: 2, usedBytes: 1 };
    const data = { mount: "/data", totalBytes: 3, usedBytes: 2 };
    expect(primaryDisk([boot, root, data])?.mount).toBe("/");
    expect(primaryDisk([boot, data])?.mount).toBe("/boot");
    expect(primaryDisk([])).toBeUndefined();
  });

  it("formats byte counts and used/total pairs with binary units", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1.25 * GIB)).toBe("1.3 GB");
    expect(formatBytes(-5)).toBe("—");
    expect(formatBytePair(120 * GIB, 256 * GIB)).toBe("120.0 / 256.0 GB");
    expect(formatBytePair(512 * 1024 ** 2, 2 * 1024 ** 4)).toBe("512.0 MB / 2.0 TB");
    expect(formatBytePair(0, 0)).toBe("—");
  });

  it("formats throughput rates per second", () => {
    expect(formatRate(0)).toBe("0 B/s");
    expect(formatRate(1024)).toBe("1.0 KB/s");
    expect(formatRate(10_240)).toBe("10.0 KB/s");
    expect(formatRate(-1)).toBe("—");
  });

  it("renders percentages with one decimal and a placeholder when unknown", () => {
    expect(formatPercent(3.75)).toBe("3.8");
    expect(formatPercent(0)).toBe("0.0");
    expect(formatPercent(null)).toBe("—");
  });

  it("derives interface throughput from two samples and ignores counter resets", () => {
    const current = {
      receivedAt: 4000,
      interfaces: [
        { name: "eth0", rxBytes: 30_000, txBytes: 5_000 },
        { name: "eth1", rxBytes: 100, txBytes: 50 },
      ],
    };
    expect(netRates(null, current)).toBeNull();
    expect(
      netRates(
        {
          receivedAt: 2000,
          interfaces: [
            { name: "eth0", rxBytes: 10_000, txBytes: 4_000 },
            { name: "wlan0", rxBytes: 999_999, txBytes: 999_999 },
          ],
        },
        current,
      ),
    ).toEqual({ rxBytesPerSecond: 10_000, txBytesPerSecond: 500 });
    expect(
      netRates(
        { receivedAt: 2000, interfaces: [{ name: "eth0", rxBytes: 50_000, txBytes: 500 }] },
        current,
      ),
    ).toEqual({ rxBytesPerSecond: 0, txBytesPerSecond: 2_250 });
    expect(
      netRates({ receivedAt: 4000, interfaces: current.interfaces }, current),
    ).toBeNull();
  });

  it("splits uptime into days, hours and minutes", () => {
    expect(splitUptime(2 * 86400 + 11 * 3600 + 5 * 60)).toEqual({ days: 2, hours: 11, minutes: 5 });
    expect(splitUptime(0)).toEqual({ days: 0, hours: 0, minutes: 0 });
  });
});
