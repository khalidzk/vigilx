import { Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import type { HostGroup, HostRecord } from "../../lib/hosts/model";
import HostTree from "./HostTree";
import { ImportIcon, PlusIcon } from "./icons";

interface HostPanelProps {
  busy?: boolean;
  hostsError?: string | null;
  connectError?: string | null;
  importing?: boolean;
  onImportSshConfig: () => void;
  groups: HostGroup[];
  hosts: HostRecord[];
  selectedHostId?: string | null;
  onSelectHost: (host: HostRecord) => void;
  onEditHost: (host: HostRecord) => void;
  onDeleteHost: (host: HostRecord) => void;
  onAddHostToGroup: (groupId: string | null) => void;
  onCreateGroup: () => void;
}

const HostPanel: Component<HostPanelProps> = (props) => {
  const { t } = useI18n();

  return (
    <section class="host-panel-root">
      <header class="host-panel-head">
        <Show
          when={props.hosts.find((candidate) => candidate.id === props.selectedHostId)}
          fallback={<span class="host-crumb">{t("shell.hosts.title")}</span>}
        >
          {(selected) => <span class="host-crumb">{`${t("shell.hosts.title")} / ${selected.name}`}</span>}
        </Show>
        <span class="host-panel-actions">
          <button
            aria-label={t("hosts.import")}
            class="icon-btn"
            data-testid="host-import"
            disabled={props.importing}
            title={t("hosts.import")}
            type="button"
            onClick={() => props.onImportSshConfig()}
          >
            <ImportIcon />
          </button>
          <button
            aria-label={t("hosts.add")}
            class="icon-btn"
            data-testid="host-add"
            title={t("hosts.add")}
            type="button"
            onClick={() => props.onAddHostToGroup(null)}
          >
            <PlusIcon />
          </button>
          <Show when={props.hostsError}>
            <span class="hosts-load-error" title={props.hostsError ?? undefined}>!</span>
          </Show>
        </span>
      </header>
      <HostTree
        busy={props.busy}
        groups={props.groups}
        hosts={props.hosts}
        selectedHostId={props.selectedHostId}
        onAddHostToGroup={props.onAddHostToGroup}
        onCreateGroup={props.onCreateGroup}
        onDeleteHost={props.onDeleteHost}
        onEditHost={props.onEditHost}
        onSelectHost={props.onSelectHost}
      />
      <Show when={props.connectError}>
        <p class="host-error" role="alert">{props.connectError}</p>
      </Show>
    </section>
  );
};

export default HostPanel;
