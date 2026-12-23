import { createSignal, lazy, Loading, type Component } from "solid-js";
import { useI18n } from "../../lib/i18n";
import { describeError } from "../../lib/ipc/errors";
import { connectSsh, type ConnectRequest } from "../../lib/ipc/ssh";
import HostPanel from "../Hosts/HostPanel";
import StatusBar from "../StatusBar/StatusBar";

const TerminalPane = lazy(() => import("../Terminal/TerminalPane"));

interface AppShellProps {
  activeTheme: "light" | "dark";
}

/** 三栏外壳：文案走 i18n，状态栏按插槽注册表渲染（ADR-0004 §2.4）。 */
const AppShell: Component<AppShellProps> = (props) => {
  const { t, hasMessage } = useI18n();
  const [sessionId, setSessionId] = createSignal<string>();
  const [connecting, setConnecting] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const connectSession = async (request: ConnectRequest) => {
    setConnecting(true);
    setError(null);
    try {
      const result = await connectSsh(request);
      setSessionId(result.sessionId);
    } catch (caught) {
      setError(describeError(caught, t, hasMessage));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div class="app-shell" data-theme-mode={props.activeTheme}>
      <aside class="app-panel host-panel">
        <HostPanel disabled={connecting()} error={error()} onSubmit={connectSession} />
      </aside>
      <main class="app-session">
        <h1>{t("shell.session.title")}</h1>
        <Loading fallback={<section class="terminal-placeholder">...</section>}>
          <TerminalPane sessionId={sessionId()} />
        </Loading>
      </main>
      <aside class="app-panel monitor-panel">
        <h2>{t("shell.monitor.title")}</h2>
        <p>{t("shell.monitor.subtitle")}</p>
      </aside>
      <StatusBar />
    </div>
  );
};

export default AppShell;
