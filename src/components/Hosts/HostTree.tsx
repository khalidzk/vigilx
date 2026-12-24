import { createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import type { HostGroup, HostRecord } from "../../lib/hosts/model";
import { ChevronIcon, FolderIcon, PencilIcon, PlusIcon, ServerIcon, TrashIcon } from "./icons";

interface HostTreeProps {
  groups: HostGroup[];
  hosts: HostRecord[];
  selectedHostId?: string | null;
  busy?: boolean;
  onSelectHost: (host: HostRecord) => void;
  onEditHost: (host: HostRecord) => void;
  onDeleteHost: (host: HostRecord) => void;
  onAddHostToGroup: (groupId: string | null) => void;
  onCreateGroup: () => void;
}

const HostTree: Component<HostTreeProps> = (props) => {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = createSignal<Set<string>>(new Set());

  const toggle = (id: string) => {
    const next = new Set(collapsed());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
  };

  const hostsOf = (groupId: string | null) =>
    props.hosts.filter((host) => host.groupId === groupId);

  return (
    <div class="host-tree" data-testid="host-tree" data-busy={props.busy ? "true" : "false"}>
      <Show
        when={props.groups.length > 0 || props.hosts.length > 0}
        fallback={<p class="host-tree-empty">{t("hosts.tree.empty")}</p>}
      >
        <For each={props.groups}>
          {(group) => (
            <div class="host-group" data-group-id={group.id}>
              <div class="host-group-head">
                <button class="host-group-toggle" type="button" onClick={() => toggle(group.id)}>
                  <ChevronIcon class={collapsed().has(group.id) ? "chev collapsed" : "chev"} />
                  <FolderIcon />
                  <span class="host-group-name">{group.name}</span>
                </button>
                <span class="host-count">{hostsOf(group.id).length}</span>
                <span class="host-row-actions">
                  <button
                    aria-label={t("hosts.add")}
                    class="icon-btn"
                    title={t("hosts.add")}
                    type="button"
                    onClick={() => props.onAddHostToGroup(group.id)}
                  >
                    <PlusIcon />
                  </button>
                </span>
              </div>
              <Show when={!collapsed().has(group.id)}>
                <div class="host-group-body">
                  <For each={hostsOf(group.id)}>
                    {(host) => (
                      <div
                        class={`host-row${props.selectedHostId === host.id ? " selected" : ""}`}
                        data-testid={`host-item-${host.id}`}
                        role="button"
                        tabindex={0}
                        onClick={() => props.onSelectHost(host)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") props.onSelectHost(host);
                        }}
                      >
                        <ServerIcon />
                        <span class="host-name">{host.name}</span>
                        <span class="host-address">{host.address}</span>
                        <span class="host-row-actions">
                          <button
                            aria-label={t("hosts.edit")}
                            class="icon-btn"
                            title={t("hosts.edit")}
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              props.onEditHost(host);
                            }}
                          >
                            <PencilIcon />
                          </button>
                          <button
                            aria-label={t("hosts.delete")}
                            class="icon-btn danger"
                            title={t("hosts.delete")}
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              props.onDeleteHost(host);
                            }}
                          >
                            <TrashIcon />
                          </button>
                        </span>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </div>
          )}
        </For>
        <Show when={hostsOf(null).length > 0}>
          <div class="host-group">
            <div class="host-group-head">
              <button class="host-group-toggle" type="button" onClick={() => toggle("__ungrouped__")}>
                <ChevronIcon class={collapsed().has("__ungrouped__") ? "chev collapsed" : "chev"} />
                <FolderIcon />
                <span class="host-group-name">{t("hosts.group.ungrouped")}</span>
              </button>
                <span class="host-count">{hostsOf(null).length}</span>
              <span class="host-row-actions">
                <button
                  aria-label={t("hosts.add")}
                  class="icon-btn"
                  title={t("hosts.add")}
                  type="button"
                  onClick={() => props.onAddHostToGroup(null)}
                >
                  <PlusIcon />
                </button>
              </span>
            </div>
            <Show when={!collapsed().has("__ungrouped__")}>
              <div class="host-group-body">
                <For each={hostsOf(null)}>
                  {(host) => (
                    <div
                      class={`host-row${props.selectedHostId === host.id ? " selected" : ""}`}
                      data-testid={`host-item-${host.id}`}
                      role="button"
                      tabindex={0}
                      onClick={() => props.onSelectHost(host)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") props.onSelectHost(host);
                      }}
                    >
                      <ServerIcon />
                      <span class="host-name">{host.name}</span>
                      <span class="host-address">{host.address}</span>
                      <span class="host-row-actions">
                        <button
                          aria-label={t("hosts.edit")}
                          class="icon-btn"
                          title={t("hosts.edit")}
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            props.onEditHost(host);
                          }}
                        >
                          <PencilIcon />
                        </button>
                        <button
                          aria-label={t("hosts.delete")}
                          class="icon-btn danger"
                          title={t("hosts.delete")}
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            props.onDeleteHost(host);
                          }}
                        >
                          <TrashIcon />
                        </button>
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </Show>
      </Show>
      <button class="host-create-group" type="button" onClick={() => props.onCreateGroup()}>
        <PlusIcon /> {t("hosts.addGroup")}
      </button>
    </div>
  );
};

export default HostTree;
