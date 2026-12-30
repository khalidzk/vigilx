import type { Locale } from "../i18n/types";
import type { ThemeMode } from "../theme/theme";
import { DEFAULT_SHORTCUTS, parseAccelerator, reservedAcceleratorKind, SHORTCUT_ACTIONS, type ShortcutMap } from "../shortcuts/shortcuts";

/** 设置 schema：每个键都是稳定契约（插件只能读 theme / locale，不能改核心设置）。 */
export interface Settings {
  locale: Locale | "auto";
  theme: {
    mode: ThemeMode;
    /** xterm 配色方案 id；自定义主题由插件 / 导入提供。 */
    terminalTheme: string;
  };
  appearance: {
    fontScale: number;
  };
  sidePanel: {
    width: number;
  };
  /** 快捷键映射；动作 id 固定，值为加速键字符串（校验失败逐键回退默认）。 */
  shortcuts: ShortcutMap;
  /** 诊断日志开关；默认关闭，关闭态后端零写入。 */
  diagnostics: {
    enabled: boolean;
  };
  /** 监控刷新策略（PRD-MON-002/005）：桌面默认 1s，移动端前台 5s；后台暂停。 */
  monitor: {
    intervalMs: number;
    /** 进程卡片刷新间隔（基础指标=intervalMs 同周期；进程/系统信息按分组独立配置）。 */
    processIntervalMs: number;
    /** 磁盘容量刷新间隔。 */
    diskIntervalMs: number;
    /** 系统信息刷新间隔。 */
    systemIntervalMs: number;
    /** 分组批量限流：同一时刻最多 N 个会话并发采集。 */
    maxConcurrentSessions: number;
  };
  connection: {
    autoReconnect: boolean;
    reconnectDelayMs: number;
    maxReconnectAttempts: number;
  };
  workbench: {
    hostPanelHidden: boolean;
    monitorPanelHidden: boolean;
  };
  /** AI 上下文注入开关（SPEC-0006 §3.5）：屏幕 / 监控快照默认关闭，按需开启。 */
  ai: {
    context: {
      screen: boolean;
      snapshot: boolean;
    };
    approval: {
      /** 用户追加只读命令白名单；危险核心固定且优先。 */
      readOnlyAllowlist: string[];
      /** 多机矩阵并发上限（ADR-0008）。 */
      maxConcurrent: number;
    };
    /** 发送前脱敏规则（SPEC-0006 §3.5）：默认全开；关闭需显式确认。 */
    redaction: {
      credentials: boolean;
      connectionStrings: boolean;
      privateKeys: boolean;
      internalHosts: boolean;
    };
  };
}

export const DEFAULT_SETTINGS: Settings = {
  locale: "auto",
  theme: { mode: "auto", terminalTheme: "vigilx-dark" },
  appearance: { fontScale: 1 },
  sidePanel: { width: 320 },
  shortcuts: { ...DEFAULT_SHORTCUTS },
  diagnostics: { enabled: false },
  monitor: {
    intervalMs: 1000,
    processIntervalMs: 1000,
    diskIntervalMs: 1000,
    systemIntervalMs: 1000,
    maxConcurrentSessions: 3,
  },
  connection: { autoReconnect: true, reconnectDelayMs: 2000, maxReconnectAttempts: 3 },
  workbench: { hostPanelHidden: false, monitorPanelHidden: false },
  ai: {
    context: { screen: false, snapshot: false },
    approval: { readOnlyAllowlist: [], maxConcurrent: 5 },
    redaction: { credentials: true, connectionStrings: true, privateKeys: true, internalHosts: true },
  },
};

