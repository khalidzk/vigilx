import { invokeCommand } from "./client";

/** 本地路径是否为目录（拖入上传分流用；不存在按文件处理会自然失败并提示）。 */
export function localPathIsDir(path: string): Promise<boolean> {
  return invokeCommand<boolean>("local_path_is_dir", { path });
}
