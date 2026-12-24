import { fireEvent, render } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { createI18n, I18nProvider } from "../../lib/i18n";
import type { HostGroup, HostRecord } from "../../lib/hosts/model";
import HostTree from "./HostTree";

const group: HostGroup = { id: "g1", name: "生产", parentId: null, sortOrder: 0 };
const record: HostRecord = {
  id: "h1",
  groupId: "g1",
  name: "web-1",
  address: "10.0.0.1",
  port: 22,
  user: "root",
  authKind: "password",
  credentialRef: "h1",
  keyPath: null,
  jumpHostId: null,
  proxyKind: null,
  proxyAddress: null,
  proxyPort: null,
  sortOrder: 0,
};

describe("HostTree", () => {
  const i18n = createI18n("zh-CN");

  it("renders groups and hosts, and emits selection", () => {
    const onSelectHost = vi.fn();
    const { getByText, getByTestId } = render(() => (
      <I18nProvider i18n={i18n}>
        <HostTree
          groups={[group]}
          hosts={[record]}
          onAddHostToGroup={vi.fn()}
          onCreateGroup={vi.fn()}
          onDeleteHost={vi.fn()}
          onEditHost={vi.fn()}
          onSelectHost={onSelectHost}
        />
      </I18nProvider>
    ));
    expect(getByText("生产")).toBeTruthy();
    fireEvent.click(getByTestId("host-item-h1"));
    expect(onSelectHost).toHaveBeenCalledWith(record);
  });

  it("shows the empty state when there are no hosts or groups", () => {
    const { getByText } = render(() => (
      <I18nProvider i18n={i18n}>
        <HostTree
          groups={[]}
          hosts={[]}
          onAddHostToGroup={vi.fn()}
          onCreateGroup={vi.fn()}
          onDeleteHost={vi.fn()}
          onEditHost={vi.fn()}
          onSelectHost={vi.fn()}
        />
      </I18nProvider>
    ));
    expect(getByText("暂无主机，点击 + 新建")).toBeTruthy();
  });
});
