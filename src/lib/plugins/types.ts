export type PluginPermission =
  | "status-bar.item"
  | "side-panel.tab"
  | "command-palette.command"
  | "settings.section"
  | "ui.theme"
  | "terminal.theme"
  | "locale"
  | "snippet-pack"
  | "monitor-probe"
  | "runbook"
  | "ai-tool"
  | "storage.kv"
  | "network.fetch"
  | "data.monitor.read"
  | "data.host-facts.read";

export interface PluginEngines {
  vigilx: string;
}

export interface PluginContributions {
  statusBar?: Array<{ id: string; label: string; worker?: string }>;
  sidePanel?: Array<{ id: string; title: string; worker?: string }>;
  [contribution: string]: unknown;
}

export interface PluginManifest {
  apiVersion: "1";
  id: string;
  name: string;
  version: string;
  description?: string;
  engines: PluginEngines;
  permissions: PluginPermission[];
  contributions: PluginContributions;
  worker?: string;
  csp?: { connectSrc: string[] };
}
