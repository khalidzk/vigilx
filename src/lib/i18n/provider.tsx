import type { JSX } from "@solidjs/web";
import { I18nContext, type I18n } from "./runtime";

/** 以 JSX Provider 形式提供 i18n（Solid 2 的 Context 即 Provider）。 */
export function I18nProvider(props: { i18n: I18n; children: JSX.Element }): JSX.Element {
  return <I18nContext value={props.i18n}>{props.children}</I18nContext>;
}
