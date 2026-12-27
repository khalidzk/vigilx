import { createEffect, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { describeError } from "../../lib/ipc/errors";
import {
  onSftpTransfer,
  sftpCancelTransfer,
  sftpEnqueueDownload,
  sftpEnqueueUpload,
  sftpResumeTransfer,
  sftpTransferList,
  type TransferState,
} from "../../lib/ipc/sftp";

interface TransferRow {
  state: TransferState;
  sampledAt: number;
  speedBytesPerSec: number;
}

function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "—";
  const units = ["B/s", "KB/s", "MB/s", "GB/s"];
  let value = bytesPerSec;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function formatPercent(done: number, total: number | null): string {
  if (total === null || total === 0) return "—";
  return `${Math.min(100, Math.round((done / total) * 100))}%`;
}

function kindLabel(kind: string, t: (key: never) => string): string {
  if (kind === "download") return t("transfers.kind.download" as never);
  if (kind === "upload") return t("transfers.kind.upload" as never);
  return kind;
}

function stateLabel(state: string, t: (key: never) => string): string {
  switch (state) {
    case "queued": return t("transfers.state.queued" as never);
    case "running": return t("transfers.state.running" as never);
    case "resuming": return t("transfers.state.resuming" as never);
    case "completed": return t("transfers.state.completed" as never);
    case "failed": return t("transfers.state.failed" as never);
    case "cancelled": return t("transfers.state.cancelled" as never);
    default: return state;
  }
}

const TransferCenter: Component = () => {
  const { t, hasMessage } = useI18n();
  const [rows, setRows] = createSignal<TransferRow[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [actingId, setActingId] = createSignal<number>();

  createEffect(() => 1, () => {
    void (async () => {
      try {
        const initial = await sftpTransferList();
        setRows((current) => {
          const serverIds = new Set(initial.map((item) => item.id));
          const clientOnly = current.filter((row) => !serverIds.has(row.state.id));
          const byId = new Map(current.map((row) => [row.state.id, row]));
          return [
            ...initial.map((state) => {
              const existing = byId.get(state.id);
              return existing
                ? { state, sampledAt: existing.sampledAt, speedBytesPerSec: existing.speedBytesPerSec }
                : { state, sampledAt: Date.now(), speedBytesPerSec: 0 };
            }),
            ...clientOnly,
          ].sort((a, b) => a.state.id - b.state.id);
        });
      } catch (caught) {
        setError(describeError(caught, t, hasMessage));
      }
    })();
  });

  createEffect(() => 1, () => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void onSftpTransfer((incoming) => {
      setRows((list) => {
        const now = Date.now();
        const index = list.findIndex((row) => row.state.id === incoming.id);
        const speed = (() => {
          if (index === -1) return 0;
          const previous = list[index];
          const elapsed = (now - previous.sampledAt) / 1000;
          if (incoming.bytesDone < previous.state.bytesDone) {
            return 0;
          }
          if (elapsed <= 0) {
            return previous.speedBytesPerSec;
          }
          return (incoming.bytesDone - previous.state.bytesDone) / elapsed;
        })();
        const previousRow = index === -1 ? undefined : list[index];
        const sampledAt =
          previousRow && now - previousRow.sampledAt <= 0 ? previousRow.sampledAt : now;
        const next: TransferRow = { state: incoming, sampledAt, speedBytesPerSec: speed };
        if (index === -1) {
          return [...list, next].sort((a, b) => a.state.id - b.state.id);
        }
        const updated = [...list];
        updated[index] = next;
        return updated;
      });
    }).then((fn) => {
      if (disposed) {
        fn();
        return;
      }
      unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  });

  const upsert = (state: TransferState) => {
    setRows((list) => {
      const index = list.findIndex((row) => row.state.id === state.id);
      const row: TransferRow = { state, sampledAt: Date.now(), speedBytesPerSec: 0 };
      if (index === -1) return [...list, row].sort((a, b) => a.state.id - b.state.id);
      const updated = [...list];
      updated[index] = row;
      return updated;
    });
  };

  const removeRow = (id: number) => {
    setRows((list) => list.filter((row) => row.state.id !== id));
  };

  const cancel = async (transfer: TransferState) => {
    setActingId(transfer.id);
    try {
      await sftpCancelTransfer(transfer.id);
    } catch (caught) {
      setError(describeError(caught, t, hasMessage));
    } finally {
      setActingId(undefined);
    }
  };

  const resume = async (transfer: TransferState) => {
    setActingId(transfer.id);
    try {
      const next = await sftpResumeTransfer(transfer.id);
      removeRow(transfer.id);
      upsert(next);
    } catch (caught) {
      setError(describeError(caught, t, hasMessage));
    } finally {
      setActingId(undefined);
    }
  };

  const retry = async (transfer: TransferState) => {
    setActingId(transfer.id);
    try {
      if (transfer.kind === "download") {
        await sftpEnqueueDownload(transfer.sftpId, transfer.remotePath, transfer.localPath);
      } else {
        await sftpEnqueueUpload(transfer.sftpId, transfer.localPath, transfer.remotePath);
      }
      removeRow(transfer.id);
    } catch (caught) {
      setError(describeError(caught, t, hasMessage));
    } finally {
      setActingId(undefined);
    }
  };

  return (
    <section class="transfer-center" data-ui="transfer-center">
      <header class="transfer-center-head">
        <span class="transfer-center-title">{t("transfers.title")}</span>
      </header>
      <Show when={error()}>
        <p class="transfer-center-error" role="alert">{error()}</p>
      </Show>
      <ul class="transfer-center-list">
        <For each={rows()}>
          {(row) => {
            const transfer = row.state;
            const active = transfer.state === "queued" || transfer.state === "running";
            const resumable =
              transfer.resumable && (transfer.state === "failed" || transfer.state === "cancelled");
            const retryable = transfer.state === "failed" && !transfer.resumable;
            return (
              <li class="transfer-row" data-ui="transfer-row" data-state={transfer.state}>
                <div class="transfer-row-info">
                  <span class="transfer-row-kind">
                    {kindLabel(transfer.kind, t)}
                  </span>
                  <span class="transfer-row-path">{transfer.remotePath}</span>
                </div>
                <div class="transfer-row-progress">
                  <progress
                    max={transfer.totalBytes ?? undefined}
                    value={transfer.bytesDone}
                    aria-label={t("transfers.title")}
                  />
                  <span class="transfer-row-percent">
                    {formatPercent(transfer.bytesDone, transfer.totalBytes)}
                  </span>
                  <span class="transfer-row-state">
                    {stateLabel(transfer.state, t)}
                  </span>
                  <span class="transfer-row-speed" data-testid="transfer-speed">
                    {formatSpeed(row.speedBytesPerSec)}
                  </span>
                </div>
                <div class="transfer-row-actions">
                  <Show when={active}>
                    <button
                      type="button"
                      disabled={actingId() !== undefined}
                      onClick={() => void cancel(transfer)}
                    >
                      {t("transfers.cancel")}
                    </button>
                  </Show>
                  <Show when={resumable}>
                    <button
                      type="button"
                      disabled={actingId() !== undefined}
                      onClick={() => void resume(transfer)}
                    >
                      {t("transfers.resume")}
                    </button>
                  </Show>
                  <Show when={retryable}>
                    <button
                      type="button"
                      disabled={actingId() !== undefined}
                      onClick={() => void retry(transfer)}
                    >
                      {t("transfers.retry")}
                    </button>
                  </Show>
                </div>
              </li>
            );
          }}
        </For>
        <Show when={rows().length === 0}>
          <li class="transfer-row transfer-row-empty">{t("transfers.empty")}</li>
        </Show>
      </ul>
    </section>
  );
};

export default TransferCenter;
