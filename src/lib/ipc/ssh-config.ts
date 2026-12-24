import { invokeCommand } from "./client";

export interface SshConfigEntry {
  host: string;
  hostname: string | null;
  user: string | null;
  port: number | null;
  identityFile: string | null;
  proxyJump: string | null;
}

export function importSshConfig(path?: string): Promise<SshConfigEntry[]> {
  return invokeCommand<SshConfigEntry[]>("import_ssh_config", { path: path ?? null });
}
