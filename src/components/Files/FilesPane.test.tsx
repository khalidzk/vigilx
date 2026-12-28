import { render } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flush } from "solid-js";
import { createI18n, I18nProvider } from "../../lib/i18n";
import {
  localReadDir,
  sftpEditOpen,
  sftpEditSave,
  sftpExists,
  sftpEnqueueUpload,
  sftpHome,
  sftpOpen,
  sftpReadDir,
  sftpUploadDir,
  sftpResumeTransfer,
  onSftpTransfer,
  type LocalEntry,
} from "../../lib/ipc/sftp";
import { onFileDrop } from "../../lib/ipc/drag";
import { localPathIsDir } from "../../lib/ipc/local-files";
import FilesPane from "./FilesPane";

vi.mock("../../lib/ipc/sftp", () => ({
  localReadDir: vi.fn(),
  sftpEditDiscard: vi.fn(),
  sftpExists: vi.fn().mockResolvedValue(false),
  sftpEditOpen: vi.fn(),
  sftpEditSave: vi.fn(),
  sftpCancelTransfer: vi.fn(),
  sftpResumeTransfer: vi.fn(),
  sftpDownloadFile: vi.fn(),
  sftpEnqueueDownload: vi.fn(),
  sftpEnqueueUpload: vi.fn(),
  sftpHome: vi.fn(),
  sftpMkdir: vi.fn(),
  sftpOpen: vi.fn(),
  sftpReadDir: vi.fn(),
  sftpRemoveDir: vi.fn(),
  sftpRemoveFile: vi.fn(),
  sftpRename: vi.fn(),
  sftpUploadDir: vi.fn(),
  sftpUploadFile: vi.fn(),
  onSftpTransfer: vi.fn().mockResolvedValue(() => undefined),
}));

vi.mock("../../lib/ipc/drag", () => ({
  onFileDrop: vi.fn().mockResolvedValue(() => undefined),
}));

vi.mock("../../lib/ipc/local-files", () => ({
  localPathIsDir: vi.fn().mockResolvedValue(false),
}));

function renderPane(sessionId?: string) {
  const i18n = createI18n("zh-CN");
  return render(() => (
    <I18nProvider i18n={i18n}>
      <FilesPane sessionId={sessionId} />
    </I18nProvider>
  ));
}

