import { createContext, useContext } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { SettingsService } from "./service";

const SettingsContext = createContext<SettingsService>();

export function SettingsProvider(props: { service: SettingsService; children: JSX.Element }): JSX.Element {
  return <SettingsContext value={props.service}>{props.children}</SettingsContext>;
}

export function useSettingsService(): SettingsService {
  const service = useContext(SettingsContext);
  if (!service) throw new Error("settings: useSettingsService 必须在 SettingsProvider 内调用");
  return service;
}
