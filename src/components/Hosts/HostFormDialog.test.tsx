import { fireEvent, render } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { flush } from "solid-js";
import { createI18n, I18nProvider } from "../../lib/i18n";
import type { HostGroup } from "../../lib/hosts/model";
import HostFormDialog from "./HostFormDialog";

const groups: HostGroup[] = [{ id: "g1", name: "生产", parentId: null, sortOrder: 0 }];
const PLACEHOLDER = "dev-only-placeholder";

describe("HostFormDialog", () => {
  const i18n = createI18n("zh-CN");

  it("submits a valid password host", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { getByLabelText, getByRole, getByTestId } = render(() => (
      <I18nProvider i18n={i18n}>
        <HostFormDialog
          editing={null}
          groups={groups}
          hosts={[]}
          onClose={vi.fn()}
          onSave={onSave}
        />
      </I18nProvider>
    ));
    fireEvent.input(getByTestId("host-name"), { target: { value: "web-1" } });
    await flush();
    fireEvent.input(getByTestId("dialog-host-address"), { target: { value: "10.0.0.1" } });
    fireEvent.input(getByLabelText("用户名"), { target: { value: "root" } });
    fireEvent.input(getByLabelText("密码"), { target: { value: PLACEHOLDER } });
    await flush();
    getByRole("button", { name: "保存" }).click();
    await flush();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      name: "web-1",
      address: "10.0.0.1",
      user: "root",
      authKind: "password",
      secret: PLACEHOLDER,
    }));
  });

  it("shows field errors instead of saving an invalid host", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { getByText, getByRole } = render(() => (
      <I18nProvider i18n={i18n}>
        <HostFormDialog
          editing={null}
          groups={groups}
          hosts={[]}
          onClose={vi.fn()}
          onSave={onSave}
        />
      </I18nProvider>
    ));
    getByRole("button", { name: "保存" }).click();
    await flush();
    expect(getByText("请输入名称")).toBeTruthy();
    expect(getByText("请输入主机地址")).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });
});
