import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";

interface MonitorPanelProps {
  hostname: string;
  address: string;
  connected: boolean;
}

const MonitorPanel: Component<MonitorPanelProps> = (props) => {
  const { t } = useI18n();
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
          <div><dt>{t("monitor.uptime")}</dt><dd>—</dd></div>
        </dl>
      </div>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.cpu")}</span>
          <span class="monitor-badge">{t("monitor.normal")}</span>
        </div>
        <strong class="monitor-value">—</strong>
        <div class="monitor-sparkline" aria-hidden="true" />
      </div>
      <div class="monitor-card">
        <div class="monitor-card-head">
          <span>{t("monitor.memory")}</span>
        </div>
        <strong class="monitor-value">—</strong>
        <div class="monitor-bar" aria-hidden="true"><span /></div>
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
        <div class="monitor-sparkline" aria-hidden="true" />
      </div>
    </aside>
  );
};

export default MonitorPanel;
