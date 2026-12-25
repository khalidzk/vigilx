import { invokeCommand } from "./client";
import type { SftpOpened } from "./bindings/SftpOpened";
import type { SftpEntry } from "./bindings/SftpEntry";
import type { LocalEntry } from "./bindings/LocalEntry";
import type { TransferOutcome } from "./bindings/TransferOutcome";

export type { SftpEntry } from "./bindings/SftpEntry";
export type { SftpEntryKind } from "./bindings/SftpEntryKind";
export type { SftpOpened } from "./bindings/SftpOpened";
export type { LocalEntry } from "./bindings/LocalEntry";
export type { TransferOutcome } from "./bindings/TransferOutcome";

export function sftpOpen(sessionId: string): Promise<SftpOpened> {
  return invokeCommand<SftpOpened>("sftp_open", { sessionId });
}

export function sftpClose(sftpId: number): Promise<boolean> {
  return invokeCommand<boolean>("sftp_close", { sftpId });
}

export function sftpReadDir(sftpId: number, path: string): Promise<SftpEntry[]> {
  return invokeCommand<SftpEntry[]>("sftp_read_dir", { sftpId, path });
}

export function sftpHome(sftpId: number): Promise<string> {
  return invokeCommand<string>("sftp_home", { sftpId });
}

export function sftpMkdir(sftpId: number, path: string): Promise<void> {
  return invokeCommand<void>("sftp_mkdir", { sftpId, path });
}

export function sftpRename(sftpId: number, fromPath: string, toPath: string): Promise<void> {
  return invokeCommand<void>("sftp_rename", { sftpId, fromPath, toPath });
}

export function sftpRemoveFile(sftpId: number, path: string): Promise<void> {
  return invokeCommand<void>("sftp_remove_file", { sftpId, path });
}

export function sftpRemoveDir(sftpId: number, path: string): Promise<void> {
  return invokeCommand<void>("sftp_remove_dir", { sftpId, path });
}

export function localReadDir(path: string): Promise<LocalEntry[]> {
  return invokeCommand<LocalEntry[]>("local_read_dir", { path });
}

export function sftpDownloadFile(
  sftpId: number,
  remotePath: string,
  localPath: string,
): Promise<TransferOutcome> {
  return invokeCommand<TransferOutcome>("sftp_download_file", { sftpId, remotePath, localPath });
}

export function sftpUploadFile(
  sftpId: number,
  localPath: string,
  remotePath: string,
): Promise<TransferOutcome> {
  return invokeCommand<TransferOutcome>("sftp_upload_file", { sftpId, localPath, remotePath });
}
