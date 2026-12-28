import { invokeCommand } from "./client";
import type { SftpOpened } from "./bindings/SftpOpened";
import type { SftpEntry } from "./bindings/SftpEntry";
import type { LocalEntry } from "./bindings/LocalEntry";
import type { TransferState } from "./bindings/TransferState";
import type { EditOpened } from "./bindings/EditOpened";
import type { EditSaveResult } from "./bindings/EditSaveResult";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type { SftpEntry } from "./bindings/SftpEntry";
export type { SftpEntryKind } from "./bindings/SftpEntryKind";
export type { SftpOpened } from "./bindings/SftpOpened";
export type { LocalEntry } from "./bindings/LocalEntry";
export type { TransferState } from "./bindings/TransferState";
export type { EditOpened } from "./bindings/EditOpened";
export type { EditSaveResult } from "./bindings/EditSaveResult";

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

export function sftpEnqueueDownload(
  sftpId: number,
  remotePath: string,
  localPath: string,
): Promise<TransferState> {
  return invokeCommand<TransferState>("sftp_enqueue_download", { sftpId, remotePath, localPath });
}

export function sftpEnqueueUpload(
  sftpId: number,
  localPath: string,
  remotePath: string,
): Promise<TransferState> {
  return invokeCommand<TransferState>("sftp_enqueue_upload", { sftpId, localPath, remotePath });
}

export function sftpCancelTransfer(transferId: number): Promise<boolean> {
  return invokeCommand<boolean>("sftp_cancel_transfer", { transferId });
}

/** 从有效中断分片继续传输。 */
export function sftpResumeTransfer(
  transferId: number,
): Promise<TransferState> {
  return invokeCommand<TransferState>("sftp_resume_transfer", {
    transferId,
  });
}

export function sftpTransferList(): Promise<TransferState[]> {
  return invokeCommand<TransferState[]>("sftp_transfer_list");
}

/** 订阅传输状态事件（`sftp://transfer`）。 */
export function onSftpTransfer(handler: (state: TransferState) => void): Promise<UnlistenFn> {
  return listen<TransferState>("sftp://transfer", (event) => handler(event.payload));
}

/** 远程编辑：拉取到临时目录并用系统编辑器打开。 */
export function sftpEditOpen(sftpId: number, remotePath: string): Promise<EditOpened> {
  return invokeCommand<EditOpened>("sftp_edit_open", { sftpId, remotePath });
}

/** 远程编辑回传；远端已变且未 force 时返回 conflict。 */
export function sftpEditSave(editId: number, force: boolean): Promise<EditSaveResult> {
  return invokeCommand<EditSaveResult>("sftp_edit_save", { editId, force });
}

/** 放弃远程编辑（删除临时文件）。 */
export function sftpEditDiscard(editId: number): Promise<boolean> {
  return invokeCommand<boolean>("sftp_edit_discard", { editId });
}

/** 目录拖入：递归规划后入队上传；返回入队文件数。 */
export function sftpUploadDir(sftpId: number, localPath: string, remotePath: string): Promise<number> {
  return invokeCommand<number>("sftp_upload_dir", { sftpId, localPath, remotePath });
}

/** 远程路径是否存在（上传前覆盖确认）。 */
export function sftpExists(sftpId: number, path: string): Promise<boolean> {
  return invokeCommand<boolean>("sftp_exists", { sftpId, path });
}
