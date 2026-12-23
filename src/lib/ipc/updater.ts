import { invokeCommand } from "./client";
import type { UpdateInfo } from "./bindings/UpdateInfo";

export type { UpdateInfo } from "./bindings/UpdateInfo";
export type UpdateChannel = "daily" | "stable";

export function checkForUpdates(channel: UpdateChannel): Promise<UpdateInfo> {
  return invokeCommand<UpdateInfo>("check_for_updates", { channel });
}

export function installUpdate(channel: UpdateChannel): Promise<void> {
  return invokeCommand<void>("install_update", { channel });
}
