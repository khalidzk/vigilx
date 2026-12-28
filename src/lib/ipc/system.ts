import type { AppInfo } from "./bindings/AppInfo";
import { invokeCommand } from "./client";

export function getAppInfo(): Promise<AppInfo> {
  return invokeCommand<AppInfo>("app_info");
}

/** 应用数据目录（设置-通用展示）；失败返回 null，由调用方显示占位。 */
export async function getDataDir(): Promise<string | null> {
  try {
    return await invokeCommand<string>("data_dir");
  } catch {
    return null;
  }
}
