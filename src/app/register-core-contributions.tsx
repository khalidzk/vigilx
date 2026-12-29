import { useI18n } from "../lib/i18n";
import { registerStatusBarItem, registerSettingsSection } from "../lib/extensions/slots";
import {
  AppearanceSection,
  GeneralSection,
  AboutSection,
  ConnectionSection,
  WorkbenchSection,
} from "../components/Settings/sections";
import ShortcutsSection from "../components/Settings/ShortcutsSection";
import DiagnosticsSection from "../components/Settings/DiagnosticsSection";
import AiSection from "../components/Settings/AiSection";
import SkillsSection from "../components/Settings/SkillsSection";

/** 核心功能的插槽贡献（M1：工作台标识；连接状态在会话区）。插件宿主（M2）向同一注册表推送。 */
export function registerCoreContributions(): void {
  registerStatusBarItem({
    id: "core.session-state",
    // 插槽组件在外壳的 I18nProvider 内渲染：文案必须走 t()（ADR-0004）。
    component: () => {
      const { t } = useI18n();
      return <span>{t("status.workbench")}</span>;
    },
  });
  registerSettingsSection({ id: "core.general", titleKey: "settings.section.general", component: GeneralSection, order: 1 });
  registerSettingsSection({ id: "core.appearance", titleKey: "settings.section.appearance", component: AppearanceSection, order: 2 });
  registerSettingsSection({ id: "core.shortcuts", titleKey: "settings.section.shortcuts", component: ShortcutsSection, order: 3 });
  registerSettingsSection({ id: "core.connection", titleKey: "settings.section.connection", component: ConnectionSection, order: 4 });
  registerSettingsSection({ id: "core.workbench", titleKey: "settings.section.workbench", component: WorkbenchSection, order: 5 });
  registerSettingsSection({ id: "core.ai", titleKey: "settings.section.ai", component: AiSection, order: 6 });
  registerSettingsSection({ id: "core.skills", titleKey: "settings.section.skills", component: SkillsSection, order: 7 });
  registerSettingsSection({ id: "core.diagnostics", titleKey: "settings.section.diagnostics", component: DiagnosticsSection, order: 8 });
  registerSettingsSection({ id: "core.about", titleKey: "settings.section.about", component: AboutSection, order: 9 });
}
