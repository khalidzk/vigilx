import type { Component } from "solid-js";
import { Show } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { CloseIcon, PlusIcon, ServerIcon } from "../Hosts/icons";

interface WorkspaceTabsProps {
  hostname: string;
  connected: boolean;
}

const WorkspaceTabs: Component<WorkspaceTabsProps> = (props) => {
  const { t } = useI18n();
  return (
    <div class="workspace-tabs" data-ui="workspace-tabs">
      <div class="workspace-tab-row">
        <div class="workspace-tab active">
          <ServerIcon />
          <span class="workspace-tab-name">{props.hostname}</span>
          <CloseIcon class="tab-close" />
        </div>
        <button class="tab-add" title={t("tabs.newWorkspace")} type="button">
          <PlusIcon />
        </button>
      </div>
      <div class="session-tab-row">
        <div class="session-tab active">
          <span class={`session-dot${props.connected ? " online" : ""}`} />
          <span class="session-tab-name">{t("tabs.shell", { index: 1 })}</span>
          <CloseIcon class="tab-close" />
        </div>
        <button class="tab-add" title={t("tabs.newSession")} type="button">
          <PlusIcon />
        </button>
        <Show when={!props.connected}>
          <span class="session-hint">{t("tabs.notConnected")}</span>
        </Show>
      </div>
    </div>
  );
};

export default WorkspaceTabs;
