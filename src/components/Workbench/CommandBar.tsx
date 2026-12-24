import { For } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { BoltIcon, PlusIcon } from "../Hosts/icons";

const COMMANDS = [
  { key: "cmd.dockerPs", command: "docker ps" },
  { key: "cmd.serviceStatus", command: "systemctl --failed" },
  { key: "cmd.free", command: "free -h" },
  { key: "cmd.top", command: "top" },
  { key: "cmd.disk", command: "df -h" },
  { key: "cmd.ports", command: "ss -tulpn" },
  { key: "cmd.conn", command: "ss" },
] as const;

const CommandBar: Component = () => {
  const { t } = useI18n();
  const send = (command: string) => {
    window.dispatchEvent(new CustomEvent("vigilx:command", { detail: command }));
  };
  return (
    <footer class="command-bar" data-ui="command-bar">
      <span class="command-bar-left">
        <button class="command-chip manage" type="button">
          <BoltIcon />
          {t("cmd.shortcuts")}
        </button>
        <button class="command-chip" type="button">
          <PlusIcon />
          {t("cmd.manage")}
        </button>
      </span>
      <span class="command-bar-right">
        <For each={COMMANDS}>
          {(item) => (
            <button class="command-chip" type="button" onClick={() => send(item.command)}>
              <span class="prompt">_</span>
              {t(item.key)}
            </button>
          )}
        </For>
      </span>
    </footer>
  );
};

export default CommandBar;
