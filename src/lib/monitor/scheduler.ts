import { collectMonitor, type MonitorSnapshot } from "../ipc/monitor";

export type MonitorProbeGroup = "basic" | "process" | "disk" | "system";

export interface MonitorScheduleConfig {
  intervalMs: number;
  processIntervalMs: number;
  diskIntervalMs: number;
  systemIntervalMs: number;
  maxConcurrentSessions: number;
}
interface PendingSession {
  sessionId: string;
  apply: (snapshot: MonitorSnapshot, groups: MonitorProbeGroup[]) => void;
  onError: (error: unknown) => void;
}

interface SessionState extends PendingSession {
  generation: number;
  timer?: ReturnType<typeof setTimeout>;
  currentToken?: symbol;
  lastStartedAt?: number;
  lastCompletedAt?: number;
  lastGroupAt: Partial<Record<MonitorProbeGroup, number>>;
  latest?: MonitorGroupSnapshot;
}

export interface MonitorGroupSnapshot {
  basic: MonitorSnapshot;
  process: MonitorSnapshot;
  disk: MonitorSnapshot;
  system: MonitorSnapshot;
  /** 与本次 apply 参数对应的 epoch 时间戳。 */
  receivedAt: number;
  /** 单调时钟：仅用于前端速率差分，不入库。 */
  monotonicAt: number;
}

/**
 * 分组限流采集调度器（PRD-MON-002/005）：同一时刻最多 N 个会话并发；
 * 隐藏页不调度；intervalMs 即时生效；按会话清理。
 */
export class MonitorScheduler {
  private readonly sessions = new Map<string, SessionState>();
  private readonly pendingRequests = new Set<symbol>();
  private config: MonitorScheduleConfig;
  private hidden = typeof document !== "undefined" ? document.hidden : false;
  private readonly visibilityHandler: () => void;
  private readonly now: () => number;

