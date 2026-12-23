import type { AppInfo } from "./bindings/AppInfo";
import { invokeCommand } from "./client";

export function getAppInfo(): Promise<AppInfo> {
  return invokeCommand<AppInfo>("app_info");
}
