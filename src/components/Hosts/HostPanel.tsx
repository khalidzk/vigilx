import { createSignal, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import type { ConnectRequest } from "../../lib/ipc/ssh";
import type { HostGroup, HostRecord } from "../../lib/hosts/model";
import HostTree from "./HostTree";
import { ImportIcon, PlusIcon } from "./icons";

interface HostPanelProps {
  disabled?: boolean;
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
  onQuickConnect: (request: ConnectRequest) => Promise<void> | void;
}

const HostPanel: Component<HostPanelProps> = (props) => {
  const { t } = useI18n();
  const [host, setHost] = createSignal("127.0.0.1");
  const [port, setPort] = createSignal(2222);
  const [user, setUser] = createSignal("vigilx");

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    const form = event.currentTarget instanceof HTMLFormElement
      ? new FormData(event.currentTarget)
      : new FormData();
    void props.onQuickConnect({
      host: host(),
      port: port(),
      user: user(),
      authKind: "password",
      secret: String(form.get("password") ?? ""),
      keyPath: null,
      proxyKind: null,
      proxyAddress: null,
      proxyPort: null,
      jumpHosts: [],
    });
  };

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
            disabled={props.importing}
            title={t("hosts.import")}
            type="button"
            onClick={() => props.onImportSshConfig()}
          >
            <ImportIcon />
          </button>
          <Show when={props.hosts.length > 0 || props.groups.length > 0}>
            <button
              aria-label={t("hosts.add")}
              class="icon-btn"
              title={t("hosts.add")}
              type="button"
              onClick={() => props.onAddHostToGroup(null)}
            >
              <PlusIcon />
            </button>
          </Show>
        </span>
        <Show when={props.hostsError}>
          <span class="hosts-load-error" title={props.hostsError ?? undefined}>!</span>
        </Show>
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
      <details class="host-quick" open>
        <summary>{t("hosts.quickConnect")}</summary>
        <form class="host-form" onSubmit={submit}>
          <label>
            <span>{t("host.address")}</span>
            <input autocomplete="off" data-testid="host-address" name="host" required spellcheck={false} value={host()} onInput={(event) => setHost(event.currentTarget.value)} />
          </label>
          <label>
            <span>{t("host.port")}</span>
            <input autocomplete="off" data-testid="host-port" inputmode="numeric" max="65535" min="1" name="port" required type="number" value={port()} onInput={(event) => setPort(Number(event.currentTarget.value))} />
          </label>
          <label>
            <span>{t("host.user")}</span>
            <input autocomplete="username" data-testid="host-user" name="user" required spellcheck={false} value={user()} onInput={(event) => setUser(event.currentTarget.value)} />
          </label>
          <label>
            <span>{t("host.password")}</span>
            <input autocomplete="current-password" data-testid="host-secret" name="password" required type="password" />
          </label>
          <button disabled={props.disabled} type="submit">
            <span data-testid="host-connect">{props.disabled ? t("host.connecting") : t("host.connect")}</span>
          </button>
          <Show when={props.connectError}>
            <p class="host-error" role="alert">{props.connectError}</p>
          </Show>
        </form>
      </details>
    </section>
  );
};

export default HostPanel;