  constructor(config: MonitorScheduleConfig, clocks: { now?: () => number } = {}) {
    this.config = config;
    this.now = clocks.now ?? Date.now;
    this.visibilityHandler = () => {
      this.hidden = document.hidden;
      if (!this.hidden) this.scheduleAll();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.visibilityHandler);
    }
  }

  updateConfig(config: MonitorScheduleConfig): void {
    this.config = config;
    this.invalidatePending();
    this.scheduleAll();
  }

  register(sessionId: string, pending: PendingSession): void {
    const previous = this.sessions.get(sessionId);
    if (previous?.timer) clearTimeout(previous.timer);
    const state: SessionState = {
      ...pending,
      generation: (previous?.generation ?? 0) + 1,
      lastCompletedAt: undefined,
      lastGroupAt: {},
    };
    if (previous?.currentToken) state.currentToken = previous.currentToken;
    this.sessions.set(sessionId, state);
    this.schedule(sessionId);
  }

  unregister(sessionId: string): void {
    const state = this.sessions.get(sessionId);
    if (state?.timer) clearTimeout(state.timer);
    this.sessions.delete(sessionId);
  }

  dispose(): void {
    for (const state of this.sessions.values()) if (state.timer) clearTimeout(state.timer);
    this.sessions.clear();
    this.pendingRequests.clear();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
    }
  }

  activeInFlightCount(): number {
    let count = 0;
    for (const state of this.sessions.values()) if (state.currentToken && this.pendingRequests.has(state.currentToken)) count += 1;
    return count;
  }

  /** 最近快照：供慢分组复用；不包含任何网络请求。 */
  latestSnapshot(sessionId: string): MonitorGroupSnapshot | undefined {
    return this.sessions.get(sessionId)?.latest;
  }

  /** 全局限流观测：包括已被替换但尚未返回的网络请求。 */
  pendingRequestCount(): number {
    return this.pendingRequests.size;
  }

  private scheduleAll(): void {
    for (const sessionId of this.sessions.keys()) this.schedule(sessionId);
  }

  /** 配置或可见性变化时让既有定时器作废，按新配置重排。 */
  private invalidatePending(): void {
    for (const state of this.sessions.values()) {
      state.generation += 1;
      if (state.timer) clearTimeout(state.timer);
      state.timer = undefined;
    }
  }

  private schedule(sessionId: string): void {
    if (this.hidden) return;
    const state = this.sessions.get(sessionId);
    if (!state) return;
    const now = this.now();
    const replacing = state.currentToken !== undefined && this.pendingRequests.has(state.currentToken);
    const previousCompletion = state.lastCompletedAt ?? Number.NEGATIVE_INFINITY;
    const elapsed = now - previousCompletion;
    if (elapsed < this.config.intervalMs) {
      if (!state.timer) {
        this.armRetry(sessionId, this.config.intervalMs - elapsed);
      }
      return;
    }
    const replacingPendingRequest = replacing ? 1 : 0;
    if (this.pendingRequests.size - replacingPendingRequest >= this.config.maxConcurrentSessions) {
      this.armRetry(sessionId, Math.max(this.config.intervalMs, 250));
      return;
    }
    state.timer = undefined;
    const token = Symbol(sessionId);
    state.currentToken = token;
    state.lastStartedAt = now;
    this.pendingRequests.add(token);
    void this.collect(sessionId, state.generation, token);
  }

  private armRetry(sessionId: string, delayMs: number): void {
    const state = this.sessions.get(sessionId);
    if (!state || state.timer) return;
    const generation = state.generation;
    const timer = setTimeout(() => {
      const current = this.sessions.get(sessionId);
      if (!current || current.generation !== generation) return;
      current.timer = undefined;
      this.schedule(sessionId);
    }, Math.max(1, delayMs));
    state.timer = timer;
  }

  private isCurrentRequest(sessionId: string, generation: number, token: symbol): boolean {
    const state = this.sessions.get(sessionId);
    return state?.generation === generation && state.currentToken === token;
  }

  private async collect(sessionId: string, generation: number, token: symbol): Promise<void> {
    const pending = this.sessions.get(sessionId);
    if (!pending) {
      this.pendingRequests.delete(token);
      return;
    }
    try {
      const { snapshot, receivedAt, monotonicAt } = await collectMonitor(sessionId);
      if (!this.isCurrentRequest(sessionId, generation, token)) return;
      const groupTimes = pending.lastGroupAt;
      const previous = pending.latest;
      const groups: MonitorProbeGroup[] = [];
      const snapshots: MonitorGroupSnapshot = {
        basic: snapshot,
        process: previous?.process ?? snapshot,
        disk: previous?.disk ?? snapshot,
        system: previous?.system ?? snapshot,
        receivedAt,
        monotonicAt,
      };
      for (const group of ["basic", "process", "disk", "system"] as const) {
        const interval = group === "basic" ? this.config.intervalMs : this.config[`${group}IntervalMs`];
        const lastAt = groupTimes[group];
        if (lastAt === undefined || receivedAt - lastAt >= interval || !previous) {
          groups.push(group);
          groupTimes[group] = receivedAt;
          snapshots[group] = snapshot;
        }
      }
      pending.latest = snapshots;
      pending.apply(snapshot, groups);
    } catch (error) {
      if (this.isCurrentRequest(sessionId, generation, token) && this.sessions.has(sessionId)) pending.onError(error);
    } finally {
      this.pendingRequests.delete(token);
      if (this.isCurrentRequest(sessionId, generation, token)) pending.lastCompletedAt = this.now();
    }
    if (!this.isCurrentRequest(sessionId, generation, token)) return;
    this.schedule(sessionId);
  }
}

let shared: MonitorScheduler | undefined;

/** 应用级共享调度器：跨会话分组限流；多个面板共享配置时以最新调用为准。 */
export function sharedMonitorScheduler(config: MonitorScheduleConfig): MonitorScheduler {
  if (!shared) shared = new MonitorScheduler(config);
  else shared.updateConfig(config);
  return shared;
}

/** 面板初始化入口：不覆盖其他会话已生效的调度配置。 */
export function acquireMonitorScheduler(config: MonitorScheduleConfig): MonitorScheduler {
  if (!shared) shared = new MonitorScheduler(config);
  return shared;
}

/** 设置变更入口：新间隔/限流即时作用于所有已注册会话。 */
export function updateMonitorSchedulerConfig(config: MonitorScheduleConfig): void {
  shared?.updateConfig(config);
}

/** 测试重置：释放共享调度器。 */
export function resetSharedMonitorScheduler(): void {
  shared?.dispose();
  shared = undefined;
}
