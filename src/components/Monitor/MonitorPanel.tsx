import { createEffect, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { useSettingsService } from "../../lib/settings/provider";
import type { Settings } from "../../lib/settings/schema";
import type { MonitorSnapshot } from "../../lib/ipc/monitor";
import { collectHostFacts, type HostFacts } from "../../lib/ipc/facts";
import { historyDatabase, type HistoryDatabaseHandle } from "../../lib/ipc/history-db";
import {
  acquireMonitorScheduler,
  type MonitorGroupSnapshot,
  updateMonitorSchedulerConfig,
  type MonitorScheduleConfig,
  type MonitorProbeGroup,
} from "../../lib/monitor/scheduler";
import {
  HISTORY_RANGES,
  HISTORY_RETENTION_SECONDS,
  pruneRetention,
  snapshotToSample,
  trimHistory,
  type HistoryRange,
  type HistorySample,
} from "../../lib/monitor/history";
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

const SPARKLINE_WINDOW = 60;

/** S3+S5 监控：共享限流调度 + 历史（SQLite）+ 范围切换 + 分组间隔配置。 */
const MonitorPanel: Component<MonitorPanelProps> = (props) => {
  const { t } = useI18n();
  const settings = useSettingsService();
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
  const [systemInfo, setSystemInfo] = createSignal<{ model: string; cores: number } | null>(null);
  const [cpuHistory, setCpuHistory] = createSignal<number[]>([]);
  const [degraded, setDegraded] = createSignal<string[]>([]);
  const [lastError, setLastError] = createSignal<string | null>(null);
  const [processTop, setProcessTop] = createSignal<MonitorSnapshot["processTop"]>([]);
  const [ports, setPorts] = createSignal<MonitorSnapshot["ports"]>([]);
  const [historySamples, setHistorySamples] = createSignal<HistorySample[]>([]);
  const [range, setRange] = createSignal<HistoryRange>("1s");
  const [facts, setFacts] = createSignal<HostFacts | null>(null);

  const intervalMs = () => settings.settings().monitor.intervalMs;
  const processIntervalMs = () => settings.settings().monitor.processIntervalMs;
  const diskIntervalMs = () => settings.settings().monitor.diskIntervalMs;
  const systemIntervalMs = () => settings.settings().monitor.systemIntervalMs;
  const maxConcurrent = () => settings.settings().monitor.maxConcurrentSessions;
  const updateMonitor = (patch: Partial<Settings["monitor"]>) =>
    settings.update({ monitor: { ...settings.settings().monitor, ...patch } });
  const intervalValue = (value: string) => Math.min(60000, Math.max(500, Number(value) || 1000));
  const scheduleConfig = (): MonitorScheduleConfig => {
    const monitor = settings.settings().monitor;
    return {
      intervalMs: monitor.intervalMs,
      processIntervalMs: monitor.processIntervalMs,
      diskIntervalMs: monitor.diskIntervalMs,
      systemIntervalMs: monitor.systemIntervalMs,
      maxConcurrentSessions: monitor.maxConcurrentSessions,
    };
  };

  // 配置更新独立 effect：改间隔即时生效，不重建会话注册与历史。
  createEffect(
    scheduleConfig,
    (config) => updateMonitorSchedulerConfig(config),
  );

  // 采集生命周期只依赖会话；分组刷新由共享调度器统一节流。
  createEffect(
    () => ({ connected: props.connected, sessionId: props.sessionId }),
    ({ connected, sessionId }) => {
      if (!connected || !sessionId) return;
      let disposed = false;
      let previousNet: NetSample | null = null;
      let database: HistoryDatabaseHandle | undefined;

      setDisks([]);
      setFailedServices([]);
      setDegraded([]);
      setProcessTop([]);
      setPorts([]);
      setHistorySamples([]);
      setNetHistory([]);
      setCpuHistory([]);
      setNetRatesText(null);
      setLastError(null);
      setSystemInfo(null);
      setFacts(null);

      // 主机事实：连接后采集一次（SPEC-0006 §3.2）；失败不伪造，概览行保持隐藏。
      void collectHostFacts(sessionId)
        .then((collected) => {
          if (!disposed) setFacts(collected);
        })
        .catch(() => undefined);

      void historyDatabase()
        .then((db) => {
          if (disposed) return;
          database = db;
          return db
            .prune(Date.now() - HISTORY_RETENTION_SECONDS * 1000)
            .then(() => db.query(sessionId, Date.now() - HISTORY_RETENTION_SECONDS * 1000));
        })
        .then((rows) => {
          if (!disposed && rows) setHistorySamples(pruneRetention(rows, Date.now()));
        })
        .catch(() => undefined);

      const scheduler = acquireMonitorScheduler(scheduleConfig());

      const applySnapshot = (snapshot: MonitorSnapshot, receivedAtMs: number) => {
        if (disposed) return;
        const load1 = snapshot.load1;
        const cpuUsedPercent = snapshot.cpuCores > 0 ? (load1 / snapshot.cpuCores) * 100 : null;
        setCpuPercent(cpuUsedPercent);
        setMemUsed(snapshot.memoryUsedBytes);
        setMemTotal(snapshot.memoryTotalBytes);
        setMemPercent(usagePercent(snapshot.memoryUsedBytes, snapshot.memoryTotalBytes));
        setDegraded(snapshot.degraded);

        // 速率计算用单调时钟 performance.now()，历史持久化用 epoch Date.now()。
        const currentNet: NetSample = { receivedAt: receivedAtMs, interfaces: snapshot.interfaces };
        const rates = netRates(previousNet, currentNet);
        previousNet = currentNet;
        setNetIface(snapshot.interfaces[0]?.name ?? "—");
        if (rates) {
          setNetRatesText({ rx: formatRate(rates.rxBytesPerSecond), tx: formatRate(rates.txBytesPerSecond) });
          setNetHistory((history) => [...history, rates.rxBytesPerSecond].slice(-SPARKLINE_WINDOW));
        } else {
          setNetRatesText(null);
        }
        setCpuHistory((history) => [...history, cpuUsedPercent ?? 0].slice(-SPARKLINE_WINDOW));

        const sample = snapshotToSample(snapshot, Date.now(), rates?.rxBytesPerSecond ?? null);
        setHistorySamples((previous) => pruneRetention([...previous, sample], Date.now()));
        if (database) {
          void database.append(sessionId, sample).catch(() => undefined);
        }
      };

      const applyGroups = (current: MonitorGroupSnapshot, groups: MonitorProbeGroup[]) => {
        if (disposed) return;
        if (groups.includes("basic")) applySnapshot(current.basic, current.monotonicAt);
        if (groups.includes("process")) {
          setProcessTop(current.process.processTop);
          setPorts(current.process.ports);
          setFailedServices(current.process.failedServices);
        }
        if (groups.includes("disk")) setDisks(current.disk.disks);
        if (groups.includes("system")) {
          setSystemInfo({ model: current.system.cpuModel, cores: current.system.cpuCores });
          const uptime = splitUptime(current.system.uptimeSeconds);
          setUptimeText(
            uptime.days > 0
              ? t("monitor.uptime.days", { days: uptime.days, hours: uptime.hours })
              : t("monitor.uptime.hours", { hours: uptime.hours, minutes: uptime.minutes }),
          );
        }
      };

      scheduler.register(sessionId, {
        sessionId,
        apply: (_snapshot, groups) => {
          const current = scheduler.latestSnapshot(sessionId);
          if (!current) return;
          applyGroups(current, groups);
        },
        onError: (error) => {
          if (!disposed) setLastError(String(error));
        },
      });

      return () => {
        disposed = true;
        scheduler.unregister(sessionId);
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
  const visibleSamples = () => trimHistory(historySamples(), Date.now(), range());

  return (
    <aside class="app-panel monitor-panel" data-ui="monitor-cards">
      <header class="monitor-head">
        <span class="monitor-title">{t("monitor.title")}</span>
        <span class="monitor-range">
          <label class="monitor-range-select">
            {t("monitor.range")}
            <select
              data-testid="monitor-range"
              value={range()}
              onChange={(event) => setRange(event.currentTarget.value as HistoryRange)}
            >
              <For each={HISTORY_RANGES}>
                {(option) => <option value={option}>{t(`monitor.range.${option}`)}</option>}
              </For>
            </select>
          </label>
        </span>
      </header>
      <div class="monitor-card host-card">
        <div class="monitor-host-line">
          <span class="monitor-host-name">{props.hostname}</span>
          <span class="monitor-badge">{props.connected ? t("monitor.online") : t("monitor.offline")}</span>
        </div>
        <dl class="monitor-meta">
          <div><dt>{t("monitor.address")}</dt><dd>{props.address}</dd></div>
          <div><dt>{t("monitor.uptime")}</dt><dd>{uptimeText()}</dd></div>
          <Show when={facts()}>
            <div data-testid="facts-os"><dt>{t("facts.os")}</dt><dd>{facts()!.osPretty} · {facts()!.arch}</dd></div>
            <div data-testid="facts-init"><dt>{t("facts.init")}</dt><dd>{facts()!.init} / {facts()!.pkgManager}</dd></div>
            <Show when={facts()!.runtimes.some((runtime) => runtime.version)}>
              <div data-testid="facts-runtimes"><dt>{t("facts.runtimes")}</dt><dd>{facts()!.runtimes.filter((runtime) => runtime.version).map((runtime) => `${runtime.name}@${runtime.version}`).join(", ")}</dd></div>
            </Show>
            <Show when={facts()!.users.length > 0}>
              <div data-testid="facts-users"><dt>{t("facts.users")}</dt><dd>{facts()!.users.join(", ")}</dd></div>
            </Show>
            <Show when={facts()!.addresses.length > 0}>
              <div data-testid="facts-net"><dt>{t("facts.net")}</dt><dd>{facts()!.addresses.join(", ")}</dd></div>
            </Show>
            <Show when={facts()!.riskyUnits.length > 0}>
              <div data-testid="facts-risky"><dt>{t("facts.risky")}</dt><dd>{facts()!.riskyUnits.join(", ")}</dd></div>
            </Show>
            <Show when={facts()!.cronCount !== null}>
              <div data-testid="facts-cron"><dt>{t("facts.cron")}</dt><dd>{facts()!.cronCount}</dd></div>
            </Show>
          </Show>
          <Show when={systemInfo()}>
            <div data-testid="monitor-system-info"><dt>{t("monitor.system")}</dt><dd>{systemInfo()?.model} · {systemInfo()?.cores}</dd></div>
          </Show>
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
                  .map((point, index) => `${(index / (SPARKLINE_WINDOW - 1)) * 100},${30 - (point / 100) * 30}`)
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
                  .map((point, index) => `${(index / (SPARKLINE_WINDOW - 1)) * 100},${30 - (point / netMaxRate()) * 30}`)
                  .join(" ")}
                stroke="var(--accent)"
                fill="none"
                stroke-width="1.5"
              />
            </svg>
          )}
        </div>
      </div>
      <Show when={degraded().length > 0}>
        <div class="monitor-card">
          <span class="monitor-sub">{t("monitor.degraded", { probes: degraded().join(", ") })}</span>
        </div>
      </Show>
      <Show when={processTop().length > 0}>
        <div class="monitor-card">
          <div class="monitor-card-head">
            <span>{t("monitor.processTop")}</span>
          </div>
          <For each={processTop()}>
            {(proc) => (
              <div class="monitor-row" data-testid="monitor-process-row">
                <span class="monitor-sub" title={proc.command}>{proc.command}</span>
                <span class="monitor-sub">{proc.cpuPercent.toFixed(1)}% / {proc.memPercent.toFixed(1)}%</span>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={ports().length > 0}>
        <div class="monitor-card">
          <div class="monitor-card-head">
            <span>{t("monitor.ports")}</span>
          </div>
          <For each={ports().slice(0, 12)}>
            {(port) => (
              <div class="monitor-row" data-testid="monitor-port-row">
                <span class="monitor-sub">{port.process}</span>
                <span class="monitor-sub">:{port.port}</span>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={failedServices().length > 0}>
        <div class="monitor-card">
          <div class="monitor-card-head">
            <span>{t("monitor.failedServices")}</span>
          </div>
          <For each={failedServices()}>
            {(service) => <div class="monitor-row monitor-error" data-testid="monitor-failed-service">{service}</div>}
          </For>
        </div>
      </Show>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.history")}</span>
          <span class="monitor-sub" data-testid="monitor-history-count">{`${visibleSamples().length}`}</span>
        </div>
        <Show when={visibleSamples().length > 0} fallback={<span class="monitor-sub">{t("monitor.historyEmpty")}</span>}>
          <div class="monitor-sparkline" data-testid="monitor-history-sparkline">
            <svg viewBox="0 0 100 30" preserveAspectRatio="none">
              <polyline
                points={visibleSamples()
                  .map((sample, index) => `${(index / Math.max(1, visibleSamples().length - 1)) * 100},${30 - ((sample.cpuPercent ?? 0) / 100) * 30}`)
                  .join(" ")}
                stroke="var(--accent)"
                fill="none"
                stroke-width="1.5"
              />
            </svg>
          </div>
        </Show>
      </div>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.interval")}</span>
        </div>
        <div class="monitor-row">
          <input
            type="number"
            min="500"
            max="60000"
            step="500"
            value={intervalMs()}
            data-testid="monitor-interval"
            aria-label={t("monitor.interval")}
            onChange={(event) => void updateMonitor({ intervalMs: intervalValue(event.currentTarget.value) })}
          />
          <span class="monitor-sub">ms</span>
        </div>
        <div class="monitor-row">
          <input
            type="number"
            min="500"
            max="60000"
            step="500"
            value={processIntervalMs()}
            data-testid="monitor-process-interval"
            aria-label={t("monitor.interval.process")}
            onChange={(event) => void updateMonitor({ processIntervalMs: intervalValue(event.currentTarget.value) })}
          />
          <span class="monitor-sub">{t("monitor.interval.process")}</span>
        </div>
        <div class="monitor-row">
          <input
            type="number"
            min="500"
            max="60000"
            step="500"
            value={diskIntervalMs()}
            data-testid="monitor-disk-interval"
            aria-label={t("monitor.interval.disk")}
            onChange={(event) => void updateMonitor({ diskIntervalMs: intervalValue(event.currentTarget.value) })}
          />
          <span class="monitor-sub">{t("monitor.interval.disk")}</span>
        </div>
        <div class="monitor-row">
          <input
            type="number"
            min="500"
            max="60000"
            step="500"
            value={systemIntervalMs()}
            data-testid="monitor-system-interval"
            aria-label={t("monitor.interval.system")}
            onChange={(event) => void updateMonitor({ systemIntervalMs: intervalValue(event.currentTarget.value) })}
          />
          <span class="monitor-sub">{t("monitor.interval.system")}</span>
        </div>
        <div class="monitor-row">
          <input
            type="number"
            min="1"
            max="16"
            step="1"
            value={maxConcurrent()}
            data-testid="monitor-concurrent"
            aria-label={t("monitor.concurrent")}
            onChange={(event) => void updateMonitor({ maxConcurrentSessions: Math.min(16, Math.max(1, Number(event.currentTarget.value) || 3)) })}
          />
          <span class="monitor-sub">{t("monitor.concurrent")}</span>
        </div>
      </div>
    </aside>
  );
};

export default MonitorPanel;
