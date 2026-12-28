import { createEffect, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n, type MessageKey } from "../../lib/i18n";
import {
  validateHostInput,
  type HostFieldErrors,
  type HostGroup,
  type HostInput,
  type HostRecord,
} from "../../lib/hosts/model";
import { CloseIcon } from "./icons";

interface HostFormDialogProps {
  groups: HostGroup[];
  hosts: HostRecord[];
  editing: HostRecord | null;
  defaultGroupId?: string | null;
  busy?: boolean;
  onSave: (input: HostInput) => Promise<void>;
  onClose: () => void;
}

/** 由父级 Show 控制挂载/卸载：每次打开都是新实例，初始值直接取 props。 */
const HostFormDialog: Component<HostFormDialogProps> = (props) => {
  const { t } = useI18n();
  const [name, setName] = createSignal(props.editing?.name ?? "");
  const [groupId, setGroupId] = createSignal<string | null>(
    props.editing?.groupId ?? props.defaultGroupId ?? null,
  );
  const [address, setAddress] = createSignal(props.editing?.address ?? "");
  const [port, setPort] = createSignal(props.editing?.port ?? 22);
  const [user, setUser] = createSignal(props.editing?.user ?? "root");
  const [authKind, setAuthKind] = createSignal<HostInput["authKind"]>(
    props.editing?.authKind ?? "password",
  );
  const [secret, setSecret] = createSignal("");
  const [keyPath, setKeyPath] = createSignal(props.editing?.keyPath ?? "");
  const [jumpHostId, setJumpHostId] = createSignal<string | null>(
    props.editing?.jumpHostId ?? null,
  );
  const [proxyKind, setProxyKind] = createSignal<HostInput["proxyKind"]>(
    props.editing?.proxyKind ?? null,
  );
  const [proxyAddress, setProxyAddress] = createSignal(props.editing?.proxyAddress ?? "");
  const [proxyPort, setProxyPort] = createSignal(props.editing?.proxyPort ?? 1080);
  const [errors, setErrors] = createSignal<HostFieldErrors>({});
  const [saveError, setSaveError] = createSignal<string | null>(null);
  let dialogRef: HTMLFormElement | undefined;
  let restoreFocus: HTMLElement | null = null;
  createEffect(
    () => 1,
    () => {
      restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      queueMicrotask(() => dialogRef?.querySelector<HTMLInputElement>('input')?.focus());
      const onKey = (event: KeyboardEvent) => {
        if (event.key === "Escape") props.onClose();
        if (event.key !== "Tab" || !dialogRef) return;
        const focusable = Array.from(dialogRef.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'));
        const first = focusable[0];
        const last = focusable.at(-1);
        if (!first || !last) return;
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      };
      document.addEventListener("keydown", onKey);
      return () => {
        document.removeEventListener("keydown", onKey);
        if (restoreFocus?.isConnected) restoreFocus.focus();
      };
    },
  );

  const errorText = (key?: string) => (key ? t(key as MessageKey) : "");

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    const editing = props.editing;
    const input: HostInput = {
      groupId: groupId(),
      name: name().trim(),
      address: address().trim(),
      port: port(),
      user: user().trim(),
      authKind: authKind(),
      // 编辑时留空 = 保留原凭据；新建必须填写
      secret: editing ? (secret() ? secret() : null) : secret(),
      keyPath: authKind() === "key" ? keyPath().trim() || null : null,
      jumpHostId: jumpHostId(),
      proxyKind: proxyKind(),
      proxyAddress: proxyKind() ? proxyAddress().trim() || null : null,
      proxyPort: proxyKind() ? proxyPort() : null,
    };
    const nextErrors = validateHostInput(input);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    try {
      await props.onSave(input);
      props.onClose();
    } catch (caught) {
      console.error("[host-save] failed", caught);
      setSaveError(t("hosts.saveFailed"));
    }
  };

  return (
    <div class="dialog-backdrop" data-testid="host-form-dialog">
      <form class="dialog host-dialog" onSubmit={submit} role="dialog" aria-modal="true" ref={dialogRef}>
        <header class="dialog-head">
          <h3>{props.editing ? t("hosts.form.title.edit") : t("hosts.form.title.create")}</h3>
          <button aria-label={t("common.close")} class="icon-btn" type="button" onClick={() => props.onClose()}>
            <CloseIcon />
          </button>
        </header>
        <div class="dialog-body">
          <label>
            <span>{t("hosts.form.name")}</span>
            <input data-testid="host-name" value={name()} onInput={(event) => { console.error("[dialog] input", event.currentTarget.value); setName(event.currentTarget.value); }} />
            <Show when={errors().name}><em class="field-error">{errorText(errors().name)}</em></Show>
          </label>
          <label>
            <span>{t("hosts.form.group")}</span>
            <select value={groupId() ?? ""} onChange={(event) => setGroupId(event.currentTarget.value || null)}>
              <option value="">{t("hosts.form.group.none")}</option>
              <For each={props.groups}>
                {(group) => <option value={group.id}>{group.name}</option>}
              </For>
            </select>
          </label>
          <label>
            <span>{t("hosts.form.jump")}</span>
            <select value={jumpHostId() ?? ""} onChange={(event) => setJumpHostId(event.currentTarget.value || null)}>
              <option value="">{t("hosts.form.jump.none")}</option>
              <For each={props.hosts.filter((host) => host.id !== props.editing?.id)}>
                {(host) => <option value={host.id}>{host.name}</option>}
              </For>
            </select>
          </label>
          <label>
            <span>{t("hosts.form.proxy")}</span>
            <select
              value={proxyKind() ?? ""}
              onChange={(event) =>
                setProxyKind((event.currentTarget.value || null) as HostInput["proxyKind"])
              }
            >
              <option value="">{t("hosts.form.proxy.none")}</option>
              <option value="socks5">SOCKS5</option>
              <option value="http">HTTP CONNECT</option>
            </select>
          </label>
          <Show when={proxyKind()}>
            <div class="dialog-grid">
              <label>
                <span>{t("hosts.form.proxyAddress")}</span>
                <input
                  value={proxyAddress()}
                  onInput={(event) => setProxyAddress(event.currentTarget.value)}
                />
                <Show when={errors().proxyAddress}>
                  <em class="field-error">{errorText(errors().proxyAddress)}</em>
                </Show>
              </label>
              <label>
                <span>{t("host.port")}</span>
                <input
                  inputmode="numeric"
                  max="65535"
                  min="1"
                  type="number"
                  value={proxyPort()}
                  onInput={(event) => setProxyPort(Number(event.currentTarget.value))}
                />
                <Show when={errors().proxyPort}>
                  <em class="field-error">{errorText(errors().proxyPort)}</em>
                </Show>
              </label>
            </div>
          </Show>
          <div class="dialog-grid">
            <label>
              <span>{t("host.address")}</span>
              <input data-testid="dialog-host-address" value={address()} onInput={(event) => setAddress(event.currentTarget.value)} />
              <Show when={errors().address}><em class="field-error">{errorText(errors().address)}</em></Show>
            </label>
            <label>
              <span>{t("host.port")}</span>
              <input data-testid="dialog-host-port" inputmode="numeric" max="65535" min="1" type="number" value={port()} onInput={(event) => setPort(Number(event.currentTarget.value))} />
              <Show when={errors().port}><em class="field-error">{errorText(errors().port)}</em></Show>
            </label>
          </div>
          <label>
            <span>{t("host.user")}</span>
            <input data-testid="dialog-host-user" value={user()} onInput={(event) => setUser(event.currentTarget.value)} />
            <Show when={errors().user}><em class="field-error">{errorText(errors().user)}</em></Show>
          </label>
          <label>
            <span>{t("hosts.form.auth")}</span>
            <select value={authKind()} onChange={(event) => setAuthKind(event.currentTarget.value as HostInput["authKind"])}>
              <option value="password">{t("hosts.form.auth.password")}</option>
              <option value="key">{t("hosts.form.auth.key")}</option>
                <option value="agent">{t("hosts.form.auth.agent")}</option>
            </select>
          </label>
          <Show when={authKind() === "password"}>
            <label>
              <span>{props.editing ? t("hosts.form.password.replace") : t("host.password")}</span>
              <input data-testid="dialog-host-secret" autocomplete="new-password" type="password" value={secret()} onInput={(event) => setSecret(event.currentTarget.value)} />
              <Show when={errors().secret}><em class="field-error">{errorText(errors().secret)}</em></Show>
            </label>
          </Show>
          <Show when={authKind() === "key"}>
            <label>
              <span>{t("hosts.form.keyPath")}</span>
              <input spellcheck={false} value={keyPath()} onInput={(event) => setKeyPath(event.currentTarget.value)} />
              <Show when={errors().keyPath}><em class="field-error">{errorText(errors().keyPath)}</em></Show>
            </label>
            <label>
              <span>{t("hosts.form.keyPassphrase")}</span>
              <input autocomplete="new-password" type="password" value={secret()} onInput={(event) => setSecret(event.currentTarget.value)} />
              <Show when={errors().secret}><em class="field-error">{errorText(errors().secret)}</em></Show>
            </label>
          </Show>
          <Show when={saveError()}>
            <p class="host-error" role="alert">{saveError()}</p>
          </Show>
        </div>
        <footer class="dialog-foot">
          <button type="button" onClick={() => props.onClose()}>{t("common.cancel")}</button>
          <button class="primary" data-testid="host-save" disabled={props.busy} type="submit">{t("common.save")}</button>
        </footer>
      </form>
    </div>
  );
};

export default HostFormDialog;
