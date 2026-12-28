import { createEffect, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { describeError } from "../../lib/ipc/errors";
import { onFileDrop } from "../../lib/ipc/drag";
import { localPathIsDir } from "../../lib/ipc/local-files";
import {
  sftpEditDiscard,
  sftpExists,
  sftpEditOpen,
  sftpEditSave,
  localReadDir,
  sftpEnqueueDownload,
  sftpHome,
  sftpMkdir,
  sftpOpen,
  sftpReadDir,
  sftpRemoveDir,
  sftpRemoveFile,
  sftpRename,
  sftpUploadDir,
  sftpEnqueueUpload,
  sftpCancelTransfer,
  sftpResumeTransfer,
  onSftpTransfer,
  type LocalEntry,
  type SftpEntry,
  type TransferState,
  type EditOpened,
} from "../../lib/ipc/sftp";

interface FilesPaneProps {
  sessionId?: string;
}

type PanelError = string | null;

/** S4 双栏文件面板：本地 ↔ 远程浏览与文件级操作（传输队列 / 远程编辑在后续 PR）。 */
const FilesPane: Component<FilesPaneProps> = (props) => {
  const { t, hasMessage } = useI18n();
  const [sftpId, setSftpId] = createSignal<number>();
  const [openError, setOpenError] = createSignal<PanelError>(null);
  const [remotePath, setRemotePath] = createSignal("/");
  const [remoteEntries, setRemoteEntries] = createSignal<SftpEntry[]>([]);
  const [selectedRemote, setSelectedRemote] = createSignal<string | null>(null);
  const [remoteError, setRemoteError] = createSignal<PanelError>(null);
  const [localPath, setLocalPath] = createSignal("");
  const [localEntries, setLocalEntries] = createSignal<LocalEntry[]>([]);
  const [selectedLocal, setSelectedLocal] = createSignal<string | null>(null);
  const [localError, setLocalError] = createSignal<PanelError>(null);
  const [busy, setBusy] = createSignal(false);
  const [transfers, setTransfers] = createSignal<TransferState[]>([]);
  const [editing, setEditing] = createSignal<EditOpened | null>(null);
  const [dragging, setDragging] = createSignal(false);
  const [resumingId, setResumingId] = createSignal<number>();

  const loadLocal = async (path: string) => {
    try {
      const entries = await localReadDir(path);
      setLocalEntries(entries);
      setLocalPath(path);
      setSelectedLocal(null);
      setLocalError(null);
    } catch (caught) {
      setLocalError(describeError(caught, t, hasMessage));
    }
  };

  const loadRemote = async (path: string) => {
    const id = sftpId();
    if (id === undefined) return;
    try {
      const entries = await sftpReadDir(id, path);
      setRemoteEntries(entries);
      setRemotePath(path);
      setSelectedRemote(null);
      setRemoteError(null);
    } catch (caught) {
      setRemoteError(describeError(caught, t, hasMessage));
    }
  };

  createEffect(
    () => ({ sessionId: props.sessionId }),
    ({ sessionId }) => {
      if (!sessionId) {
        setSftpId(undefined);
        return;
      }
      void (async () => {
        try {
          const opened = await sftpOpen(sessionId);
          setSftpId(opened.sftpId);
          setOpenError(null);
          const home = await sftpHome(opened.sftpId);
          setRemotePath(home);
          await loadRemote(home);
        } catch (caught) {
          setOpenError(describeError(caught, t, hasMessage));
        }
      })();
    },
  );

  // 订阅传输状态事件；cleanup 由 effect 生命周期调用（unlisten 在异步注册后落位）。
  createEffect(
    () => 1,
    () => {
      let unlisten: (() => void) | undefined;
      void onSftpTransfer((state) => {
        if (state.sftpId !== sftpId()) return;
        setTransfers((list) => {
          const index = list.findIndex((item) => item.id === state.id);
          if (index === -1) return [...list, state];
          const next = [...list];
          next[index] = state;
          return next;
        });
      });
      return () => unlisten?.();
    },
  );

  createEffect(
    () => 1,
    () => {
      queueMicrotask(() => void loadLocal(""));
    },
  );

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const remoteJoin = (name: string) =>
    remotePath().endsWith("/") ? remotePath() + name : remotePath() + "/" + name;

  const selectedRemoteEntry = () =>
    remoteEntries().find((entry) => entry.name === selectedRemote()) ?? null;
  const selectedLocalEntry = () =>
    localEntries().find((entry) => entry.name === selectedLocal()) ?? null;

  const downloadSelected = () =>
    run(async () => {
      const entry = selectedRemoteEntry();
      const id = sftpId();
      if (!entry || entry.kind === "Dir" || id === undefined) return;
      await sftpEnqueueDownload(id, remoteJoin(entry.name), localJoin(localPath(), entry.name));
      await loadLocal(localPath());
    });

  const uploadSelected = () =>
    run(async () => {
      const entry = selectedLocalEntry();
      const id = sftpId();
      if (!entry || entry.kind === "Dir" || id === undefined) return;
      const target = remoteJoin(entry.name);
      if (await remoteExistsWithConfirm(id, target, entry.name)) return;
      await sftpEnqueueUpload(id, localJoin(localPath(), entry.name), target);
      await loadRemote(remotePath());
    });

  /** 远端已有同名文件时询问是否覆盖；返回 true = 用户取消。 */
  const remoteExistsWithConfirm = async (id: number, target: string, name: string) =>
    (await sftpExists(id, target).catch(() => false)) &&
    !window.confirm(t("files.overwriteConfirm", { name }));

  const newFolder = () =>
    run(async () => {
      const id = sftpId();
      if (id === undefined) return;
      const name = window.prompt(t("files.newFolderPrompt"))?.trim();
      if (!name) return;
      await sftpMkdir(id, remoteJoin(name));
      await loadRemote(remotePath());
    });

  const renameSelected = () =>
    run(async () => {
      const entry = selectedRemoteEntry();
      const id = sftpId();
      if (!entry || id === undefined) return;
      const nextName = window.prompt(t("files.renamePrompt", { name: entry.name }))?.trim();
      if (!nextName || nextName === entry.name) return;
      await sftpRename(id, remoteJoin(entry.name), remoteJoin(nextName));
      await loadRemote(remotePath());
    });

  const deleteSelected = () =>
    run(async () => {
      const entry = selectedRemoteEntry();
      const id = sftpId();
      if (!entry || id === undefined) return;
      if (!window.confirm(t("files.deleteConfirm", { name: entry.name }))) return;
      const target = remoteJoin(entry.name);
      await (entry.kind === "Dir" ? sftpRemoveDir(id, target) : sftpRemoveFile(id, target));
      await loadRemote(remotePath());
    });

  const editSelected = () =>
    run(async () => {
      const entry = selectedRemoteEntry();
      const id = sftpId();
      if (!entry || entry.kind === "Dir" || id === undefined) return;
      setEditing(await sftpEditOpen(id, remoteJoin(entry.name)));
    });

  const saveEditing = (force: boolean) =>
    run(async () => {
      const current = editing();
      if (!current) return;
      const result = await sftpEditSave(current.editId, force);
      if (result.conflict) {
        if (!window.confirm(t("files.editConflictConfirm", { name: current.remotePath }))) return;
        await sftpEditSave(current.editId, true);
      }
      setEditing(null);
      await loadRemote(remotePath());
    });

  const discardEditing = () =>
    run(async () => {
      const current = editing();
      if (!current) return;
      await sftpEditDiscard(current.editId);
      setEditing(null);
    });

  const uploadDroppedPaths = (paths: string[]) =>
    run(async () => {
      const id = sftpId();
      if (id === undefined || paths.length === 0) return;
      for (const dropped of paths) {
        const isDirectory = await localPathIsDir(dropped);
        if (isDirectory) {
          const dirName = dropped.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "upload";
          if (await remoteExistsWithConfirm(id, remoteJoin(dirName), dirName)) continue;
          await sftpUploadDir(id, dropped, remotePath());
        } else {
          const fileName = dropped.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "upload.bin";
          const target = remoteJoin(fileName);
          if (await remoteExistsWithConfirm(id, target, fileName)) continue;
          await sftpEnqueueUpload(id, dropped, target);
        }
      }
      await loadRemote(remotePath());
    });

  // Tauri 拖放（OS 文件 / 目录）：进入面板显示遮罩，放下即上传到当前远端目录。
  createEffect(
    () => 1,
    () => {
      let unlisten: (() => void) | undefined;
      void onFileDrop({
        onEnter: () => setDragging(true),
        onLeave: () => setDragging(false),
        onDrop: (paths) => {
          setDragging(false);
          void uploadDroppedPaths(paths);
        },
      })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => undefined);
      return () => unlisten?.();
    },
  );

  return (
    <section class="files-pane" data-ui="files-pane">
      <Show when={props.sessionId} fallback={<p class="files-hint">{t("files.notConnected")}</p>}>
        <Show when={openError() === null} fallback={<p class="files-hint">{openError()}</p>}>
          <div class="files-columns">
            <div class="files-column">
              <header class="files-head">
                <span class="files-label">{t("files.local")}</span>
                <div class="files-path">
                  <input
                    value={localPath()}
                    aria-label={t("files.localPath")}
                    onChange={(event) => void loadLocal(event.currentTarget.value)}
                  />
                  <button type="button" onClick={() => void loadLocal(localParent(localPath()))}>
                    {t("files.parent")}
                  </button>
                </div>
              </header>
              <Show when={localError()}>
                <p class="files-error">{localError()}</p>
              </Show>
              <ul class="files-list">
                <For each={localEntries()}>
                  {(entry) => (
                    <li>
                      <button
                        type="button"
                        class={`files-row${selectedLocal() === entry.name ? " selected" : ""}`}
                        onClick={() => {
                          setSelectedLocal(entry.name);
                          if (entry.kind === "Dir") void loadLocal(localJoin(localPath(), entry.name));
                        }}
                      >
                        <span class="files-name">{entry.name}</span>
                        <span class="files-size">
                          {entry.kind === "Dir" ? "—" : String(entry.size ?? "—")}
                        </span>
                      </button>
                    </li>
                  )}
                </For>
                <Show when={localEntries().length === 0}>
                  <li class="files-row files-empty">{t("files.empty")}</li>
                </Show>
              </ul>
              <div class="files-actions">
                <button type="button" disabled={busy()} onClick={() => void uploadSelected()}>
                  {t("files.upload")}
                </button>
              </div>
            </div>
            <div class="files-column">
              <header class="files-head">
                <span class="files-label">{t("files.remote")}</span>
                <div class="files-path">
                  <input
                    value={remotePath()}
                    aria-label={t("files.remotePath")}
                    onChange={(event) => void loadRemote(event.currentTarget.value)}
                  />
                  <button type="button" onClick={() => void loadRemote(parentPath(remotePath()))}>
                    {t("files.parent")}
                  </button>
                </div>
              </header>
              <Show when={remoteError()}>
                <p class="files-error">{remoteError()}</p>
              </Show>
              <ul class="files-list">
                <For each={remoteEntries()}>
                  {(entry) => (
                    <li>
                      <button
                        type="button"
                        class={`files-row${selectedRemote() === entry.name ? " selected" : ""}`}
                        onClick={() => {
                          setSelectedRemote(entry.name);
                          if (entry.kind === "Dir") void loadRemote(remoteJoin(entry.name));
                        }}
                      >
                        <span class="files-name">{entry.name}</span>
                        <span class="files-size">
                          {entry.kind === "Dir" ? "—" : String(entry.size ?? "—")}
                        </span>
                      </button>
                    </li>
                  )}
                </For>
                <Show when={remoteEntries().length === 0}>
                  <li class="files-row files-empty">{t("files.empty")}</li>
                </Show>
              </ul>
              <div class="files-actions">
                <button type="button" disabled={busy()} onClick={() => void newFolder()}>
                  {t("files.newFolder")}
                </button>
                <button
                  type="button"
                  disabled={busy() || !selectedRemote()}
                  onClick={() => void renameSelected()}
                >
                  {t("files.rename")}
                </button>
                <button
                  type="button"
                  disabled={busy() || !selectedRemote()}
                  onClick={() => void deleteSelected()}
                >
                  {t("files.delete")}
                </button>
                <button
                  type="button"
                  disabled={busy() || !selectedRemoteEntry() || selectedRemoteEntry()?.kind === "Dir"}
                  onClick={() => void downloadSelected()}
                >
                  {t("files.download")}
                </button>
                <button
                  type="button"
                  disabled={busy() || !selectedRemoteEntry() || selectedRemoteEntry()?.kind === "Dir" || editing() !== null}
                  onClick={() => void editSelected()}
                >
                  {t("files.edit")}
                </button>
              </div>
            </div>
          </div>
          <Show when={editing()}>
            <div class="files-editing" data-testid="files-editing">
              <span class="files-name">{t("files.editingHint", { name: editing()!.remotePath })}</span>
              <button type="button" disabled={busy()} onClick={() => void saveEditing(false)}>
                {t("files.saveEdit")}
              </button>
              <button type="button" disabled={busy()} onClick={() => void discardEditing()}>
                {t("files.discardEdit")}
              </button>
            </div>
          </Show>
          <Show when={dragging()}>
            <div class="files-drop-overlay" data-testid="files-drop-overlay">
              {t("files.dropHint")}
            </div>
          </Show>
          <div class="files-transfers">
            <span class="files-label">{t("transfers.title")}</span>
            <ul class="files-list">
              <For each={transfers()}>
                {(transfer) => (
                  <li class="files-transfer" data-state={transfer.state}>
                    <span class="files-name">{transfer.remotePath}</span>
                    <span class="files-size">
                      {t(
                        `transfers.state.${transfer.state as
                          | "queued"
                          | "running"
                        | "resuming"
                          | "completed"
                          | "failed"
                          | "cancelled"}`,
                      )}
                      {transfer.totalBytes !== null
                        ? ` ${Math.round((transfer.bytesDone / transfer.totalBytes) * 100)}%`
                        : ""}
                    </span>
                    <Show when={transfer.state === "queued" || transfer.state === "running"}>
                      <button
                        type="button"
                        onClick={() => void sftpCancelTransfer(transfer.id)}
                      >
                        {t("transfers.cancel")}
                      </button>
                    </Show>
                    <Show
                      when={transfer.resumable && (transfer.state === "failed" || transfer.state === "cancelled")}
                    >
                      <button
                        type="button"
                        disabled={resumingId() !== undefined}
                        onClick={() => {
                          const currentSftpId = sftpId();
                          if (currentSftpId === undefined || resumingId() !== undefined) return;
                          setResumingId(transfer.id);
                          void (async () => {
                            try {
                              const next = await sftpResumeTransfer(transfer.id);
                              setTransfers((list) => {
                                const withoutOld = list.filter((item) => item.id !== transfer.id);
                                if (next.sftpId !== currentSftpId) return withoutOld;
                                const index = withoutOld.findIndex((item) => item.id === next.id);
                                if (index === -1) return [...withoutOld, next];
                                const updated = [...withoutOld];
                                updated[index] = next;
                                return updated;
                              });
                            } catch (caught) {
                              setRemoteError(describeError(caught, t, hasMessage));
                            } finally {
                              setResumingId(undefined);
                            }
                          })();
                        }}
                      >
                        {t("transfers.resume")}
                      </button>
                    </Show>
                  </li>
                )}
              </For>
              <Show when={transfers().length === 0}>
                <li class="files-row files-empty">{t("transfers.empty")}</li>
              </Show>
            </ul>
          </div>
        </Show>
      </Show>
    </section>
  );
};

export default FilesPane;

function parentPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const withoutTrailing = normalized.replace(/\/+$/, "");
  const cut = withoutTrailing.lastIndexOf("/");
  if (cut <= 0) return "/";
  return withoutTrailing.slice(0, cut);
}

function localParent(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  return cut <= 0 ? trimmed : trimmed.slice(0, cut);
}

function localJoin(base: string, name: string): string {
  const separator = base.includes("\\") ? "\\" : "/";
  const trimmed = /[\\/]$/.test(base) ? base : base + separator;
  return trimmed + name;
}
