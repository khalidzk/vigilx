import { render } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import {
  onSftpTransfer,
  sftpCancelTransfer,
  sftpEnqueueDownload,
  sftpEnqueueUpload,
  sftpResumeTransfer,
  sftpTransferList,
  type TransferState,
} from "../../lib/ipc/sftp";
import TransferCenter from "./TransferCenter";

vi.mock("../../lib/ipc/sftp", () => ({
  sftpCancelTransfer: vi.fn().mockResolvedValue(true),
  sftpEnqueueDownload: vi.fn(),
  sftpEnqueueUpload: vi.fn(),
  sftpResumeTransfer: vi.fn(),
  sftpTransferList: vi.fn().mockResolvedValue([]),
  onSftpTransfer: vi.fn().mockResolvedValue(() => undefined),
}));

function makeTransfer(overrides: Partial<TransferState> = {}): TransferState {
  return {
    id: 1,
    sftpId: 7,
    kind: "download",
    remotePath: "/remote/file.bin",
    localPath: "C:\\tmp\\file.bin",
    state: "running",
    bytesDone: 64 * 1024,
    totalBytes: 192 * 1024,
    error: null,
    resumable: false,
    resumeOffsetBytes: 0,
    ...overrides,
  };
}

function renderCenter() {
  const i18n = createI18n("zh-CN");
  return render(() => (
    <I18nProvider i18n={i18n}>
      <TransferCenter />
    </I18nProvider>
  ));
}

describe("TransferCenter", () => {
  beforeEach(() => {
    vi.mocked(sftpTransferList).mockReset().mockResolvedValue([]);
    vi.mocked(onSftpTransfer).mockReset().mockResolvedValue(() => undefined);
    vi.mocked(sftpCancelTransfer).mockReset().mockResolvedValue(true);
    vi.mocked(sftpResumeTransfer).mockReset();
    vi.mocked(sftpEnqueueDownload).mockReset();
    vi.mocked(sftpEnqueueUpload).mockReset();
  });

  it("shows the empty state when there are no transfers", async () => {
    const { getByText, unmount } = renderCenter();
    await vi.waitFor(() => expect(sftpTransferList).toHaveBeenCalled());
    expect(getByText("暂无传输")).toBeTruthy();
    unmount();
  });

  it("aggregates transfers from all sessions and shows progress", async () => {
    vi.mocked(sftpTransferList).mockResolvedValue([
      makeTransfer({ id: 1, sftpId: 7 }),
      makeTransfer({ id: 2, sftpId: 99, kind: "upload", remotePath: "/other.bin", state: "queued", bytesDone: 0 }),
    ]);
    const { getByText, container, unmount } = renderCenter();
    await vi.waitFor(() => {
      expect(container.querySelectorAll('[data-ui="transfer-row"]').length).toBe(2);
    });
    expect(getByText("/remote/file.bin")).toBeTruthy();
    expect(getByText("/other.bin")).toBeTruthy();
    expect(getByText("传输中")).toBeTruthy();
    expect(getByText("排队")).toBeTruthy();
    unmount();
  });

  it("cancels a running transfer", async () => {
    vi.mocked(sftpTransferList).mockResolvedValue([makeTransfer()]);
    const { getByText, unmount } = renderCenter();
    await vi.waitFor(() => expect(getByText("取消")).toBeTruthy());
    getByText("取消").click();
    await vi.waitFor(() => expect(sftpCancelTransfer).toHaveBeenCalledWith(1));
    unmount();
  });

  it("resumes a valid failed transfer", async () => {
    vi.mocked(sftpTransferList).mockResolvedValue([
      makeTransfer({ state: "failed", resumable: true, resumeOffsetBytes: 64 * 1024 }),
    ]);
    const { getByText, unmount } = renderCenter();
    await vi.waitFor(() => expect(getByText("续传")).toBeTruthy());
    getByText("续传").click();
    await vi.waitFor(() => expect(sftpResumeTransfer).toHaveBeenCalledWith(1));
    unmount();
  });

  it("retries a failed non-resumable download from scratch", async () => {
    vi.mocked(sftpTransferList).mockResolvedValue([
      makeTransfer({ state: "failed", resumable: false }),
    ]);
    const { getByText, unmount } = renderCenter();
    await vi.waitFor(() => expect(getByText("重试")).toBeTruthy());
    getByText("重试").click();
    await vi.waitFor(() =>
      expect(sftpEnqueueDownload).toHaveBeenCalledWith(7, "/remote/file.bin", "C:\\tmp\\file.bin"),
    );
    unmount();
  });

  it("retries a failed non-resumable upload from scratch", async () => {
    vi.mocked(sftpTransferList).mockResolvedValue([
      makeTransfer({ kind: "upload", state: "failed", resumable: false }),
    ]);
    const { getByText, unmount } = renderCenter();
    await vi.waitFor(() => expect(getByText("重试")).toBeTruthy());
    getByText("重试").click();
    await vi.waitFor(() =>
      expect(sftpEnqueueUpload).toHaveBeenCalledWith(7, "C:\\tmp\\file.bin", "/remote/file.bin"),
    );
    unmount();
  });

  it("updates speed from live transfer events", async () => {
    const { container, unmount } = renderCenter();
    await vi.waitFor(() => expect(onSftpTransfer).toHaveBeenCalled());
    const handler = vi.mocked(onSftpTransfer).mock.calls.at(-1)![0];

    handler(makeTransfer({ bytesDone: 0 }));
    await vi.waitFor(() => expect(container.querySelector('[data-ui="transfer-row"]')).toBeTruthy());

    handler(makeTransfer({ bytesDone: 64 * 1024 }));
    await vi.waitFor(() => {
      const row = container.querySelector('[data-ui="transfer-row"]');
      expect(row?.querySelector('[data-testid="transfer-speed"]')?.textContent).toMatch(/\d/);
    });
    unmount();
  });
});
