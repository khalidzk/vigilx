import { createRenderEffect, createSignal, lazy, Loading, Show, type Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { describeError } from "../../lib/ipc/errors";
import { connectSsh, type ConnectRequest } from "../../lib/ipc/ssh";
import { hostRepository, resolveConnectRequest } from "../../lib/hosts/repository";
import type { HostGroup, HostInput, HostRecord } from "../../lib/hosts/model";
import HostPanel from "../Hosts/HostPanel";
import HostFormDialog from "../Hosts/HostFormDialog";
import StatusBar from "../StatusBar/StatusBar";

const TerminalPane = lazy(() => import("../Terminal/TerminalPane"));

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
    const request = await resolveConnectRequest(record);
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
      <aside class="app-panel host-panel">
        <HostPanel
          busy={hostsBusy()}
          connectError={error()}
          disabled={connecting()}
          groups={groups()}
          hosts={hosts()}
          hostsError={hostsError()}
          selectedHostId={selectedHostId()}
          onAddHostToGroup={openCreateHost}
          onCreateGroup={() => void createGroup()}
          onDeleteHost={(record) => void deleteHost(record)}
          onEditHost={openEditHost}
          onQuickConnect={(request) => connectSession(request)}
          onSelectHost={(record) => void connectSaved(record)}
        />
      </aside>
      <main class="app-session">
        <h1>{t("shell.session.title")}</h1>
        <Loading fallback={<section class="terminal-placeholder">...</section>}>
          <TerminalPane sessionId={sessionId()} />
        </Loading>
      </main>
      <aside class="app-panel monitor-panel">
        <h2>{t("shell.monitor.title")}</h2>
        <p>{t("shell.monitor.subtitle")}</p>
      </aside>
      <StatusBar />
      <Show when={dialogOpen()}>
        <HostFormDialog
          busy={savingHost() || connecting()}
          defaultGroupId={dialogGroupId()}
          editing={editingHost()}
          groups={groups()}
          onClose={() => setDialogOpen(false)}
          onSave={saveHost}
        />
      </Show>
    </div>
  );
};

export default AppShell;
