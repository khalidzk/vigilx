import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import ApprovalCard from "./ApprovalCard";
import type { AiApprovalContext } from "../../lib/ai/approval";

const context: AiApprovalContext = {
  id: "approval-1",
  logicalName: "shell.exec",
  level: "change",
  command: "systemctl restart nginx",
  hosts: ["web-1"],
};

function renderCard(level: AiApprovalContext["level"] = "change") {
  const onResolve = vi.fn();
  render(() => (
    <I18nProvider i18n={createI18n("zh-CN")}>
      <ApprovalCard context={{ ...context, level }} onResolve={onResolve} />
    </I18nProvider>
  ));
  return onResolve;
}

afterEach(cleanup);

describe("ApprovalCard", () => {
  it("shows command and hosts, resolves once on Enter and denies on Escape", () => {
    const onResolve = renderCard();
    expect(screen.getByTestId("approval-command").textContent).toContain("systemctl restart nginx");
    expect(screen.getByTestId("approval-hosts").textContent).toContain("web-1");
    fireEvent.keyDown(screen.getByTestId("approval-card"), { key: "Enter" });
    expect(onResolve).toHaveBeenCalledWith("approval-1", expect.objectContaining({ approved: true }));
    cleanup();
    const denied = renderCard();
    fireEvent.keyDown(screen.getByTestId("approval-card"), { key: "Escape" });
    expect(denied).toHaveBeenCalledWith("approval-1", { approved: false });
  });

  it("allows session scope with A for change level", () => {
    const onResolve = renderCard();
    fireEvent.keyDown(screen.getByTestId("approval-card"), { key: "a" });
    expect(onResolve).toHaveBeenCalledWith("approval-1", { approved: true, sessionAllowed: true });
  });

  it("does not hijack Enter on the deny button", () => {
    const onResolve = renderCard();
    fireEvent.keyDown(screen.getByTestId("approval-deny"), { key: "Enter", bubbles: true });
    expect(onResolve).not.toHaveBeenCalledWith("approval-1", expect.objectContaining({ approved: true }));
  });

  it("requires exact hostname for dangerous level and hides session allowance", async () => {
    const onResolve = renderCard("dangerous");
    expect(screen.queryByTestId("approval-session")).toBeNull();
    fireEvent.keyDown(screen.getByTestId("approval-card"), { key: "Enter" });
    expect(onResolve).not.toHaveBeenCalled();
    const wrong = screen.getByTestId("approval-hostname") as HTMLInputElement;
    wrong.value = "db-1";
    wrong.dispatchEvent(new Event("change", { bubbles: true }));
    fireEvent.keyDown(screen.getByTestId("approval-card"), { key: "Enter" });
    expect(onResolve).not.toHaveBeenCalled();
    const input = screen.getByTestId("approval-hostname") as HTMLInputElement;
    input.value = "web-1";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect((screen.getByTestId("approval-confirm") as HTMLButtonElement).disabled).toBe(false));
    expect(input.value).toBe("web-1");
    fireEvent.click(screen.getByTestId("approval-confirm"));
    expect(onResolve).toHaveBeenCalledWith("approval-1", expect.objectContaining({ approved: true, confirmation: "web-1" }));
  });
});
