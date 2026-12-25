import { createEffect, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { collectMonitor, type MonitorSnapshot } from "../../lib/ipc/monitor";
import {
  formatBytePair,
  formatPercent,
  formatRate,
  netRates,
  primaryDisk,
  splitUptime,
  usagePercent,
  type DiskUsageLike,
  type NetSample,
} from "./format";

interface MonitorPanelProps {
  hostname: string;
  address: string;
  sessionId?: string;
  connected: boolean;
}

const POLL_INTERVAL_MS = 5000;
const HISTORY_WINDOW = 60;

/** S3 数据接入：connected 时每 5s 采集一次；卡片展示最新值，CPU 带 sparkline。 */
const MonitorPanel: Component<MonitorPanelProps> = (props) => {
  const { t } = useI18n();
  const [cpuPercent, setCpuPercent] = createSignal<number | null>(null);
  const [memPercent, setMemPercent] = createSignal<number | null>(null);
  const [memUsed, setMemUsed] = createSignal<number | null>(null);
  const [memTotal, setMemTotal] = createSignal<number | null>(null);
  const [uptimeText, setUptimeText] = createSignal<string>("—");
  const [disks, setDisks] = createSignal<DiskUsageLike[]>([]);
  const [netRatesText, setNetRatesText] = createSignal<{ rx: string; tx: string } | null>(null);
  const [netIface, setNetIface] = createSignal<string>("—");
  const [netHistory, setNetHistory] = createSignal<number[]>([]);
  const [failedServices, setFailedServices] = createSignal<string[]>([]);
  const [cpuHistory, setCpuHistory] = createSignal<number[]>([]);
  const [degraded, setDegraded] = createSignal<string[]>([]);
  const [lastError, setLastError] = createSignal<string | null>(null);

  // Solid 2 createEffect 双参数形式：compute 追踪 props，effect 执行轮询。
  // 采样状态（定时器 / 网络上一采样）归本次 effect 运行所有，会话切换时随清理函数一起复位。
  createEffect(
    () => ({ connected: props.connected, sessionId: props.sessionId }),
    ({ connected, sessionId }) => {
      if (!connected || !sessionId) return;

      let disposed = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let previousNet: NetSample | null = null;

      // 会话切换：先清掉上一台主机的卡片内容，避免新会话首次采样前短暂显示旧数据。
      setDisks([]);
      setFailedServices([]);
      setNetRatesText(null);
      setNetIface("—");
      setCpuHistory([]);
      setNetHistory([]);

      const applySnapshot = (snapshot: MonitorSnapshot, receivedAt: number) => {
        // collect.sh 目前只提供 1 分钟负载，没有 /proc/stat 两点差分：这里用 load1 / 核心数近似“CPU 使用率”
        //（原 load1×100 在多核机器上会顶满 100%）。真正的使用率需改采集协议（spec 变更）后替换。
        const cpuUsedPercent = usagePercent(
          Math.min(snapshot.load1, snapshot.cpuCores),
          Math.max(1, snapshot.cpuCores),
        );
        setCpuPercent(cpuUsedPercent);
        setMemUsed(snapshot.memoryUsedBytes);
        setMemTotal(snapshot.memoryTotalBytes);
        setMemPercent(usagePercent(snapshot.memoryUsedBytes, snapshot.memoryTotalBytes));
        const uptime = splitUptime(snapshot.uptimeSeconds);
        setUptimeText(
          uptime.days > 0
            ? t("monitor.uptime.days", { days: uptime.days, hours: uptime.hours })
            : t("monitor.uptime.hours", { hours: uptime.hours, minutes: uptime.minutes }),
        );
        setDisks(snapshot.disks);
        setFailedServices(snapshot.failedServices);
        setDegraded(snapshot.degraded);
        const currentNet: NetSample = { receivedAt, interfaces: snapshot.interfaces };
        const rates = netRates(previousNet, currentNet);
        previousNet = currentNet;
        setNetIface(snapshot.interfaces[0]?.name ?? "—");
        if (rates) {
          setNetRatesText({ rx: formatRate(rates.rxBytesPerSecond), tx: formatRate(rates.txBytesPerSecond) });
          setNetHistory((history) => [...history, rates.rxBytesPerSecond].slice(-HISTORY_WINDOW));
        } else {
          setNetRatesText(null);
        }
        setCpuHistory((history) => [...history, cpuUsedPercent ?? 0].slice(-HISTORY_WINDOW));
      };

      const poll = async () => {
        if (disposed || !sessionId) return;
        try {
          const snapshot = await collectMonitor(sessionId);
          if (disposed) return;
          applySnapshot(snapshot, performance.now());
          setLastError(null);
        } catch (caught) {
          setLastError(String(caught));
        }
        if (!disposed) timer = setTimeout(poll, POLL_INTERVAL_MS);
      };

      void poll();
      return () => {
        disposed = true;
        if (timer) clearTimeout(timer);
      };
    },
  );

  const rootDisk = () => primaryDisk(disks());
  const diskPercent = () => {
    const disk = rootDisk();
    return disk ? usagePercent(disk.usedBytes, disk.totalBytes) : null;
  };
  const diskPairText = () => {
    const disk = rootDisk();
    return disk ? formatBytePair(disk.usedBytes, disk.totalBytes) : "";
  };
  const otherDisks = () => {
    const root = rootDisk();
    return disks().filter((disk) => disk !== root);
  };
  const netRx = () => netRatesText()?.rx ?? null;
  const netTx = () => netRatesText()?.tx ?? null;
  const netMaxRate = () => Math.max(1, ...netHistory());

  return (
    <aside class="app-panel monitor-panel" data-ui="monitor-cards">
      <header class="monitor-head">
        <span class="monitor-title">{t("monitor.title")}</span>
        <span class="monitor-range">{t("monitor.range")}</span>
      </header>
      <div class="monitor-card host-card">
        <div class="monitor-host-line">
          <span class="monitor-host-name">{props.hostname}</span>
          <span class="monitor-badge">{props.connected ? t("monitor.online") : t("monitor.offline")}</span>
        </div>
        <dl class="monitor-meta">
          <div><dt>{t("monitor.address")}</dt><dd>{props.address}</dd></div>
          <div><dt>{t("monitor.uptime")}</dt><dd>{uptimeText()}</dd></div>
        </dl>
      </div>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.cpu")}</span>
          <Show when={lastError()}><span class="monitor-error">{lastError()}</span></Show>
        </div>
        <strong class="monitor-value">
          <span data-testid="monitor-cpu-percent">{formatPercent(cpuPercent())}</span>
          <small class="monitor-unit">%</small>
        </strong>
        <div class="monitor-sparkline" data-testid="monitor-cpu-sparkline">
          {cpuHistory().length > 1 && (
            <svg viewBox="0 0 100 30" preserveAspectRatio="none">
              <polyline
                points={cpuHistory()
                  .map((point, index) => `${(index / (HISTORY_WINDOW - 1)) * 100},${30 - (point / 100) * 30}`)
                  .join(" ")}
                stroke="var(--accent)"
                fill="none"
                stroke-width="1.5"
              />
            </svg>
          )}
        </div>
      </div>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.memory")}</span>
          <span class="monitor-sub">{formatBytePair(memUsed() ?? Number.NaN, memTotal() ?? Number.NaN)}</span>
        </div>
        <strong class="monitor-value">
          <span data-testid="monitor-memory-percent">{formatPercent(memPercent())}</span>
          <small class="monitor-unit">%</small>
        </strong>
        <div class="monitor-bar" aria-hidden="true">
          <span style={{ width: `${memPercent() ?? 0}%` }} />
        </div>
      </div>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.disk")}</span>
          <span class="monitor-sub">{diskPairText()}</span>
        </div>
        <strong class="monitor-value">
          <span data-testid="monitor-disk-percent">{formatPercent(diskPercent())}</span>
          <small class="monitor-unit">%</small>
        </strong>
        <div class="monitor-bar" aria-hidden="true">
          <span style={{ width: `${diskPercent() ?? 0}%` }} />
        </div>
        <For each={otherDisks()}>
          {(disk) => (
            <div class="monitor-row">
              <span class="monitor-sub">{disk.mount}</span>
              <span class="monitor-sub">{formatPercent(usagePercent(disk.usedBytes, disk.totalBytes))}%</span>
            </div>
          )}
        </For>
      </div>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.network")}</span>
          <span class="monitor-sub" data-testid="monitor-network-iface">{netIface()}</span>
        </div>
        <div class="monitor-value" data-testid="monitor-network-rate">
          <span>{netRx() ? `↓ ${netRx()}` : "—"}</span>
          <span>{netTx() ? `↑ ${netTx()}` : ""}</span>
        </div>
        <div class="monitor-sparkline" data-testid="monitor-net-sparkline">
          {netHistory().length > 1 && (
            <svg viewBox="0 0 100 30" preserveAspectRatio="none">
              <polyline
                points={netHistory()
                  .map((point, index) => `${(index / (HISTORY_WINDOW - 1)) * 100},${30 - (point / netMaxRate()) * 28}`)
                  .join(" ")}
                stroke="var(--accent)"
                fill="none"
                stroke-width="1.5"
              />
            </svg>
          )}
        </div>
      </div>
      <Show when={failedServices().length > 0}>
        <p class="monitor-failed">
          {t("monitor.failedServices", { services: failedServices().join(", ") })}
        </p>
      </Show>
      <Show when={degraded().length > 0}>
        <p class="monitor-degraded">{t("monitor.degraded", { probes: degraded().join(", ") })}</p>
      </Show>
    </aside>
  );
};

export default MonitorPanel;
