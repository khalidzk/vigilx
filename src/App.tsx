import { createEffect } from "solid-js";
import { detectLocale, createI18n, I18nProvider } from "./lib/i18n";
import { applyThemeToDocument, createThemeController } from "./lib/theme/theme";
import { createSettingsService } from "./lib/settings/service";
import { SqliteSettingsStorage } from "./lib/settings/storage";
import { SettingsProvider } from "./lib/settings/provider";
import { setDiagnosticsEnabled } from "./lib/ipc/diagnostics";
import { registerCoreContributions } from "./app/register-core-contributions";
import AppShell from "./components/AppShell/AppShell";

registerCoreContributions();

const i18n = createI18n(detectLocale(typeof navigator === "undefined" ? undefined : navigator.language));

export default function App() {
  // 在组件内创建：让响应式 effect 有 owner（模块级创建会在测试里产生无主 effect）。
  const theme = createThemeController("auto", applyThemeToDocument);
  const settings = createSettingsService(new SqliteSettingsStorage());

  // 启动加载一次；随后每个设置键响应式应用到运行时（语言 / 主题 / 字号缩放）。
  createEffect(
    () => 1,
    () => {
      void settings.load();
    },
  );
  createEffect(
    () => {
      const locale = settings.settings().locale;
      const resolved =
        locale === "auto" ? detectLocale(typeof navigator === "undefined" ? undefined : navigator.language) : locale;
      return { resolved, current: i18n.locale() };
    },
    ({ resolved, current }) => {
      if (resolved !== current) i18n.setLocale(resolved);
    },
  );
  createEffect(
    () => ({ mode: settings.settings().theme.mode, current: theme.mode() }),
    ({ mode, current }) => {
      if (mode !== current) theme.setMode(mode);
    },
  );
  createEffect(
    () => ({ scale: settings.settings().appearance.fontScale }),
    ({ scale }) => {
      document.documentElement.style.zoom = String(scale);
      window.dispatchEvent(new Event("resize"));
    },
  );
  // 诊断日志开关随设置同步到后端（默认关闭；启动加载后即为最终态）。
  createEffect(
    () => ({ enabled: settings.settings().diagnostics.enabled }),
    ({ enabled }) => {
      void setDiagnosticsEnabled(enabled).catch(() => undefined);
    },
  );

  return (
    <I18nProvider i18n={i18n}>
      <SettingsProvider service={settings}>
        <AppShell activeTheme={theme.resolved()} />
      </SettingsProvider>
    </I18nProvider>
  );
}