describe("FilesPane", () => {
  beforeEach(() => {
    vi.mocked(sftpOpen).mockReset();
    vi.mocked(sftpHome).mockReset();
    vi.mocked(sftpReadDir).mockReset();
    vi.mocked(localReadDir).mockReset();
    vi.mocked(sftpEditOpen).mockReset();
    vi.mocked(sftpEditSave).mockReset();
    vi.mocked(sftpExists).mockReset().mockResolvedValue(false);
    vi.mocked(sftpUploadDir).mockReset();
    vi.mocked(sftpResumeTransfer).mockReset();
    vi.mocked(sftpEnqueueUpload).mockReset().mockResolvedValue({
      id: 1,
      sftpId: 7,
      kind: "upload",
      remotePath: "",
      localPath: "",
      state: "queued",
      bytesDone: 0,
      totalBytes: null,
      error: null,
      resumable: false,
      resumeOffsetBytes: 0,
    });
    vi.mocked(localPathIsDir).mockReset().mockResolvedValue(false);
  });

  it("shows the connect hint when no session exists", () => {
    const { getByText, unmount } = renderPane();
    expect(getByText("先在左侧连接主机，再使用文件面板")).toBeTruthy();
    unmount();
  });

  it("opens the sftp session, loads home, and lists both panels", async () => {
    vi.mocked(sftpOpen).mockResolvedValue({ sftpId: 7 });
    vi.mocked(sftpHome).mockResolvedValue("/home/vigilx");
    vi.mocked(sftpReadDir).mockResolvedValue([
      { name: "app.log", kind: "File", size: 12, modified_unix_secs: null },
    ]);
    vi.mocked(localReadDir).mockResolvedValue([
      { name: "notes.txt", kind: "File", size: 3, },
    ]);

    const { getByText, getByLabelText, unmount } = renderPane("s1");
    await vi.waitFor(() => expect(sftpOpen).toHaveBeenCalledWith("s1"));
    await vi.waitFor(() => expect(sftpHome).toHaveBeenCalledWith(7));
    await vi.waitFor(() => expect(sftpReadDir).toHaveBeenCalledWith(7, "/home/vigilx"));
    await vi.waitFor(() => expect(localReadDir).toHaveBeenCalledWith(""));
    await vi.waitFor(() => expect(getByText("app.log")).toBeTruthy());
    expect(getByText("notes.txt")).toBeTruthy();
    expect(getByLabelText("远程路径")).toBeTruthy();
    unmount();
  });

  it("keeps showing the hint when opening fails", async () => {
    vi.mocked(sftpOpen).mockRejectedValue(new Error("boom"));
    const { getByText, unmount } = renderPane("s1");
    await vi.waitFor(() => expect(getByText("boom")).toBeTruthy());
    unmount();
  });

  async function renderConnected(localEntries: LocalEntry[] = []) {
    vi.mocked(sftpOpen).mockResolvedValue({ sftpId: 7 });
    vi.mocked(sftpHome).mockResolvedValue("/home/vigilx");
    vi.mocked(sftpReadDir).mockResolvedValue([
      { name: "app.log", kind: "File", size: 12, modified_unix_secs: null },
    ]);
    vi.mocked(localReadDir).mockResolvedValue(localEntries);
    const rendered = renderPane("s1");
    await vi.waitFor(() => expect(rendered.getByText("app.log")).toBeTruthy());
    return rendered;
  }

  it("opens a remote file for editing and uploads it back on save", async () => {
    vi.mocked(sftpEditOpen).mockResolvedValue({
      editId: 3,
      localPath: "C:\\tmp\\app.log",
      remotePath: "/home/vigilx/app.log",
    });
    vi.mocked(sftpEditSave).mockResolvedValue({ saved: true, conflict: false });
    const { getByText, getByTestId, unmount } = await renderConnected();

    getByText("app.log").click();
    await vi.waitFor(() => expect(getByText("编辑").hasAttribute("disabled")).toBe(false));
    getByText("编辑").click();
    await vi.waitFor(() =>
      expect(sftpEditOpen).toHaveBeenCalledWith(7, "/home/vigilx/app.log"),
    );
    await vi.waitFor(() => expect(getByTestId("files-editing")).toBeTruthy());

    getByText("保存回传").click();
    await vi.waitFor(() => expect(sftpEditSave).toHaveBeenCalledWith(3, false));
    await vi.waitFor(() => expect(document.querySelector('[data-testid="files-editing"]')).toBeNull());
    unmount();
  });

  it("does not overwrite a remotely changed file unless the user confirms", async () => {
    vi.mocked(sftpEditOpen).mockResolvedValue({
      editId: 4,
      localPath: "C:\\tmp\\app.log",
      remotePath: "/home/vigilx/app.log",
    });
    vi.mocked(sftpEditSave).mockResolvedValue({ saved: false, conflict: true });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const { getByText, getByTestId, unmount } = await renderConnected();

    getByText("app.log").click();
    await vi.waitFor(() => expect(getByText("编辑").hasAttribute("disabled")).toBe(false));
    getByText("编辑").click();
    await vi.waitFor(() => expect(getByTestId("files-editing")).toBeTruthy());
    getByText("保存回传").click();
    await vi.waitFor(() => expect(sftpEditSave).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalled();
    expect(getByTestId("files-editing")).toBeTruthy();
    vi.unstubAllGlobals();
    unmount();
  });

  it("uploads dropped directories recursively and files directly into the current remote directory", async () => {
    vi.mocked(localPathIsDir).mockImplementation(async (path) => path === "/drop/dir");
    vi.mocked(sftpUploadDir).mockResolvedValue(2);
    const { unmount } = await renderConnected();
    await vi.waitFor(() => expect(onFileDrop).toHaveBeenCalled());
    const handlers = vi.mocked(onFileDrop).mock.calls.at(-1)![0];

    handlers.onEnter();
    await vi.waitFor(() => expect(document.querySelector('[data-testid="files-drop-overlay"]')).toBeTruthy());
    handlers.onDrop(["/drop/dir", "/drop/file.txt"]);

    await vi.waitFor(() => expect(sftpUploadDir).toHaveBeenCalledWith(7, "/drop/dir", "/home/vigilx"));
    await vi.waitFor(() =>
      expect(sftpEnqueueUpload).toHaveBeenCalledWith(7, "/drop/file.txt", "/home/vigilx/file.txt"),
    );
    await vi.waitFor(() => expect(document.querySelector('[data-testid="files-drop-overlay"]')).toBeNull());
    unmount();
  });

  it("asks before overwriting an existing remote file and skips when declined", async () => {
    vi.mocked(sftpExists).mockResolvedValue(true);
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const { getByText, unmount } = await renderConnected([
      { name: "notes.txt", kind: "File", size: 3 },
    ]);

    await vi.waitFor(() => expect(getByText("notes.txt")).toBeTruthy());
    getByText("notes.txt").click();
    await flush();
    getByText("上传").click();
    await vi.waitFor(() => expect(sftpExists).toHaveBeenCalledWith(7, "/home/vigilx/notes.txt"));
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(sftpEnqueueUpload).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    unmount();
  });

  it("resumes a transfer that has a valid partial part", async () => {
    vi.mocked(sftpResumeTransfer).mockResolvedValue({
      id: 12,
      sftpId: 7,
      kind: "download",
      remotePath: "/home/vigilx/resume.bin",
      localPath: "C:\\tmp\\resume.bin",
      state: "queued",
      bytesDone: 0,
      totalBytes: 192 * 1024,
      error: null,
      resumable: false,
      resumeOffsetBytes: 0,
    });
    const { getByText, container, unmount } = await renderConnected();
    await vi.waitFor(() => expect(onSftpTransfer).toHaveBeenCalled());
    const handler = vi.mocked(onSftpTransfer).mock.calls.at(-1)![0];
    handler({
      id: 11,
      sftpId: 7,
      kind: "download",
      remotePath: "/home/vigilx/resume.bin",
      localPath: "C:\\tmp\\resume.bin",
      state: "cancelled",
      bytesDone: 64 * 1024,
      totalBytes: 192 * 1024,
      error: null,
      resumable: true,
      resumeOffsetBytes: 64 * 1024,
    });

    await vi.waitFor(() => expect(getByText("续传")).toBeTruthy());
    getByText("续传").click();
    await vi.waitFor(() => expect(sftpResumeTransfer).toHaveBeenCalledWith(11));
    await vi.waitFor(() =>
      expect(container.querySelector('[data-state="resuming"]')).toBeNull(),
    );
    await vi.waitFor(() =>
      expect(container.querySelector('[data-state="queued"]')?.textContent).toContain(
        "/home/vigilx/resume.bin",
      ),
    );
    unmount();
  });

  it("localizes an in-progress resume event", async () => {
    vi.mocked(sftpResumeTransfer).mockImplementation(
      () => new Promise((resolve) => setTimeout(resolve, 20)),
    );
    const { container, unmount } = await renderConnected();
    await vi.waitFor(() => expect(onSftpTransfer).toHaveBeenCalled());
    const handler = vi.mocked(onSftpTransfer).mock.calls.at(-1)![0];
    handler({
      id: 11,
      sftpId: 7,
      kind: "download",
      remotePath: "/home/vigilx/resume.bin",
      localPath: "C:\\tmp\\resume.bin",
      state: "resuming",
      bytesDone: 64 * 1024,
      totalBytes: 192 * 1024,
      error: null,
      resumable: false,
      resumeOffsetBytes: 64 * 1024,
    });
    await vi.waitFor(() =>
      expect(container.querySelector('[data-state="resuming"]')?.textContent).toContain("续传中"),
    );
    unmount();
  });
});
