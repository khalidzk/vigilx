export interface DiskUsageLike {
  mount: string;
  totalBytes: number;
  usedBytes: number;
}

export interface NetInterfaceLike {
  name: string;
  rxBytes: number;
  txBytes: number;
}

export interface NetSample {
  receivedAt: number;
  interfaces: NetInterfaceLike[];
}

export interface NetRates {
  rxBytesPerSecond: number;
  txBytesPerSecond: number;
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

function unitIndexFor(bytes: number): number {
  let index = 0;
  let value = bytes;
  while (value >= 1024 && index < BYTE_UNITS.length - 1) {
    value /= 1024;
    index += 1;
  }
  return index;
}

/** 用量百分比（1 位小数）；total 无效或 used 为负时返回 null，超出 100% 截断。 */
export function usagePercent(used: number, total: number): number | null {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0 || used < 0) return null;
  return Math.round(Math.min(100, (used / total) * 100) * 10) / 10;
}

export function formatPercent(value: number | null): string {
  return value === null ? "—" : value.toFixed(1);
}

/** 根分区优先（监控语义上最常看的盘），没有 `/` 时退回第一块盘。 */
export function primaryDisk(disks: DiskUsageLike[]): DiskUsageLike | undefined {
  return disks.find((disk) => disk.mount === "/") ?? disks[0];
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  const index = unitIndexFor(bytes);
  const value = index === 0 ? `${Math.round(bytes)}` : (bytes / 1024 ** index).toFixed(1);
  return `${value} ${BYTE_UNITS[index]}`;
}

export function formatBytePair(used: number, total: number): string {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return "—";
  const usedIndex = unitIndexFor(used);
  const totalIndex = unitIndexFor(total);
  if (usedIndex === totalIndex) {
    return `${(used / 1024 ** usedIndex).toFixed(1)} / ${(total / 1024 ** totalIndex).toFixed(1)} ${BYTE_UNITS[totalIndex]}`;
  }
  return `${(used / 1024 ** usedIndex).toFixed(1)} ${BYTE_UNITS[usedIndex]} / ${(total / 1024 ** totalIndex).toFixed(1)} ${BYTE_UNITS[totalIndex]}`;
}

export function formatRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond < 0) return "—";
  return `${formatBytes(bytesPerSecond)}/s`;
}

/**
 * 两个采样点之间的累计字节差 → 每秒速率。
 * 首个采样没有基准返回 null（UI 保持 “—”）；计数器回绕/重置按 0 处理；新出现的网卡不计入。
 */
export function netRates(previous: NetSample | null, current: NetSample): NetRates | null {
  if (!previous) return null;
  const seconds = (current.receivedAt - previous.receivedAt) / 1000;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  let rxBytes = 0;
  let txBytes = 0;
  for (const entry of current.interfaces) {
    const before = previous.interfaces.find((item) => item.name === entry.name);
    if (!before) continue;
    rxBytes += Math.max(0, entry.rxBytes - before.rxBytes);
    txBytes += Math.max(0, entry.txBytes - before.txBytes);
  }
  return {
    rxBytesPerSecond: rxBytes / seconds,
    txBytesPerSecond: txBytes / seconds,
  };
}

export function splitUptime(seconds: number): { days: number; hours: number; minutes: number } {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
  };
}
