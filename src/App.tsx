import { detectLocale, createI18n, I18nProvider } from "./lib/i18n";
import { applyThemeToDocument, createThemeController } from "./lib/theme/theme";
import { registerCoreContributions } from "./app/register-core-contributions";
import AppShell from "./components/AppShell/AppShell";

registerCoreContributions();

const i18n = createI18n(detectLocale(typeof navigator === "undefined" ? undefined : navigator.language));

export default function App() {
  // 在组件内创建：让响应式 effect 有 owner（模块级创建会在测试里产生无主 effect）。
  const theme = createThemeController("auto", applyThemeToDocument);
  return (
    <I18nProvider i18n={i18n}>
      <AppShell activeTheme={theme.resolved()} />
    </I18nProvider>
  );
}
