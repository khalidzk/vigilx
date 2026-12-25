import { useI18n } from "../lib/i18n";
import { registerStatusBarItem } from "../lib/extensions/slots";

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
}
