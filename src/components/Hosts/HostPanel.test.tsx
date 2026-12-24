import { render } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import HostPanel from "./HostPanel";

describe("HostPanel", () => {
  const i18n = createI18n("zh-CN");

  it("renders the tree, import/add actions, and surfaces connection errors", () => {
    const onImportSshConfig = vi.fn();
    const onAddHostToGroup = vi.fn();
    const { getByTestId, getByText } = render(() => (
      <I18nProvider i18n={i18n}>
        <HostPanel
          connectError="无法连接：{detail}"
          groups={[]}
          hosts={[]}
          onAddHostToGroup={onAddHostToGroup}
          onCreateGroup={vi.fn()}
          onDeleteHost={vi.fn()}
          onEditHost={vi.fn()}
          onImportSshConfig={onImportSshConfig}
          onSelectHost={vi.fn()}
        />
      </I18nProvider>
    ));
    expect(getByText("暂无主机，点击 + 新建")).toBeTruthy();
    expect(getByText("无法连接：{detail}")).toBeTruthy();
    getByTestId("host-import").click();
    expect(onImportSshConfig).toHaveBeenCalledTimes(1);
    getByTestId("host-add").click();
    expect(onAddHostToGroup).toHaveBeenCalledWith(null);
  });
});
