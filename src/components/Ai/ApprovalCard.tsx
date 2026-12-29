import { createSignal, Show, type Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import type { AiApprovalContext, ApprovalDecisionInput } from "../../lib/ai/approval";

interface ApprovalCardProps {
  context: AiApprovalContext;
  onResolve: (id: string, input: ApprovalDecisionInput) => void;
}

/** 审批卡（ADR-0008）：Enter 执行一次 / A 本会话允许（仅变更）/ Esc 拒绝；危险需输入主机名。 */
const ApprovalCard: Component<ApprovalCardProps> = (props) => {
  const { t } = useI18n();
  const [hostname, setHostname] = createSignal("");
  const dangerous = () => props.context.level === "dangerous";
  const canConfirm = () => !dangerous() || hostname() === props.context.hosts[0];

  const approve = (sessionAllowed: boolean) => {
    if (!canConfirm()) return;
    props.onResolve(props.context.id, {
      approved: true,
      sessionAllowed: dangerous() ? false : sessionAllowed,
      confirmation: dangerous() ? hostname() : undefined,
    });
  };

  return (
    <section
      class="approval-card"
      data-testid="approval-card"
      role="alertdialog"
      aria-modal="true"
      tabindex={-1}
      onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        if (target.tagName === "BUTTON" || target.tagName === "INPUT" || target.tagName === "TEXTAREA") {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onResolve(props.context.id, { approved: false });
          }
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          approve(false);
        } else if (event.key === "Escape") {
          event.preventDefault();
          props.onResolve(props.context.id, { approved: false });
        } else if (event.key.toLowerCase() === "a" && !dangerous()) {
          event.preventDefault();
          approve(true);
        }
      }}
    >
      <h3>{t(dangerous() ? "ai.approval.dangerousTitle" : "ai.approval.title")}</h3>
      <p data-testid="approval-hosts">{props.context.hosts.join(", ")}</p>
      <pre data-testid="approval-command">{props.context.command ?? props.context.logicalName}</pre>
      <Show when={dangerous()}>
        <label>
          {t("ai.approval.hostname")}
          <input
            type="text"
            data-testid="approval-hostname"
            value={hostname()}
            onChange={(event) => setHostname(event.currentTarget.value)}
          />
        </label>
      </Show>
      <footer>
        <button type="button" data-testid="approval-confirm" disabled={!canConfirm()} onClick={() => approve(false)}>
          {t("ai.approval.once")}
        </button>
        <Show when={!dangerous()}>
          <button type="button" data-testid="approval-session" onClick={() => approve(true)}>
            {t("ai.approval.session")}
          </button>
        </Show>
        <button type="button" data-testid="approval-deny" onClick={() => props.onResolve(props.context.id, { approved: false })}>
          {t("common.cancel")}
        </button>
      </footer>
    </section>
  );
};

export default ApprovalCard;
