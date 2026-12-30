import { createRenderEffect, createSignal, For, onCleanup, Show, type Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { describeError } from "../../lib/ipc/errors";
import {
  aiChatStream,
  aiToolExecute,
  aiToolSpecs,
  onAiStream,
  onAiToolCall,
  type ChatMessage,
  type ToolCall,
  type ToolSpec,
} from "../../lib/ipc/ai";
import { getCredential } from "../../lib/ipc/credentials";
import { connectSsh } from "../../lib/ipc/ssh";
import { hostRepository, resolveConnectRequest } from "../../lib/hosts/repository";
import type { HostRecord } from "../../lib/hosts/model";
import { providersService } from "../../lib/ai/providers";
import { runConversation } from "../../lib/ai/conversation";
import { runMatrix, type MatrixResult, type MatrixTarget } from "../../lib/ai/matrix";
import { createApprovalCoordinator } from "../../lib/ai/approval-coordinator";
import { redactForProvider } from "../../lib/ai/redact";
import { createSkillsService, skillsSystemFragment } from "../../lib/ai/skills";
import { serializeFactsForPrompt } from "../../lib/ai/facts";
import { selectHosts } from "../../lib/ai/hosts-select";
import { readScreen } from "../../lib/terminal/screen-registry";
import { collectHostFacts, getHostFacts } from "../../lib/ipc/facts";
import { buildContextExport, type ExportApproval } from "../../lib/ai/export";
import { useSettingsService } from "../../lib/settings/provider";
import ApprovalCard from "./ApprovalCard";

interface ChatPanelProps {
  /** 当前 SSH 会话；未连接时 AI 仍可对话，但宿主工具不可用。 */
  sessionId?: string;
  hostname?: string;
}

interface UiMessage {
  id: string;
  role: "user" | "assistant" | "tool" | "error";
  content: string;
  toolName?: string;
  /** 回答来源追溯（AI-002）：本次消息涉及哪些上下文来源。 */
  sources?: string[];
}

/**
 * AI 助手面板（SPEC-0006 §3.2）：流式对话 + 工具循环 + 审批卡。
 * 审批凭据由 Rust 签发（ADR-0008），面板只展示与提交决议。
 */
const ChatPanel: Component<ChatPanelProps> = (props) => {
  const { t, hasMessage } = useI18n();
  const settingsService = useSettingsService();
  const [messages, setMessages] = createSignal<UiMessage[]>([]);
  const [draft, setDraft] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [specs, setSpecs] = createSignal<ToolSpec[]>([]);
  const [pendingApprovals, setPendingApprovals] = createSignal<ReturnType<typeof approvals.pending>>([]);
  const [hosts, setHosts] = createSignal<HostRecord[]>([]);
  const [selectedHostIds, setSelectedHostIds] = createSignal<Set<string>>(new Set());
  const [matrixResults, setMatrixResults] = createSignal<MatrixResult[]>([]);
  const [matrixBusy, setMatrixBusy] = createSignal(false);
  const [approvalLog, setApprovalLog] = createSignal<ExportApproval[]>([]);
  const [sources, setSources] = createSignal<Set<string>>(new Set());
  const skillsService = createSkillsService();
  let activeRequestId: string | null = null;
  let streamingMessageId: string | null = null;
  let streamingText = "";

  const approvals = createApprovalCoordinator({
    specs: () => specs(),
    settings: () => settingsService.settings().ai.approval,
    hostOf: () => props.hostname ?? "",
  });
  approvals.subscribe(() => setPendingApprovals(approvals.pending()));

  const resolveApproval = (id: string, decision: Parameters<typeof approvals.resolve>[1]) => {
    const pending = approvals.pending().find((entry) => entry.context.id === id);
    if (pending) {
      setApprovalLog((current) => [
        ...current,
        {
          id,
          level: pending.context.level,
          hosts: pending.context.hosts,
          command: pending.context.command,
          approved: decision.approved,
        },
      ]);
    }
    approvals.resolve(id, decision);
  };

  const exportContext = () => {
    const text = buildContextExport(
      { messages: messages(), approvals: approvalLog(), errors: error() ? [error()!] : [] },
      settingsService.settings().ai.redaction,
    );
    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `vigilx-ai-context-${new Date().toISOString().slice(0, 10)}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  let unlistenStream: (() => void) | undefined;
  createRenderEffect(() => 1, () => {
    void onAiStream((chunk) => {
      if (chunk.requestId !== activeRequestId) return;
      if (!streamingMessageId) {
        streamingMessageId = crypto.randomUUID();
        streamingText = "";
        setMessages((current) => [...current, { id: streamingMessageId!, role: "assistant", content: "" }]);
      }
      streamingText += chunk.delta;
      const id = streamingMessageId;
      const text = streamingText;
      setMessages((current) => current.map((message) => (message.id === id ? { ...message, content: text } : message)));
    }).then((fn) => {
      unlistenStream = fn;
    });
    void aiToolSpecs().then(setSpecs, () => setSpecs([]));
    void hostRepository.listHosts().then(setHosts, () => setHosts([]));
  });
  onCleanup(() => unlistenStream?.());

  const send = async () => {
    const text = draft().trim();
    if (!text || busy()) return;
    setBusy(true);
    setError(null);
    setDraft("");
    const history: ChatMessage[] = messages()
      .filter((message) => message.role !== "error")
      .map((message) => ({ role: message.role, content: message.content }));
    history.push({ role: "user", content: text });
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "user", content: text }]);
    try {
      const provider = (await providersService.list())[0];
      if (!provider) throw new Error("ai.error.providerNotFound");
      const apiKey = await getCredential(`ai:${provider.id}`);
      if (!apiKey) throw new Error("ai.error.apiKeyRequired");
      await runConversation(
        {
          specs: specs(),
          context: {
            screen: settingsService.settings().ai.context.screen,
            snapshot: settingsService.settings().ai.context.snapshot,
          },
          streamRound: async (roundMessages) => {
            const id = crypto.randomUUID();
            activeRequestId = id;
            const calls: ToolCall[] = [];
            const unlisten = await onAiToolCall((event) => {
              if (event.requestId === id) calls.push(event.call);
            });
            const rules = settingsService.settings().ai.redaction;
            const enabledSkills = await skillsService.enabledSkills();
            const skillFragment = skillsSystemFragment(enabledSkills);
            const systemParts: string[] = [];
            if (skillFragment) systemParts.push(skillFragment);
            if (props.sessionId) {
              const facts =
                (await getHostFacts(props.sessionId).catch(() => null)) ??
                (await collectHostFacts(props.sessionId).catch(() => null));
              if (facts) {
                const prompt = serializeFactsForPrompt(facts);
                systemParts.push(`## Host facts\n\`\`\`json\n${prompt.text}\n\`\`\``);
              }
            }
            const systemContent = systemParts.length > 0 ? redactForProvider(systemParts.join("\n\n"), rules) : null;
            setSources(() => {
              const next = new Set<string>();
              if (skillFragment) next.add("skill");
              if (systemParts.length > 1 || (systemParts.length === 1 && skillFragment === null)) next.add("facts");
              return next;
            });
            const outbound = roundMessages.map((message) => ({
              ...message,
              content: redactForProvider(message.content, rules),
            }));
            if (systemContent) {
              const existing = outbound.findIndex((message) => message.role === "system");
              const systemMessage = { role: "system" as const, content: systemContent };
              if (existing >= 0) outbound[existing] = systemMessage;
              else outbound.unshift(systemMessage);
            }
            try {
              await aiChatStream({
                requestId: id,
                protocol: provider.protocol,
                baseUrl: provider.baseUrl,
                model: provider.model,
                apiKey,
                messages: outbound,
              });
            } finally {
              unlisten();
            }
            setMessages((current) => {
              const lastAssistant = [...current].reverse().find((message) => message.role === "assistant");
              if (!lastAssistant) return current;
              return current.map((message) =>
                message.id === lastAssistant.id ? { ...message, sources: [...sources()] } : message,
              );
            });
            return calls;
          },
          approve: (call) => approvals.request(call),
          executeHost: async (call, approvalId) => {
            const selected = selectedHostIds();
            if (call.name === "shell_exec" && selected.size > 1) {
              const targets = await connectTargets([...selected]);
              const maxConcurrent = settingsService.settings().ai.approval.maxConcurrent;
              setMatrixBusy(true);
              const results = await runMatrix(
                {
                  approvePlan: (hostCalls) => approvals.requestPlan(hostCalls, targets.map((t) => t.hostname)),
                  execute: (hostCall, hostApprovalId) => aiToolExecute(hostCall, hostApprovalId),
                  maxConcurrent,
                },
                call,
                targets,
              );
              setMatrixResults(results);
              setMatrixBusy(false);
              const summary = results
                .map((r) => `${r.hostname}: ${r.status}${r.exitCode !== null ? ` (exit=${r.exitCode})` : ""}`)
                .join("\n");
              return { callId: call.id, output: summary, truncated: false, exitCode: null, durationMs: null };
            }
            const outcome = await aiToolExecute(call, approvalId);
            setMessages((current) => [
              ...current,
              { id: crypto.randomUUID(), role: "tool", content: outcome.output, toolName: call.name },
            ]);
            return outcome;
          },
          executeUi: async (call, logicalName) => {
            let output: string;
            if (logicalName === "hosts.select") {
              const query = typeof call.arguments.query === "string" ? call.arguments.query : undefined;
              output = JSON.stringify(selectHosts(hosts(), query));
            } else if (logicalName === "terminal.screen.read") {
              const lines = typeof call.arguments.lines === "number" ? call.arguments.lines : 200;
              const screen = props.sessionId ? readScreen(props.sessionId, lines) : null;
              if (screen === null) {
                throw { code: "ai.tool.screenUnavailable", message: "terminal screen not available" };
              }
              output = screen;
            } else {
              throw { code: "ai.tool_unknown", message: `unknown UI tool: ${logicalName}` };
            }
            setMessages((current) => [
              ...current,
              { id: crypto.randomUUID(), role: "tool", content: output, toolName: logicalName },
            ]);
            setSources((current) => new Set([...current, "tool"]));
            return { callId: call.id, output, truncated: false, exitCode: null, durationMs: null };
          },
        },
        history,
      );
    } catch (caught) {
      setError(describeError(caught, t, hasMessage));
    } finally {
      setBusy(false);
      activeRequestId = null;
      streamingMessageId = null;
      streamingText = "";
    }
  };

  const connectTargets = async (hostIds: string[]): Promise<MatrixTarget[]> => {
    const all = hosts();
    const targets: MatrixTarget[] = [];
    for (const hostId of hostIds) {
      const record = all.find((h) => h.id === hostId);
      if (!record) continue;
      const request = await resolveConnectRequest(record, undefined, all);
      const result = await connectSsh(request);
      targets.push({ hostId: record.id, hostname: record.name, sessionId: result.sessionId });
    }
    return targets;
  };

  const toggleHost = (hostId: string, checked: boolean) => {
    setSelectedHostIds((current) => {
      const next = new Set(current);
      if (checked) next.add(hostId);
      else next.delete(hostId);
      return next;
    });
  };

  return (
    <section class="ai-panel app-panel" data-testid="ai-panel" aria-label={t("ai.panel.title")}>
      <header class="ai-panel-header">
        <h3>{t("ai.panel.title")}</h3>
        <div class="ai-panel-header-right">
          <Show when={props.hostname}>
            <span class="ai-panel-host" data-testid="ai-panel-host">{props.hostname}</span>
          </Show>
          <details class="ai-export-menu" data-testid="ai-export-menu">
            <summary aria-label={t("ai.export.title")}>⋯</summary>
            <button type="button" data-testid="ai-export-button" onClick={exportContext}>
              {t("ai.export.button")}
            </button>
          </details>
        </div>
      </header>
      <div class="ai-messages" data-testid="ai-messages">
        <For each={messages()}>
          {(message) => (
            <article class={`ai-message ai-message-${message.role}`} data-testid={message.role === "tool" ? "ai-tool-card" : `ai-message-${message.role}`}>
              <Show when={message.toolName}>
                <span class="ai-message-tool">{message.toolName}</span>
              </Show>
              <pre>{message.content}</pre>
              <Show when={message.sources && message.sources.length > 0}>
                <span class="ai-message-sources" data-testid="ai-message-sources">
                  {t("ai.sources.label")}
                  <For each={message.sources}>
                    {(source) => <span class="ai-source-tag">{t(`ai.sources.${source}` as Parameters<typeof t>[0])}</span>}
                  </For>
                </span>
              </Show>
            </article>
          )}
        </For>
        <Show when={messages().length === 0}>
          <p class="ai-empty">{t("ai.panel.empty")}</p>
        </Show>
      </div>
      <For each={pendingApprovals()}>
        {(pending) => <ApprovalCard context={pending.context} onResolve={resolveApproval} />}
      </For>
      <Show when={hosts().length > 0}>
        <details class="ai-target-picker" data-testid="ai-target-picker">
          <summary>{t("ai.matrix.targets", { count: selectedHostIds().size })}</summary>
          <div class="ai-target-list">
            <For each={hosts()}>
              {(host) => (
                <label>
                  <input
                    type="checkbox"
                    checked={selectedHostIds().has(host.id)}
                    onChange={(e) => toggleHost(host.id, e.currentTarget.checked)}
                  />
                  {host.name}
                </label>
              )}
            </For>
          </div>
        </details>
      </Show>
      <Show when={matrixBusy()}>
        <p class="ai-matrix-running" data-testid="ai-matrix-running">{t("ai.matrix.running")}</p>
      </Show>
      <Show when={matrixResults().length > 0}>
        <table class="ai-matrix" data-testid="ai-matrix">
          <thead>
            <tr><th>{t("ai.matrix.host")}</th><th>{t("ai.matrix.status")}</th><th>exit</th><th>ms</th></tr>
          </thead>
          <tbody>
            <For each={matrixResults()}>
              {(row) => (
                <tr class={`ai-matrix-${row.status}`}>
                  <td>{row.hostname}</td>
                  <td>{t(row.status === "success" ? "ai.matrix.ok" : row.status === "denied" ? "ai.matrix.denied" : "ai.matrix.error")}</td>
                  <td>{row.exitCode ?? "—"}</td>
                  <td>{row.durationMs ?? "—"}</td>
                  <Show when={row.differs}>
                    <td class="ai-matrix-diff">{t("ai.matrix.differs")}</td>
                  </Show>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
      <Show when={error()}>
        <p class="ai-error" role="alert" data-testid="ai-error">{error()}</p>
      </Show>
      <form
        class="ai-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          data-testid="ai-input"
          value={draft()}
          placeholder={t("ai.panel.placeholder")}
          rows={2}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button type="submit" data-testid="ai-send" disabled={busy() || !draft().trim()}>
          {t("ai.panel.send")}
        </button>
      </form>
    </section>
  );
};

export default ChatPanel;
