import { createSignal, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import type { ConnectRequest } from "../../lib/ipc/ssh";

interface HostPanelProps {
  disabled?: boolean;
  error?: string | null;
  onSubmit: (request: ConnectRequest) => Promise<void> | void;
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
    void props.onSubmit({
      host: host(),
      port: port(),
      user: user(),
      authKind: "password",
      secret: String(form.get("password") ?? ""),
      keyPath: null,
    });
  };

  return (
    <form class="host-form" onSubmit={submit}>
      <h2>{t("shell.hosts.title")}</h2>
      <p>{t("shell.hosts.subtitle")}</p>
      <label>
        <span>{t("host.address")}</span>
        <input
          autocomplete="off"
          data-testid="host-address"
          name="host"
          required
          spellcheck={false}
          value={host()}
          onInput={(event) => setHost(event.currentTarget.value)}
        />
      </label>
      <label>
        <span>{t("host.port")}</span>
        <input
          autocomplete="off"
          data-testid="host-port"
          inputmode="numeric"
          min="1"
          max="65535"
          name="port"
          required
          type="number"
          value={port()}
          onInput={(event) => setPort(Number(event.currentTarget.value))}
      />
      </label>
      <label>
        <span>{t("host.user")}</span>
        <input
          autocomplete="username"
          data-testid="host-user"
          name="user"
          required
          spellcheck={false}
          value={user()}
          onInput={(event) => setUser(event.currentTarget.value)}
        />
      </label>
      <label>
        <span>{t("host.password")}</span>
        <input
          autocomplete="current-password"
          data-testid="host-secret"
          name="password"
          required
          type="password"
        />
      </label>
      <button disabled={props.disabled} type="submit">
        <span data-testid="host-connect">
        {props.disabled ? t("host.connecting") : t("host.connect")}
        </span>
      </button>
      <Show when={props.error}>
        <p class="host-error" role="alert">{props.error}</p>
      </Show>
    </form>
  );
};

export default HostPanel;
