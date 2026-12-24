import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { collectMonitor } from "../../lib/ipc/monitor";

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
  const [cpuHistory, setCpuHistory] = createSignal<number[]>([]);
  const [degraded, setDegraded] = createSignal<string[]>([]);
  const [lastError, setLastError] = createSignal<string | null>(null);

  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const fmtMem = () => {
    const used = memUsed();
    const total = memTotal();
    if (used === null || total === null || total <= 0) return "—";
    const pct = (used / total) * 100;
    return `${pct.toFixed(1)}%（${(used / 1024 / 1024 / 1024).toFixed(1)} / ${(total / 1024 / 1024 / 1024).toFixed(1)} GB）`;
  };

  const fmtUptime = (seconds: number) => {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) return `${days} 天 ${hours} 小时`;
    return `${hours} 小时 ${minutes} 分`;
  };

  const poll = async () => {
    if (disposed || !props.sessionId) return;
    try {
      const snapshot = await collectMonitor(props.sessionId);
      if (disposed) return;
      const usedPercent = snapshot.memoryTotalBytes > 0
        ? (snapshot.memoryUsedBytes / snapshot.memoryTotalBytes) * 100
        : 0;
      const cpuUsed = Math.min(100, Math.max(0, snapshot.load1 * 100));
      setCpuPercent(cpuUsed);
      setMemUsed(snapshot.memoryUsedBytes);
      setMemTotal(snapshot.memoryTotalBytes);
      setMemPercent(usedPercent);
      setUptimeText(fmtUptime(snapshot.uptimeSeconds));
      setDegraded(snapshot.degraded);
      setCpuHistory((history) => [...history, cpuUsed].slice(-HISTORY_WINDOW));
      setLastError(null);
    } catch (caught) {
      setLastError(String(caught));
    }
    if (!disposed) timer = setTimeout(poll, POLL_INTERVAL_MS);
  };

  // Solid 2 createEffect 双参数形式：compute 追踪 props，effect 执行轮询。
  createEffect(
    () => ({ connected: props.connected, sessionId: props.sessionId }),
    ({ connected, sessionId }) => {
      if (!connected || !sessionId) return;
      void poll();
      onCleanup(() => {
        disposed = true;
        if (timer) clearTimeout(timer);
      });
    },
  );

  const percentText = (value: number | null) => (value === null ? "—" : `${value.toFixed(1)}%`);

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
        <strong class="monitor-value">{percentText(cpuPercent())}</strong>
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
        </div>
        <strong class="monitor-value">{fmtMem()}</strong>
        <div class="monitor-bar" aria-hidden="true">
          <span style={{ width: `${memPercent() ?? 0}%` }} />
        </div>
      </div>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.disk")}</span>
        </div>
        <strong class="monitor-value">—</strong>
      </div>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.network")}</span>
        </div>
        <strong class="monitor-value">—</strong>
      </div>
      <Show when={degraded().length > 0}>
        <p class="monitor-degraded">{t("monitor.degraded", { probes: degraded().join(", ") })}</p>
      </Show>
    </aside>
  );
};

export default MonitorPanel;
