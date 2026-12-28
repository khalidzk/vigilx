import { createEffect, createRenderEffect, createSignal, lazy, Loading, Show, type Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { describeError } from "../../lib/ipc/errors";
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

interface AppShellProps {
  activeTheme: "light" | "dark";
}

/** 三栏外壳：文案走 i18n，状态栏按插槽注册表渲染（ADR-0004 §2.4）。 */
const AppShell: Component<AppShellProps> = (props) => {
  const { t, hasMessage } = useI18n();
  const [sessionId, setSessionId] = createSignal<string>();
  const [connecting, setConnecting] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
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
  const [view, setView] = createSignal<"terminal" | "files" | "transfer">("terminal");
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const settingsService = useSettingsService();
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
    } catch (caught) {
      setError(describeError(caught, t, hasMessage));
    } finally {
      setConnecting(false);
    }
  };

  const connectSaved = async (record: HostRecord) => {
    setSelectedHostId(record.id);
    const request = await resolveConnectRequest(record, undefined, hosts());
    await connectSession(request);
  };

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
    await hostRepository.deleteHost(record);
    if (selectedHostId() === record.id) setSelectedHostId(null);
    await refreshHosts();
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
    <div class="app-shell" data-theme-mode={props.activeTheme}>
      <IconRail
        active={view()}
        onSelect={(id) => setView(id)}
        onSettings={() => setSettingsOpen(true)}
      />
      <aside class="app-panel host-panel">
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
      <main class="app-session">
        <WorkspaceTabs hostname={selectedHostname()} connected={Boolean(sessionId())} />
        <div class="terminal-area">
          <Show
            when={view() === "terminal"}
            fallback={
              <Show when={view() === "files"} fallback={<TransferCenter />}>
                <FilesPane sessionId={sessionId()} />
              </Show>
            }
          >
            <Loading fallback={<section class="terminal-placeholder">...</section>}>
              <Show when={sessionId() ?? "none"} keyed>
                {(id) => <MultipaneHost sessionId={id === "none" ? undefined : id} />}
              </Show>
            </Loading>
          </Show>
        </div>
        <CommandBar />
      </main>
      <MonitorPanel
        hostname={selectedHostname()}
        address={selectedAddress()}
        sessionId={sessionId()}
        connected={Boolean(sessionId())}
      />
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
