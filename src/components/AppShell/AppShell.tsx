import { createEffect, createRenderEffect, createSignal, lazy, Loading, Show, type Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { describeError, parseHostKeyChanged } from "../../lib/ipc/errors";
import { onAuditUnhealthy } from "../../lib/ipc/audit";
import { connectSsh, type ConnectRequest } from "../../lib/ipc/ssh";
import { importSshConfig } from "../../lib/ipc/ssh-config";
import { hostRepository, resolveConnectRequest } from "../../lib/hosts/repository";
import { mapSshConfigEntries } from "../../lib/hosts/import";
import type { HostGroup, HostInput, HostRecord } from "../../lib/hosts/model";
import HostPanel from "../Hosts/HostPanel";
import HostFormDialog from "../Hosts/HostFormDialog";
import FilesPane from "../Files/FilesPane";
import StatusBar from "../StatusBar/StatusBar";
import IconRail from "../Workbench/IconRail";
import WorkspaceTabs from "../Workbench/WorkspaceTabs";
import CommandBar from "../Workbench/CommandBar";
import MonitorPanel from "../Monitor/MonitorPanel";
import TransferCenter from "../Transfers/TransferCenter";
import SettingsDialog from "../Settings/SettingsDialog";
import { useGlobalShortcuts } from "../../lib/shortcuts/use-global-shortcuts";
import { useSettingsService } from "../../lib/settings/provider";

const MultipaneHost = lazy(() => import("../Terminal/MultipaneHost"));
const ChatPanel = lazy(() => import("../Ai/ChatPanel"));

type WorkbenchView = "terminal" | "files" | "transfer" | "ai";

interface AppShellProps {
  activeTheme: "light" | "dark";
}

/** 三栏外壳：文案走 i18n，状态栏按插槽注册表渲染（ADR-0004 §2.4）。 */
const AppShell: Component<AppShellProps> = (props) => {
  const { t, hasMessage } = useI18n();
  const settingsService = useSettingsService();
  const [sessionId, setSessionId] = createSignal<string>();
  const [connecting, setConnecting] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [reconnectHostId, setReconnectHostId] = createSignal<string | null>(null);
  const [connectionClosed, setConnectionClosed] = createSignal(false);
  const [reconnectAttempt, setReconnectAttempt] = createSignal(0);
  const [hostPanelHidden, setHostPanelHidden] = createSignal(false);
  const [monitorPanelHidden, setMonitorPanelHidden] = createSignal(false);
  const [hostKeyWarning, setHostKeyWarning] = createSignal<{ stored: string; presented: string } | null>(null);
  let acceptedHostKey: string | null = null;
  const [groups, setGroups] = createSignal<HostGroup[]>([]);
  const [hosts, setHosts] = createSignal<HostRecord[]>([]);
  const [hostsError, setHostsError] = createSignal<string | null>(null);
  const [hostsBusy, setHostsBusy] = createSignal(false);
  const [selectedHostId, setSelectedHostId] = createSignal<string | null>(null);
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [editingHost, setEditingHost] = createSignal<HostRecord | null>(null);
  const [dialogGroupId, setDialogGroupId] = createSignal<string | null>(null);
  const [savingHost, setSavingHost] = createSignal(false);
  const [importing, setImporting] = createSignal(false);
  const [view, setView] = createSignal<WorkbenchView>("terminal");
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  createEffect(
    () => settingsService.settings().workbench,
    (workbench) => {
      setHostPanelHidden(workbench.hostPanelHidden);
      setMonitorPanelHidden(workbench.monitorPanelHidden);
    },
  );
  const toggleHostPanel = () => {
    const hidden = !hostPanelHidden();
    setHostPanelHidden(hidden);
    void settingsService.update({ workbench: { ...settingsService.settings().workbench, hostPanelHidden: hidden } });
  };
  const toggleMonitorPanel = () => {
    const hidden = !monitorPanelHidden();
    setMonitorPanelHidden(hidden);
    void settingsService.update({ workbench: { ...settingsService.settings().workbench, monitorPanelHidden: hidden } });
  };
  useGlobalShortcuts(
    () => settingsService.settings().shortcuts,
    {
      openSettings: () => setSettingsOpen(true),
      toggleFiles: () => setView((current) => (current === "files" ? "terminal" : "files")),
      toggleTransfers: () => setView((current) => (current === "transfer" ? "terminal" : "transfer")),
    },
  );
  const [auditBroken, setAuditBroken] = createSignal(false);

  // 审计写入失败 → 状态栏告警（进程内一次性订阅）。
  createEffect(
    () => 1,
    () => {
      let unlisten: (() => void) | undefined;
      void onAuditUnhealthy(() => setAuditBroken(true)).then((fn) => {
        unlisten = fn;
      });
      return () => unlisten?.();
    },
  );


  const selectedHost = () =>
    hosts().find((host) => host.id === selectedHostId()) ?? null;
  const selectedHostname = () => selectedHost()?.name ?? t("app.name");
  const selectedAddress = () => selectedHost()?.address ?? "—";

  const refreshHosts = async () => {
    setHostsBusy(true);
    try {
      const [nextGroups, nextHosts] = await Promise.all([
        hostRepository.listGroups(),
        hostRepository.listHosts(),
      ]);
      setGroups(nextGroups);
      setHosts(nextHosts);
      setHostsError(null);
    } catch {
      setHostsError(t("hosts.loadFailed"));
    } finally {
      setHostsBusy(false);
    }
  };

  createRenderEffect(() => 1, () => {
    queueMicrotask(() => {
      void refreshHosts();
    });
  });

  const connectSession = async (request: ConnectRequest) => {
    setConnecting(true);
    setError(null);
    try {
      const result = await connectSsh(request);
      setSessionId(result.sessionId);
      return result;
    } catch (caught) {
      setError(describeError(caught, t, hasMessage));
      throw caught;
    } finally {
      setConnecting(false);
    }
  };

  const connectSaved = async (record: HostRecord, acceptedHostKeyChange = false) => {
    setSelectedHostId(record.id);
    if (!acceptedHostKeyChange && connectionClosed() && selectedHostId() === record.id) {
      if (!window.confirm(t("hosts.reconnect.confirm", { name: record.name }))) {
        setConnectionClosed(false);
        return;
      }
      setConnectionClosed(false);
    }
    const request = await resolveConnectRequest(record, undefined, hosts());
    if (acceptedHostKeyChange) request.acceptedHostKey = acceptedHostKey;
    try {
      const result = await connectSession(request);
      if (result) {
        setReconnectHostId(null);
        setConnectionClosed(false);
      }
    } catch (caught) {
      const report = parseHostKeyChanged(caught);
      if (report) {
        setHostKeyWarning(report);
        setReconnectHostId(record.id);
      }
    }
  };

  const markConnectionClosed = () => {
    setConnectionClosed(true);
    setSessionId(undefined);
    setReconnectHostId(selectedHostId());
    setReconnectAttempt(0);
  };

  createEffect(
    () => ({
      closed: connectionClosed(),
      record: reconnectHostId(),
      enabled: settingsService.settings().connection.autoReconnect,
      delayMs: settingsService.settings().connection.reconnectDelayMs,
      maxAttempts: settingsService.settings().connection.maxReconnectAttempts,
      attempt: reconnectAttempt(),
      hosts: hosts(),
    }),
    ({ closed, record, enabled, delayMs, maxAttempts, attempt, hosts: currentHosts }) => {
      if (!closed || !record || !enabled || attempt >= maxAttempts) return;
      const host = currentHosts.find((candidate) => candidate.id === record);
      if (!host) return;
      const timer = setTimeout(() => {
        setReconnectAttempt((current) => current + 1);
        void connectSaved(host);
      }, delayMs);
      return () => clearTimeout(timer);
    },
  );

  const openCreateHost = (groupId: string | null) => {
    setEditingHost(null);
    setDialogGroupId(groupId);
    setDialogOpen(true);
  };

  const openEditHost = (record: HostRecord) => {
    setEditingHost(record);
    setDialogOpen(true);
  };

  const createGroup = async () => {
    const name = window.prompt(t("hosts.groupName"))?.trim();
    if (!name) return;
    await hostRepository.createGroup(name);
    await refreshHosts();
  };

  const deleteHost = async (record: HostRecord) => {
    if (!window.confirm(t("hosts.confirm.delete", { name: record.name }))) return;
    try {
      await hostRepository.deleteHost(record);
      if (selectedHostId() === record.id) setSelectedHostId(null);
      await refreshHosts();
    } catch {
      setHostsError(t("hosts.deleteFailed"));
    }
  };

  const importSsh = async () => {
    if (importing()) return;
    setImporting(true);
    try {
      const entries = await importSshConfig();
      const { inputs, skipped } = mapSshConfigEntries(entries);
      const names = new Set(hosts().map((host) => host.name));
      let imported = 0;
      for (const input of inputs) {
        if (names.has(input.name)) continue;
        const record: HostRecord = {
          id: crypto.randomUUID(),
          groupId: input.groupId,
          name: input.name,
          address: input.address,
          port: input.port,
          user: input.user,
          authKind: input.authKind,
          credentialRef: null,
          keyPath: input.keyPath,
          jumpHostId: input.jumpHostId,
          proxyKind: input.proxyKind,
          proxyAddress: input.proxyAddress,
          proxyPort: input.proxyPort,
          sortOrder: 0,
        };
        await hostRepository.createHost(record, input.secret ?? "");
        imported += 1;
      }
      await refreshHosts();
      window.alert(t("hosts.imported", { imported, skipped: skipped.length + inputs.length - imported }));
    } catch (caught) {
      setHostsError(describeError(caught, t, hasMessage));
    } finally {
      setImporting(false);
    }
  };

  const saveHost = async (input: HostInput) => {
    setSavingHost(true);
    try {
      const editing = editingHost();
      if (editing) {
        await hostRepository.updateHost(
          { ...editing, ...input, id: editing.id, sortOrder: editing.sortOrder },
          input.secret,
        );
      } else {
        const record: HostRecord = {
          id: crypto.randomUUID(),
          groupId: input.groupId,
          name: input.name,
          address: input.address,
          port: input.port,
          user: input.user,
          authKind: input.authKind,
          credentialRef: null,
          keyPath: input.keyPath,
          jumpHostId: null,
          proxyKind: null,
          proxyAddress: null,
          proxyPort: null,
          sortOrder: 0,
        };
        await hostRepository.createHost(record, input.secret ?? "");
        setSelectedHostId(record.id);
      }
      await refreshHosts();
    } finally {
      setSavingHost(false);
    }
  };

  return (
    <div class={`app-shell${hostPanelHidden() ? " host-panel-hidden" : ""}${monitorPanelHidden() ? " monitor-panel-hidden" : ""}`} data-theme-mode={props.activeTheme}>
      <IconRail
        active={view()}
        onSelect={(id) => setView(id)}
        onSettings={() => setSettingsOpen(true)}
      />
      <div class="workbench-panel-controls">
        <button type="button" data-testid="toggle-host-panel" aria-pressed={hostPanelHidden() ? "false" : "true"} onClick={toggleHostPanel}>
          {t("workbench.hostPanel")}
        </button>
        <button type="button" data-testid="toggle-monitor-panel" aria-pressed={monitorPanelHidden() ? "false" : "true"} onClick={toggleMonitorPanel}>
          {t("workbench.monitorPanel")}
        </button>
      </div>
      <aside class="app-panel host-panel" hidden={hostPanelHidden()}>
        <HostPanel
          busy={hostsBusy()}
          connectError={error()}
          groups={groups()}
          hosts={hosts()}
          hostsError={hostsError()}
          importing={importing()}
          selectedHostId={selectedHostId()}
          onAddHostToGroup={openCreateHost}
          onCreateGroup={() => void createGroup()}
          onDeleteHost={(record) => void deleteHost(record)}
          onEditHost={openEditHost}
          onImportSshConfig={() => void importSsh()}
          onSelectHost={(record) => void connectSaved(record)}
        />
      </aside>
      <Show when={hostKeyWarning()}>
        <div class="dialog-backdrop" role="alertdialog" aria-modal="true" data-testid="host-key-dialog">
          <section class="dialog host-key-dialog">
            <h3>{t("hosts.hostKey.title")}</h3>
            <p>{t("hosts.hostKey.changed")}</p>
            <dl>
              <dt>{t("hosts.hostKey.stored")}</dt><dd data-testid="host-key-stored">{hostKeyWarning()?.stored}</dd>
              <dt>{t("hosts.hostKey.presented")}</dt><dd data-testid="host-key-presented">{hostKeyWarning()?.presented}</dd>
            </dl>
            <footer class="dialog-foot">
              <button type="button" onClick={() => setHostKeyWarning(null)}>{t("common.cancel")}</button>
              <button
                type="button"
                data-testid="accept-host-key"
                onClick={() => {
                  const record = hosts().find((host) => host.id === reconnectHostId());
                  acceptedHostKey = hostKeyWarning()?.presented ?? null;
                  setHostKeyWarning(null);
                  if (record) void connectSaved(record, true);
                }}
              >
                {t("hosts.hostKey.accept")}
              </button>
            </footer>
          </section>
        </div>
      </Show>
      <main class="app-session">
        <WorkspaceTabs hostname={selectedHostname()} connected={Boolean(sessionId())} />
        <Show when={connectionClosed() && selectedHost()}>
          <button class="reconnect-session" type="button" data-testid="reconnect-session" onClick={() => void connectSaved(selectedHost()!)}>
            {t("hosts.reconnect")}
          </button>
        </Show>
        <div class="terminal-area">
          <Show
            when={view() === "terminal"}
            fallback={
              <Show when={view() === "files"} fallback={
                <Show when={view() === "ai"} fallback={<TransferCenter />}>
                  <Loading fallback={<section class="terminal-placeholder">...</section>}>
                    <ChatPanel sessionId={sessionId()} hostname={selectedHostname()} />
                  </Loading>
                </Show>
              }>
                <FilesPane sessionId={sessionId()} />
              </Show>
            }
          >
            <Loading fallback={<section class="terminal-placeholder">...</section>}>
              <Show when={sessionId() ?? "none"} keyed>
                {(id) => <MultipaneHost sessionId={id === "none" ? undefined : id} onClosed={markConnectionClosed} />}
              </Show>
            </Loading>
          </Show>
        </div>
        <CommandBar />
      </main>
      <Show when={!monitorPanelHidden()}>
        <MonitorPanel
        hostname={selectedHostname()}
        address={selectedAddress()}
        sessionId={sessionId()}
        connected={Boolean(sessionId())}
        />
      </Show>
      <Show when={auditBroken()}>
        <div class="audit-warning" role="alert">
          {t("audit.warning")}
        </div>
      </Show>
      <StatusBar />
      <Show when={dialogOpen()}>
        <HostFormDialog
          busy={savingHost() || connecting()}
          defaultGroupId={dialogGroupId()}
          editing={editingHost()}
          groups={groups()}
            hosts={hosts()}
          onClose={() => setDialogOpen(false)}
          onSave={saveHost}
        />
      </Show>
      <SettingsDialog open={settingsOpen()} onClose={() => setSettingsOpen(false)} />
    </div>
  );
};

export default AppShell;
