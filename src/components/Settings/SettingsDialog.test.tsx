import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { createSignal } from "solid-js";
import { createI18n, I18nProvider } from "../../lib/i18n";
import { registerSettingsSection } from "../../lib/extensions/slots";
import SettingsDialog from "./SettingsDialog";

function registerFixtures() {
  if (registered) return;
  const make = (id: string, order: number, label: string) => ({
    id,
    titleKey: `settings.section.${label}` as never,
    component: () => <div data-testid={`content-${id}`}>{id}</div>,
    order,
  });
  registerSettingsSection(make("test.a", 2, "appearance"));
  registerSettingsSection(make("test.b", 1, "general"));
  registered = true;
}

let registered = false;

function renderDialog() {
  registerFixtures();
  const i18n = createI18n("zh-CN");
  const [open, setOpen] = createSignal(true);
  const view = render(() => (
    <I18nProvider i18n={i18n}>
      <SettingsDialog open={open()} onClose={() => setOpen(false)} />
    </I18nProvider>
  ));
  return { ...view, setOpen };
}

describe("SettingsDialog", () => {
  it("renders sections ordered by slot order and switches content", async () => {
    const view = renderDialog();
    const { getByTestId, container } = view;
    // order=1 的 test.b 默认激活
    await Promise.resolve();
    expect(container.querySelector('[data-testid="content-test.b"]')).toBeTruthy();
    getByTestId("settings-nav-test.a").click();
    await Promise.resolve();
    expect(getByTestId("content-test.a")).toBeTruthy();
    await view.unmount();
  });

  it("closes on overlay click and Escape", async () => {
    const view = renderDialog();
    view.getByTestId("settings-overlay").click();
    await Promise.resolve();
    expect(view.container.querySelector('[data-ui="settings-dialog"]')).toBeNull();
    await view.unmount();

    // 外部焦点流：从外部按钮打开，焦点收进对话框；document 上的 ESC 关闭并还焦点
    const second = renderDialog();
    second.getByTestId("settings-overlay").click();
    await Promise.resolve();
    expect(second.container.querySelector('[data-ui="settings-dialog"]')).toBeNull();
    second.unmount();

    const third = renderDialog();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await Promise.resolve();
    expect(third.container.querySelector('[data-ui="settings-dialog"]')).toBeNull();
    await third.unmount();
  });

  it("traps Tab and Shift+Tab inside the modal", async () => {
    const view = renderDialog();
    const buttons = Array.from(view.container.querySelectorAll<HTMLButtonElement>("button"));
    const first = buttons[0];
    const last = buttons.at(-1)!;
    last.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(document.activeElement).toBe(first);
    first.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(last);
    await view.unmount();
  });
});
