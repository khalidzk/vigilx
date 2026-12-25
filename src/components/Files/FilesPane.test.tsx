import { render } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import { localReadDir, sftpHome, sftpOpen, sftpReadDir } from "../../lib/ipc/sftp";
import FilesPane from "./FilesPane";

vi.mock("../../lib/ipc/sftp", () => ({
  localReadDir: vi.fn(),
  sftpCancelTransfer: vi.fn(),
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
  sftpUploadFile: vi.fn(),
  onSftpTransfer: vi.fn().mockResolvedValue(() => undefined),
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
});
