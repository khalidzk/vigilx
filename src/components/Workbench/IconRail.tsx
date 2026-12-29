import { For } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { FilesIcon, MonitorIcon, SettingsIcon, TerminalIcon, TransferIcon } from "../Hosts/icons";

interface IconRailProps {
  active?: "terminal" | "files" | "monitor" | "transfer" | "settings";
  onSelect?: (id: "terminal" | "files" | "transfer") => void;
  onSettings?: () => void;
}

const IconRail: Component<IconRailProps> = (props) => {
  const { t } = useI18n();
  const items = [
    { id: "terminal", label: "rail.terminal", icon: TerminalIcon },
    { id: "files", label: "rail.files", icon: FilesIcon },
    { id: "monitor", label: "rail.monitor", icon: MonitorIcon },
    { id: "transfer", label: "rail.transfer", icon: TransferIcon },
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
              onClick={() => {
                if (item.id === "files" || item.id === "transfer") {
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