const LOCALES = new Set(["auto", "zh-CN", "en-US"]);
const THEME_MODES = new Set(["auto", "light", "dark"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberIn(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
}

/**
 * 解析未知输入为设置：非法值逐键回退默认（不整体拒绝，避免损坏的存储把应用锁死），
 * 返回 `rejected` 列表供诊断日志提示。
 */
export function parseSettings(input: unknown): { settings: Settings; rejected: string[] } {
  const rejected: string[] = [];
  const source = isRecord(input) ? input : {};
  const locale = LOCALES.has(source.locale as string) ? (source.locale as Settings["locale"]) : DEFAULT_SETTINGS.locale;
  if (source.locale !== undefined && !LOCALES.has(source.locale as string)) rejected.push("locale");

  const theme = isRecord(source.theme) ? source.theme : {};
  const mode = THEME_MODES.has(theme.mode as string) ? (theme.mode as ThemeMode) : DEFAULT_SETTINGS.theme.mode;
  if (theme.mode !== undefined && !THEME_MODES.has(theme.mode as string)) rejected.push("theme.mode");
  const terminalTheme = typeof theme.terminalTheme === "string" && theme.terminalTheme.trim() !== "" ? theme.terminalTheme : DEFAULT_SETTINGS.theme.terminalTheme;
  if (theme.terminalTheme !== undefined && (typeof theme.terminalTheme !== "string" || theme.terminalTheme.trim() === "")) rejected.push("theme.terminalTheme");

  const appearance = isRecord(source.appearance) ? source.appearance : {};
  const fontScale = numberIn(appearance.fontScale, DEFAULT_SETTINGS.appearance.fontScale, 0.85, 1.3);
  if (appearance.fontScale !== undefined && fontScale !== appearance.fontScale) rejected.push("appearance.fontScale");

  const sidePanel = isRecord(source.sidePanel) ? source.sidePanel : {};
  const width = Math.round(numberIn(sidePanel.width, DEFAULT_SETTINGS.sidePanel.width, 240, 640));
  if (sidePanel.width !== undefined && width !== sidePanel.width) rejected.push("sidePanel.width");

  const shortcutsSource = isRecord(source.shortcuts) ? source.shortcuts : {};
  const shortcuts = { ...DEFAULT_SHORTCUTS };
  for (const action of SHORTCUT_ACTIONS) {
    const raw = shortcutsSource[action];
    if (raw === undefined) continue;
    if (typeof raw === "string" && parseAccelerator(raw) && !reservedAcceleratorKind(raw)) {
      shortcuts[action] = raw;
    } else {
      rejected.push(`shortcuts.${action}`);
    }
  }

  const diagnostics = isRecord(source.diagnostics) ? source.diagnostics : {};
  const diagnosticsEnabled =
    typeof diagnostics.enabled === "boolean" ? diagnostics.enabled : DEFAULT_SETTINGS.diagnostics.enabled;
  if (diagnostics.enabled !== undefined && typeof diagnostics.enabled !== "boolean") {
    rejected.push("diagnostics.enabled");
  }

  const monitor = isRecord(source.monitor) ? source.monitor : {};
  const intervalMs = Math.round(numberIn(monitor.intervalMs, DEFAULT_SETTINGS.monitor.intervalMs, 500, 60000));
  if (monitor.intervalMs !== undefined && intervalMs !== monitor.intervalMs) rejected.push("monitor.intervalMs");
  const processIntervalMs = Math.round(numberIn(monitor.processIntervalMs, DEFAULT_SETTINGS.monitor.processIntervalMs, 500, 60000));
  if (monitor.processIntervalMs !== undefined && processIntervalMs !== monitor.processIntervalMs) rejected.push("monitor.processIntervalMs");
  const diskIntervalMs = Math.round(numberIn(monitor.diskIntervalMs, DEFAULT_SETTINGS.monitor.diskIntervalMs, 500, 60000));
  if (monitor.diskIntervalMs !== undefined && diskIntervalMs !== monitor.diskIntervalMs) rejected.push("monitor.diskIntervalMs");
  const systemIntervalMs = Math.round(numberIn(monitor.systemIntervalMs, DEFAULT_SETTINGS.monitor.systemIntervalMs, 500, 60000));
  if (monitor.systemIntervalMs !== undefined && systemIntervalMs !== monitor.systemIntervalMs) rejected.push("monitor.systemIntervalMs");
  const maxConcurrentSessions = Math.round(numberIn(monitor.maxConcurrentSessions, DEFAULT_SETTINGS.monitor.maxConcurrentSessions, 1, 16));
  if (monitor.maxConcurrentSessions !== undefined && maxConcurrentSessions !== monitor.maxConcurrentSessions) {
    rejected.push("monitor.maxConcurrentSessions");
  }

  const connection = isRecord(source.connection) ? source.connection : {};
  const autoReconnect = typeof connection.autoReconnect === "boolean"
    ? connection.autoReconnect
    : DEFAULT_SETTINGS.connection.autoReconnect;
  if (connection.autoReconnect !== undefined && typeof connection.autoReconnect !== "boolean") rejected.push("connection.autoReconnect");
  const reconnectDelayMs = Math.round(numberIn(connection.reconnectDelayMs, DEFAULT_SETTINGS.connection.reconnectDelayMs, 500, 60000));
  if (connection.reconnectDelayMs !== undefined && reconnectDelayMs !== connection.reconnectDelayMs) rejected.push("connection.reconnectDelayMs");
  const maxReconnectAttempts = Math.round(numberIn(connection.maxReconnectAttempts, DEFAULT_SETTINGS.connection.maxReconnectAttempts, 0, 10));
  if (connection.maxReconnectAttempts !== undefined && maxReconnectAttempts !== connection.maxReconnectAttempts) rejected.push("connection.maxReconnectAttempts");

  const workbench = isRecord(source.workbench) ? source.workbench : {};
  const hostPanelHidden = typeof workbench.hostPanelHidden === "boolean" ? workbench.hostPanelHidden : false;
  const monitorPanelHidden = typeof workbench.monitorPanelHidden === "boolean" ? workbench.monitorPanelHidden : false;
  if (workbench.hostPanelHidden !== undefined && typeof workbench.hostPanelHidden !== "boolean") rejected.push("workbench.hostPanelHidden");
  if (workbench.monitorPanelHidden !== undefined && typeof workbench.monitorPanelHidden !== "boolean") rejected.push("workbench.monitorPanelHidden");

  const ai = isRecord(source.ai) ? source.ai : {};
  const aiContext = isRecord(ai.context) ? ai.context : {};
  const aiScreen = typeof aiContext.screen === "boolean" ? aiContext.screen : DEFAULT_SETTINGS.ai.context.screen;
  if (aiContext.screen !== undefined && typeof aiContext.screen !== "boolean") rejected.push("ai.context.screen");
  const aiSnapshot = typeof aiContext.snapshot === "boolean" ? aiContext.snapshot : DEFAULT_SETTINGS.ai.context.snapshot;
  if (aiContext.snapshot !== undefined && typeof aiContext.snapshot !== "boolean") rejected.push("ai.context.snapshot");

  const aiApproval = isRecord(ai.approval) ? ai.approval : {};
  const maxConcurrent = Math.round(numberIn(aiApproval.maxConcurrent, DEFAULT_SETTINGS.ai.approval.maxConcurrent, 1, 16));
  if (aiApproval.maxConcurrent !== undefined && maxConcurrent !== aiApproval.maxConcurrent) rejected.push("ai.approval.maxConcurrent");
  const allowlistInvalidShape = aiApproval.readOnlyAllowlist !== undefined && !Array.isArray(aiApproval.readOnlyAllowlist);
  const rawAllowlist = Array.isArray(aiApproval.readOnlyAllowlist) ? aiApproval.readOnlyAllowlist : [];
  const readOnlyAllowlist: string[] = [];
  let allowlistRejected = false;
  for (const entry of rawAllowlist) {
    if (typeof entry !== "string" || entry.trim() === "" || entry.length > 128 || readOnlyAllowlist.length >= 32) {
      allowlistRejected = true;
      continue;
    }
    const normalized = entry.trim();
    if (!readOnlyAllowlist.includes(normalized)) readOnlyAllowlist.push(normalized);
  }
  if (allowlistInvalidShape || allowlistRejected) {
    rejected.push("ai.approval.readOnlyAllowlist");
  }
  const aiRedaction = isRecord(ai.redaction) ? ai.redaction : {};
  const redactionFlags = {
    credentials: aiRedaction.credentials,
    connectionStrings: aiRedaction.connectionStrings,
    privateKeys: aiRedaction.privateKeys,
    internalHosts: aiRedaction.internalHosts,
  } as Record<string, unknown>;
  const redaction = { ...DEFAULT_SETTINGS.ai.redaction };
  for (const key of Object.keys(redaction) as (keyof typeof redaction)[]) {
    const value = redactionFlags[key];
    if (typeof value === "boolean") redaction[key] = value;
    else if (value !== undefined) rejected.push(`ai.redaction.${key}`);
  }

  return {
    settings: {
      locale,
      theme: { mode, terminalTheme },
      appearance: { fontScale },
      sidePanel: { width },
      shortcuts,
      diagnostics: { enabled: diagnosticsEnabled },
      monitor: { intervalMs, processIntervalMs, diskIntervalMs, systemIntervalMs, maxConcurrentSessions },
      connection: { autoReconnect, reconnectDelayMs, maxReconnectAttempts },
      workbench: { hostPanelHidden, monitorPanelHidden },
      ai: {
        context: { screen: aiScreen, snapshot: aiSnapshot },
        approval: { readOnlyAllowlist, maxConcurrent },
        redaction,
      },
    },
    rejected,
  };
}
