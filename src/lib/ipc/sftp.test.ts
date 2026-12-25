import { beforeEach, describe, expect, it, vi } from "vitest";
import { invokeCommand } from "./client";
import {
  sftpClose,
  sftpMkdir,
  sftpOpen,
  sftpReadDir,
  sftpRemoveDir,
  sftpRemoveFile,
  sftpRename,
} from "./sftp";

vi.mock("./client", () => ({ invokeCommand: vi.fn() }));

describe("sftp ipc", () => {
  beforeEach(() => {
    vi.mocked(invokeCommand).mockReset();
    vi.mocked(invokeCommand).mockResolvedValue(undefined);
  });

  it("routes sftp commands with camelCase args", async () => {
    await sftpOpen("s-1");
    expect(invokeCommand).toHaveBeenCalledWith("sftp_open", { sessionId: "s-1" });

    await sftpClose(7);
    expect(invokeCommand).toHaveBeenCalledWith("sftp_close", { sftpId: 7 });

    await sftpReadDir(7, "/var/log");
    expect(invokeCommand).toHaveBeenCalledWith("sftp_read_dir", { sftpId: 7, path: "/var/log" });

    await sftpMkdir(7, "/tmp/new");
    expect(invokeCommand).toHaveBeenCalledWith("sftp_mkdir", { sftpId: 7, path: "/tmp/new" });

    await sftpRename(7, "/a", "/b");
    expect(invokeCommand).toHaveBeenCalledWith("sftp_rename", { sftpId: 7, fromPath: "/a", toPath: "/b" });

    await sftpRemoveFile(7, "/a");
    expect(invokeCommand).toHaveBeenCalledWith("sftp_remove_file", { sftpId: 7, path: "/a" });

    await sftpRemoveDir(7, "/dir");
    expect(invokeCommand).toHaveBeenCalledWith("sftp_remove_dir", { sftpId: 7, path: "/dir" });
  });
});
