import { fireEvent, render } from "@solidjs/testing-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flush } from "solid-js";
import { createI18n, I18nProvider } from "../../lib/i18n";
import HostPanel from "./HostPanel";

const devSecret = "dev-only-placeholder";

function setValue(element: Element, value: string) {
  const input = element as HTMLInputElement;
  fireEvent.input(input, { target: { value } });
}

describe("HostPanel", () => {
  const i18n = createI18n("zh-CN");
  let onSubmit: ReturnType<typeof vi.fn<(request: unknown) => Promise<void>>>;

  beforeEach(() => {
    onSubmit = vi.fn<(request: unknown) => Promise<void>>().mockResolvedValue(undefined);
  });

  it("collects a password connection request for the local development target", async () => {
    const { getByLabelText, getByRole } = render(() => (
      <I18nProvider i18n={i18n}>
        <HostPanel
          groups={[]}
          hosts={[]}
          importing={false}
          onImportSshConfig={vi.fn()}
          onAddHostToGroup={vi.fn()}
          onCreateGroup={vi.fn()}
          onDeleteHost={vi.fn()}
          onEditHost={vi.fn()}
          onQuickConnect={onSubmit}
          onSelectHost={vi.fn()}
        />
      </I18nProvider>
    ));

    setValue(getByLabelText("主机地址"), "127.0.0.1");
    setValue(getByLabelText("端口"), "2222");
    setValue(getByLabelText("用户名"), "vigilx");
    setValue(getByLabelText("密码"), devSecret);
    getByRole("button", { name: "连接" }).click();
    await flush();

    expect(onSubmit).toHaveBeenCalledWith({
      authKind: "password",
      host: "127.0.0.1",
      keyPath: null,
      port: 2222,
      secret: devSecret,
      user: "vigilx",
      proxyKind: null,
      proxyAddress: null,
      proxyPort: null,
      jumpHosts: [],
    });
  });
});
