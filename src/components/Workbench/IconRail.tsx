import { For } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { FilesIcon, MonitorIcon, SettingsIcon, TerminalIcon, TransferIcon } from "../Hosts/icons";

interface IconRailProps {
  active?: "terminal" | "files" | "monitor" | "transfer" | "ai" | "settings";
  onSelect?: (id: "terminal" | "files" | "transfer" | "ai") => void;
  onSettings?: () => void;
}

const AiIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path fill="currentColor" d="M9 3a1 1 0 0 1 .9 1.4L8.6 8H13a1 1 0 0 1 .9 1.4l-4 9A1 1 0 0 1 8 18V13H4a1 1 0 0 1-.9-1.4l4-9A1 1 0 0 1 9 3Zm7.5 2h1a1 1 0 0 1 1 1v1h1a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1h-1v1a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1h-1a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h1V5a1 1 0 0 1 1-1Z" />
  </svg>
);

const IconRail: Component<IconRailProps> = (props) => {
  const { t } = useI18n();
  const items = [
    { id: "terminal", label: "rail.terminal", icon: TerminalIcon },
    { id: "files", label: "rail.files", icon: FilesIcon },
    { id: "monitor", label: "rail.monitor", icon: MonitorIcon },
    { id: "transfer", label: "rail.transfer", icon: TransferIcon },
    { id: "ai", label: "rail.ai", icon: AiIcon },
  ] as const;
  const bottom = [{ id: "settings", label: "rail.settings", icon: SettingsIcon }] as const;

  return (
    <nav class="icon-rail" data-ui="icon-rail" aria-label={t("rail.label")}>
      <div class="icon-rail-group">
        <For each={items}>
          {(item) => (
            <button
              class={`rail-btn${(props.active ?? "terminal") === item.id ? " active" : ""}`}
              title={t(item.label)}
              type="button"
              data-testid={`rail-${item.id}`}
              onClick={() => {
                if (item.id === "files" || item.id === "transfer" || item.id === "ai") {
                  props.onSelect?.(item.id);
                } else {
                  props.onSelect?.("terminal");
                }
              }}
            >
              <item.icon />
            </button>
          )}
        </For>
      </div>
      <div class="icon-rail-group bottom">
        <For each={bottom}>
          {(item) => (
            <button
              class="rail-btn"
              title={t(item.label)}
              type="button"
              data-testid="rail-settings"
              onClick={() => props.onSettings?.()}
            >
              <item.icon />
            </button>
          )}
        </For>
      </div>
    </nav>
  );
};

export default IconRail;
